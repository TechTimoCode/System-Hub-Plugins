---
name: openrgb-control
description: Steuert gespeicherte OpenRGB-Lichtprofile auf Desktop-Systemen und reagiert automatisch auf system.mode.changed.
---

# OpenRGB Steuerung Plugin

Desktop-Hardware-Plugin für den lokalen OpenRGB SDK-Server (`127.0.0.1:6742`).

## Dateien im Tresor
- `<vault>/plugins/openrgb-control/config.json`: Modus-Zuordnungen `{ "modeMappings": { "coding": "Cyan Pulse" } }`.
- `<vault>/plugins/openrgb-control/state.json`: zuletzt geladenes Profil (`activeProfile`).

## Event-Topics
- `system.mode.changed` (eingehend): lädt automatisch das zugeordnete Lichtprofil.
- `openrgb-control.refresh`: fragt Verbindung und gespeicherte Profile neu ab.
- `openrgb-control.loadProfile`: lädt `{ "name": "<Profilname>" }`.
- `openrgb-control.status`: veröffentlicht `{ connected, profiles, activeProfile, modeMappings, error }`.
