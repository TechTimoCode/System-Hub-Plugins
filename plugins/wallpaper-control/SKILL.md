---
name: wallpaper-control
description: Verwaltet Wallpaper-Engine-Projekte und statische Hintergrundbilder über system:wallpaper.
---

# Wallpaper Steuerung Plugin

Nutzt `system:wallpaper` (Windows) sowie `system.mode.changed` für automatische Moduswechsel.

## Dateien im Tresor
- `<vault>/plugins/wallpaper-control/config.json`: `{ "modeMappings": { "focus": "aurora" }, "activeTarget": "" }`.

## Event-Topics
- `system.mode.changed` (eingehend): setzt das zugeordnete Wallpaper.
- `wallpaper-control.command`: `{ "cmd": "scan" | "apply" | "reload", "target"?: "..." }`.
