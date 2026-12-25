// plugins/media-control/worker.js
// Desktop-Plugin v1.1.0 für System-Mediensteuerung auf offenen Host-Capabilities
// (`system:media`, `system:hud`, `hub.settings`, Rich-Statusbar-Popover & S/M/L-HUD).

let _state = { active: false, title: "", artist: "", album: "", status: "stopped", thumbnail: null };
let _cfg = { showStatusBar: true, showEqualizer: true };
let _lastTrackKey = "";
let _thumbRetryTimer = null;

function trackKey(st) {
  if (!st || !st.active) return "";
  return `${st.title || ""}:::${st.artist || ""}:::${st.album || ""}`;
}

async function loadSettings() {
  try {
    const saved = await self.hub.settings.get();
    if (saved && typeof saved === "object") {
      _cfg = {
        showStatusBar: saved.showStatusBar !== false,
        showEqualizer: saved.showEqualizer !== false,
      };
    }
  } catch (_) {}
}

function scheduleThumbRetry(targetKey, attemptIndex = 0) {
  const delays = [350, 800, 1500, 3000];
  if (attemptIndex >= delays.length) return;
  if (_thumbRetryTimer) clearTimeout(_thumbRetryTimer);
  _thumbRetryTimer = setTimeout(async function () {
    _thumbRetryTimer = null;
    if (trackKey(_state) !== targetKey || (_state.thumbnail && String(_state.thumbnail).trim())) return;
    try {
      const next = await self.hub.system.media.getState();
      if (next && next.active && trackKey(next) === targetKey) {
        if (next.thumbnail && String(next.thumbnail).trim()) {
          _state = next;
          await publish();
        } else {
          scheduleThumbRetry(targetKey, attemptIndex + 1);
        }
      }
    } catch (_) {}
  }, delays[attemptIndex]);
}

async function publish() {
  const active = !!_state.active;
  const playing = _state.status === "playing";
  const title = active ? String(_state.title || "Unbekannter Titel") : "";
  const artist = active ? String(_state.artist || "") : "";
  const album = active ? String(_state.album || "") : "";
  const thumb = active && typeof _state.thumbnail === "string" ? _state.thumbnail.trim() : "";
  const label = active ? [title, artist].filter(Boolean).join(" – ") : "Keine Wiedergabe";

  const buttons = [
    { id: "previous", icon: "prev", title: "Vorheriger Titel" },
    { id: "play_pause", icon: playing ? "pause" : "play", title: playing ? "Pause" : "Abspielen", primary: true },
    { id: "next", icon: "next", title: "Nächster Titel" },
  ];

  await self.hub.tile.setData({
    caption: active ? label : "Keine aktive Medienwiedergabe",
    buttons: [
      { id: "previous", label: "Zurück", variant: "default" },
      { id: "play_pause", label: playing ? "Pause" : "Play", variant: "primary" },
      { id: "next", label: "Weiter", variant: "default" },
      { id: "open_hud", label: "HUD öffnen", variant: "default" },
    ],
  });

  if (active && _cfg.showStatusBar) {
    await self.hub.ui.setStatusBadge({
      text: title || "Musik",
      subtext: artist,
      icon: "music",
      thumbnail: thumb,
      status: playing ? "ok" : "warn",
      tooltip: label,
      marquee: true,
      actions: [
        { id: "previous", icon: "prev", title: "Vorheriger Titel" },
        { id: "play_pause", icon: playing ? "pause" : "play", title: playing ? "Pause" : "Abspielen", variant: "primary" },
        { id: "next", icon: "next", title: "Nächster Titel" },
      ],
      popover: {
        template: "media-card",
        badge: playing ? "System-Audio" : "Pausiert",
        title: title || "Unbekannter Titel",
        subtitle: artist,
        album,
        thumbnail: thumb,
        playing,
        equalizer: _cfg.showEqualizer,
        hudSlotId: "player",
        buttons,
      },
    });
  } else {
    await self.hub.ui.setStatusBadge({ text: "", status: "info", actions: [], popover: null });
  }

  try {
    await self.hub.system.hud.setData("player", {
      active,
      title,
      subtitle: artist,
      album,
      thumbnail: thumb,
      playing,
      equalizer: _cfg.showEqualizer,
      emptyText: "Keine aktive Musik",
      buttons,
    });
  } catch (_) {}

  await self.hub.events.emit("media-control.state", _state);
}

function ingestState(next) {
  _state = next && typeof next === "object" ? next : { active: false };
  const key = trackKey(_state);
  if (key !== _lastTrackKey) {
    _lastTrackKey = key;
    if (_thumbRetryTimer) {
      clearTimeout(_thumbRetryTimer);
      _thumbRetryTimer = null;
    }
    if (key && !(_state.thumbnail && String(_state.thumbnail).trim())) {
      scheduleThumbRetry(key, 0);
    }
  }
  return publish();
}

async function refresh() {
  try {
    const st = await self.hub.system.media.getState();
    await ingestState(st);
  } catch (_) {
    await ingestState({ active: false });
  }
}

async function runAction(actionId) {
  const act = String(actionId || "").trim().toLowerCase();
  if (act === "toggle_hud" || act === "open_hud") {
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
  if (["play", "pause", "play_pause", "playpause", "next", "previous", "prev", "stop"].includes(act)) {
    try {
      await self.hub.system.media.control(act);
    } catch (_) {}
  }
}

self.hub.events.on("system.media.changed", function (payload) {
  ingestState(payload);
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
self.hub.events.on("plugin.media-control.hudAction", function (act) {
  if (act && act.actionId) runAction(act.actionId);
});
self.hub.events.on("plugin.media-control.settingsAction", function (act) {
  if (act && act.actionId) runAction(act.actionId);
});
self.hub.events.on("plugin.media-control.settingsChanged", function (cfg) {
  if (cfg && typeof cfg === "object") {
    _cfg = {
      showStatusBar: cfg.showStatusBar !== false,
      showEqualizer: cfg.showEqualizer !== false,
    };
    publish();
  }
});

loadSettings().then(refresh);
