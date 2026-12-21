---
name: server-watcher
description: Portables Server- und Dienst-Monitoring (HTTP/HTTPS, TCP-Ports, Uptime Kuma Status-Page & Addon-API) auf Desktop & Android.
---

# Server-Watcher Plugin

Dieses Plugin überwacht Dienste und Server ohne separates Backend über `hub.net.fetch` und `hub.system.net.pingPort`.

## Konfigurationsdatei
`<vault>/plugins/server-watcher/config.json`

```json
{
  "mode": "direct",
  "baseUrl": "",
  "statusSlug": "default",
  "apiKey": "",
  "pollIntervalSec": 60,
  "monitors": [
    { "id": "http_1", "name": "Homepage", "type": "http", "url": "https://example.com" },
    { "id": "tcp_1", "name": "NAS SSH", "type": "tcp", "host": "nas.local", "port": 22 }
  ]
}
```

### Unterstützte Modi
- `direct`: Prüft HTTP(S)-Endpunkte und TCP-Ports direkt.
- `kuma-status-page`: Liest eine öffentliche oder geschützte Uptime-Kuma-Status-Page (`/api/status-page/<slug>`).
- `kuma-addon`: Kompatibel zur bestehenden Addon-API (`/api/test-kuma-db` & `/api/custom-history`). Bestehende Daten aus `settings/server_watcher.json` lassen sich per 1-Klick importieren.

## Event-Topics
- `server-watcher.refresh`: Löst sofort einen neuen Prüfdurchlauf aus.
- `server-watcher.status`: Veröffentlicht `{ mode, total, up, down, items, updatedAt, error }`.
- `server-watcher.portMatrix`: Startet Port-Checks (Dienst-Port, 80, 443, 22) für `{ host, port }`.
- `server-watcher.portMatrixResult`: Liefert die geprüfte Port-Liste zurück.
