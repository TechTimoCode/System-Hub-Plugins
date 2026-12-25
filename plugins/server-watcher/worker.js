// plugins/server-watcher/worker.js
// Portabler Hintergrund-Worker für Server- & Dienst-Checks (Desktop & Android).
// Modi: "direct" (HTTP/HTTPS + TCP-Port), "kuma-status-page", "kuma-addon".

const CONFIG_PATH = "plugins/server-watcher/config.json";
const DEFAULT_POLL_SEC = 60;
const MIN_POLL_SEC = 15;

let _timer = null;
let _currentPollSec = DEFAULT_POLL_SEC;
let _lastOnlineById = new Map();
let _lastSnapshot = null;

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

async function checkDirect(monitors) {
  const results = [];
  for (const m of monitors) {
    if (!m || typeof m !== "object") continue;
    const id = String(m.id || m.url || m.host || "");
    if (!id) continue;
    const name = String(m.name || m.url || m.host || id);
    const kind = String(m.type || (m.host ? "tcp" : "http")).toLowerCase();

    if (kind === "tcp") {
      const host = extractHost(m.host || m.hostname || m.url);
      const port = Number(m.port) || 0;
      if (!host || port < 1 || port > 65535) {
        results.push({ id, name, type: "tcp", host, port, status: "down", detail: "Ungültig" });
        continue;
      }
      try {
        const res = await self.hub.system.net.pingPort(host, port);
        results.push({
          id,
          name,
          type: "tcp",
          host,
          port,
          status: res && res.open ? "up" : "down",
          detail: res && res.open ? "TCP " + port : (res && res.error ? String(res.error).slice(0, 32) : "Zu"),
          latencyMs: res && typeof res.latency_ms === "number" ? res.latency_ms : undefined,
        });
      } catch (err) {
        results.push({
          id,
          name,
          type: "tcp",
          host,
          port,
          status: "down",
          detail: "Fehler",
          error: err && err.message ? err.message : String(err),
        });
      }
    } else {
      const url = String(m.url || "").trim();
      const host = extractHost(url);
      if (!/^https?:\/\//i.test(url)) {
        results.push({ id, name, type: "http", host, status: "down", detail: "Ungültige URL" });
        continue;
      }
      try {
        const resp = await self.hub.net.fetch(url, { method: "GET" });
        const ok = !!resp.ok;
        results.push({
          id,
          name,
          type: "http",
          host,
          port: m.port ? Number(m.port) : undefined,
          url,
          status: ok ? "up" : "down",
          detail: "HTTP " + String(resp.status || "?"),
          latencyMs: typeof resp.elapsed_ms === "number" ? resp.elapsed_ms : undefined,
        });
      } catch (err) {
        results.push({
          id,
          name,
          type: "http",
          host,
          url,
          status: "down",
          detail: "Fehler",
          error: err && err.message ? err.message : String(err),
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
  });
  if (!pageResp.ok) {
    throw new Error("Status-Page HTTP " + pageResp.status);
  }
  const pageJson = JSON.parse(pageResp.body || "{}");
  const hbResp = await self.hub.net.fetch(cfg.baseUrl + "/api/status-page/heartbeat/" + slug, {
    method: "GET",
    headers,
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

  return monitors.map((m) => {
    const id = String(m.id);
    const list = Array.isArray(hbMap[id]) ? hbMap[id] : [];
    const last = list.length ? list[list.length - 1] : null;
    const isUp = last ? Number(last.status) === 1 : null;
    const ping = last && last.ping != null && Number.isFinite(Number(last.ping)) ? Number(last.ping) : undefined;
    return {
      id,
      name: String(m.name || "Monitor #" + id),
      type: String(m.type || "kuma"),
      host: extractHost(m.hostname || m.url || m.name),
      port: m.port ? Number(m.port) : undefined,
      status: isUp === true ? "up" : isUp === false ? "down" : "unknown",
      detail: isUp === true ? "Online" : isUp === false ? "Offline" : "Keine Daten",
      latencyMs: ping,
    };
  });
}

async function checkKumaAddon(cfg) {
  if (!cfg.baseUrl) return [];
  const headers = cfg.apiKey ? { "X-API-Key": cfg.apiKey } : undefined;
  let monitors = [];

  try {
    const dbResp = await self.hub.net.fetch(cfg.baseUrl + "/api/test-kuma-db", {
      method: "GET",
      headers,
    });
    if (dbResp.ok) {
      const dbJson = JSON.parse(dbResp.body || "{}");
      const arr = (dbJson && dbJson.monitore) || (Array.isArray(dbJson) ? dbJson : []);
      if (Array.isArray(arr)) {
        monitors = arr.filter((m) => m && m.id != null && m.active !== 0);
      }
    }
  } catch (_) {}

  // Fallback auf gespeicherte Monitor-Liste (z. B. nach Import aus settings/server_watcher.json)
  if (monitors.length === 0 && cfg.monitors.length > 0) {
    monitors = cfg.monitors.filter((m) => m && m.id != null && m.enabled !== false);
  }

  const results = [];
  for (const m of monitors) {
    const id = String(m.id);
    const name = String(m.name || m.hostname || "Monitor #" + id);
    const host = extractHost(m.hostname || m.url || m.name);
    try {
      const hResp = await self.hub.net.fetch(
        cfg.baseUrl + "/api/custom-history?monitor_id=" + encodeURIComponent(id),
        { method: "GET", headers }
      );
      if (!hResp.ok) {
        results.push({ id, name, type: "kuma-addon", host, port: m.port ? Number(m.port) : undefined, status: "down", detail: "HTTP " + hResp.status });
        continue;
      }
      const hJson = JSON.parse(hResp.body || "[]");
      const arr = Array.isArray(hJson) ? hJson : (hJson && (hJson.history || hJson.heartbeatList)) || [];
      const last = arr.length ? arr[arr.length - 1] : null;
      const ping = last && last.ping != null && Number.isFinite(Number(last.ping)) ? Number(last.ping) : undefined;
      const online = last ? (Number(last.status) === 1 || (ping != null && ping < 999)) : false;
      results.push({
        id,
        name,
        type: String(m.type || "kuma-addon"),
        host,
        port: m.port ? Number(m.port) : undefined,
        status: last ? (online ? "up" : "down") : "unknown",
        detail: last ? (online ? "Online" : "Offline") : "Keine Daten",
        latencyMs: ping,
      });
    } catch (err) {
      results.push({
        id,
        name,
        type: "kuma-addon",
        host,
        port: m.port ? Number(m.port) : undefined,
        status: "down",
        detail: "Fehler",
        error: err && err.message ? err.message : String(err),
      });
    }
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

  if (errorMsg && results.length === 0) {
    await self.hub.tile.setData({
      items: [{ id: "err", name: "Verbindungsfehler", status: "down", detail: errorMsg.slice(0, 42) }],
      updatedAt,
    });
    await self.hub.ui.setStatusBadge("Server: Fehler", "error");
  } else {
    await self.hub.tile.setData({
      items: results,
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
        items: results,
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
  const ports = [];
  if (customPort > 0 && customPort <= 65535 && ![80, 443, 22].includes(customPort)) {
    ports.push({ label: "Dienst (" + customPort + ")", port: customPort });
  }
  ports.push({ label: "HTTP (80)", port: 80 });
  ports.push({ label: "HTTPS (443)", port: 443 });
  ports.push({ label: "SSH (22)", port: 22 });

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

self.hub.events.on("server-watcher.getStatus", function () {
  if (_lastSnapshot) {
    self.hub.events.emit("server-watcher.status", _lastSnapshot);
  } else {
    checkAll();
  }
});

checkAll();
