// plugins/discord-presence/ui/main.js
const CONFIG_PATH = "plugins/discord-presence/config.json";

const TYPE_VERBS = {
  0: "Spielt",
  2: "Hört",
  3: "Schaut",
  5: "Tritt an in",
};

const PRESETS = {
  standard: { activityType: 0, statusDisplayType: 0 },
  gaming: { activityType: 3, statusDisplayType: 1, showTimestamp: true },
  focus: { activityType: 2, statusDisplayType: 2, showTimestamp: true },
};

let cfg = {
  clientId: "",
  autoConnect: false,
  showProject: true,
  showTimestamp: true,
  resetTimerOnMode: false,
  activityType: 0,
  statusDisplayType: 0,
  largeImage: "system-hub-logo",
  largeText: "System-Hub",
  smallImage: "",
  smallText: "",
  defaultDetails: "Arbeitet im Fokus",
  stateTemplate: "{project} • {mode}",
  buttons: [],
  modeDetails: {},
};

let currentMode = { modeId: "focus", label: "Fokus", icon: "" };
let currentProject = "";
let connectedAtSec = Math.floor(Date.now() / 1000);
let lastFocusedInput = null;
let feedbackTimer = null;

function cleanText(val, fallback) {
  const s = String(val ?? "").trim();
  if (!s || s === "-" || s === "–") return fallback;
  return s;
}

function renderTemplate(tpl, draft) {
  const project = draft.showProject && currentProject ? currentProject : "System-Hub";
  const modeLabel = currentMode.label || currentMode.modeId || "Aktiv";
  const out = String(tpl || "")
    .replace(/\{project\}/g, project)
    .replace(/\{mode\}/g, modeLabel)
    .replace(/\{icon\}/g, currentMode.icon || "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s•·|-]+|[\s•·|-]+$/g, "")
    .trim();
  return out || `${project} • ${modeLabel}`;
}

function readDraftFromForm() {
  const activeTypeBtn = document.querySelector(".seg-btn.active");
  const buttons = [];
  const b1l = document.getElementById("inp-btn1-label").value.trim();
  const b1u = document.getElementById("inp-btn1-url").value.trim();
  if (b1l && b1u) buttons.push({ label: b1l, url: b1u });
  const b2l = document.getElementById("inp-btn2-label").value.trim();
  const b2u = document.getElementById("inp-btn2-url").value.trim();
  if (b2l && b2u) buttons.push({ label: b2l, url: b2u });

  return {
    ...cfg,
    clientId: document.getElementById("inp-client-id").value.trim(),
    activityType: Number(activeTypeBtn?.dataset.type ?? 0),
    statusDisplayType: Number(document.getElementById("sel-display-type").value || 0),
    defaultDetails: cleanText(document.getElementById("inp-details").value, "Arbeitet im Fokus"),
    stateTemplate: cleanText(document.getElementById("inp-state").value, "{project} • {mode}"),
    showTimestamp: document.getElementById("chk-timestamp").checked,
    resetTimerOnMode: document.getElementById("chk-reset-timer").checked,
    showProject: document.getElementById("chk-show-project").checked,
    autoConnect: document.getElementById("chk-autoconnect").checked,
    largeImage: cleanText(document.getElementById("inp-large-img").value, "system-hub-logo"),
    largeText: cleanText(document.getElementById("inp-large-text").value, "System-Hub"),
    smallImage: document.getElementById("inp-small-img").value.trim(),
    smallText: document.getElementById("inp-small-text").value.trim(),
    buttons,
  };
}

function setActiveTypeButton(typeVal) {
  const norm = [0, 2, 3, 5].includes(Number(typeVal)) ? Number(typeVal) : 0;
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.type) === norm);
  });
}

function syncPresetHighlight(draft) {
  document.querySelectorAll(".preset-card[data-preset]").forEach((card) => {
    const p = PRESETS[card.dataset.preset];
    if (!p) return;
    const matchType = Number(draft.activityType) === p.activityType;
    const matchDisplay = Number(draft.statusDisplayType) === p.statusDisplayType;
    const matchTimer = typeof p.showTimestamp === "boolean" ? draft.showTimestamp === p.showTimestamp : true;
    card.classList.toggle("active", matchType && matchDisplay && matchTimer);
  });
}

function applyPreset(name) {
  const p = PRESETS[name];
  if (!p) return;
  setActiveTypeButton(p.activityType);
  document.getElementById("sel-display-type").value = String(p.statusDisplayType);
  if (typeof p.showTimestamp === "boolean") {
    document.getElementById("chk-timestamp").checked = p.showTimestamp;
  }
  updatePreview();
  showFeedback("Profil übernommen – noch speichern");
}

function syncForm() {
  setActiveTypeButton(cfg.activityType);
  document.getElementById("sel-display-type").value = String(cfg.statusDisplayType ?? 0);
  document.getElementById("inp-details").value = cleanText(cfg.defaultDetails, "Arbeitet im Fokus");
  document.getElementById("inp-state").value = cleanText(cfg.stateTemplate, "{project} • {mode}");
  document.getElementById("chk-timestamp").checked = cfg.showTimestamp !== false;
  document.getElementById("chk-reset-timer").checked = !!cfg.resetTimerOnMode;
  document.getElementById("chk-show-project").checked = cfg.showProject !== false;
  document.getElementById("chk-autoconnect").checked = !!cfg.autoConnect;
  document.getElementById("inp-large-img").value = cleanText(cfg.largeImage, "system-hub-logo");
  document.getElementById("inp-large-text").value = cleanText(cfg.largeText, "System-Hub");
  document.getElementById("inp-small-img").value = cfg.smallImage || "";
  document.getElementById("inp-small-text").value = cfg.smallText || "";
  document.getElementById("inp-client-id").value = cfg.clientId || "";

  const btns = Array.isArray(cfg.buttons) ? cfg.buttons : [];
  document.getElementById("inp-btn1-label").value = btns[0]?.label || "";
  document.getElementById("inp-btn1-url").value = btns[0]?.url || "";
  document.getElementById("inp-btn2-label").value = btns[1]?.label || "";
  document.getElementById("inp-btn2-url").value = btns[1]?.url || "";

  updatePreview();
}

function formatElapsed(startSec) {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - (startSec || Math.floor(Date.now() / 1000)));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss} abgelaufen` : `${mm}:${ss} abgelaufen`;
}

function updatePreview() {
  const draft = readDraftFromForm();
  const verb = TYPE_VERBS[draft.activityType] || "Spielt";
  const details = renderTemplate(draft.defaultDetails, draft);
  const state = renderTemplate(draft.stateTemplate, draft);
  const appName = draft.largeText || "System-Hub";
  const simGame = !!document.getElementById("chk-sim-game")?.checked;

  syncPresetHighlight(draft);

  document.getElementById("pv-header").textContent = verb;
  document.getElementById("pv-app-name").textContent = appName;
  document.getElementById("pv-details").textContent = details;
  document.getElementById("pv-state").textContent = state;
  document.getElementById("pv-mode-chip").textContent = currentMode.label || "Aktiv";

  const timerEl = document.getElementById("pv-timer");
  if (draft.showTimestamp) {
    timerEl.style.display = "block";
    timerEl.textContent = formatElapsed(connectedAtSec);
  } else {
    timerEl.style.display = "none";
  }

  const smallBadge = document.getElementById("pv-small-badge");
  smallBadge.style.display = draft.smallImage ? "flex" : "none";
  smallBadge.title = draft.smallText || draft.smallImage || "";

  const btnsWrap = document.getElementById("pv-buttons");
  btnsWrap.textContent = "";
  for (const b of draft.buttons.slice(0, 2)) {
    const div = document.createElement("div");
    div.className = "dc-btn-preview";
    div.textContent = b.label;
    btnsWrap.appendChild(div);
  }

  const gameCard = document.getElementById("pv-game-card");
  if (gameCard) gameCard.classList.toggle("visible", simGame);

  const coexistNote = document.getElementById("pv-coexist-note");
  if (coexistNote) {
    coexistNote.classList.toggle("visible", simGame);
    if (simGame) {
      if (draft.activityType === 2 || draft.activityType === 3) {
        coexistNote.classList.remove("warn");
        coexistNote.textContent = "Eigener Aktivitäts-Slot – bleibt im Profil sauber neben laufenden Spielen sichtbar.";
      } else {
        coexistNote.classList.add("warn");
        coexistNote.textContent = "Gleicher Slot wie Spiele – nutze „Neben Spielen“ (Schaut/Hört), damit beide im Profil sauber parallel laufen.";
      }
    }
  }

  const memberEl = document.getElementById("pv-member-line");
  if (simGame) {
    memberEl.textContent = "Spielt ";
    const strongGame = document.createElement("strong");
    strongGame.textContent = "Minecraft";
    memberEl.appendChild(strongGame);
  } else {
    memberEl.textContent = `${verb} `;
    const strong = document.createElement("strong");
    if (draft.statusDisplayType === 1) strong.textContent = state;
    else if (draft.statusDisplayType === 2) strong.textContent = details;
    else strong.textContent = appName;
    memberEl.appendChild(strong);
  }
}

function showError(msg) {
  const errEl = document.getElementById("st-err");
  if (!msg) {
    errEl.style.display = "none";
    errEl.textContent = "";
    return;
  }
  errEl.style.display = "block";
  errEl.textContent = msg;
}

function showFeedback(text) {
  const el = document.getElementById("save-feedback");
  el.textContent = text;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => { el.textContent = ""; }, 2600);
}

function renderStatus(payload) {
  const dot = document.getElementById("st-dot");
  const text = document.getElementById("st-text");
  const sub = document.getElementById("st-sub");
  const connected = !!(payload && payload.connected);

  dot.classList.toggle("ok", connected);
  text.textContent = connected ? "Verbunden" : "Getrennt";
  sub.textContent = connected
    ? "Live mit Discord verbunden."
    : "Sofort startbereit – keine App-Einrichtung nötig.";

  const btnConnect = document.getElementById("btn-connect");
  const btnUpdate = document.getElementById("btn-update");
  const btnDisconnect = document.getElementById("btn-disconnect");
  if (btnConnect && btnUpdate && btnDisconnect) {
    btnConnect.classList.toggle("primary", !connected);
    btnUpdate.classList.toggle("primary", connected);
    btnConnect.style.display = connected ? "none" : "inline-flex";
    btnDisconnect.style.display = connected ? "inline-flex" : "none";
  }

  showError(payload && payload.lastError ? payload.lastError : "");
  if (payload && payload.currentMode) currentMode = payload.currentMode;
  if (payload && typeof payload.currentProject === "string") currentProject = payload.currentProject;
  if (payload && payload.connectedAtSec) connectedAtSec = payload.connectedAtSec;

  if (payload && payload.config) {
    cfg = { ...cfg, ...payload.config };
    syncForm();
  } else {
    updatePreview();
  }
}

function validateButtons(draft) {
  for (const b of draft.buttons) {
    if (!/^https?:\/\//i.test(b.url)) {
      throw new Error(`Button-URL "${b.label}" muss mit https:// oder http:// beginnen.`);
    }
  }
}

async function saveConfig({ reload = true } = {}) {
  const draft = readDraftFromForm();
  validateButtons(draft);
  cfg = draft;
  showError("");
  await window.hub.vault.write(CONFIG_PATH, JSON.stringify(cfg, null, 2));
  if (reload) {
    await window.hub.events.emit("discord-presence.command", { cmd: "reload" });
  }
  showFeedback("Gespeichert");
}

// Event-Bindings
document.querySelectorAll(".preset-card[data-preset]").forEach((card) => {
  card.addEventListener("click", () => applyPreset(card.dataset.preset));
});

document.querySelectorAll(".seg-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    setActiveTypeButton(btn.dataset.type);
    updatePreview();
  });
});

for (const id of ["inp-details", "inp-state"]) {
  const el = document.getElementById(id);
  el.addEventListener("focus", () => { lastFocusedInput = el; });
}

document.querySelectorAll(".chip[data-insert]").forEach((chip) => {
  chip.addEventListener("click", () => {
    const target = lastFocusedInput || document.getElementById("inp-state");
    const token = chip.dataset.insert;
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? target.value.length;
    target.value = target.value.slice(0, start) + token + target.value.slice(end);
    target.focus();
    const pos = start + token.length;
    target.setSelectionRange(pos, pos);
    updatePreview();
  });
});

document.querySelectorAll("input, select").forEach((el) => {
  el.addEventListener("input", updatePreview);
  el.addEventListener("change", updatePreview);
});

document.getElementById("btn-save").addEventListener("click", () => {
  saveConfig({ reload: true }).catch((err) => showError(String(err && err.message ? err.message : err)));
});
document.getElementById("btn-connect").addEventListener("click", async () => {
  try {
    await saveConfig({ reload: false });
    await window.hub.events.emit("discord-presence.command", { cmd: "connect" });
  } catch (err) {
    showError(String(err && err.message ? err.message : err));
  }
});
document.getElementById("btn-disconnect").addEventListener("click", () => {
  window.hub.events.emit("discord-presence.command", { cmd: "disconnect" });
});
document.getElementById("btn-update").addEventListener("click", async () => {
  try {
    await saveConfig({ reload: true });
  } catch (err) {
    showError(String(err && err.message ? err.message : err));
  }
});

setInterval(() => {
  if (document.getElementById("chk-timestamp").checked) {
    const timerEl = document.getElementById("pv-timer");
    if (timerEl) timerEl.textContent = formatElapsed(connectedAtSec);
  }
}, 1000);

window.hub.events.on("discord-presence.status", renderStatus);
syncForm();
window.hub.events.emit("discord-presence.getStatus", {}).catch(() => {});
