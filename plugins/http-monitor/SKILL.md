# HTTP-Monitor Plugin (`http-monitor`)

Portables Referenz-Plugin zur Überwachung beliebiger HTTPS-Endpunkte auf Desktop und Android (ohne Python/Node-Backend, nutzt ausschließlich `hub.net.fetch`).

## Konfiguration
- Datei im Tresor: `plugins/http-monitor/targets.json`
- Format:
  ```json
  [
    { "id": "api", "name": "Eigene API", "url": "https://example.org/health" }
  ]
  ```
- Für lokale/LAN-Adressen (`localhost`, `127.0.0.1`, `192.168.*`, `.local`) muss dem Plugin zusätzlich die Berechtigung `net:local` (und ggf. `net:fetch:http://*`) erteilt werden.

## Events
- Eingehend: `http-monitor.refresh` – löst sofortige Neuprüfung aller Endpunkte aus.
- Ausgehend: `http-monitor.status` – `{ total, up, down, items }` nach jedem Prüfzyklus.
