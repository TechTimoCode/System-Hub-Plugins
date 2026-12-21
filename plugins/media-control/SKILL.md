---
name: media-control
description: System-Mediensteuerung für Desktop-Statusleiste, Dashboard-Kachel und schwebendes HUD-Overlay.
---

# Mediensteuerung Plugin

Steuert laufende Medienwiedergabe ausschließlich über die offenen Capabilities `system:media` und `system:hud` (Windows GSMTC).

## Slots
- `dashboard_tile` (`action-bar`): Zurück, Play/Pause, Weiter, HUD öffnen.
- `status_bar`: kompakter Tracktitel mit direkt klickbaren Player-Buttons.
- `hud_overlay` (`id: "player"`): eigenes schwebendes Desktop-Overlay (`ui/hud.html`).

## Event-Topics
- `system.media.changed` (eingehend): Live-Updates vom Host.
- `media-control.action`: `{ "action": "play_pause" | "next" | "previous" | "toggle_hud" | "close_hud" }`.
