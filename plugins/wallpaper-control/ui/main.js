// plugins/wallpaper-control/ui/main.js
const CONFIG_PATH = "plugins/wallpaper-control/config.json";
let state = { entries: [], modeMappings: {}, activeTarget: "", error: null };

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function saveConfig() {
  await window.hub.vault.write(
    CONFIG_PATH,
    JSON.stringify({ modeMappings: state.modeMappings, activeTarget: state.activeTarget }, null, 2)
  );
  await window.hub.events.emit("wallpaper-control.command", { cmd: "reload" });
}

function render() {
  const errEl = document.getElementById("err-box");
  if (state.error) {
    errEl.style.display = "block";
    errEl.textContent = state.error;
  } else {
    errEl.style.display = "none";
  }

  const grid = document.getElementById("wp-grid");
  if (!state.entries.length) {
    grid.innerHTML = `<p class="hint">Keine Wallpaper-Engine-Projekte gefunden. Klicke oben auf „Bibliothek scannen“.</p>`;
  } else {
    grid.innerHTML = state.entries
      .map((w) => {
        const isAct = w.id === state.activeTarget;
        return `<button type="button" class="wp-btn ${isAct ? "active" : ""}" data-wp-id="${esc(w.id)}">
          <span style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(w.title || w.id)}</span>
          <span style="font-size:11px;color:#9ca3af;">${esc(w.source || "lokal")} · ${esc(w.id)}</span>
        </button>`;
      })
      .join("");
    grid.querySelectorAll("[data-wp-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        window.hub.events.emit("wallpaper-control.command", { cmd: "apply", target: btn.dataset.wpId });
      });
    });
  }

  const mList = document.getElementById("mappings-list");
  const rows = Object.entries(state.modeMappings || {});
  if (!rows.length) {
    mList.innerHTML = `<p class="hint">Noch keine Modus-Zuordnungen angelegt.</p>`;
  } else {
    mList.innerHTML = rows
      .map(
        ([m, t]) => `<div class="map-row">
          <span style="font-size:12px;"><code>${esc(m)}</code> → ${esc(t)}</span>
          <button type="button" class="danger" data-rm-mode="${esc(m)}">Entfernen</button>
        </div>`
      )
      .join("");
    mList.querySelectorAll("[data-rm-mode]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        delete state.modeMappings[btn.dataset.rmMode];
        await saveConfig();
        render();
      });
    });
  }
}

document.getElementById("btn-scan").addEventListener("click", () => {
  window.hub.events.emit("wallpaper-control.command", { cmd: "scan" });
});
document.getElementById("btn-apply").addEventListener("click", () => {
  const target = document.getElementById("inp-path").value.trim();
  if (target) window.hub.events.emit("wallpaper-control.command", { cmd: "apply", target });
});
document.getElementById("btn-add-map").addEventListener("click", async () => {
  const modeId = document.getElementById("inp-mode").value.trim().toLowerCase();
  const target = document.getElementById("inp-target").value.trim();
  if (!modeId || !target) return;
  state.modeMappings[modeId] = target;
  document.getElementById("inp-mode").value = "";
  document.getElementById("inp-target").value = "";
  await saveConfig();
  render();
});

window.hub.events.on("wallpaper-control.status", (payload) => {
  if (!payload) return;
  state = {
    entries: Array.isArray(payload.entries) ? payload.entries : [],
    modeMappings: payload.modeMappings && typeof payload.modeMappings === "object" ? payload.modeMappings : state.modeMappings,
    activeTarget: String(payload.activeTarget || ""),
    error: payload.error || null,
  };
  render();
});

render();
window.hub.events.emit("wallpaper-control.getStatus", {}).catch(() => {});
