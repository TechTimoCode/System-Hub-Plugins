// plugins/discord-presence/worker.js
// Discord Rich Presence vollständig über die offene `system:discord` Capability
// und offene Events (`system.mode.changed`, `system.project.changed`).

const CONFIG_PATH = "plugins/discord-presence/config.json";
const DEFAULT_CLIENT_ID = "1528391739474444371";
const ALLOWED_TYPES = new Set([0, 2, 3, 5]);
const ALLOWED_DISPLAY_TYPES = new Set([0, 1, 2]);
const MIN_AUTO_PUSH_MS = 3000;

let _cfg = {
  clientId: "",
  autoConnect: false,
  showProject: true,
  showTimestamp: true,
  resetTimerOnMode: false,
  activityType: 0,
  statusDisplayType: 0,
  largeImage: "system-hub-logo",
  largeText: "System-Hub",
  smallImage: "",
  smallText: "",
  defaultDetails: "Arbeitet im Fokus",
  stateTemplate: "{project} • {mode}",
  buttons: [],
  modeDetails: {},
};

let _connected = false;
let _lastError = null;
let _connectedAtSec = 0;
let _currentMode = { modeId: "puttering", label: "Fokus", icon: "" };
let _currentProject = "";
let _lastPushMs = 0;
let _pendingPushTimer = null;

function effectiveClientId() {
  return String(_cfg.clientId || "").trim() || DEFAULT_CLIENT_ID;
}

function cleanText(val, fallback) {
  const s = String(val ?? "").trim();
  if (!s || s === "-" || s === "–") return fallback;
  return s;
}

function sanitizeButtons(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const label = String(item.label || "").trim().slice(0, 32);
    const url = String(item.url || "").trim().slice(0, 512);
    if (!label || !url) continue;
    if (!/^https?:\/\//i.test(url)) continue;
    out.push({ label, url });
    if (out.length >= 2) break;
  }
  return out;
}

function normalizeConfig(parsed) {
  const rawType = Number(parsed.activityType);
  const rawDisplay = Number(parsed.statusDisplayType);
  return {
    clientId: String(parsed.clientId || "").trim(),
    autoConnect: !!parsed.autoConnect,
    showProject: parsed.showProject !== false,
    showTimestamp: parsed.showTimestamp !== false,
    resetTimerOnMode: !!parsed.resetTimerOnMode,
    activityType: ALLOWED_TYPES.has(rawType) ? rawType : 0,
    statusDisplayType: ALLOWED_DISPLAY_TYPES.has(rawDisplay) ? rawDisplay : 0,
    largeImage: cleanText(parsed.largeImage, "system-hub-logo"),
    largeText: cleanText(parsed.largeText, "System-Hub"),
    smallImage: String(parsed.smallImage || "").trim(),
    smallText: String(parsed.smallText || "").trim(),
    defaultDetails: cleanText(parsed.defaultDetails, "Arbeitet im Fokus"),
    stateTemplate: cleanText(parsed.stateTemplate, "{project} • {mode}"),
    buttons: sanitizeButtons(parsed.buttons),
    modeDetails: parsed.modeDetails && typeof parsed.modeDetails === "object" ? parsed.modeDetails : {},
  };
}

async function loadConfig() {
  try {
    const raw = await self.hub.vault.read(CONFIG_PATH);
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      _cfg = normalizeConfig(parsed);
    }
  } catch (_) {}
}

function renderTemplate(tpl) {
  const project = _cfg.showProject && _currentProject ? _currentProject : "System-Hub";
  const modeLabel = _currentMode.label || _currentMode.modeId || "Aktiv";
  const icon = _currentMode.icon ? `${_currentMode.icon} ` : "";
  const out = String(tpl || "")
    .replace(/\{project\}/g, project)
    .replace(/\{mode\}/g, modeLabel)
    .replace(/\{icon\}/g, _currentMode.icon || "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s•·|-]+|[\s•·|-]+$/g, "")
    .trim();
  if (out) return out;
  return `${project} • ${icon}${modeLabel}`;
}

function buildPresence() {
  const modeKey = String(_currentMode.modeId || "").toLowerCase();
  const detailsTpl = cleanText(_cfg.modeDetails[modeKey], _cfg.defaultDetails);
  const details = renderTemplate(detailsTpl).slice(0, 128);
  const state = renderTemplate(_cfg.stateTemplate).slice(0, 128);

  const payload = {
    type: _cfg.activityType,
    status_display_type: _cfg.statusDisplayType,
    details: details.length >= 2 ? details : "Arbeitet im Fokus",
    state: state.length >= 2 ? state : "System-Hub",
    large_image: _cfg.largeImage,
    large_text: _cfg.largeText,
  };
  if (_cfg.smallImage) {
    payload.small_image = _cfg.smallImage;
    if (_cfg.smallText) payload.small_text = _cfg.smallText;
  }
  if (_cfg.showTimestamp) {
    if (!_connectedAtSec) _connectedAtSec = Math.floor(Date.now() / 1000);
    payload.start_timestamp = _connectedAtSec;
  }
  if (_cfg.buttons.length > 0) {
    payload.buttons = _cfg.buttons;
  }
  return payload;
}

async function publish() {
  await self.hub.tile.setData({
    caption: _connected ? "Discord verbunden" : "Discord getrennt",
    buttons: _connected
      ? [
          { id: "update", label: "Aktualisieren", variant: "primary" },
          { id: "disconnect", label: "Trennen", variant: "default" },
        ]
      : [{ id: "connect", label: "Verbinden", variant: "primary" }],
  });

  await self.hub.ui.setStatusBadge({
    text: _connected ? "Discord: Aktiv" : "",
    icon: "radio",
    status: _connected ? "ok" : "info",
    tooltip: _connected ? "Discord Rich Presence aktiv" : "Discord getrennt",
    popover: _connected
      ? {
          template: "action-bar",
          badge: "Discord",
          caption: _lastError || "Rich Presence verbunden",
          buttons: [
            { id: "update", label: "Aktualisieren", variant: "primary" },
            { id: "disconnect", label: "Trennen", variant: "default" },
          ],
        }
      : null,
  });

  await self.hub.events.emit("discord-presence.status", {
    connected: _connected,
    lastError: _lastError,
    config: _cfg,
    currentMode: _currentMode,
    currentProject: _currentProject,
    connectedAtSec: _connectedAtSec,
  });
}

async function updatePresence() {
  if (!_connected) return;
  _lastPushMs = Date.now();
  try {
    await self.hub.system.discord.update(buildPresence());
    _lastError = null;
  } catch (err) {
    _connected = false;
    _lastError = err && err.message ? err.message : String(err);
  }
  await publish();
}

function schedulePresenceUpdate({ immediate = false } = {}) {
  if (_pendingPushTimer) {
    clearTimeout(_pendingPushTimer);
    _pendingPushTimer = null;
  }
  if (!_connected) return;
  if (immediate) {
    void updatePresence();
    return;
  }
  const elapsed = Date.now() - _lastPushMs;
  const waitMs = Math.max(0, MIN_AUTO_PUSH_MS - elapsed);
  if (waitMs <= 0) {
    void updatePresence();
  } else {
    _pendingPushTimer = setTimeout(() => {
      _pendingPushTimer = null;
      if (_connected) void updatePresence();
    }, waitMs);
  }
}

async function connect() {
  await loadConfig();
  const clientId = effectiveClientId();
  try {
    const st = await self.hub.system.discord.connect(clientId);
    _connected = !!(st && st.connected);
    _lastError = (st && st.last_error) || null;
    if (_connected) {
      if (!_connectedAtSec) _connectedAtSec = Math.floor(Date.now() / 1000);
      await updatePresence();
      await self.hub.ui.notify("Discord", "Rich Presence verbunden", "info");
    }
  } catch (err) {
    _connected = false;
    _lastError = err && err.message ? err.message : String(err);
    await self.hub.ui.notify("Discord Fehler", _lastError, "error");
  }
  await publish();
}

async function disconnect() {
  if (_pendingPushTimer) {
    clearTimeout(_pendingPushTimer);
    _pendingPushTimer = null;
  }
  try {
    await self.hub.system.discord.disconnect();
  } catch (_) {}
  _connected = false;
  _lastError = null;
  _connectedAtSec = 0;
  await publish();
}

self.hub.events.on("system.mode.changed", function (payload) {
  if (!payload || !payload.modeId) return;
  const nextId = String(payload.modeId);
  const changed = nextId !== _currentMode.modeId;
  _currentMode = {
    modeId: nextId,
    label: String(payload.label || payload.modeId),
    icon: String(payload.icon || ""),
  };
  if (changed && _cfg.resetTimerOnMode && _connected) {
    _connectedAtSec = Math.floor(Date.now() / 1000);
  }
  if (_connected) {
    schedulePresenceUpdate({ immediate: false });
  }
  void publish();
});

self.hub.events.on("system.project.changed", function (payload) {
  _currentProject = String((payload && payload.projectName) || "");
  if (_connected && _cfg.showProject) {
    schedulePresenceUpdate({ immediate: false });
  }
  void publish();
});

self.hub.events.on("discord-presence.command", async function (payload) {
  const cmd = String((payload && payload.cmd) || "");
  if (cmd === "connect") await connect();
  else if (cmd === "disconnect") await disconnect();
  else if (cmd === "update") {
    if (_pendingPushTimer) {
      clearTimeout(_pendingPushTimer);
      _pendingPushTimer = null;
    }
    await updatePresence();
  } else if (cmd === "reload") {
    await loadConfig();
    if (_connected) {
      if (_pendingPushTimer) {
        clearTimeout(_pendingPushTimer);
        _pendingPushTimer = null;
      }
      await updatePresence();
    } else {
      await publish();
    }
  }
});

self.hub.events.on("plugin.discord-presence.tileAction", function (act) {
  if (!act) return;
  if (act.itemId === "connect") connect();
  else if (act.itemId === "disconnect") disconnect();
  else if (act.itemId === "update") updatePresence();
});
self.hub.events.on("plugin.discord-presence.statusAction", function (act) {
  if (!act) return;
  if (act.actionId === "connect") connect();
  else if (act.actionId === "disconnect") disconnect();
  else if (act.actionId === "update") updatePresence();
});
self.hub.events.on("plugin.discord-presence.settingsAction", function (act) {
  if (!act) return;
  if (act.actionId === "connect") connect();
  else if (act.actionId === "disconnect") disconnect();
  else if (act.actionId === "update") updatePresence();
});
self.hub.events.on("plugin.discord-presence.settingsChanged", async function () {
  await loadConfig();
  if (_connected) await updatePresence();
  else await publish();
});

self.hub.events.on("discord-presence.getStatus", function () {
  publish();
});

loadConfig().then(async () => {
  try {
    const st = await self.hub.system.discord.getState();
    _connected = !!(st && st.connected);
    _lastError = (st && st.last_error) || null;
    if (_connected && !_connectedAtSec) _connectedAtSec = Math.floor(Date.now() / 1000);
  } catch (_) {}
  if (_cfg.autoConnect && !_connected) {
    await connect();
  } else {
    await publish();
  }
});
