// plugins/server-watcher/worker.js
// Portabler Hintergrund-Worker für Server- & Dienst-Checks (Desktop & Android).
// Modi: "direct" (HTTP/HTTPS, TCP-Port, Minecraft Java), "kuma-status-page", "kuma-addon".
// Liefert reichhaltige Status-Snapshots inkl. Minecraft-Live-Daten (MOTD, Spieler, Icon, Version),
// recentHeartbeats & bedarfsgesteuertem Verlauf für den Launcher-Stil in ui/main.js.

const CONFIG_PATH = "plugins/server-watcher/config.json";
const DEFAULT_POLL_SEC = 60;
const MIN_POLL_SEC = 15;
const MAX_RING_POINTS = 36;

let _timer = null;
let _currentPollSec = DEFAULT_POLL_SEC;
let _lastOnlineById = new Map();
let _lastSnapshot = null;
let _ringById = new Map(); // id -> [{ ts, ping, status, players }]

function defaultConfig() {
  return {
    mode: "direct",
    baseUrl: "",
    statusSlug: "default",
    apiKey: "",
    pollIntervalSec: DEFAULT_POLL_SEC,
    monitors: [],
  };
}

function normalizeBaseUrl(raw) {
  return String(raw || "").trim().replace(/\/+$/, "");
}

function extractHost(input) {
  const s = String(input || "").trim();
  if (!s) return "";
  return s
    .replace(/^[a-z]+:\/\//i, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0]
    .replace(/:\d+$/, "")
    .trim();
}

function isMinecraftMonitor(m) {
  if (!m || typeof m !== "object") return false;
  const type = String(m.type || "").toLowerCase();
  const game = String(m.game || "").toLowerCase();
  if (m.isMinecraft === true || type === "minecraft") return true;
  if (type === "gamedig" && game === "minecraft") return true;
  if (Number(m.port) === 25565) return true;
  return false;
}

function parseTimestamp(ts) {
  if (typeof ts === "number") return Number.isFinite(ts) ? ts : NaN;
  if (!ts || typeof ts !== "string") return NaN;
  const t = ts.trim();
  if (t.includes("T")) return new Date(t).getTime();
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return new Date(t).getTime();
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime();
}

function parseHistoryArray(data) {
  const arr = Array.isArray(data)
    ? data
    : (data && (data.history || data.heartbeatList)) || [];
  if (!Array.isArray(arr)) return [];
  return arr
    .map((e) => {
      if (!e || typeof e !== "object") return null;
      const ts = parseTimestamp(e.timestamp != null ? e.timestamp : e.time);
      if (!Number.isFinite(ts)) return null;
      const ping = e.ping != null && Number.isFinite(Number(e.ping)) ? Number(e.ping) : null;
      const status = e.status != null ? Number(e.status) : null;
      const players = e.players != null && Number.isFinite(Number(e.players)) ? Number(e.players) : null;
      return { ts, ping, status, players };
    })
    .filter(Boolean)
    .sort((a, b) => a.ts - b.ts);
}

function pushRingPoint(id, status, ping, players) {
  const key = String(id);
  const arr = _ringById.get(key) || [];
  arr.push({
    ts: Date.now(),
    status: status === "up" ? 1 : 0,
    ping: typeof ping === "number" ? Math.round(ping) : null,
    players: typeof players === "number" ? players : null,
  });
  if (arr.length > MAX_RING_POINTS) {
    arr.splice(0, arr.length - MAX_RING_POINTS);
  }
  _ringById.set(key, arr);
  return arr.slice();
}

async function loadConfig() {
  try {
    const raw = await self.hub.vault.read(CONFIG_PATH);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return defaultConfig();
    const pollSec = Math.max(MIN_POLL_SEC, Number(parsed.pollIntervalSec) || DEFAULT_POLL_SEC);
    return {
      mode: ["direct", "kuma-status-page", "kuma-addon"].includes(parsed.mode)
        ? parsed.mode
        : "direct",
      baseUrl: normalizeBaseUrl(parsed.baseUrl),
      statusSlug: String(parsed.statusSlug || "default").trim() || "default",
      apiKey: String(parsed.apiKey || "").trim(),
      pollIntervalSec: pollSec,
      monitors: Array.isArray(parsed.monitors) ? parsed.monitors : [],
    };
  } catch (_) {
    return defaultConfig();
  }
}

function scheduleNext(pollSec) {
  const safeSec = Math.max(MIN_POLL_SEC, Number(pollSec) || DEFAULT_POLL_SEC);
  if (_timer && safeSec === _currentPollSec) return;
  if (_timer) clearInterval(_timer);
  _currentPollSec = safeSec;
  _timer = setInterval(checkAll, safeSec * 1000);
}

async function fetchMcStatus(host, port) {
  const cleanHost = extractHost(host);
  if (!cleanHost) return null;
  const mcPort = Number(port) || 25565;
  const target = mcPort !== 25565 ? cleanHost + ":" + mcPort : cleanHost;

  const [apiRes, tcpRes] = await Promise.allSettled([
    self.hub.net.fetch("https://api.mcstatus.io/v2/status/java/" + encodeURIComponent(target), {
      method: "GET",
      followRedirects: true,
    }),
    self.hub.system.net.pingPort(cleanHost, mcPort),
  ]);

  let directPing = null;
  let tcpOpen = false;
  if (tcpRes.status === "fulfilled" && tcpRes.value) {
    tcpOpen = !!tcpRes.value.open;
    if (typeof tcpRes.value.latency_ms === "number") {
      directPing = Math.round(tcpRes.value.latency_ms);
    }
  }

  let data = null;
  if (apiRes.status === "fulfilled" && apiRes.value && apiRes.value.ok) {
    try {
      data = JSON.parse(apiRes.value.body || "{}");
    } catch (_) {}
  }

  if (data && typeof data === "object") {
    const online = !!data.online;
    const playersOnline =
      data.players && typeof data.players.online === "number" ? data.players.online : null;
    const maxPlayers =
      data.players && typeof data.players.max === "number" ? data.players.max : null;
    const motdRaw =
      (data.motd && typeof data.motd.raw === "string" && data.motd.raw) ||
      (data.motd && typeof data.motd.clean === "string" && data.motd.clean) ||
      "";
    const version =
      (data.version && (data.version.name_clean || data.version.name_raw)) || null;
    const icon = typeof data.icon === "string" && data.icon.startsWith("data:") ? data.icon : null;
    return {
      online,
      playersOnline,
      maxPlayers,
      motdRaw,
      version: version ? String(version).trim() : null,
      icon,
      latencyMs: directPing != null ? directPing : undefined,
    };
  }

  if (tcpOpen) {
    return {
      online: true,
      playersOnline: null,
      maxPlayers: null,
      motdRaw: "",
      version: null,
      icon: null,
      latencyMs: directPing != null ? directPing : undefined,
    };
  }

  return null;
}

async function checkDirect(monitors) {
  const results = [];
  for (const m of monitors) {
    if (!m || typeof m !== "object") continue;
    const id = String(m.id || m.url || m.host || "");
    if (!id) continue;
    const name = String(m.name || m.url || m.host || id);
    const kind = String(m.type || (m.host ? "tcp" : "http")).toLowerCase();
    const isMc = isMinecraftMonitor(m);

    if (isMc || kind === "minecraft") {
      const host = extractHost(m.host || m.hostname || m.url || m.name);
      const port = Number(m.port) || 25565;
      if (!host) {
        results.push({ id, name, type: "minecraft", isMinecraft: true, host: "", port, status: "down", detail: "Ungültig", recentHeartbeats: pushRingPoint(id, "down", null, null) });
        continue;
      }
      const mc = await fetchMcStatus(host, port);
      if (mc) {
        const status = mc.online ? "up" : "down";
        const detail = mc.online
          ? (mc.playersOnline != null ? mc.playersOnline + " Spieler" : "Online")
          : "Offline";
        results.push({
          id,
          name,
          type: "minecraft",
          game: "minecraft",
          isMinecraft: true,
          host,
          port,
          status,
          detail,
          latencyMs: mc.latencyMs,
          playersOnline: mc.playersOnline,
          maxPlayers: mc.maxPlayers,
          motdRaw: mc.motdRaw,
          icon: mc.icon,
          version: mc.version,
          recentHeartbeats: pushRingPoint(id, status, mc.latencyMs, mc.playersOnline),
        });
      } else {
        results.push({
          id,
          name,
          type: "minecraft",
          game: "minecraft",
          isMinecraft: true,
          host,
          port,
          status: "down",
          detail: "Offline",
          recentHeartbeats: pushRingPoint(id, "down", null, 0),
        });
      }
    } else if (kind === "tcp") {
      const host = extractHost(m.host || m.hostname || m.url);
      const port = Number(m.port) || 0;
      if (!host || port < 1 || port > 65535) {
        results.push({ id, name, type: "tcp", isMinecraft: false, host, port, status: "down", detail: "Ungültig", recentHeartbeats: pushRingPoint(id, "down", null, null) });
        continue;
      }
      try {
        const res = await self.hub.system.net.pingPort(host, port);
        const status = res && res.open ? "up" : "down";
        const latencyMs = res && typeof res.latency_ms === "number" ? res.latency_ms : undefined;
        results.push({
          id,
          name,
          type: "tcp",
          isMinecraft: false,
          host,
          port,
          status,
          detail: res && res.open ? "TCP " + port : (res && res.error ? String(res.error).slice(0, 32) : "Zu"),
          latencyMs,
          recentHeartbeats: pushRingPoint(id, status, latencyMs, null),
        });
      } catch (err) {
        results.push({
          id,
          name,
          type: "tcp",
          isMinecraft: false,
          host,
          port,
          status: "down",
          detail: "Fehler",
          error: err && err.message ? err.message : String(err),
          recentHeartbeats: pushRingPoint(id, "down", null, null),
        });
      }
    } else {
      const url = String(m.url || "").trim();
      const host = extractHost(url);
      if (!/^https?:\/\//i.test(url)) {
        results.push({ id, name, type: "http", isMinecraft: false, host, status: "down", detail: "Ungültige URL", recentHeartbeats: pushRingPoint(id, "down", null, null) });
        continue;
      }
      try {
        const resp = await self.hub.net.fetch(url, { method: "GET", followRedirects: true });
        const ok = !!resp.ok;
        const status = ok ? "up" : "down";
        const latencyMs = typeof resp.elapsed_ms === "number" ? resp.elapsed_ms : undefined;
        results.push({
          id,
          name,
          type: "http",
          isMinecraft: false,
          host,
          port: m.port ? Number(m.port) : undefined,
          url,
          status,
          detail: "HTTP " + String(resp.status || "?"),
          latencyMs,
          recentHeartbeats: pushRingPoint(id, status, latencyMs, null),
        });
      } catch (err) {
        results.push({
          id,
          name,
          type: "http",
          isMinecraft: false,
          host,
          url,
          status: "down",
          detail: "Fehler",
          error: err && err.message ? err.message : String(err),
          recentHeartbeats: pushRingPoint(id, "down", null, null),
        });
      }
    }
  }
  return results;
}

async function checkKumaStatusPage(cfg) {
  if (!cfg.baseUrl) return [];
  const slug = encodeURIComponent(cfg.statusSlug || "default");
  const headers = cfg.apiKey ? { "X-API-Key": cfg.apiKey } : undefined;
  const pageResp = await self.hub.net.fetch(cfg.baseUrl + "/api/status-page/" + slug, {
    method: "GET",
    headers,
    followRedirects: true,
  });
  if (!pageResp.ok) {
    throw new Error("Status-Page HTTP " + pageResp.status);
  }
  const pageJson = JSON.parse(pageResp.body || "{}");
  const hbResp = await self.hub.net.fetch(cfg.baseUrl + "/api/status-page/heartbeat/" + slug, {
    method: "GET",
    headers,
    followRedirects: true,
  });
  const hbJson = hbResp.ok ? JSON.parse(hbResp.body || "{}") : {};
  const hbMap = (hbJson && hbJson.heartbeatList) || {};

  const groups = Array.isArray(pageJson.publicGroupList) ? pageJson.publicGroupList : [];
  const monitors = [];
  for (const g of groups) {
    if (g && Array.isArray(g.monitorList)) {
      for (const m of g.monitorList) {
        if (m && m.id != null) monitors.push(m);
      }
    }
  }

  const results = [];
  for (const m of monitors) {
    const id = String(m.id);
    const list = Array.isArray(hbMap[id]) ? hbMap[id] : [];
    const parsedHb = parseHistoryArray(list).slice(-MAX_RING_POINTS);
    const last = parsedHb.length ? parsedHb[parsedHb.length - 1] : null;
    const isUp = last ? Number(last.status) === 1 : null;
    const ping = last && last.ping != null ? last.ping : undefined;
    const isMc = isMinecraftMonitor(m);
    const host = extractHost(m.hostname || m.url || m.name);
    const port = m.port ? Number(m.port) : undefined;

    let item = {
      id,
      name: String(m.name || "Monitor #" + id),
      type: String(m.type || "kuma"),
      game: m.game || null,
      isMinecraft: isMc,
      host,
      port,
      url: m.url || null,
      status: isUp === true ? "up" : isUp === false ? "down" : "unknown",
      detail: isUp === true ? "Online" : isUp === false ? "Offline" : "Keine Daten",
      latencyMs: ping,
      playersOnline: last && last.players != null ? last.players : null,
      maxPlayers: null,
      motdRaw: "",
      icon: null,
      version: null,
      recentHeartbeats: parsedHb,
    };

    if (isMc && host) {
      const mc = await fetchMcStatus(host, port || 25565).catch(() => null);
      if (mc) {
        item.status = mc.online ? "up" : "down";
        item.detail = mc.online ? (mc.playersOnline != null ? mc.playersOnline + " Spieler" : "Online") : "Offline";
        item.playersOnline = mc.playersOnline != null ? mc.playersOnline : item.playersOnline;
        item.maxPlayers = mc.maxPlayers;
        item.motdRaw = mc.motdRaw;
        item.icon = mc.icon;
        item.version = mc.version;
        if (mc.latencyMs != null) item.latencyMs = mc.latencyMs;
      }
    }
    results.push(item);
  }
  return results;
}

async function checkKumaAddon(cfg) {
  if (!cfg.baseUrl) return [];
  const headers = cfg.apiKey ? { "X-API-Key": cfg.apiKey } : undefined;
  let monitors = [];

  try {
    const dbResp = await self.hub.net.fetch(cfg.baseUrl + "/api/test-kuma-db", {
      method: "GET",
      headers,
      followRedirects: true,
    });
    if (dbResp.ok) {
      const dbJson = JSON.parse(dbResp.body || "{}");
      const arr = (dbJson && dbJson.monitore) || (Array.isArray(dbJson) ? dbJson : []);
      if (Array.isArray(arr)) {
        monitors = arr.filter((m) => m && m.id != null && m.active !== 0);
      }
    }
  } catch (_) {}

  if (monitors.length === 0 && cfg.monitors.length > 0) {
    monitors = cfg.monitors.filter((m) => m && m.id != null && m.enabled !== false);
  }

  const results = [];
  for (const m of monitors) {
    const id = String(m.id);
    const name = String(m.name || m.hostname || "Monitor #" + id);
    const host = extractHost(m.hostname || m.url || m.name);
    const port = m.port ? Number(m.port) : undefined;
    const isMc = isMinecraftMonitor(m);

    let item = {
      id,
      name,
      type: String(m.type || "kuma-addon"),
      game: m.game || null,
      isMinecraft: isMc,
      host,
      port,
      url: m.url || null,
      status: "unknown",
      detail: "Keine Daten",
      latencyMs: undefined,
      playersOnline: null,
      maxPlayers: null,
      motdRaw: "",
      icon: null,
      version: null,
      recentHeartbeats: [],
    };

    try {
      const hResp = await self.hub.net.fetch(
        cfg.baseUrl + "/api/custom-history?monitor_id=" + encodeURIComponent(id),
        { method: "GET", headers, followRedirects: true }
      );
      if (hResp.ok) {
        const hJson = JSON.parse(hResp.body || "[]");
        const pts = parseHistoryArray(hJson);
        item.recentHeartbeats = pts.slice(-MAX_RING_POINTS);
        const last = pts.length ? pts[pts.length - 1] : null;
        if (last) {
          const online = Number(last.status) === 1 || (last.ping != null && last.ping < 999);
          item.status = online ? "up" : "down";
          item.detail = online ? "Online" : "Offline";
          item.latencyMs = last.ping != null ? last.ping : undefined;
          item.playersOnline = last.players != null ? last.players : null;
        }
      } else {
        item.status = "down";
        item.detail = "HTTP " + hResp.status;
      }
    } catch (err) {
      item.status = "down";
      item.detail = "Fehler";
      item.error = err && err.message ? err.message : String(err);
    }

    if (isMc && host) {
      const mc = await fetchMcStatus(host, port || 25565).catch(() => null);
      if (mc) {
        item.status = mc.online ? "up" : "down";
        item.detail = mc.online ? (mc.playersOnline != null ? mc.playersOnline + " Spieler" : "Online") : "Offline";
        item.playersOnline = mc.playersOnline != null ? mc.playersOnline : item.playersOnline;
        item.maxPlayers = mc.maxPlayers;
        item.motdRaw = mc.motdRaw;
        item.icon = mc.icon;
        item.version = mc.version;
        if (mc.latencyMs != null) item.latencyMs = mc.latencyMs;
      }
    }

    results.push(item);
  }
  return results;
}

async function notifyTransitions(results) {
  const nextMap = new Map();
  for (const r of results) {
    const isOnline = r.status === "up";
    nextMap.set(r.id, isOnline);
    const prev = _lastOnlineById.get(r.id);
    if (prev === true && !isOnline) {
      try {
        await self.hub.ui.notify(
          "Server-Watcher",
          r.name + " ist nicht erreichbar (" + (r.detail || "Offline") + ")",
          "error"
        );
      } catch (_) {}
    }
  }
  _lastOnlineById = nextMap;
}

async function checkAll() {
  const cfg = await loadConfig();
  scheduleNext(cfg.pollIntervalSec);

  const hasSource =
    cfg.mode === "direct" ? cfg.monitors.length > 0 : !!cfg.baseUrl;

  if (!hasSource) {
    _lastSnapshot = {
      mode: cfg.mode,
      total: 0,
      up: 0,
      down: 0,
      items: [],
      updatedAt: null,
      error: null,
    };
    await self.hub.tile.setData({
      items: [],
      emptyText: "Noch keine Server oder Uptime-Kuma-Quelle konfiguriert.",
    });
    await self.hub.ui.setStatusBadge("Server: 0", "info");
    await self.hub.events.emit("server-watcher.status", _lastSnapshot);
    return;
  }

  let results = [];
  let errorMsg = null;
  try {
    if (cfg.mode === "direct") results = await checkDirect(cfg.monitors);
    else if (cfg.mode === "kuma-status-page") results = await checkKumaStatusPage(cfg);
    else results = await checkKumaAddon(cfg);
  } catch (err) {
    errorMsg = err && err.message ? err.message : String(err);
  }

  const up = results.filter((r) => r.status === "up").length;
  const down = results.filter((r) => r.status === "down").length;
  const updatedAt = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

  await notifyTransitions(results);

  _lastSnapshot = {
    mode: cfg.mode,
    total: results.length,
    up,
    down,
    items: results,
    updatedAt,
    error: errorMsg,
  };

  // Kompakte Kopie für Dashboard-Kachel & Status-Popover (ohne große Base64-Icons)
  const tileItems = results.map((r) => ({
    id: r.id,
    name: r.name,
    status: r.status,
    detail: r.detail,
    latencyMs: r.latencyMs,
  }));

  if (errorMsg && results.length === 0) {
    await self.hub.tile.setData({
      items: [{ id: "err", name: "Verbindungsfehler", status: "down", detail: errorMsg.slice(0, 42) }],
      updatedAt,
    });
    await self.hub.ui.setStatusBadge("Server: Fehler", "error");
  } else {
    await self.hub.tile.setData({
      items: tileItems,
      updatedAt,
    });
    await self.hub.ui.setStatusBadge({
      text: "Server " + up + "/" + results.length,
      icon: "server",
      status: down > 0 ? "error" : "ok",
      tooltip: "Server-Watcher: " + up + " von " + results.length + " erreichbar",
      actions: [{ id: "refresh", icon: "refresh", title: "Jetzt prüfen" }],
      popover: {
        template: "status-list",
        badge: "Server-Watcher",
        items: tileItems,
        updatedAt,
      },
    });
  }

  await self.hub.events.emit("server-watcher.status", _lastSnapshot);
}

async function runPortMatrix(payload) {
  const host = extractHost(payload && payload.host);
  if (!host) return;
  const customPort = Number(payload && payload.port) || 0;
  const isMc = !!(payload && payload.isMinecraft);
  const ports = [];
  if (isMc) {
    ports.push({ label: "Java-Server (" + (customPort || 25565) + ")", port: customPort || 25565 });
    ports.push({ label: "Bedrock / Geyser (19132)", port: 19132 });
    ports.push({ label: "Belohnung / Votifier (8192)", port: 8192 });
  } else {
    if (customPort > 0 && customPort <= 65535 && ![80, 443, 22].includes(customPort)) {
      ports.push({ label: "Dienst (" + customPort + ")", port: customPort });
    }
    ports.push({ label: "HTTP (80)", port: 80 });
    ports.push({ label: "HTTPS (443)", port: 443 });
    ports.push({ label: "SSH (22)", port: 22 });
  }

  const checks = [];
  for (const p of ports) {
    try {
      const r = await self.hub.system.net.pingPort(host, p.port);
      checks.push({
        label: p.label,
        port: p.port,
        open: !!(r && r.open),
        latencyMs: r && typeof r.latency_ms === "number" ? r.latency_ms : null,
        error: r && r.error ? r.error : null,
      });
    } catch (err) {
      checks.push({
        label: p.label,
        port: p.port,
        open: false,
        latencyMs: null,
        error: err && err.message ? err.message : String(err),
      });
    }
  }

  await self.hub.events.emit("server-watcher.portMatrixResult", {
    host,
    monitorId: payload && payload.monitorId ? String(payload.monitorId) : host,
    checks,
    checkedAt: new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }),
  });
}

async function handleGetHistory(payload) {
  const monitorId = String((payload && payload.monitorId) || "");
  const period = String((payload && payload.period) || "7d");
  if (!monitorId) return;
  const cfg = await loadConfig();
  let points = [];
  let error = null;

  if (cfg.mode === "kuma-addon" && cfg.baseUrl) {
    const headers = cfg.apiKey ? { "X-API-Key": cfg.apiKey } : undefined;
    const suffix = period === "max" ? "&max=true" : "";
    try {
      const resp = await self.hub.net.fetch(
        cfg.baseUrl + "/api/custom-history?monitor_id=" + encodeURIComponent(monitorId) + suffix,
        { method: "GET", headers, followRedirects: true }
      );
      if (resp.ok) {
        points = parseHistoryArray(JSON.parse(resp.body || "[]"));
      } else {
        error = "HTTP " + resp.status;
      }
    } catch (err) {
      error = err && err.message ? err.message : String(err);
    }
  }

  if (points.length === 0 && _lastSnapshot && Array.isArray(_lastSnapshot.items)) {
    const hit = _lastSnapshot.items.find((x) => String(x.id) === monitorId);
    if (hit && Array.isArray(hit.recentHeartbeats)) {
      points = hit.recentHeartbeats.slice();
    }
  }

  await self.hub.events.emit("server-watcher.historyResult", {
    monitorId,
    period,
    points,
    error,
  });
}

self.hub.events.on("server-watcher.refresh", function () {
  checkAll();
});
self.hub.events.on("plugin.server-watcher.statusAction", function (act) {
  if (act && act.actionId === "refresh") checkAll();
});
self.hub.events.on("plugin.server-watcher.settingsAction", function (act) {
  if (act && act.actionId === "refresh") checkAll();
});
self.hub.events.on("plugin.server-watcher.settingsChanged", function () {
  checkAll();
});

self.hub.events.on("server-watcher.portMatrix", function (payload) {
  runPortMatrix(payload || {});
});

self.hub.events.on("server-watcher.getHistory", function (payload) {
  handleGetHistory(payload || {});
});

self.hub.events.on("server-watcher.getStatus", function () {
  if (_lastSnapshot) {
    self.hub.events.emit("server-watcher.status", _lastSnapshot);
  } else {
    checkAll();
  }
});

checkAll();
