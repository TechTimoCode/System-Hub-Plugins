// plugins/media-control/ui/main.js
function render(st) {
  const titleEl = document.getElementById("track-title");
  const artistEl = document.getElementById("track-artist");
  const albumEl = document.getElementById("track-album");
  const imgEl = document.getElementById("cover-img");
  const fallbackEl = document.getElementById("cover-fallback");
  const playBtn = document.getElementById("btn-playpause");

  if (!st || !st.active) {
    titleEl.textContent = "Keine Wiedergabe";
    artistEl.textContent = "";
    albumEl.textContent = "";
    imgEl.src = "";
    imgEl.style.display = "none";
    fallbackEl.style.display = "inline";
    playBtn.textContent = "Play";
    return;
  }

  titleEl.textContent = st.title || "Unbekannter Titel";
  artistEl.textContent = st.artist || "";
  albumEl.textContent = st.album || "";
  playBtn.textContent = st.status === "playing" ? "Pause" : "Play";

  if (st.thumbnail && typeof st.thumbnail === "string" && st.thumbnail.trim()) {
    imgEl.src = st.thumbnail.trim();
    imgEl.style.display = "block";
    fallbackEl.style.display = "none";
  } else {
    imgEl.src = "";
    imgEl.style.display = "none";
    fallbackEl.style.display = "inline";
  }
}

async function sendControl(action) {
  const msg = document.getElementById("msg");
  try {
    await window.hub.system.media.control(action);
    msg.textContent = "";
  } catch (err) {
    msg.textContent = "Hinweis: " + (err && err.message ? err.message : String(err));
  }
}

document.getElementById("btn-prev").addEventListener("click", () => sendControl("previous"));
document.getElementById("btn-playpause").addEventListener("click", () => sendControl("play_pause"));
document.getElementById("btn-next").addEventListener("click", () => sendControl("next"));
document.getElementById("btn-refresh").addEventListener("click", () => {
  window.hub.system.media.getState().then(render).catch(() => {});
});
document.getElementById("btn-hud-open").addEventListener("click", async () => {
  try { await window.hub.system.hud.open("player"); } catch (err) {
    document.getElementById("msg").textContent = String(err && err.message ? err.message : err);
  }
});
document.getElementById("btn-hud-close").addEventListener("click", async () => {
  try { await window.hub.system.hud.close("player"); } catch (_) {}
});

window.hub.events.on("system.media.changed", render);
window.hub.events.on("media-control.state", render);
window.hub.system.media.getState().then(render).catch(() => {});
