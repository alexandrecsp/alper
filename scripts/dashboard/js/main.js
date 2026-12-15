// Start: the view switch, the refresh with no page reload, and the first render.
import { LIVE } from "./live.js";
import { sc } from "./math3d.js";
import { view } from "./prefs.js";
import { MODE_HASH, modeKey, modeOf } from "./route.js";
import { saveForReload } from "./scroll.js";
import { HUB, STATE, setState } from "./store.js";
import { $ } from "./util.js";
import { render } from "./workshop.js";

function applyMode() {
  const m = modeOf();
  const app = document.querySelector(".app");
  app.classList.toggle("mode-hub", m === "hub");
  for (const k of Object.keys(MODE_HASH)) $("mode-" + k).classList.toggle("on", m === k);
}
for (const k of Object.keys(MODE_HASH)) $("mode-" + k).onclick = () => {
  const m = modeOf();
  if (m === k) return;
  sessionStorage.setItem(modeKey(m), location.hash);
  location.hash = sessionStorage.getItem(modeKey(k)) ?? MODE_HASH[k];
};

/* ============================================================
   Refresh every HUB.refresh seconds, with no page reload.
   The dashboard server reads the hub fresh on each load of state.js.
   New state: events for the live view, then a redraw.
   Selection lives in the hash. Scroll lives in sessionStorage.
   ============================================================ */
const MY_VERSION = (document.querySelector('meta[name="alper-dashboard-version"]') || {}).content;
let paused = localStorage.getItem("alper.paused") === "1";
const live = $("live");
// The server could not read the hub, or did not answer: what the page shows may be older
// than the hub. Cleared by the next full state.
let stale = null;
function paintLive() {
  live.classList.toggle("paused", paused);
  live.classList.toggle("stale", !!stale && !paused);
  $("live-t").textContent = paused ? "Paused" : stale ? `Stale · since ${stale.at.slice(11)}` : `Live · ${HUB.refresh}s`;
  live.title = stale && !paused
    ? `This view shows the state of ${HUB.updated}. The last read failed at ${stale.at}: ${stale.error}`
    : "Pause or resume auto-reload";
}
live.onclick = () => { paused = !paused; localStorage.setItem("alper.paused", paused ? "1" : "0"); paintLive(); };
window.__alperStale = mark => { if (!stale || stale.at !== mark.at) { stale = mark; paintLive(); } };
let curJson = JSON.stringify(STATE);
// The tag of the state this page shows. Each poll sends it, so the server can answer "no change".
let STATE_TAG = window.__ALPER.tag;
window.__alperNext = (next, version, tag) => {
  // A new template: only a reload runs its code.
  if (version && MY_VERSION && version !== MY_VERSION) { saveForReload(); location.reload(); return; }
  if (stale) { stale = null; paintLive(); }
  if (tag) STATE_TAG = tag;
  const j = JSON.stringify(next);
  if (j === curJson) return;
  curJson = j;
  const events = LIVE.diff(next);
  setState(next); paintLive();
  render(false);
  LIVE.emit(events, false);
};
// The server read the hub, and the state is the one this page has: only clear a stale mark.
window.__alperSame = () => { if (stale) { stale = null; paintLive(); } };
// The server is down: keep the last state, with a stale mark. The next answer clears it.
const nowStamp = () => { const d = new Date(), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
function poll() {
  const sc = document.createElement("script");
  sc.src = "state.js?t=" + encodeURIComponent(STATE_TAG) + "&n=" + Date.now();
  sc.onload = () => sc.remove();
  sc.onerror = () => { sc.remove(); if (!stale) window.__alperStale({ at: nowStamp(), error: "the dashboard server does not answer. Run /alper:dashboard to start it." }); };
  document.head.appendChild(sc);
}
(function tick() { setTimeout(() => { if (!paused) poll(); tick(); }, HUB.refresh * 1000); })();
window.addEventListener("pagehide", saveForReload);
window.addEventListener("hashchange", () => { applyMode(); render(false); });

/* The dashboard server (`alper dashboard up`) serves each hub at /h/<id>/. The logo opens
   the hub page, which marks this hub as the open one. */
$("brand").href = "/hubs/?from=" + encodeURIComponent(decodeURIComponent(location.pathname.split("/")[2] || ""));
paintLive();
applyMode();
const firstEvents = LIVE.diff(STATE);
render(true);
LIVE.emit(firstEvents, true);
