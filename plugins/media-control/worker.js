// plugins/media-control/worker.js
// Desktop-Plugin für die System-Mediensteuerung auf Basis offener Capabilities
// (`system:media`, `system:hud`, `system.media.changed`, interaktive Statusleiste).

let _state = { active: false, title: "", artist: "", album: "", status: "stopped", thumbnail: null };

function clip(str, max) {
  const s = String(str || "").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

async function publish() {
  const active = !!_state.active;
  const playing = _state.status === "playing";
  const label = active
    ? [_state.title || "Titel", _state.artist || ""].filter(Boolean).join(" – ")
    : "Keine Wiedergabe";

  await self.hub.tile.setData({
    caption: active ? label : "Keine aktive Medienwiedergabe",
    buttons: [
      { id: "previous", label: "Zurück", variant: "default" },
      { id: "play_pause", label: playing ? "Pause" : "Play", variant: "primary" },
      { id: "next", label: "Weiter", variant: "default" },
      { id: "toggle_hud", label: "HUD öffnen", variant: "default" },
    ],
  });

  if (active) {
    await self.hub.ui.setStatusBadge({
      text: clip(_state.title || "Musik", 22),
      status: playing ? "ok" : "warn",
      tooltip: label,
      actions: [
        { id: "previous", label: "◀", title: "Vorheriger Titel" },
        { id: "play_pause", label: playing ? "❚❚" : "▶", title: playing ? "Pause" : "Abspielen" },
        { id: "next", label: "▶▶", title: "Nächster Titel" },
      ],
    });
  } else {
    await self.hub.ui.setStatusBadge({ text: "", status: "info", actions: [] });
  }

  await self.hub.events.emit("media-control.state", _state);
}

async function refresh() {
  try {
    const st = await self.hub.system.media.getState();
    _state = st && typeof st === "object" ? st : { active: false };
  } catch (_) {
    _state = { active: false };
  }
  await publish();
}

async function runAction(actionId) {
  const act = String(actionId || "").trim().toLowerCase();
  if (act === "toggle_hud") {
    try {
      await self.hub.system.hud.open("player");
    } catch (_) {}
    return;
  }
  if (act === "close_hud") {
    try {
      await self.hub.system.hud.close("player");
    } catch (_) {}
    return;
  }
  if (["play", "pause", "play_pause", "next", "previous", "stop"].includes(act)) {
    try {
      await self.hub.system.media.control(act);
    } catch (_) {}
  }
}

self.hub.events.on("system.media.changed", function (payload) {
  _state = payload && typeof payload === "object" ? payload : { active: false };
  publish();
});
self.hub.events.on("media-control.refresh", refresh);
self.hub.events.on("media-control.action", function (payload) {
  runAction(payload && payload.action);
});
self.hub.events.on("plugin.media-control.tileAction", function (act) {
  if (act && act.itemId) runAction(act.itemId);
});
self.hub.events.on("plugin.media-control.statusAction", function (act) {
  if (act && act.actionId) runAction(act.actionId);
});

refresh();
