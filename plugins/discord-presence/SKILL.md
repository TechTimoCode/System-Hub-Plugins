---
name: discord-presence
description: Setzt Discord Rich Presence über die offene system:discord Capability auf Basis von Modus- und Projekt-Events.
---

# Discord Rich Presence Plugin

Nutzt ausschließlich die offene `system:discord`-Capability (Windows). Standardmäßig wird die eingebaute öffentliche System-Hub Application ID (`1528391739474444371`) verwendet; optional kann in `<vault>/plugins/discord-presence/config.json` per `clientId` eine eigene Discord-App überschrieben werden.

Unterstützt Aktivitätstyp (`type`: `0|2|3|5`), `status_display_type` (`0|1|2`), laufende Sitzungs-Timer (`start_timestamp`), dynamische Platzhalter (`{project}`, `{mode}`, `{icon}`), Small-/Large-Assets und bis zu 2 HTTPS-Buttons.

## Event-Topics
- `system.mode.changed` / `system.project.changed` (eingehend): aktualisiert den Discord-Status automatisch.
- `discord-presence.command`: `{ "cmd": "connect" | "disconnect" | "update" | "reload" }`.
