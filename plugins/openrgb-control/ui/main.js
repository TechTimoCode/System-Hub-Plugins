// plugins/openrgb-control/ui/main.js
const CONFIG_PATH = "plugins/openrgb-control/config.json";

let state = {
  connected: false,
  profiles: [],
  activeProfile: "",
  modeMappings: {},
  error: null,
};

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
    JSON.stringify({ modeMappings: state.modeMappings }, null, 2)
  );
  await window.hub.events.emit("openrgb-control.refresh", {});
}

function renderMappings() {
  const wrap = document.getElementById("mappings-list");
  if (!wrap) return;
  const entries = Object.entries(state.modeMappings || {});
  if (!entries.length) {
    wrap.innerHTML = `<p class="hint">Noch keine Modus-Zuordnungen hinterlegt.</p>`;
    return;
  }
  wrap.innerHTML = entries
    .map(
      ([modeId, profile]) => `<div class="map-row">
        <span style="font-size:13px;"><code>${esc(modeId)}</code> → <strong>${esc(profile)}</strong></span>
        <button type="button" class="danger" data-rm-mode="${esc(modeId)}">Entfernen</button>
      </div>`
    )
    .join("");
  wrap.querySelectorAll("[data-rm-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      delete state.modeMappings[btn.dataset.rmMode];
      try {
        await saveConfig();
        renderMappings();
      } catch (err) {
        state.error = err && err.message ? err.message : String(err);
        render();
      }
    });
  });
}

function render() {
  const dot = document.getElementById("status-dot");
  const text = document.getElementById("status-text");
  const activeEl = document.getElementById("active-label");
  const errBox = document.getElementById("error-box");
  const grid = document.getElementById("profiles-grid");

  dot.classList.toggle("ok", !!state.connected);
  text.textContent = state.connected
    ? `Verbunden (${state.profiles.length} Profil(e))`
    : "Nicht verbunden (OpenRGB Port 6742)";
  activeEl.textContent = state.activeProfile ? `Aktiv: ${state.activeProfile}` : "";

  if (state.error) {
    errBox.style.display = "block";
    errBox.textContent = state.error;
  } else {
    errBox.style.display = "none";
  }

  if (!state.profiles.length) {
    grid.innerHTML = `<p class="hint">${
      state.connected
        ? "In OpenRGB wurden noch keine Profile gespeichert."
        : "Starte den OpenRGB SDK-Server und aktualisiere anschließend."
    }</p>`;
  } else {
    grid.innerHTML = state.profiles
      .map((name) => {
        const isAct = name === state.activeProfile;
        return `<button type="button" class="profile-btn ${isAct ? "active" : ""}" data-profile="${esc(name)}">
          <span style="font-size:13px;font-weight:600;">${esc(name)}</span>
          <span style="font-size:11px;color:#9ca3af;">${isAct ? "Aktiv" : "Klicken zum Laden"}</span>
        </button>`;
      })
      .join("");

    grid.querySelectorAll("[data-profile]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await window.hub.events.emit("openrgb-control.loadProfile", { name: btn.dataset.profile });
        } catch (err) {
          state.error = err && err.message ? err.message : String(err);
          render();
        }
      });
    });
  }
  renderMappings();
}

document.getElementById("btn-refresh").addEventListener("click", async () => {
  try {
    await window.hub.events.emit("openrgb-control.refresh", {});
  } catch (err) {
    state.error = err && err.message ? err.message : String(err);
    render();
  }
});

document.getElementById("btn-add-map").addEventListener("click", async () => {
  const modeId = document.getElementById("inp-mode").value.trim().toLowerCase();
  const profile = document.getElementById("inp-profile").value.trim();
  if (!modeId || !profile) return;
  state.modeMappings[modeId] = profile;
  document.getElementById("inp-mode").value = "";
  document.getElementById("inp-profile").value = "";
  try {
    await saveConfig();
    renderMappings();
  } catch (err) {
    state.error = err && err.message ? err.message : String(err);
    render();
  }
});

window.hub.events.on("openrgb-control.status", (payload) => {
  if (!payload) return;
  state = {
    connected: !!payload.connected,
    profiles: Array.isArray(payload.profiles) ? payload.profiles : [],
    activeProfile: String(payload.activeProfile || ""),
    modeMappings: payload.modeMappings && typeof payload.modeMappings === "object"
      ? payload.modeMappings
      : state.modeMappings,
    error: payload.error || null,
  };
  render();
});

window.hub.vault
  .read(CONFIG_PATH)
  .then((raw) => {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.modeMappings && typeof parsed.modeMappings === "object") {
      state.modeMappings = parsed.modeMappings;
    }
  })
  .catch(() => {})
  .finally(() => {
    render();
    window.hub.events.emit("openrgb-control.getStatus", {}).catch(() => {});
  });
