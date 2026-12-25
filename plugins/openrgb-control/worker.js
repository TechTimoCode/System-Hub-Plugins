// plugins/openrgb-control/worker.js
// Desktop-Hardware-Plugin auf Basis der offenen `system:openrgb` Host-Capability
// und des offenen `system.mode.changed` Event-Topics.

const STATE_PATH = "plugins/openrgb-control/state.json";
const CONFIG_PATH = "plugins/openrgb-control/config.json";

let _connected = false;
let _profiles = [];
let _activeProfile = "";
let _modeMappings = {};
let _error = null;

async function loadState() {
  try {
    const raw = await self.hub.vault.read(STATE_PATH);
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.activeProfile === "string") {
      _activeProfile = parsed.activeProfile;
    }
  } catch (_) {}
}

async function loadConfig() {
  try {
    const raw = await self.hub.vault.read(CONFIG_PATH);
    const parsed = JSON.parse(raw);
    if (parsed && parsed.modeMappings && typeof parsed.modeMappings === "object") {
      _modeMappings = parsed.modeMappings;
    } else {
      _modeMappings = {};
    }
  } catch (_) {
    _modeMappings = {};
  }
}

async function saveState() {
  try {
    await self.hub.vault.write(
      STATE_PATH,
      JSON.stringify(
        { activeProfile: _activeProfile, updatedAt: new Date().toISOString() },
        null,
        2
      )
    );
  } catch (_) {}
}

async function publish() {
  const buttons = _profiles.slice(0, 6).map((name) => ({
    id: name,
    label: name,
    variant: name === _activeProfile ? "primary" : "default",
  }));

  await self.hub.tile.setData({
    caption: _connected
      ? (_activeProfile ? `Aktiv: ${_activeProfile}` : `${_profiles.length} Profile bereit`)
      : "OpenRGB nicht erreichbar (Port 6742)",
    buttons: _connected
      ? buttons
      : [{ id: "__refresh__", label: "Erneut verbinden", variant: "primary" }],
  });

  await self.hub.ui.setStatusBadge({
    text: _connected ? (_activeProfile ? `RGB: ${_activeProfile}` : "RGB: Bereit") : "RGB: Offline",
    icon: "lightbulb",
    status: _connected ? "ok" : "warn",
    tooltip: _error || (_activeProfile ? `Aktives Profil: ${_activeProfile}` : "OpenRGB Steuerung"),
    popover: {
      template: "action-bar",
      badge: "OpenRGB",
      caption: _connected
        ? (_activeProfile ? `Aktiv: ${_activeProfile}` : `${_profiles.length} Profile bereit`)
        : (_error || "OpenRGB Server (Port 6742) nicht erreichbar"),
      buttons: _connected
        ? buttons
        : [{ id: "__refresh__", label: "Erneut verbinden", variant: "primary" }],
    },
  });

  await self.hub.events.emit("openrgb-control.status", {
    connected: _connected,
    profiles: _profiles,
    activeProfile: _activeProfile,
    modeMappings: _modeMappings,
    error: _error,
  });
}

async function refresh() {
  await loadState();
  await loadConfig();
  _error = null;
  try {
    const conn = await self.hub.system.openrgb.connect();
    _connected = !!(conn && conn.connected);
    if (_connected) {
      const list = await self.hub.system.openrgb.listProfiles();
      _profiles = Array.isArray(list && list.profiles) ? list.profiles : [];
    } else {
      _profiles = [];
      _error = "OpenRGB SDK-Server läuft nicht auf 127.0.0.1:6742.";
    }
  } catch (err) {
    _connected = false;
    _profiles = [];
    _error = err && err.message ? err.message : String(err);
  }
  await publish();
}

async function loadProfile(name, silent = false) {
  const profileName = String(name || "").trim();
  if (!profileName) return;
  if (profileName === "__refresh__") {
    await refresh();
    return;
  }
  try {
    await self.hub.system.openrgb.setProfile(profileName);
    _activeProfile = profileName;
    _connected = true;
    _error = null;
    await saveState();
    if (!silent) {
      await self.hub.ui.notify("OpenRGB", `Profil „${profileName}“ geladen`, "info");
    }
  } catch (err) {
    _error = err && err.message ? err.message : String(err);
    if (!silent) {
      await self.hub.ui.notify("OpenRGB Fehler", _error, "error");
    }
  }
  await publish();
}

self.hub.events.on("system.mode.changed", async function (payload) {
  const modeId = String((payload && payload.modeId) || "").trim().toLowerCase();
  if (!modeId) return;
  await loadConfig();
  const mapped = _modeMappings[modeId];
  if (mapped && String(mapped).trim()) {
    await loadProfile(String(mapped).trim(), true);
  }
});

self.hub.events.on("openrgb-control.refresh", refresh);
self.hub.events.on("openrgb-control.getStatus", function () {
  publish();
});
self.hub.events.on("openrgb-control.loadProfile", function (payload) {
  loadProfile(payload && payload.name);
});
self.hub.events.on("plugin.openrgb-control.tileAction", function (act) {
  if (act && act.itemId) loadProfile(act.itemId);
});
self.hub.events.on("plugin.openrgb-control.statusAction", function (act) {
  if (act && act.actionId) loadProfile(act.actionId);
});
self.hub.events.on("plugin.openrgb-control.settingsChanged", function (cfg) {
  if (cfg && cfg.modeMappings && typeof cfg.modeMappings === "object") {
    _modeMappings = cfg.modeMappings;
  }
});

refresh();
