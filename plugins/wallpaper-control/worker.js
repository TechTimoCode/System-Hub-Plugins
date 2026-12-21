// plugins/wallpaper-control/worker.js
// Wallpaper-Steuerung über die offene `system:wallpaper` Host-Capability
// und das offene `system.mode.changed` Event-Topic.

const CONFIG_PATH = "plugins/wallpaper-control/config.json";

let _entries = [];
let _modeMappings = {};
let _activeTarget = "";
let _error = null;

async function loadConfig() {
  try {
    const raw = await self.hub.vault.read(CONFIG_PATH);
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      _modeMappings = parsed.modeMappings && typeof parsed.modeMappings === "object" ? parsed.modeMappings : {};
      _activeTarget = String(parsed.activeTarget || "");
    }
  } catch (_) {}
}

async function saveConfig() {
  try {
    await self.hub.vault.write(
      CONFIG_PATH,
      JSON.stringify({ modeMappings: _modeMappings, activeTarget: _activeTarget }, null, 2)
    );
  } catch (_) {}
}

async function publish() {
  const buttons = _entries.slice(0, 6).map((w) => ({
    id: String(w.id),
    label: String(w.title || w.id).slice(0, 20),
    variant: w.id === _activeTarget ? "primary" : "default",
  }));

  await self.hub.tile.setData({
    caption: _entries.length
      ? `${_entries.length} Wallpaper bereit`
      : (_error ? "Wallpaper nicht verfügbar" : "Noch keine Wallpaper gescannt"),
    buttons: buttons.length
      ? buttons
      : [{ id: "__scan__", label: "Bibliothek scannen", variant: "primary" }],
  });

  await self.hub.events.emit("wallpaper-control.status", {
    entries: _entries,
    modeMappings: _modeMappings,
    activeTarget: _activeTarget,
    error: _error,
  });
}

async function loadList() {
  await loadConfig();
  _error = null;
  try {
    const lib = await self.hub.system.wallpaper.list();
    _entries = Array.isArray(lib && lib.entries) ? lib.entries : [];
  } catch (err) {
    _entries = [];
    _error = err && err.message ? err.message : String(err);
  }
  await publish();
}

async function scan() {
  _error = null;
  try {
    const lib = await self.hub.system.wallpaper.scan();
    _entries = Array.isArray(lib && lib.entries) ? lib.entries : [];
    await self.hub.ui.notify("Wallpaper", `${_entries.length} Einträge gefunden`, "info");
  } catch (err) {
    _error = err && err.message ? err.message : String(err);
    await self.hub.ui.notify("Wallpaper Fehler", _error, "error");
  }
  await publish();
}

async function apply(target, silent = false) {
  const t = String(target || "").trim();
  if (!t) return;
  if (t === "__scan__") {
    await scan();
    return;
  }
  try {
    await self.hub.system.wallpaper.apply(t);
    _activeTarget = t;
    _error = null;
    await saveConfig();
    if (!silent) {
      await self.hub.ui.notify("Wallpaper", `Gesetzt: ${t}`, "info");
    }
  } catch (err) {
    _error = err && err.message ? err.message : String(err);
    if (!silent) {
      await self.hub.ui.notify("Wallpaper Fehler", _error, "error");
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
    await apply(String(mapped).trim(), true);
  }
});

self.hub.events.on("wallpaper-control.command", async function (payload) {
  const cmd = String((payload && payload.cmd) || "");
  if (cmd === "scan") await scan();
  else if (cmd === "apply") await apply(payload && payload.target);
  else if (cmd === "reload") await loadList();
});

self.hub.events.on("plugin.wallpaper-control.tileAction", function (act) {
  if (act && act.itemId) apply(act.itemId);
});

self.hub.events.on("wallpaper-control.getStatus", function () {
  publish();
});

loadList();
