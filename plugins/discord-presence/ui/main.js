// plugins/discord-presence/ui/main.js
const CONFIG_PATH = "plugins/discord-presence/config.json";

let cfg = {
  clientId: "",
  autoConnect: false,
  showProject: true,
  largeImage: "system-hub-logo",
  largeText: "System-Hub",
  defaultDetails: "Arbeitet im Fokus",
  modeDetails: {},
};

function syncForm() {
  document.getElementById("inp-client-id").value = cfg.clientId || "";
  document.getElementById("inp-details").value = cfg.defaultDetails || "";
  document.getElementById("inp-large-img").value = cfg.largeImage || "system-hub-logo";
  document.getElementById("chk-autoconnect").checked = !!cfg.autoConnect;
  document.getElementById("chk-show-project").checked = cfg.showProject !== false;
}

function renderStatus(payload) {
  const dot = document.getElementById("st-dot");
  const text = document.getElementById("st-text");
  const errEl = document.getElementById("st-err");
  const connected = !!(payload && payload.connected);
  dot.classList.toggle("ok", connected);
  text.textContent = connected ? "Verbunden" : "Getrennt";
  if (payload && payload.lastError) {
    errEl.style.display = "block";
    errEl.textContent = payload.lastError;
  } else {
    errEl.style.display = "none";
  }
  if (payload && payload.config) {
    cfg = { ...cfg, ...payload.config };
    syncForm();
  }
}

async function saveConfig() {
  cfg.clientId = document.getElementById("inp-client-id").value.trim();
  cfg.defaultDetails = document.getElementById("inp-details").value.trim() || "Arbeitet im Fokus";
  cfg.largeImage = document.getElementById("inp-large-img").value.trim() || "system-hub-logo";
  cfg.autoConnect = document.getElementById("chk-autoconnect").checked;
  cfg.showProject = document.getElementById("chk-show-project").checked;
  await window.hub.vault.write(CONFIG_PATH, JSON.stringify(cfg, null, 2));
  await window.hub.events.emit("discord-presence.command", { cmd: "reload" });
}

document.getElementById("btn-save").addEventListener("click", () => {
  saveConfig().catch((err) => {
    const errEl = document.getElementById("st-err");
    errEl.style.display = "block";
    errEl.textContent = String(err && err.message ? err.message : err);
  });
});
document.getElementById("btn-connect").addEventListener("click", async () => {
  await saveConfig();
  await window.hub.events.emit("discord-presence.command", { cmd: "connect" });
});
document.getElementById("btn-disconnect").addEventListener("click", () => {
  window.hub.events.emit("discord-presence.command", { cmd: "disconnect" });
});
document.getElementById("btn-update").addEventListener("click", () => {
  window.hub.events.emit("discord-presence.command", { cmd: "update" });
});

window.hub.events.on("discord-presence.status", renderStatus);
window.hub.events.emit("discord-presence.getStatus", {}).catch(() => {});
