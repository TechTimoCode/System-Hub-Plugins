// plugins/http-monitor/ui/main.js
const TARGETS_PATH = "plugins/http-monitor/targets.json";
let targets = [];
let latestStatus = new Map();

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setMsg(txt) {
  document.getElementById("msg").textContent = txt || "";
}

async function loadTargets() {
  try {
    const raw = await window.hub.vault.read(TARGETS_PATH);
    const parsed = JSON.parse(raw);
    targets = Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    targets = [];
  }
  render();
}

async function saveTargets() {
  await window.hub.vault.write(TARGETS_PATH, JSON.stringify(targets, null, 2));
  await window.hub.events.emit("http-monitor.refresh", {});
}

function render() {
  const list = document.getElementById("list");
  if (targets.length === 0) {
    list.innerHTML = '<p class="sub">Noch keine Endpunkte eingetragen.</p>';
    return;
  }
  list.innerHTML = targets
    .map((t) => {
      const st = latestStatus.get(t.id);
      const cls = st ? st.status : "";
      const meta = st ? (st.detail + (st.latencyMs != null ? " · " + st.latencyMs + " ms" : "")) : "wartet";
      return `<div class="row">
        <div style="min-width:0;overflow:hidden;">
          <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            <span class="dot ${esc(cls)}"></span>${esc(t.name)}
          </div>
          <div class="meta" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(t.url)}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
          <span class="meta">${esc(meta)}</span>
          <button class="danger" data-remove="${esc(t.id)}">Entfernen</button>
        </div>
      </div>`;
    })
    .join("");

  list.querySelectorAll("[data-remove]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.remove;
      targets = targets.filter((x) => x.id !== id);
      try {
        await saveTargets();
        render();
        setMsg("Endpunkt entfernt.");
      } catch (err) {
        setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
      }
    });
  });
}

document.getElementById("btn-add").addEventListener("click", async () => {
  const name = document.getElementById("inp-name").value.trim();
  const url = document.getElementById("inp-url").value.trim();
  if (!name || !/^https:\/\//i.test(url)) {
    setMsg("Bitte einen Namen und eine gültige https://-URL angeben.");
    return;
  }
  targets.push({ id: "t_" + Date.now(), name, url });
  try {
    await saveTargets();
    document.getElementById("inp-name").value = "";
    document.getElementById("inp-url").value = "";
    render();
    setMsg("Endpunkt gespeichert und Prüfung gestartet.");
  } catch (err) {
    setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
  }
});

document.getElementById("btn-refresh").addEventListener("click", async () => {
  try {
    await window.hub.events.emit("http-monitor.refresh", {});
    setMsg("Prüfung ausgelöst …");
  } catch (err) {
    setMsg("Fehler: " + (err && err.message ? err.message : String(err)));
  }
});

window.hub.events.on("http-monitor.status", (payload) => {
  if (payload && Array.isArray(payload.items)) {
    latestStatus = new Map(payload.items.map((i) => [i.id, i]));
    render();
    setMsg("Zuletzt geprüft: " + (payload.updatedAt || "gerade eben"));
  }
});

loadTargets();
