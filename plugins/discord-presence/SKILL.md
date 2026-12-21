---
name: discord-presence
description: Setzt Discord Rich Presence über die offene system:discord Capability auf Basis von Modus- und Projekt-Events.
---

# Discord Rich Presence Plugin

Nutzt ausschließlich die offene `system:discord`-Capability (Windows) mit eigener Client-ID aus `<vault>/plugins/discord-presence/config.json`.

## Event-Topics
- `system.mode.changed` / `system.project.changed` (eingehend): aktualisiert den Discord-Status automatisch.
- `discord-presence.command`: `{ "cmd": "connect" | "disconnect" | "update" | "reload" }`.
