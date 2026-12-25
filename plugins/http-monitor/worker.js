// plugins/http-monitor/worker.js
// Portabler Hintergrund-Worker für HTTP(S)-Checks (Desktop & Android).

const TARGETS_PATH = "plugins/http-monitor/targets.json";
const CHECK_INTERVAL_MS = 60000;

async function loadTargets() {
  try {
    const raw = await self.hub.vault.read(TARGETS_PATH);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

async function checkAll() {
  const targets = await loadTargets();
  if (targets.length === 0) {
    await self.hub.tile.setData({
      items: [],
      emptyText: "Noch keine Endpunkte konfiguriert."
    });
    await self.hub.ui.setStatusBadge("HTTP: 0 Ziele", "info");
    return;
  }

  const results = [];
  let up = 0;
  let down = 0;

  for (const t of targets) {
    if (!t || !t.url) continue;
    try {
      const resp = await self.hub.net.fetch(String(t.url), { method: "GET" });
      const ok = !!resp.ok;
      if (ok) up++; else down++;
      results.push({
        id: String(t.id || t.url),
        name: String(t.name || t.url),
        status: ok ? "up" : "down",
        detail: String(resp.status || "?"),
        latencyMs: resp.elapsed_ms
      });
    } catch (err) {
      down++;
      results.push({
        id: String(t.id || t.url),
        name: String(t.name || t.url),
        status: "down",
        detail: "Fehler"
      });
    }
  }

  const updatedAt = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  await self.hub.tile.setData({ items: results, updatedAt: updatedAt });
  await self.hub.ui.setStatusBadge({
    text: "HTTP " + up + "/" + results.length,
    icon: "activity",
    status: down > 0 ? "error" : "ok",
    tooltip: "HTTP-Monitor: " + up + " von " + results.length + " erreichbar",
    actions: [{ id: "refresh", icon: "refresh", title: "Jetzt prüfen" }],
    popover: {
      template: "status-list",
      badge: "HTTP-Monitor",
      items: results,
      updatedAt: updatedAt
    }
  });
  await self.hub.events.emit("http-monitor.status", {
    total: results.length,
    up: up,
    down: down,
    items: results,
    updatedAt: updatedAt
  });
}

self.hub.events.on("http-monitor.refresh", function () {
  checkAll();
});
self.hub.events.on("plugin.http-monitor.statusAction", function (act) {
  if (act && act.actionId === "refresh") checkAll();
});
self.hub.events.on("plugin.http-monitor.settingsAction", function (act) {
  if (act && act.actionId === "refresh") checkAll();
});

checkAll();
setInterval(checkAll, CHECK_INTERVAL_MS);
