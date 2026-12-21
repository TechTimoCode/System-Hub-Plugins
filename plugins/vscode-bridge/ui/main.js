// plugins/vscode-bridge/ui/main.js
let state = {
  status: { running: false, port: null, workspace_path: null },
  ext: { installed: false, correct: false, message: "" },
  links: [],
  error: null,
};

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function render() {
  const errEl = document.getElementById("err-box");
  if (state.error) {
    errEl.style.display = "block";
    errEl.textContent = state.error;
  } else {
    errEl.style.display = "none";
  }

  const running = !!(state.status && state.status.running);
  document.getElementById("br-dot").classList.toggle("ok", running);
  document.getElementById("br-text").textContent = running ? "Bridge läuft" : "Bridge gestoppt";
  document.getElementById("btn-toggle").textContent = running ? "Bridge stoppen" : "Bridge starten";
  document.getElementById("br-port").textContent = state.status && state.status.port ? String(state.status.port) : "–";
  document.getElementById("br-ws").textContent = (state.status && state.status.workspace_path) || "–";
  document.getElementById("ext-text").textContent = (state.ext && state.ext.message) || "Extension nicht installiert";

  const list = document.getElementById("links-list");
  if (!state.links.length) {
    list.innerHTML = `<p class="hint">Noch keine Projekte verknüpft.</p>`;
  } else {
    list.innerHTML = state.links
      .map(
        (l) => `<div class="link-row">
          <div style="min-width:0;flex:1;">
            <div style="font-size:13px;font-weight:600;">${esc(l.project_name || l.project_id)}</div>
            <div class="hint" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all;">${esc(l.remote_url)}</div>
          </div>
          <div class="row">
            <button type="button" data-open="${esc(l.project_id)}" class="primary">Öffnen</button>
            <button type="button" data-rm="${esc(l.remote_url)}" class="danger">Entfernen</button>
          </div>
        </div>`
      )
      .join("");
    list.querySelectorAll("[data-open]").forEach((b) => {
      b.addEventListener("click", () => {
        window.hub.events.emit("vscode-bridge.command", { cmd: "openProject", projectId: b.dataset.open });
      });
    });
    list.querySelectorAll("[data-rm]").forEach((b) => {
      b.addEventListener("click", () => {
        window.hub.events.emit("vscode-bridge.command", { cmd: "removeLink", remoteUrl: b.dataset.rm });
      });
    });
  }
}

document.getElementById("btn-toggle").addEventListener("click", () => {
  window.hub.events.emit("vscode-bridge.command", {
    cmd: "setEnabled",
    enabled: !(state.status && state.status.running),
  });
});
document.getElementById("btn-rotate").addEventListener("click", () => {
  window.hub.events.emit("vscode-bridge.command", { cmd: "rotateToken" });
});
document.getElementById("btn-install-ext").addEventListener("click", () => {
  window.hub.events.emit("vscode-bridge.command", { cmd: "installExtension" });
});
document.getElementById("btn-refresh").addEventListener("click", () => {
  window.hub.events.emit("vscode-bridge.command", { cmd: "refresh" });
});
document.getElementById("btn-link").addEventListener("click", () => {
  const remoteUrl = document.getElementById("inp-remote").value.trim();
  const projectId = document.getElementById("inp-pid").value.trim();
  const projectName = document.getElementById("inp-pname").value.trim();
  if (!remoteUrl || !projectId) return;
  window.hub.events.emit("vscode-bridge.command", {
    cmd: "linkProject",
    remoteUrl,
    projectId,
    projectName,
  });
  document.getElementById("inp-remote").value = "";
  document.getElementById("inp-pid").value = "";
  document.getElementById("inp-pname").value = "";
});

window.hub.events.on("vscode-bridge.status", (payload) => {
  if (!payload) return;
  state = {
    status: payload.status || state.status,
    ext: payload.ext || state.ext,
    links: Array.isArray(payload.links) ? payload.links : [],
    error: payload.error || null,
  };
  render();
});

render();
window.hub.events.emit("vscode-bridge.getStatus", {}).catch(() => {});
