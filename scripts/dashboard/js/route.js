// Routing. The hash says the view: #h is the Hub; anything else is the Workshop, as
// #spec/milestone/ticket[/~doc] with doc = spec | brainstorm | ms | ticket | followups.
import { setMsOpen } from "./prefs.js";
import { SPECS } from "./store.js";
import { $ } from "./util.js";
import { render } from "./workshop.js";

/* Mode: the hash says which view is on. #h is the Hub; anything else is the Workshop.
   Each view keeps its own last hash, so the switch goes back to where you were. */
export const modeOf = () => /^#h(\/|$)/.test(location.hash) ? "hub" : "ws";
export const isHub = () => modeOf() === "hub";
export const MODE_HASH = { hub: "#h", ws: "" };
export const modeKey = m => `alper.${m}hash`;

export function route() {
  const parts = decodeURIComponent(location.hash.slice(1)).split("/").filter(Boolean);
  const doc = parts.length && parts[parts.length - 1].startsWith("~") ? parts.pop().slice(1) : null;
  const [sid, mid, tid] = parts;
  if (!SPECS.length) return { spec: null };
  let spec = SPECS.find(s => s.id === sid);
  if (!spec) spec = SPECS.find(s => s.state === "stopped") || SPECS.find(s => s.state === "running") || SPECS[SPECS.length - 1];
  const M = spec.milestones;
  let ms = M.find(m => m.id === mid);
  if (!ms) ms = M.find(m => m.stopReason) || M.find(m => !["pending", "done"].includes(m.phase)) || M.find(m => m.phase !== "done") || M[0] || null;
  let t = ms ? ms.tickets.find(x => x.id === tid) || null : null;
  if (!t && !sid && ms && ms.stopReason && ms.stopReason.ticket) t = ms.tickets.find(x => x.id === ms.stopReason.ticket) || null;
  let d = doc;
  if (d === "ticket" && !t) d = ms ? "ms" : "spec";
  if (d === "brainstorm" && !spec.brainstorm) d = "spec";
  if (d === "ms") {
    setMsOpen(!!ms); d = ms ? null : "spec";
    history.replaceState(null, "", "#" + [spec.id, ms && ms.id, t && t.id, d && "~" + d].filter(Boolean).join("/"));
  }
  return { spec, ms, t, doc: d };
}
export function go(spec, ms, t, doc) {
  const h = "#" + [spec.id, ms && ms.id, t && t.id, doc && "~" + doc].filter(Boolean).join("/");
  if (location.hash !== h) location.hash = h; else render();
}

// "Read milestone": open the milestone details inside its card, on the overview, and scroll to them.
export function openMs(spec, m, t) {
  setMsOpen(true);
  go(spec, m, t || null);
  requestAnimationFrame(() => { const e = $("ms-more"); if (e) $("main").scrollTop += e.getBoundingClientRect().top - $("main").getBoundingClientRect().top - 120; });
}
