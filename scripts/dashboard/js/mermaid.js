// Mermaid: the plugin's local copy (a classic script, the global `mermaid`), themed to match,
// with each drawing cached so a reload does not draw it again.
import { $ } from "./util.js";

const MERMAID_OK = typeof mermaid !== "undefined";
if (MERMAID_OK) mermaid.initialize({
  startOnLoad: false, theme: "base", securityLevel: "strict",
  fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  themeVariables: {
    darkMode: true, background: "#0d0b09", fontSize: "13px",
    primaryColor: "#1b1814", primaryBorderColor: "#463d32", primaryTextColor: "#ece6da",
    secondaryColor: "#15120f", tertiaryColor: "#15120f",
    lineColor: "#867c6c", textColor: "#d4ccbe", edgeLabelBackground: "#0d0b09",
    clusterBkg: "#15120f", clusterBorder: "#3a332a",
    actorBkg: "#1b1814", actorBorder: "#463d32", actorTextColor: "#ece6da", actorLineColor: "#3a332a",
    signalColor: "#a89f90", signalTextColor: "#ece6da",
    labelBoxBkgColor: "#15120f", labelBoxBorderColor: "#463d32", labelTextColor: "#ece6da", loopTextColor: "#a89f90",
    noteBkgColor: "#15120f", noteBorderColor: "#463d32", noteTextColor: "#d4ccbe",
    activationBkgColor: "#2a251f", activationBorderColor: "#463d32",
    altBackground: "#15120f", stateBkg: "#1b1814", stateLabelColor: "#ece6da", nodeTextColor: "#ece6da", stateBorder: "#463d32", transitionColor: "#867c6c"
  },
  themeCSS: `* { filter: none !important; }
             rect, .node rect, rect.actor, .note, .labelBox { rx: 0 !important; ry: 0 !important; }
             .edgeLabel, .edgeLabel p { background: #0d0b09 !important; color: #a89f90 !important; font-size: 11.5px; }
             .messageText { font-size: 12px !important; }
             .nodeLabel, .nodeLabel p, .stateLabel text, g.stateGroup text { color: #ece6da !important; fill: #ece6da !important; }`,
  flowchart: { curve: "basis", padding: 14 },
  sequence: { mirrorActors: false, actorMargin: 60, messageMargin: 34 }
});
const mmCache = JSON.parse(sessionStorage.getItem("alper.mm") || "{}");
let mmSeq = 0;
export async function drawMermaid() {
  const nodes = [...document.querySelectorAll("pre.mermaid:not([data-processed])")];
  for (const n of nodes) {
    const code = n.dataset.code;
    if (!MERMAID_OK) { n.classList.add("raw"); continue; }
    if (!mmCache[code]) {
      try { mmCache[code] = (await mermaid.render("mm" + Date.now() + "_" + (mmSeq++), code)).svg; }
      catch (e) { n.classList.add("raw"); continue; }
      try { sessionStorage.setItem("alper.mm", JSON.stringify(mmCache)); } catch (e) {}
    }
    n.outerHTML = `<div class="mm">${mmCache[code]}</div>`;
  }
}
