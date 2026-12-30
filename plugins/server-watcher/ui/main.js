// plugins/server-watcher/ui/main.js
// Build-103 Launcher-Style UI für Server-Watcher:
// - Vollbreite gestapelte Server-Leisten untereinander (kein Karten-Grid)
// - Server-/Minecraft-Hintergründe, Logos & Web-Favicons 100% CSP-konform via hub.net.fetch(data_url)
// - Authentische §-gefärbte 2-Zeilen-MOTD, 5-Balken-Signal, Marken-Hover-Rand
// - Detailansicht mit Hero-Banner, Uptime-Leiste, Canvas-Verlaufschart & Port-Matrix

const CONFIG_PATH = "plugins/server-watcher/config.json";
const LEGACY_CONFIG_PATH = "settings/server_watcher.json";
const MEDIA_CACHE_PATH = "plugins/server-watcher/media_cache.json";
const MEDIA_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const MEDIA_MISS_TTL_MS = 12 * 60 * 60 * 1000;
const DEFAULT_BRAND_COLOR = "rgb(56, 189, 248)";

const MC_COLORS = {
  "0": "#64748b", "1": "#3b5bdb", "2": "#00aa00", "3": "#00aaaa",
  "4": "#cc3333", "5": "#aa00aa", "6": "#ffaa00", "7": "#aaaaaa",
  "8": "#717987", "9": "#5555ff", "a": "#55ff55", "b": "#55ffff",
  "c": "#ff5555", "d": "#ff55ff", "e": "#ffff55", "f": "#ffffff",
};

const SERVER_MEDIA_SOURCES = [
  {
    key: "labymod",
    base: "https://raw.githubusercontent.com/LabyMod/server-media/master/minecraft_servers/",
    backgrounds: ["background@2x.png", "background.png"],
    logos: ["logo@2x.png", "logo.png"],
    icons: ["icon@2x.png", "icon.png"],
    manifest: "manifest.json",
  },
  {
    key: "norisk",
    base: "https://raw.githubusercontent.com/NoRiskClient/nrc-server-mappings/main/servers/",
    backgrounds: ["bg.png"],
    logos: [],
    icons: ["icon.png"],
    manifest: "manifest.json",
  },
];

let config = {
  mode: "direct",
  baseUrl: "",
  statusSlug: "default",
  apiKey: "",
  pollIntervalSec: 60,
  monitors: [],
};

let statusItems = new Map();
let filterMode = "all";
let searchQuery = "";
let selectedId = null;
let detailPeriod = "7d";
let detailHistoryPoints = [];
let configManuallyToggled = false;

// In-Memory-Cache (inkl. data_url Bilder, damit kein img-src CSP-Bruch nötig ist)
const mediaCache = new Map();
const mediaPending = new Map();
let persistentMetaCache = {};

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtNum(n) {
  if (n == null || !Number.isFinite(Number(n))) return "–";
  return Number(n).toLocaleString("de-DE");
}

function setMsg(txt) {
  const el = document.getElementById("msg");
  if (el) el.textContent = txt || "";
}

function extractDomain(input) {
  const s = String(input || "").trim();
  if (!s) return "";
  return s
    .replace(/^[a-z]+:\/\//i, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0]
    .replace(/:\d+$/, "")
    .trim()
    .toLowerCase();
}

function cleanServerSlug(hostname) {
  const host = extractDomain(hostname);
  if (!host) return "";
  const parts = host.split(".").filter(Boolean);
  while (parts.length >= 3 && /^(mc|play|hub|lobby|join|eu|us|de|server|smp|bungee|proxy|www|api|status|app)$/.test(parts[0])) {
    parts.shift();
  }
  return parts[0] || "";
}

function isMcItem(item) {
  if (!item) return false;
  const type = String(item.type || "").toLowerCase();
  const game = String(item.game || "").toLowerCase();
  return !!item.isMinecraft || type === "minecraft" || (type === "gamedig" && game === "minecraft") || Number(item.port) === 25565;
}

function signalBarsHtml(latencyMs, status) {
  const isUp = status === "up";
  let active = 0;
  if (isUp) {
    if (latencyMs == null || latencyMs < 80) active = 5;
    else if (latencyMs < 150) active = 4;
    else if (latencyMs < 250) active = 3;
    else if (latencyMs < 400) active = 2;
    else active = 1;
  }
  const cls = active >= 4 ? "on-good" : active >= 2 ? "on-mid" : "on-bad";
  return `<span class="bars" aria-label="Signal">${[1, 2, 3, 4, 5]
    .map((i) => `<span class="bar ${i <= active ? cls : ""}" style="height:${20 + i * 16}%"></span>`)
    .join("")}</span>`;
}

// Authentischer Minecraft §-Farbcode-Parser (max. 2 Zeilen, XSS-sicher)
function renderMcMotdHtml(rawText) {
  const src = String(rawText || "").replace(/\r\n?/g, "\n").trim();
  if (!src) return "";
  const lines = src.split("\n").slice(0, 2);

  return lines.map((line) => {
    const leadingSpaces = (line.match(/^[\s\u00a0]+/) || [""])[0].length;
    const isCentered = leadingSpaces >= 3;
    const s = line.trim();
    if (!s) return "";
    let color = null;
    let bold = false, italic = false, underline = false, strike = false;
    let out = "";
    let buf = "";

    const flush = () => {
      if (!buf) return;
      const styles = [];
      if (color) styles.push("color:" + color);
      if (bold) styles.push("font-weight:700");
      if (italic) styles.push("font-style:italic");
      const dec = [];
      if (underline) dec.push("underline");
      if (strike) dec.push("line-through");
      if (dec.length) styles.push("text-decoration:" + dec.join(" "));
      out += styles.length ? `<span style="${styles.join(";")}">${esc(buf)}</span>` : esc(buf);
      buf = "";
    };

    let i = 0;
    while (i < s.length) {
      if (s[i] === "\u00a7" && s[i + 1] === "x" && i + 13 < s.length) {
        const hex = s[i + 3] + s[i + 5] + s[i + 7] + s[i + 9] + s[i + 11] + s[i + 13];
        if (/^[0-9a-fA-F]{6}$/.test(hex)) {
          flush();
          color = "#" + hex;
          bold = italic = underline = strike = false;
          i += 14;
          continue;
        }
      }
      if (s[i] === "&" && s[i + 1] === "#" && i + 7 < s.length) {
        const hex = s.slice(i + 2, i + 8);
        if (/^[0-9a-fA-F]{6}$/.test(hex)) {
          flush();
          color = "#" + hex;
          bold = italic = underline = strike = false;
          i += 8;
          continue;
        }
      }
      if (s[i] === "\u00a7" && i + 1 < s.length) {
        flush();
        const code = s[i + 1].toLowerCase();
        if (code === "r") { color = null; bold = italic = underline = strike = false; }
        else if (code === "l") bold = true;
        else if (code === "o") italic = true;
        else if (code === "n") underline = true;
        else if (code === "m") strike = true;
        else if (MC_COLORS[code]) {
          color = MC_COLORS[code];
          bold = italic = underline = strike = false;
        }
        i += 2;
        continue;
      }
      buf += s[i];
      i++;
    }
    flush();
    return `<span class="sw-motd-line ${isCentered ? "centered" : ""}">${out}</span>`;
  }).filter(Boolean).join("");
}

// ── CSP-konformer Media-Loader (hub.net.fetch → data_url) ───────────────────

async function loadPersistentMediaMeta() {
  try {
    const raw = await window.hub.vault.read(MEDIA_CACHE_PATH);
    const parsed = JSON.parse(raw || "{}");
    if (parsed && typeof parsed === "object") {
      persistentMetaCache = parsed;
    }
  } catch (_) {
    persistentMetaCache = {};
  }
}

async function savePersistentMediaMeta() {
  try {
    const keys = Object.keys(persistentMetaCache).slice(0, 16);
    const trimmed = {};
    for (const k of keys) trimmed[k] = persistentMetaCache[k];
    await window.hub.vault.write(MEDIA_CACHE_PATH, JSON.stringify(trimmed));
  } catch (_) {}
}

async function fetchDataUrl(url) {
  try {
    const resp = await window.hub.net.fetch(url, {
      method: "GET",
      responseType: "data_url",
      followRedirects: true,
    });
    if (resp && resp.ok && typeof resp.data_url === "string" && resp.data_url.startsWith("data:image/")) {
      return resp.data_url;
    }
  } catch (_) {}
  return null;
}

async function fetchJson(url) {
  try {
    const resp = await window.hub.net.fetch(url, {
      method: "GET",
      followRedirects: true,
    });
    if (resp && resp.ok && resp.body) {
      return JSON.parse(resp.body);
    }
  } catch (_) {}
  return null;
}

async function resolveServerMedia(item) {
  const isMc = isMcItem(item);
  const host = item.host || extractDomain(item.url || item.name);
  if (!host) return null;

  const slug = isMc ? cleanServerSlug(host) || cleanServerSlug(item.name) : host;
  const cacheKey = (isMc ? "mc:" : "web:") + slug;

  if (mediaCache.has(cacheKey)) return mediaCache.get(cacheKey);
  if (mediaPending.has(cacheKey)) return mediaPending.get(cacheKey);

  // Prüfe TTL für gespeicherte Negativ-Treffer (nur Metadaten, niemals riesige Base64-Dateien in Vault!)
  const stored = persistentMetaCache[cacheKey];
  if (stored && stored.miss && Date.now() - (stored.savedAt || 0) < MEDIA_MISS_TTL_MS) {
    mediaCache.set(cacheKey, null);
    return null;
  }

  const task = (async () => {
    if (!isMc) {
      const candidates = [
        "https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://" + encodeURIComponent(host) + "&size=64",
        "https://icons.duckduckgo.com/ip3/" + encodeURIComponent(host) + ".ico",
      ];
      let icon = null;
      for (const u of candidates) {
        icon = await fetchDataUrl(u);
        if (icon) break;
      }
      const res = {
        background: null,
        logo: null,
        icon,
        brandColor: "rgb(34, 211, 238)",
        niceName: null,
        web: item.url || ("https://" + host),
        gamemodes: [],
      };
      mediaCache.set(cacheKey, res);
      return res;
    }

    // Minecraft: LabyMod + NoRiskClient parallel prüfen
    let best = {
      background: null,
      logo: null,
      icon: null,
      brandColor: DEFAULT_BRAND_COLOR,
      niceName: null,
      web: null,
      gamemodes: [],
    };
    let foundAny = false;

    for (const src of SERVER_MEDIA_SOURCES) {
      const base = src.base + encodeURIComponent(slug) + "/";
      const manifest = await fetchJson(base + src.manifest);
      if (manifest && typeof manifest === "object") {
        foundAny = true;
        if (!best.niceName && manifest.name) best.niceName = String(manifest.name);
        if (!best.brandColor || best.brandColor === DEFAULT_BRAND_COLOR) {
          const col = manifest.brand?.primary || manifest.brand?.color || manifest.color;
          if (typeof col === "string" && /^#[0-9a-fA-F]{3,8}$|^rgb/.test(col.trim())) {
            best.brandColor = col.trim();
          }
        }
        if (!best.web && manifest.social?.web) best.web = String(manifest.social.web);
        if (Array.isArray(manifest.gamemodes) && !best.gamemodes.length) {
          best.gamemodes = manifest.gamemodes
            .map((g) => (typeof g === "string" ? g : g?.name))
            .filter(Boolean)
            .slice(0, 8);
        }
      }

      if (!best.background) {
        for (const f of src.backgrounds) {
          const bg = await fetchDataUrl(base + f);
          if (bg) { best.background = bg; foundAny = true; break; }
        }
      }
      if (!best.logo && src.logos.length) {
        for (const f of src.logos) {
          const lg = await fetchDataUrl(base + f);
          if (lg) { best.logo = lg; foundAny = true; break; }
        }
      }
      if (!best.icon) {
        for (const f of src.icons) {
          const ic = await fetchDataUrl(base + f);
          if (ic) { best.icon = ic; foundAny = true; break; }
        }
      }
      if (best.background && (best.logo || best.icon)) break;
    }

    if (!foundAny) {
      persistentMetaCache[cacheKey] = { miss: true, savedAt: Date.now() };
      savePersistentMediaMeta();
      mediaCache.set(cacheKey, null);
      return null;
    }

    persistentMetaCache[cacheKey] = {
      miss: false,
      savedAt: Date.now(),
      brandColor: best.brandColor,
      niceName: best.niceName,
      web: best.web,
      gamemodes: best.gamemodes,
    };
    savePersistentMediaMeta();
    mediaCache.set(cacheKey, best);
    return best;
  })();

  mediaPending.set(cacheKey, task);
  try {
    return await task;
  } finally {
    mediaPending.delete(cacheKey);
  }
}

function applyMediaToTile(tile, item, media) {
  if (!tile || !media) return;
  if (media.brandColor) {
    tile.style.setProperty("--sw-brand-color", media.brandColor);
  }
  const bgEl = tile.querySelector(".sw-tile-bg");
  if (bgEl && media.background) {
    bgEl.style.backgroundImage = `url('${media.background}')`;
    bgEl.classList.add("loaded");
  }
  const imgEl = tile.querySelector(".sw-icon-img");
  const fbEl = tile.querySelector(".sw-icon-fallback");
  const iconSrc = media.icon || media.logo || item.icon;
  if (imgEl && iconSrc) {
    imgEl.src = iconSrc;
    imgEl.classList.remove("hidden");
    if (fbEl) fbEl.classList.add("hidden");
  }
}

// ── Config & Daten ──────────────────────────────────────────────────────────

function syncModeUi() {
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === config.mode);
  });
  const isDirect = config.mode === "direct";
  const isStatusPage = config.mode === "kuma-status-page";
  document.getElementById("section-direct").style.display = isDirect ? "flex" : "none";
  document.getElementById("section-kuma").style.display = isDirect ? "none" : "flex";
  document.getElementById("wrap-slug").classList.toggle("hidden", !isStatusPage);

  document.getElementById("inp-base-url").value = config.baseUrl || "";
  document.getElementById("inp-slug").value = config.statusSlug || "default";
  document.getElementById("inp-api-key").value = config.apiKey || "";
  document.getElementById("inp-poll").value = String(config.pollIntervalSec || 60);
}

function autoToggleConfigPanel() {
  const hasTargets = config.mode === "direct" ? config.monitors.length > 0 : !!config.baseUrl;
  const panel = document.getElementById("config-panel");
  if (!configManuallyToggled) {
    panel.classList.toggle("hidden", hasTargets);
  }
}

async function loadConfig() {
  try {
    const raw = await window.hub.vault.read(CONFIG_PATH);
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      config = {
        mode: ["direct", "kuma-status-page", "kuma-addon"].includes(parsed.mode)
          ? parsed.mode
          : "direct",
        baseUrl: String(parsed.baseUrl || ""),
        statusSlug: String(parsed.statusSlug || "default"),
        apiKey: String(parsed.apiKey || ""),
        pollIntervalSec: Math.max(15, Number(parsed.pollIntervalSec) || 60),
        monitors: Array.isArray(parsed.monitors) ? parsed.monitors : [],
      };
    }
  } catch (_) {}
  syncModeUi();
  autoToggleConfigPanel();
  render();
}

async function saveConfig() {
  await window.hub.vault.write(CONFIG_PATH, JSON.stringify(config, null, 2));
  await window.hub.events.emit("server-watcher.refresh", {});
}

function getDisplayList() {
  if (config.mode === "direct") {
    return config.monitors.map((m) => {
      const live = statusItems.get(String(m.id));
      const host = (live && live.host) || m.host || extractDomain(m.url || m.name);
      return {
        id: String(m.id),
        name: String((live && live.name) || m.name || m.url || m.host || m.id),
        type: String((live && live.type) || m.type || "http"),
        game: (live && live.game) || m.game || null,
        isMinecraft: isMcItem(live || m),
        host,
        port: (live && live.port) || m.port || null,
        url: (live && live.url) || m.url || null,
        status: live ? live.status : "unknown",
        detail: live ? live.detail : "wartet",
        latencyMs: live ? live.latencyMs : null,
        playersOnline: live ? live.playersOnline : null,
        maxPlayers: live ? live.maxPlayers : null,
        motdRaw: live ? live.motdRaw : "",
        icon: live ? live.icon : null,
        version: live ? live.version : null,
        recentHeartbeats: live && Array.isArray(live.recentHeartbeats) ? live.recentHeartbeats : [],
        removable: true,
      };
    });
  }
  return Array.from(statusItems.values()).map((live) => ({
    id: String(live.id),
    name: String(live.name || live.id),
    type: String(live.type || "kuma"),
    game: live.game || null,
    isMinecraft: isMcItem(live),
    host: live.host || extractDomain(live.url || live.name),
    port: live.port || null,
    url: live.url || null,
    status: live.status || "unknown",
    detail: live.detail || "–",
    latencyMs: live.latencyMs,
    playersOnline: live.playersOnline,
    maxPlayers: live.maxPlayers,
    motdRaw: live.motdRaw || "",
    icon: live.icon || null,
    version: live.version || null,
    recentHeartbeats: Array.isArray(live.recentHeartbeats) ? live.recentHeartbeats : [],
    removable: false,
  }));
}

function renderKpis(list) {
  const up = list.filter((x) => x.status === "up").length;
  const down = list.filter((x) => x.status === "down").length;
  const totalPlayers = list.reduce((sum, x) => sum + (isMcItem(x) && Number.isFinite(Number(x.playersOnline)) ? Number(x.playersOnline) : 0), 0);
  document.getElementById("kpi-total").textContent = fmtNum(list.length);
  document.getElementById("kpi-online").textContent = fmtNum(up);
  document.getElementById("kpi-offline").textContent = fmtNum(down);
  document.getElementById("kpi-players").textContent = fmtNum(totalPlayers);
  document.getElementById("summary-sub").textContent =
    list.length === 0
      ? "HTTP-/TCP-/Minecraft-Checks & Uptime Kuma – portabel auf Desktop & Android"
      : `${up}/${list.length} online` + (totalPlayers > 0 ? ` · ${fmtNum(totalPlayers)} Spieler live` : "");
}

function renderLobby(list) {
  const container = document.getElementById("status-list");
  const q = searchQuery.trim().toLowerCase();
  const filtered = list.filter((item) => {
    if (filterMode === "mc" && !isMcItem(item)) return false;
    if (filterMode === "web" && isMcItem(item)) return false;
    if (filterMode === "online" && item.status !== "up") return false;
    if (q) {
      const hay = `${item.name} ${item.host || ""} ${item.motdRaw || ""} ${item.type || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (list.length === 0) {
    container.innerHTML = `<div class="card"><p class="sub" style="font-family:inherit;">${
      config.mode === "direct"
        ? "Noch keine Server oder Dienste eingetragen. Öffne „Konfigurieren“, um HTTP-, TCP- oder Minecraft-Server hinzuzufügen."
        : "Speichere oben eine Uptime-Kuma-URL oder nutze „Legacy-Import“."
    }</p></div>`;
    return;
  }

  if (filtered.length === 0) {
    container.innerHTML = `<div class="card"><p class="sub" style="font-family:inherit;">Keine Server passen auf den aktuellen Filter oder Suchbegriff.</p></div>`;
    return;
  }

  container.innerHTML = "";
  for (const item of filtered) {
    const isMc = isMcItem(item);
    const isOnline = item.status === "up";
    const isOffline = item.status === "down";
    const pingText = typeof item.latencyMs === "number" ? `${Math.round(item.latencyMs)} ms` : "– ms";
    const motdHtml = isMc && item.motdRaw ? renderMcMotdHtml(item.motdRaw) : "";
    const hostSub = item.host && item.host.toLowerCase() !== item.name.toLowerCase() ? item.host : "";
    const initials = (item.name || "S").replace(/[^a-zA-Z0-9]/g, "").slice(0, 2).toUpperCase() || "SV";
    const hasIcon = !!item.icon;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sw-tile" + (isOffline ? " sw-tile-offline" : "");
    btn.dataset.monitorId = item.id;
    btn.style.setProperty("--sw-brand-color", isMc ? DEFAULT_BRAND_COLOR : "rgb(34,211,238)");

    const playersBlock = isMc
      ? (item.playersOnline != null
          ? `<span>${fmtNum(item.playersOnline)}${item.maxPlayers != null ? ` / ${fmtNum(item.maxPlayers)}` : ""} Spieler</span>`
          : `<span class="sw-badge-mini">Minecraft</span>`)
      : `<span class="sw-badge-mini">${esc(item.type === "tcp" ? `TCP ${item.port || ""}`.trim() : (item.detail || "Web"))}</span>`;

    btn.innerHTML = `
      <div class="sw-tile-bg"></div>
      <div class="${isMc ? "sw-tile-scrim" : "sw-tile-web-accent"}"></div>
      <div class="sw-tile-grid">
        <div class="sw-tile-icon">
          <img class="sw-icon-img ${hasIcon ? "" : "hidden"}" ${hasIcon ? `src="${esc(item.icon)}"` : ""} alt="">
          <span class="sw-icon-fallback ${hasIcon ? "hidden" : ""}">${esc(initials)}</span>
        </div>
        <div class="sw-tile-head">
          <div class="sw-name-row">
            <span class="sw-name">${esc(item.name)}</span>
            ${item.version ? `<span class="sw-version">${esc(item.version)}</span>` : ""}
          </div>
          ${hostSub ? `<span class="sw-host-sub">${esc(hostSub)}</span>` : ""}
        </div>
        <div class="sw-tile-status">
          <span class="sw-status-badge">
            <span class="dot ${esc(item.status)}"></span>
            <span>${isOnline ? "Online" : isOffline ? "Offline" : "Wartet"}</span>
          </span>
          <span class="sw-signal">
            ${signalBarsHtml(item.latencyMs, item.status)}
            <span>${esc(pingText)}</span>
          </span>
        </div>
        ${motdHtml ? `<div class="sw-tile-motd sw-motd">${motdHtml}</div>` : `<div class="sw-tile-motd"></div>`}
        <div class="sw-tile-players">${playersBlock}</div>
      </div>
    `;

    btn.addEventListener("click", () => openDetail(item.id));
    container.appendChild(btn);

    // Media asynchron nachziehen (cached & CSP-konform)
    resolveServerMedia(item).then((media) => {
      if (media && btn.isConnected) applyMediaToTile(btn, item, media);
    }).catch(() => {});
  }
}

function renderDetail(item) {
  if (!item) {
    selectedId = null;
    document.getElementById("view-detail").classList.add("hidden");
    document.getElementById("view-lobby").style.display = "flex";
    return;
  }

  document.getElementById("view-lobby").style.display = "none";
  const detailView = document.getElementById("view-detail");
  detailView.classList.remove("hidden");
  detailView.style.display = "flex";

  const removeBtn = document.getElementById("btn-detail-remove");
  removeBtn.classList.toggle("hidden", !item.removable);
  removeBtn.dataset.removeId = item.id;

  const isMc = isMcItem(item);
  document.getElementById("detail-name").textContent = item.name;
  const copyBtn = document.getElementById("btn-copy-ip");
  const copyTarget = item.host || item.url || "";
  copyBtn.classList.toggle("hidden", !copyTarget);
  copyBtn.textContent = copyTarget ? `${copyTarget} · Kopieren` : "";
  copyBtn.dataset.ip = copyTarget;

  const heroBg = document.getElementById("detail-hero-bg");
  heroBg.style.backgroundImage = "";
  heroBg.classList.remove("loaded");
  const logoEl = document.getElementById("detail-logo");
  if (item.icon) {
    logoEl.src = item.icon;
    logoEl.classList.remove("hidden");
  } else {
    logoEl.classList.add("hidden");
  }

  const motdEl = document.getElementById("detail-motd");
  const motdHtml = isMc && item.motdRaw ? renderMcMotdHtml(item.motdRaw) : "";
  motdEl.innerHTML = motdHtml;
  motdEl.classList.toggle("hidden", !motdHtml);

  const chipsEl = document.getElementById("detail-chips");
  const chipParts = [];
  if (item.version) chipParts.push(`<span class="sw-chip">${esc(item.version)}</span>`);
  chipParts.push(`<span class="sw-chip">${esc(isMc ? "Minecraft Java" : item.type.toUpperCase())}</span>`);
  chipsEl.innerHTML = chipParts.join("");

  const hb = Array.isArray(item.recentHeartbeats) ? item.recentHeartbeats : [];
  const upCnt = hb.filter((p) => Number(p.status) === 1).length;
  const uptimePct = hb.length ? Math.round((upCnt / hb.length) * 100) : null;
  const pingText = typeof item.latencyMs === "number" ? `${Math.round(item.latencyMs)} ms` : "–";

  document.getElementById("detail-hud").innerHTML = `
    <div class="sw-hud-col"><div class="sw-hud-k">Status</div><div class="sw-hud-v" style="color:${item.status === "up" ? "#34d399" : item.status === "down" ? "#f87171" : "#94a3b8"}">${item.status === "up" ? "Online" : item.status === "down" ? "Offline" : "Wartet"}</div></div>
    <div class="sw-hud-col"><div class="sw-hud-k">Latenz</div><div class="sw-hud-v">${esc(pingText)}</div></div>
    ${isMc ? `<div class="sw-hud-col"><div class="sw-hud-k">Spieler</div><div class="sw-hud-v">${item.playersOnline != null ? `${fmtNum(item.playersOnline)}${item.maxPlayers != null ? " / " + fmtNum(item.maxPlayers) : ""}` : "–"}</div></div>` : ""}
    <div class="sw-hud-col"><div class="sw-hud-k">Uptime (Fenster)</div><div class="sw-hud-v">${uptimePct != null ? uptimePct + "%" : "–"}</div></div>
  `;

  document.getElementById("detail-uptime-pct").textContent =
    uptimePct != null ? `${uptimePct}% (${upCnt}/${hb.length})` : "Keine Messpunkte";
  const track = document.getElementById("detail-uptime-track");
  if (!hb.length) {
    track.innerHTML = `<span class="mon-meta">Wird mit den nächsten Prüfungen befüllt…</span>`;
  } else {
    track.innerHTML = hb
      .map((p) => {
        const up = Number(p.status) === 1;
        const tsStr = p.ts ? new Date(p.ts).toLocaleString("de-DE") : "";
        return `<span class="sw-uptime-seg ${up ? "up" : "down"}" title="${esc(tsStr + (p.ping != null ? ` · ${p.ping} ms` : ""))}"></span>`;
      })
      .join("");
  }

  resolveServerMedia(item).then((media) => {
    if (!media || selectedId !== item.id) return;
    if (media.background) {
      heroBg.style.backgroundImage = `url('${media.background}')`;
      heroBg.classList.add("loaded");
    }
    if (media.logo || media.icon) {
      logoEl.src = media.logo || media.icon;
      logoEl.classList.remove("hidden");
    }
    if (media.brandColor) {
      document.getElementById("detail-hero").style.borderColor = media.brandColor;
    }
    if (Array.isArray(media.gamemodes) && media.gamemodes.length) {
      const extra = media.gamemodes.slice(0, 4).map((g) => `<span class="sw-chip">${esc(g)}</span>`).join("");
      chipsEl.innerHTML = chipParts.join("") + extra;
    }
  }).catch(() => {});

  drawHistoryChart(detailHistoryPoints);
}

function openDetail(id) {
  selectedId = String(id);
  const item = getDisplayList().find((x) => x.id === selectedId);
  if (!item) return;
  detailHistoryPoints = Array.isArray(item.recentHeartbeats) ? item.recentHeartbeats.slice() : [];
  renderDetail(item);
  if (item.host) {
    document.getElementById("matrix-title").textContent = `Port-Matrix: ${item.host}`;
    document.getElementById("matrix-grid").innerHTML = `<span class="mon-meta">Prüfe Ports …</span>`;
    window.hub.events.emit("server-watcher.portMatrix", {
      host: item.host,
      port: item.port || 0,
      isMinecraft: isMcItem(item),
      monitorId: item.id,
    }).catch(() => {});
  }
  window.hub.events.emit("server-watcher.getHistory", {
    monitorId: item.id,
    period: detailPeriod,
  }).catch(() => {});
}

function filterPointsByPeriod(points, period) {
  if (!Array.isArray(points) || !points.length) return [];
  if (period === "max") return points;
  const now = Date.now();
  const winMs = period === "1h" ? 3600e3 : period === "24h" ? 86400e3 : 7 * 86400e3;
  const sub = points.filter((p) => p.ts >= now - winMs);
  return sub.length >= 2 ? sub : points;
}

function drawHistoryChart(rawPoints) {
  const canvas = document.getElementById("history-canvas");
  const hint = document.getElementById("history-hint");
  if (!canvas) return;
  const points = filterPointsByPeriod(rawPoints, detailPeriod);
  const rect = canvas.parentElement.getBoundingClientRect();
  const w = Math.max(260, Math.floor(rect.width || 600));
  const h = Math.max(180, Math.floor(rect.height || 210));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  if (points.length < 2) {
    ctx.fillStyle = "#64748b";
    ctx.font = "12px ui-monospace, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText("Noch nicht genügend Verlaufspunkte", w / 2, h / 2);
    hint.textContent = points.length === 1 ? "1 Messpunkt vorhanden – Verlauf baut sich automatisch auf." : "";
    return;
  }

  const pings = points.map((p) => p.ping).filter((v) => typeof v === "number" && v >= 0 && v < 999);
  const players = points.map((p) => p.players).filter((v) => typeof v === "number" && v >= 0);
  const hasPlayers = players.length > 0;
  const pad = { l: 44, r: hasPlayers ? 44 : 16, t: 18, b: 26 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  const t0 = points[0].ts;
  const t1 = Math.max(t0 + 1, points[points.length - 1].ts);
  const maxPing = Math.max(50, ...(pings.length ? pings : [100])) * 1.15;
  const maxPlayers = Math.max(5, ...(players.length ? players : [10])) * 1.15;

  const xOf = (ts) => pad.l + ((ts - t0) / (t1 - t0)) * pw;
  const yPing = (v) => pad.t + ph - (Math.min(v, maxPing) / maxPing) * ph;
  const yPlayers = (v) => pad.t + ph - (Math.min(v, maxPlayers) / maxPlayers) * ph;

  // Raster
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) {
    const y = pad.t + (ph / 3) * i;
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + pw, y); ctx.stroke();
  }

  // Ping-Linie (emerald)
  if (pings.length) {
    ctx.strokeStyle = "#34d399";
    ctx.lineWidth = 2;
    ctx.beginPath();
    let started = false;
    for (const p of points) {
      if (typeof p.ping !== "number" || p.ping >= 999) { started = false; continue; }
      const x = xOf(p.ts), y = yPing(p.ping);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Spieler-Linie (cyan)
  if (hasPlayers) {
    ctx.strokeStyle = "#22d3ee";
    ctx.lineWidth = 2;
    ctx.beginPath();
    let started = false;
    for (const p of points) {
      if (typeof p.players !== "number") { started = false; continue; }
      const x = xOf(p.ts), y = yPlayers(p.players);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Achsen-Beschriftung
  ctx.fillStyle = "#94a3b8";
  ctx.font = "10px ui-monospace, Menlo, monospace";
  ctx.textAlign = "right";
  ctx.fillText(Math.round(maxPing) + "ms", pad.l - 6, pad.t + 8);
  ctx.fillText("0ms", pad.l - 6, pad.t + ph);
  if (hasPlayers) {
    ctx.textAlign = "left";
    ctx.fillStyle = "#67e8f9";
    ctx.fillText(Math.round(maxPlayers) + " Sp", pad.l + pw + 6, pad.t + 8);
  }
  ctx.textAlign = "left";
  ctx.fillStyle = "#64748b";
  ctx.fillText(new Date(t0).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }), pad.l, h - 8);
  ctx.textAlign = "right";
  ctx.fillText(new Date(t1).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }), pad.l + pw, h - 8);

  const avgPing = pings.length ? Math.round(pings.reduce((a, b) => a + b, 0) / pings.length) : null;
  hint.textContent = `${points.length} Punkte` + (avgPing != null ? ` · Ø Latenz: ${avgPing} ms` : "") + (hasPlayers ? ` · Peak: ${Math.max(...players)} Spieler` : "");

  canvas._swMeta = { points, pad, pw, t0, t1 };
}

function render() {
  const list = getDisplayList();
  renderKpis(list);
  if (selectedId) {
    const item = list.find((x) => x.id === selectedId);
    renderDetail(item || null);
  } else {
    renderLobby(list);
  }
}

// ── Events ──────────────────────────────────────────────────────────────────

document.getElementById("btn-toggle-config").addEventListener("click", () => {
  configManuallyToggled = true;
  document.getElementById("config-panel").classList.toggle("hidden");
});

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    config.mode = btn.dataset.mode;
    syncModeUi();
    render();
    try { await saveConfig(); } catch (_) {}
  });
});

document.getElementById("inp-type").addEventListener("change", (ev) => {
  const val = ev.target.value;
  const portEl = document.getElementById("inp-port");
  const targetEl = document.getElementById("inp-target");
  if (val === "tcp") {
    portEl.classList.remove("hidden");
    portEl.value = "";
    targetEl.placeholder = "nas.local oder example.com";
  } else if (val === "minecraft") {
    portEl.classList.remove("hidden");
    portEl.value = "25565";
    targetEl.placeholder = "mc.example.com";
  } else {
    portEl.classList.add("hidden");
    targetEl.placeholder = "https://api.example.com/health";
  }
});

document.getElementById("btn-add").addEventListener("click", async () => {
  const type = document.getElementById("inp-type").value;
  const name = document.getElementById("inp-name").value.trim();
  const target = document.getElementById("inp-target").value.trim();
  const port = Number(document.getElementById("inp-port").value) || (type === "minecraft" ? 25565 : 0);

  if (!name || !target) { setMsg("Bitte Name und Ziel angeben."); return; }
  if (type === "http" && !/^https?:\/\//i.test(target)) { setMsg("Bitte gültige http://- oder https://-URL eingeben."); return; }
  if ((type === "tcp" || type === "minecraft") && (port < 1 || port > 65535)) { setMsg("Bitte gültigen Port (1–65535) eingeben."); return; }

  config.monitors.push(
    type === "minecraft"
      ? { id: "mc_" + Date.now(), name, type: "minecraft", game: "minecraft", host: target, port }
      : type === "tcp"
        ? { id: "tcp_" + Date.now(), name, type: "tcp", host: target, port }
        : { id: "http_" + Date.now(), name, type: "http", url: target }
  );

  try {
    await saveConfig();
    document.getElementById("inp-name").value = "";
    document.getElementById("inp-target").value = "";
    if (type !== "minecraft") document.getElementById("inp-port").value = "";
    render();
    setMsg("Ziel gespeichert – Prüfung gestartet.");
  } catch (err) {
    setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
  }
});

document.getElementById("btn-save-kuma").addEventListener("click", async () => {
  const baseUrl = document.getElementById("inp-base-url").value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(baseUrl)) { setMsg("Bitte gültige Basis-URL eingeben."); return; }
  config.baseUrl = baseUrl;
  config.statusSlug = document.getElementById("inp-slug").value.trim() || "default";
  config.apiKey = document.getElementById("inp-api-key").value.trim();
  config.pollIntervalSec = Math.max(15, Number(document.getElementById("inp-poll").value) || 60);
  try {
    await saveConfig();
    setMsg("Uptime-Kuma-Quelle gespeichert – Prüfung gestartet.");
  } catch (err) {
    setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
  }
});

document.getElementById("btn-import").addEventListener("click", async () => {
  try {
    const raw = await window.hub.vault.read(LEGACY_CONFIG_PATH);
    const legacy = JSON.parse(raw);
    const url = String(legacy && legacy.base_url ? legacy.base_url : "").trim().replace(/\/+$/, "");
    const mons = Array.isArray(legacy && legacy.monitors) ? legacy.monitors : [];
    const removed = new Set(Array.isArray(legacy && legacy.removed) ? legacy.removed.map(String) : []);
    if (!url && mons.length === 0) {
      setMsg("Keine importierbaren Daten in settings/server_watcher.json gefunden.");
      return;
    }
    config.mode = "kuma-addon";
    config.baseUrl = url;
    config.monitors = mons
      .filter((m) => m && m.id != null && !removed.has(String(m.id)))
      .map((m) => ({
        id: String(m.id),
        name: String(m.name || m.hostname || "Monitor #" + m.id),
        hostname: m.hostname || null,
        port: m.port || null,
        type: m.type || "kuma-addon",
        game: m.game || null,
        enabled: m.enabled !== false,
      }));
    syncModeUi();
    await saveConfig();
    render();
    setMsg(`Legacy-Konfiguration importiert (${config.monitors.length} Monitore).`);
  } catch (_) {
    setMsg("Keine bestehende settings/server_watcher.json gefunden.");
  }
});

document.getElementById("btn-refresh").addEventListener("click", async () => {
  try {
    await window.hub.events.emit("server-watcher.refresh", {});
    setMsg("Prüfung läuft …");
  } catch (err) {
    setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
  }
});

document.getElementById("inp-search").addEventListener("input", (ev) => {
  searchQuery = ev.target.value || "";
  renderLobby(getDisplayList());
});

document.getElementById("filter-pills").addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-filter]");
  if (!btn) return;
  filterMode = btn.dataset.filter;
  document.querySelectorAll("#filter-pills .pill-btn").forEach((b) => b.classList.toggle("active", b === btn));
  renderLobby(getDisplayList());
});

document.getElementById("btn-back-lobby").addEventListener("click", () => {
  selectedId = null;
  document.getElementById("view-detail").classList.add("hidden");
  document.getElementById("view-lobby").style.display = "flex";
  renderLobby(getDisplayList());
});

document.getElementById("btn-detail-remove").addEventListener("click", async (ev) => {
  const id = ev.currentTarget.dataset.removeId;
  if (!id) return;
  config.monitors = config.monitors.filter((m) => String(m.id) !== String(id));
  statusItems.delete(String(id));
  selectedId = null;
  try {
    await saveConfig();
    document.getElementById("view-detail").classList.add("hidden");
    document.getElementById("view-lobby").style.display = "flex";
    render();
    setMsg("Ziel entfernt.");
  } catch (err) {
    setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
  }
});

document.getElementById("btn-copy-ip").addEventListener("click", async (ev) => {
  const ip = ev.currentTarget.dataset.ip || "";
  if (!ip) return;
  try {
    await navigator.clipboard.writeText(ip);
    const orig = ev.currentTarget.textContent;
    ev.currentTarget.textContent = "✓ Kopiert!";
    setTimeout(() => { ev.currentTarget.textContent = orig; }, 1400);
  } catch (_) {}
});

document.getElementById("btn-run-matrix").addEventListener("click", () => {
  const item = getDisplayList().find((x) => x.id === selectedId);
  if (!item || !item.host) return;
  document.getElementById("matrix-grid").innerHTML = `<span class="mon-meta">Prüfe Ports …</span>`;
  window.hub.events.emit("server-watcher.portMatrix", {
    host: item.host,
    port: item.port || 0,
    isMinecraft: isMcItem(item),
    monitorId: item.id,
  }).catch(() => {});
});

document.getElementById("period-btns").addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-period]");
  if (!btn || !selectedId) return;
  detailPeriod = btn.dataset.period;
  document.querySelectorAll("#period-btns .pill-btn").forEach((b) => b.classList.toggle("active", b === btn));
  window.hub.events.emit("server-watcher.getHistory", { monitorId: selectedId, period: detailPeriod }).catch(() => {});
  drawHistoryChart(detailHistoryPoints);
});

const historyCanvas = document.getElementById("history-canvas");
const chartTt = document.getElementById("chart-tt");
historyCanvas.addEventListener("mousemove", (ev) => {
  const meta = historyCanvas._swMeta;
  if (!meta || !meta.points.length) return;
  const rect = historyCanvas.getBoundingClientRect();
  const mx = ev.clientX - rect.left;
  const frac = Math.max(0, Math.min(1, (mx - meta.pad.l) / meta.pw));
  const targetTs = meta.t0 + frac * (meta.t1 - meta.t0);
  let best = meta.points[0];
  let bestDiff = Math.abs(best.ts - targetTs);
  for (const p of meta.points) {
    const d = Math.abs(p.ts - targetTs);
    if (d < bestDiff) { best = p; bestDiff = d; }
  }
  const timeStr = new Date(best.ts).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const parts = [timeStr];
  if (typeof best.ping === "number") parts.push(`${best.ping} ms`);
  if (typeof best.players === "number") parts.push(`${best.players} Spieler`);
  chartTt.textContent = parts.join(" · ");
  chartTt.classList.remove("hidden");
  chartTt.style.left = Math.min(rect.width - 170, Math.max(8, mx + 10)) + "px";
  chartTt.style.top = "10px";
});
historyCanvas.addEventListener("mouseleave", () => chartTt.classList.add("hidden"));
window.addEventListener("resize", () => { if (selectedId) drawHistoryChart(detailHistoryPoints); });

window.hub.events.on("server-watcher.status", (payload) => {
  if (!payload || !Array.isArray(payload.items)) return;
  statusItems = new Map(payload.items.map((i) => [String(i.id), i]));
  render();
  if (payload.error) setMsg("Hinweis: " + payload.error);
  else if (payload.updatedAt) setMsg(`Zuletzt geprüft: ${payload.updatedAt}`);
});

window.hub.events.on("server-watcher.portMatrixResult", (payload) => {
  if (!payload || !Array.isArray(payload.checks)) return;
  document.getElementById("matrix-title").textContent = `Port-Matrix: ${payload.host} (${payload.checkedAt || ""})`;
  document.getElementById("matrix-grid").innerHTML = payload.checks
    .map((c) => `<div class="matrix-item">
      <span><span class="dot ${c.open ? "up" : "down"}" style="margin-right:6px;"></span>${esc(c.label)}</span>
      <span class="mon-meta">${c.open ? (c.latencyMs != null ? Math.round(c.latencyMs) + " ms" : "offen") : "zu"}</span>
    </div>`)
    .join("");
});

window.hub.events.on("server-watcher.historyResult", (payload) => {
  if (!payload || String(payload.monitorId) !== String(selectedId)) return;
  if (Array.isArray(payload.points)) {
    detailHistoryPoints = payload.points;
    drawHistoryChart(detailHistoryPoints);
  }
});

Promise.all([loadPersistentMediaMeta(), loadConfig()]).then(() => {
  window.hub.events.emit("server-watcher.getStatus", {}).catch(() => {});
});
