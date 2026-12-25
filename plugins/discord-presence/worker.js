// plugins/discord-presence/worker.js
// Discord Rich Presence vollständig über die offene `system:discord` Capability
// und offene Events (`system.mode.changed`, `system.project.changed`).

const CONFIG_PATH = "plugins/discord-presence/config.json";
const DEFAULT_CLIENT_ID = "1528391739474444371";

let _cfg = {
  clientId: "",
  autoConnect: false,
  showProject: true,
  largeImage: "system-hub-logo",
  largeText: "System-Hub",
  defaultDetails: "Arbeitet im Fokus",
  modeDetails: {},
};

function effectiveClientId() {
  return String(_cfg.clientId || "").trim() || DEFAULT_CLIENT_ID;
}
let _connected = false;
let _lastError = null;
let _currentMode = { modeId: "puttering", label: "Puttering", icon: "" };
let _currentProject = "";

async function loadConfig() {
  try {
    const raw = await self.hub.vault.read(CONFIG_PATH);
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      _cfg = {
        clientId: String(parsed.clientId || "").trim(),
        autoConnect: !!parsed.autoConnect,
        showProject: parsed.showProject !== false,
        largeImage: String(parsed.largeImage || "system-hub-logo").trim(),
        largeText: String(parsed.largeText || "System-Hub").trim(),
        defaultDetails: String(parsed.defaultDetails || "Arbeitet im Fokus").trim(),
        modeDetails: parsed.modeDetails && typeof parsed.modeDetails === "object" ? parsed.modeDetails : {},
      };
    }
  } catch (_) {}
}

async function publish() {
  await self.hub.tile.setData({
    caption: _connected ? "Discord verbunden" : "Discord getrennt",
    buttons: _connected
      ? [
          { id: "update", label: "Status aktualisieren", variant: "primary" },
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
  });
}

async function updatePresence() {
  if (!_connected) return;
  const prefix = _cfg.showProject && _currentProject ? _currentProject : "System-Hub";
  const modeLabel = _currentMode.label || _currentMode.modeId || "Aktiv";
  const stateText = `${prefix} • ${_currentMode.icon ? _currentMode.icon + " " : ""}${modeLabel}`;
  const modeKey = String(_currentMode.modeId || "").toLowerCase();
  const detailsText = String(_cfg.modeDetails[modeKey] || _cfg.defaultDetails || "System-Hub");
  try {
    await self.hub.system.discord.update({
      state: stateText,
      details: detailsText,
      large_image: _cfg.largeImage,
      large_text: _cfg.largeText,
    });
    _lastError = null;
  } catch (err) {
    _connected = false;
    _lastError = err && err.message ? err.message : String(err);
  }
  await publish();
}

async function connect() {
  await loadConfig();
  const clientId = effectiveClientId();
  try {
    const st = await self.hub.system.discord.connect(clientId);
    _connected = !!(st && st.connected);
    _lastError = (st && st.last_error) || null;
    if (_connected) {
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
  try {
    await self.hub.system.discord.disconnect();
  } catch (_) {}
  _connected = false;
  _lastError = null;
  await publish();
}

self.hub.events.on("system.mode.changed", function (payload) {
  if (!payload || !payload.modeId) return;
  _currentMode = {
    modeId: String(payload.modeId),
    label: String(payload.label || payload.modeId),
    icon: String(payload.icon || ""),
  };
  if (_connected) updatePresence();
});

self.hub.events.on("system.project.changed", function (payload) {
  _currentProject = String((payload && payload.projectName) || "");
  if (_connected && _cfg.showProject) updatePresence();
});

self.hub.events.on("discord-presence.command", async function (payload) {
  const cmd = String((payload && payload.cmd) || "");
  if (cmd === "connect") await connect();
  else if (cmd === "disconnect") await disconnect();
  else if (cmd === "update") await updatePresence();
  else if (cmd === "reload") {
    await loadConfig();
    if (_connected) await updatePresence();
    else await publish();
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
  } catch (_) {}
  if (_cfg.autoConnect && !_connected) {
    await connect();
  } else {
    await publish();
  }
});
