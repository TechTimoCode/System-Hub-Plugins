---
name: vscode-bridge
description: Verwaltet die lokale VS-Code-Workspace-Bridge, Git-Remote-Verknüpfungen, Editor-Kontext und Diff-Vorschläge über system:vscode.
---

# VS Code Bridge Plugin

Nutzt ausschließlich die offene `system:vscode`-Capability (Desktop) und `system.vscode.changed`.

## API-Zugriffe (`hub.system.vscode.*`)
- `status()`, `setEnabled(bool)`, `rotateToken()`
- `checkExtension()`, `installExtension()` (Windows Junction)
- `listLinks()`, `linkProject({ remote_url, project_id, project_name, workspace_path })`, `saveLinks(links)`
- `openProject(projectId)`
- `contextSnapshot()`, `readFile(relPath)`, `proposeChanges(proposal)`, `commitResult(id, message, error)`

## Event-Topics
- `system.vscode.changed` (eingehend): Bridge-/Editor-Updates.
- `vscode-bridge.command`: Steuerung über die Plugin-UI oder andere Plugins.
