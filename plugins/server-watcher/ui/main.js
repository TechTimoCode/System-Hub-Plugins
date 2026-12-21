// plugins/server-watcher/ui/main.js
const CONFIG_PATH = "plugins/server-watcher/config.json";
const LEGACY_CONFIG_PATH = "settings/server_watcher.json";

let config = {
  mode: "direct",
  baseUrl: "",
  statusSlug: "default",
  apiKey: "",
  pollIntervalSec: 60,
  monitors: [],
};
let statusItems = new Map();

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setMsg(txt) {
  const el = document.getElementById("msg");
  if (el) el.textContent = txt || "";
}

function signalBarsHtml(latencyMs, status) {
  const isUp = status === "up";
  let active = 0;
  if (isUp) {
    if (latencyMs == null || latencyMs < 80) active = 5;
    else if (latencyMs < 150) active = 4;
    else if (latencyMs < 250) active = 3;
    else if (latencyMs < 400) active = 2;
    else active = 1;
  }
  const cls = active >= 4 ? "on-good" : active >= 2 ? "on-mid" : "on-bad";
  return `<span class="bars" aria-label="Signal">${[1, 2, 3, 4, 5]
    .map((i) => `<span class="bar ${i <= active ? cls : ""}" style="height:${20 + i * 16}%"></span>`)
    .join("")}</span>`;
}

function syncModeUi() {
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === config.mode);
  });
  const isDirect = config.mode === "direct";
  const isStatusPage = config.mode === "kuma-status-page";
  document.getElementById("section-direct").classList.toggle("hidden", !isDirect);
  document.getElementById("section-kuma").classList.toggle("hidden", isDirect);
  document.getElementById("wrap-slug").classList.toggle("hidden", !isStatusPage);

  document.getElementById("inp-base-url").value = config.baseUrl || "";
  document.getElementById("inp-slug").value = config.statusSlug || "default";
  document.getElementById("inp-api-key").value = config.apiKey || "";
  document.getElementById("inp-poll").value = String(config.pollIntervalSec || 60);
}

async function loadConfig() {
  try {
    const raw = await window.hub.vault.read(CONFIG_PATH);
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      config = {
        mode: ["direct", "kuma-status-page", "kuma-addon"].includes(parsed.mode)
          ? parsed.mode
          : "direct",
        baseUrl: String(parsed.baseUrl || ""),
        statusSlug: String(parsed.statusSlug || "default"),
        apiKey: String(parsed.apiKey || ""),
        pollIntervalSec: Math.max(15, Number(parsed.pollIntervalSec) || 60),
        monitors: Array.isArray(parsed.monitors) ? parsed.monitors : [],
      };
    }
  } catch (_) {}
  syncModeUi();
  render();
}

async function saveConfig() {
  await window.hub.vault.write(CONFIG_PATH, JSON.stringify(config, null, 2));
  await window.hub.events.emit("server-watcher.refresh", {});
}

function getDisplayList() {
  if (config.mode === "direct") {
    return config.monitors.map((m) => {
      const live = statusItems.get(String(m.id));
      return {
        id: String(m.id),
        name: String(m.name || m.url || m.host || m.id),
        host: m.host || (m.url ? String(m.url).replace(/^[a-z]+:\/\//i, "").split("/")[0].replace(/:\d+$/, "") : ""),
        port: m.port || null,
        subtitle: m.type === "tcp" ? `tcp://${m.host}:${m.port}` : String(m.url || ""),
        status: live ? live.status : "unknown",
        detail: live ? live.detail : "wartet",
        latencyMs: live ? live.latencyMs : null,
        removable: true,
      };
    });
  }
  return Array.from(statusItems.values()).map((live) => ({
    id: String(live.id),
    name: String(live.name || live.id),
    host: live.host || "",
    port: live.port || null,
    subtitle: live.host || live.type || "kuma",
    status: live.status || "unknown",
    detail: live.detail || "–",
    latencyMs: live.latencyMs,
    removable: false,
  }));
}

function render() {
  const grid = document.getElementById("status-grid");
  const list = getDisplayList();
  const up = list.filter((x) => x.status === "up").length;
  document.getElementById("summary").textContent = `${up}/${list.length} online`;

  if (list.length === 0) {
    grid.innerHTML = `<p class="sub">${
      config.mode === "direct"
        ? "Noch keine direkten HTTP-/TCP-Ziele eingetragen."
        : "Speichere eine Uptime-Kuma-URL oder importiere deine Legacy-Konfiguration."
    }</p>`;
    return;
  }

  grid.innerHTML = list
    .map((item) => {
      const pingText = typeof item.latencyMs === "number" ? `${Math.round(item.latencyMs)} ms` : "–";
      return `<div class="mon-card">
        <div class="mon-top">
          <div style="min-width:0;display:flex;align-items:center;">
            <span class="dot ${esc(item.status)}"></span>
            <span class="mon-name">${esc(item.name)}</span>
          </div>
          ${signalBarsHtml(item.latencyMs, item.status)}
        </div>
        <div class="mon-meta">${esc(item.subtitle)}</div>
        <div class="row" style="justify-content:space-between;">
          <span class="mon-meta">${esc(item.detail)} · ${esc(pingText)}</span>
          <div class="row">
            ${item.host ? `<button type="button" data-matrix-host="${esc(item.host)}" data-matrix-port="${esc(item.port || "")}" data-matrix-id="${esc(item.id)}">Ports</button>` : ""}
            ${item.removable ? `<button type="button" class="danger" data-remove="${esc(item.id)}">Entfernen</button>` : ""}
          </div>
        </div>
      </div>`;
    })
    .join("");

  grid.querySelectorAll("[data-remove]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.remove;
      config.monitors = config.monitors.filter((m) => String(m.id) !== id);
      statusItems.delete(id);
      try {
        await saveConfig();
        render();
        setMsg("Ziel entfernt.");
      } catch (err) {
        setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
      }
    });
  });

  grid.querySelectorAll("[data-matrix-host]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const host = btn.dataset.matrixHost;
      const port = Number(btn.dataset.matrixPort) || 0;
      setMsg(`Prüfe Port-Matrix für ${host} …`);
      try {
        await window.hub.events.emit("server-watcher.portMatrix", {
          host,
          port,
          monitorId: btn.dataset.matrixId,
        });
      } catch (err) {
        setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
      }
    });
  });
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    config.mode = btn.dataset.mode;
    syncModeUi();
    render();
    try {
      await saveConfig();
    } catch (_) {}
  });
});

document.getElementById("inp-type").addEventListener("change", (ev) => {
  const isTcp = ev.target.value === "tcp";
  document.getElementById("inp-port").classList.toggle("hidden", !isTcp);
  document.getElementById("inp-target").placeholder = isTcp
    ? "nas.local oder example.com"
    : "https://api.example.com/health";
});

document.getElementById("btn-add").addEventListener("click", async () => {
  const type = document.getElementById("inp-type").value;
  const name = document.getElementById("inp-name").value.trim();
  const target = document.getElementById("inp-target").value.trim();
  const port = Number(document.getElementById("inp-port").value) || 0;

  if (!name || !target) {
    setMsg("Bitte Name und Ziel angeben.");
    return;
  }
  if (type === "http" && !/^https?:\/\//i.test(target)) {
    setMsg("Bitte eine gültige http://- oder https://-URL eingeben.");
    return;
  }
  if (type === "tcp" && (port < 1 || port > 65535)) {
    setMsg("Bitte einen gültigen TCP-Port (1–65535) eingeben.");
    return;
  }

  config.monitors.push(
    type === "tcp"
      ? { id: "tcp_" + Date.now(), name, type: "tcp", host: target, port }
      : { id: "http_" + Date.now(), name, type: "http", url: target }
  );

  try {
    await saveConfig();
    document.getElementById("inp-name").value = "";
    document.getElementById("inp-target").value = "";
    document.getElementById("inp-port").value = "";
    render();
    setMsg("Ziel gespeichert – Prüfung gestartet.");
  } catch (err) {
    setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
  }
});

document.getElementById("btn-save-kuma").addEventListener("click", async () => {
  const baseUrl = document.getElementById("inp-base-url").value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(baseUrl)) {
    setMsg("Bitte eine gültige Basis-URL (http:// oder https://) eingeben.");
    return;
  }
  config.baseUrl = baseUrl;
  config.statusSlug = document.getElementById("inp-slug").value.trim() || "default";
  config.apiKey = document.getElementById("inp-api-key").value.trim();
  config.pollIntervalSec = Math.max(15, Number(document.getElementById("inp-poll").value) || 60);
  try {
    await saveConfig();
    setMsg("Uptime-Kuma-Quelle gespeichert – Prüfung gestartet.");
  } catch (err) {
    setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
  }
});

document.getElementById("btn-import").addEventListener("click", async () => {
  try {
    const raw = await window.hub.vault.read(LEGACY_CONFIG_PATH);
    const legacy = JSON.parse(raw);
    const url = String(legacy && legacy.base_url ? legacy.base_url : "").trim().replace(/\/+$/, "");
    const mons = Array.isArray(legacy && legacy.monitors) ? legacy.monitors : [];
    const removed = new Set(Array.isArray(legacy && legacy.removed) ? legacy.removed.map(String) : []);
    if (!url && mons.length === 0) {
      setMsg("Keine importierbaren Daten in settings/server_watcher.json gefunden.");
      return;
    }
    config.mode = "kuma-addon";
    config.baseUrl = url;
    config.monitors = mons
      .filter((m) => m && m.id != null && !removed.has(String(m.id)))
      .map((m) => ({
        id: String(m.id),
        name: String(m.name || m.hostname || "Monitor #" + m.id),
        hostname: m.hostname || null,
        port: m.port || null,
        type: m.type || "kuma-addon",
        enabled: m.enabled !== false,
      }));
    syncModeUi();
    await saveConfig();
    render();
    setMsg(`Legacy-Konfiguration importiert (${config.monitors.length} Monitore).`);
  } catch (_) {
    setMsg("Keine bestehende settings/server_watcher.json gefunden.");
  }
});

document.getElementById("btn-refresh").addEventListener("click", async () => {
  try {
    await window.hub.events.emit("server-watcher.refresh", {});
    setMsg("Prüfung läuft …");
  } catch (err) {
    setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
  }
});

document.getElementById("btn-close-matrix").addEventListener("click", () => {
  document.getElementById("matrix-card").classList.add("hidden");
});

window.hub.events.on("server-watcher.status", (payload) => {
  if (!payload || !Array.isArray(payload.items)) return;
  statusItems = new Map(payload.items.map((i) => [String(i.id), i]));
  render();
  if (payload.error) {
    setMsg("Hinweis: " + payload.error);
  } else if (payload.updatedAt) {
    setMsg(`Zuletzt geprüft: ${payload.updatedAt}`);
  }
});

window.hub.events.on("server-watcher.portMatrixResult", (payload) => {
  if (!payload || !Array.isArray(payload.checks)) return;
  const card = document.getElementById("matrix-card");
  const title = document.getElementById("matrix-title");
  const grid = document.getElementById("matrix-grid");
  title.textContent = `Port-Matrix: ${payload.host} (${payload.checkedAt || ""})`;
  grid.innerHTML = payload.checks
    .map(
      (c) => `<div class="matrix-item">
        <span><span class="dot ${c.open ? "up" : "down"}"></span>${esc(c.label)}</span>
        <span class="mon-meta">${c.open ? (c.latencyMs != null ? Math.round(c.latencyMs) + " ms" : "offen") : "zu"}</span>
      </div>`
    )
    .join("");
  card.classList.remove("hidden");
  setMsg(`Port-Matrix für ${payload.host} aktualisiert.`);
});

loadConfig().then(() => {
  window.hub.events.emit("server-watcher.getStatus", {}).catch(() => {});
});
