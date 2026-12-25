// plugins/vscode-bridge/worker.js
// Offenes VS-Code-Workspace-Bridge-Plugin auf Basis von `system:vscode` & `system.vscode.changed`.

let _status = { running: false, port: null, workspace_path: null, connected_clients: 0 };
let _ext = { installed: false, correct: false, message: "" };
let _links = [];
let _error = null;

async function publish() {
  const buttons = _links.slice(0, 6).map((l) => ({
    id: "open:" + String(l.project_id || ""),
    label: String(l.project_name || l.project_id || "Projekt").slice(0, 22),
    variant: "default",
  }));

  await self.hub.tile.setData({
    caption: _status.running
      ? `Bridge aktiv${_status.port ? " · Port " + _status.port : ""}`
      : "Bridge pausiert",
    buttons: buttons.length
      ? buttons
      : [{ id: "toggle", label: _status.running ? "Deaktivieren" : "Bridge starten", variant: "primary" }],
  });

  await self.hub.ui.setStatusBadge({
    text: _status.running ? "VS Code: Aktiv" : "",
    icon: "code",
    status: _status.running ? "ok" : "info",
    tooltip: _status.running ? `Bridge aktiv${_status.port ? " · Port " + _status.port : ""}` : "VS Code Bridge pausiert",
    popover: _status.running
      ? {
          template: "action-bar",
          badge: "VS Code Bridge",
          caption: _status.workspace_path ? String(_status.workspace_path) : `Port ${_status.port || "–"}`,
          buttons: buttons.length
            ? buttons
            : [{ id: "toggle", label: "Deaktivieren", variant: "default" }],
        }
      : null,
  });

  await self.hub.events.emit("vscode-bridge.status", {
    status: _status,
    ext: _ext,
    links: _links,
    error: _error,
  });
}

async function refresh() {
  _error = null;
  try {
    const st = await self.hub.system.vscode.status();
    if (st && typeof st === "object") _status = st;
  } catch (err) {
    _error = err && err.message ? err.message : String(err);
  }
  try {
    const ext = await self.hub.system.vscode.checkExtension();
    if (ext && typeof ext === "object") _ext = ext;
  } catch (_) {}
  try {
    const lr = await self.hub.system.vscode.listLinks();
    _links = Array.isArray(lr && lr.links) ? lr.links : [];
  } catch (_) {
    _links = [];
  }
  await publish();
}

async function handleAction(cmd, payload = {}) {
  try {
    if (cmd === "refresh") {
      await refresh();
      return;
    }
    if (cmd === "setEnabled") {
      await self.hub.system.vscode.setEnabled(!!payload.enabled);
    } else if (cmd === "rotateToken") {
      await self.hub.system.vscode.rotateToken();
      await self.hub.ui.notify("VS Code Bridge", "Token erneuert", "info");
    } else if (cmd === "installExtension") {
      const res = await self.hub.system.vscode.installExtension();
      await self.hub.ui.notify("VS Code Extension", (res && res.message) || "Registriert", "info");
    } else if (cmd === "openProject" && payload.projectId) {
      await self.hub.system.vscode.openProject(String(payload.projectId));
    } else if (cmd === "linkProject") {
      await self.hub.system.vscode.linkProject({
        remote_url: String(payload.remoteUrl || ""),
        project_id: String(payload.projectId || ""),
        project_name: String(payload.projectName || ""),
        workspace_path: payload.workspacePath ? String(payload.workspacePath) : undefined,
      });
    } else if (cmd === "removeLink" && payload.remoteUrl) {
      const next = _links.filter((l) => String(l.remote_url) !== String(payload.remoteUrl));
      await self.hub.system.vscode.saveLinks(next);
    }
    _error = null;
  } catch (err) {
    _error = err && err.message ? err.message : String(err);
    await self.hub.ui.notify("VS Code Fehler", _error, "error");
  }
  await refresh();
}

self.hub.events.on("system.vscode.changed", function () {
  refresh();
});

self.hub.events.on("vscode-bridge.command", function (payload) {
  if (payload && payload.cmd) handleAction(payload.cmd, payload);
});

self.hub.events.on("plugin.vscode-bridge.tileAction", function (act) {
  if (!act || !act.itemId) return;
  if (act.itemId === "toggle") {
    handleAction("setEnabled", { enabled: !_status.running });
  } else if (act.itemId.startsWith("open:")) {
    handleAction("openProject", { projectId: act.itemId.slice(5) });
  }
});
self.hub.events.on("plugin.vscode-bridge.statusAction", function (act) {
  if (!act || !act.actionId) return;
  if (act.actionId === "toggle") {
    handleAction("setEnabled", { enabled: !_status.running });
  } else if (act.actionId.startsWith("open:")) {
    handleAction("openProject", { projectId: act.actionId.slice(5) });
  }
});

self.hub.events.on("vscode-bridge.getStatus", function () {
  publish();
});

refresh();
