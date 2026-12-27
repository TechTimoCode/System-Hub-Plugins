---
name: discord-presence
description: Setzt Discord Rich Presence über die offene system:discord Capability auf Basis von Modus- und Projekt-Events.
---

# Discord Rich Presence Plugin

Nutzt ausschließlich die offene `system:discord`-Capability (Windows). Standardmäßig wird die eingebaute öffentliche System-Hub Application ID (`1528391739474444371`) verwendet; optional kann in `<vault>/plugins/discord-presence/config.json` per `clientId` eine eigene Discord-App überschrieben werden.

Unterstützt Aktivitätstyp (`type`: `0|2|3|5`), `status_display_type` (`0|1|2`), laufende Sitzungs-Timer (`start_timestamp`), dynamische Platzhalter (`{project}`, `{mode}`, `{icon}`), Small-/Large-Assets und bis zu 2 HTTPS-Buttons.

## Parallel zu Spielen (Coexistence) & Rate-Limit-Schutz
- Die 1-Klick-Presets im UI nutzen für **„Neben Spielen“** `type: 3` (*Schaut*) bzw. für **„Fokus-Status“** `type: 2` (*Hört*) statt `type: 0` (*Spielt*), sodass die System-Hub-Aktivität im Discord-Profil sauber neben erkannten Spielen erscheint (Hinweis: In der kompakten Mitgliederliste priorisiert Discord Spiele; dort hilft ggf. *Discord → Einstellungen → Registrierte Spiele*).
- Automatische Updates durch `system.mode.changed` und `system.project.changed` werden per Coalescing auf mindestens `3000 ms` Abstand gedrosselt (`schedulePresenceUpdate`), um Discords IPC-Rate-Limits zu schonen.
- Das Backend liest `SET_ACTIVITY`-Antworten direkt von der Named Pipe, wiederholt fehlgeschlagene Calls automatisch einmal mit frischer Verbindung und fällt bei älteren Discord-Clients automatisch ohne `status_display_type`/`type` zurück.

## Event-Topics
- `system.mode.changed` / `system.project.changed` (eingehend): aktualisiert den Discord-Status automatisch.
- `discord-presence.command`: `{ "cmd": "connect" | "disconnect" | "update" | "reload" }`.
