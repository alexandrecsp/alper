// Prototype scripts: the variant joiner, the story trace check, and the gap count.
// They follow the contracts in agents/designer.md.

import fs from "node:fs";
import path from "node:path";

const attr = (html, re) => { const m = html.match(re); return m ? m[1] : null; };
const metaRe = name => new RegExp(`<meta\\s+name=["']alper:${name}["']\\s+content=["']([^"']*)["']\\s*\\/?>`, "i");
export const meta = (html, name) => attr(html, metaRe(name));

// ----------------------------------------------------------------- joiner

// Join variant files into one page with a switcher: the left/right keys and ?v=<key>.
// Each variant shows in an iframe (srcdoc), so the variants keep their own CSS and JS.
export function joinVariants(files, { question } = {}) {
  if (files.length < 2) throw new Error("the joiner needs 2 or more variant files");
  const variants = files.map(f => {
    const html = fs.readFileSync(f, "utf8");
    const key = meta(html, "variant");
    if (!key) throw new Error(`${path.basename(f)} has no <meta name="alper:variant"> tag`);
    return {
      key,
      name: meta(html, "variant-name") || key,
      kind: meta(html, "kind") || "",
      round: meta(html, "round") || "",
      file: path.basename(f),
      html,
    };
  });
  const keys = variants.map(v => v.key);
  const dup = keys.find((k, i) => keys.indexOf(k) !== i);
  if (dup) throw new Error(`two variants share the key ${dup}`);
  const kinds = new Set(variants.map(v => v.kind)), rounds = new Set(variants.map(v => v.round));
  if (kinds.size > 1) throw new Error(`variants mix kinds: ${[...kinds].join(", ")}`);
  if (rounds.size > 1) throw new Error(`variants mix rounds: ${[...rounds].join(", ")}`);
  const kind = variants[0].kind, round = variants[0].round;
  const q = question || attr(variants[0].html, /<title>([^<]*)<\/title>/i) || "";
  const data = JSON.stringify(variants.map(({ key, name, file, html }) => ({ key, name, file, html }))).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="alper:kind" content="${kind}">
<meta name="alper:round" content="${round}">
<meta name="alper:joined" content="${keys.join(",")}">
<title>Round ${round} · ${variants.length} variants</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  html, body { height: 100%; }
  body { display: flex; flex-direction: column; font: 13px/1.4 ui-monospace, Consolas, monospace; background: #fff; color: #111; }
  .bar { display: flex; align-items: center; gap: 12px; padding: 6px 12px; border-bottom: 1px dashed #888; background: #f4f4f4; flex-wrap: wrap; }
  .bar b { font-weight: 600; }
  .bar button { font: inherit; padding: 3px 10px; border: 1px solid #888; background: #fff; cursor: pointer; }
  .bar button.on { background: #111; color: #fff; border-color: #111; }
  .bar .q { flex-basis: 100%; color: #444; }
  .bar .hint { margin-left: auto; color: #666; }
  iframe { flex: 1; width: 100%; border: 0; }
</style>
</head>
<body>
<div class="bar">
  <b>PROTOTYPE · ${kind} · round ${round} · variants</b>
  <span id="tabs"></span>
  <span class="hint">← / → to switch · ?v=KEY to link</span>
  <div class="q">${q.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]))}</div>
</div>
<iframe id="frame" title="variant"></iframe>
<script>
const V = ${data};
const tabs = document.getElementById("tabs"), frame = document.getElementById("frame");
let i = Math.max(0, V.findIndex(v => v.key === new URLSearchParams(location.search).get("v")));
function show(n, push) {
  i = (n + V.length) % V.length;
  frame.srcdoc = V[i].html;
  tabs.innerHTML = V.map((v, k) => '<button class="' + (k === i ? "on" : "") + '" data-k="' + k + '">' + v.key + " · " + v.name.replace(/[&<>]/g, "") + "</button>").join(" ");
  tabs.querySelectorAll("button").forEach(b => b.onclick = () => show(Number(b.dataset.k), true));
  document.title = "Round ${round} · " + V[i].key + " · " + V[i].name;
  const u = new URL(location.href); u.searchParams.set("v", V[i].key);
  try { history[push ? "pushState" : "replaceState"](null, "", u); } catch (e) {}
}
function key(e) {
  if (e.key === "ArrowRight") show(i + 1, true);
  if (e.key === "ArrowLeft") show(i - 1, true);
}
document.addEventListener("keydown", key);
frame.addEventListener("load", () => { try { frame.contentWindow.document.addEventListener("keydown", key); } catch (e) {} });
window.addEventListener("popstate", () => show(Math.max(0, V.findIndex(v => v.key === new URLSearchParams(location.search).get("v"))), false));
show(i, false);
</script>
</body>
</html>
`;
}

// ------------------------------------------------------------- story trace

export function readScreens(html) {
  const out = [];
  const re = /<section\b([^>]*)>/gi;
  let m;
  while ((m = re.exec(html))) {
    const a = m[1];
    const id = attr(a, /data-screen=["']([^"']*)["']/i);
    if (id === null) continue;
    const st = attr(a, /data-stories=["']([^"']*)["']/i);
    out.push({ screen: id, stories: (st || "").split(",").map(s => s.trim()).filter(Boolean) });
  }
  return out;
}

// Story numbers from a markdown file: a numbered list ("1. As a ...") or "Story N" headings.
// Looks in "## User Stories" (spec.md), then "## What summary" (brainstorm.md), then the whole file.
export function readStoryNumbers(md, { sections = ["User Stories", "What summary"] } = {}) {
  let text = String(md).replace(/\r\n?/g, "\n");
  const h = sections.map(s => text.match(new RegExp(`^##\\s+${s}\\s*$`, "im"))).find(Boolean);
  if (h) {
    text = text.slice(h.index + h[0].length);
    const next = text.search(/^##\s/m);
    if (next >= 0) text = text.slice(0, next);
  }
  const nums = new Set();
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(\d+[a-z]?)[.)]\s+\S/) || line.match(/^#{3,}\s+(?:Story\s+)?(\d+[a-z]?)\b/i);
    if (m) nums.add(m[1]);
  }
  return [...nums];
}

export function storyTrace(html, storyNumbers, { noUi = [] } = {}) {
  const screens = readScreens(html);
  const known = new Set(storyNumbers.map(String));
  const covered = new Set(screens.flatMap(s => s.stories));
  return {
    screens: screens.length,
    screensWithoutStory: screens.filter(s => !s.stories.length).map(s => s.screen),
    unknownStories: screens.flatMap(s => s.stories.filter(n => !known.has(n)).map(n => ({ screen: s.screen, story: n }))),
    storiesWithoutScreen: [...known].filter(n => !covered.has(n) && !noUi.map(String).includes(n)),
  };
}

// --------------------------------------------------------------- gap count

// Read the gaps table of sketch/gaps.md: | ID | Opened | Closed | Area | ... |
export function readGaps(md) {
  const rows = [];
  for (const line of String(md).split(/\r?\n/)) {
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
    if (!/^G\d+$/.test(cells[0] || "")) continue;
    rows.push({ id: cells[0], opened: cells[1] ? Number(cells[1]) : null, closed: cells[2] && /^\d+$/.test(cells[2]) ? Number(cells[2]) : null, area: cells[3] || "" });
  }
  return rows;
}

// Stop rule 4 of sketch mode: stop when a round opens more gaps than it closes.
export function gapCount(md, round) {
  const gaps = readGaps(md);
  const r = Number(round);
  const opened = gaps.filter(g => g.opened === r).length;
  const closed = gaps.filter(g => g.closed === r).length;
  const open = gaps.filter(g => g.closed === null).length;
  return { round: r, opened, closed, open, stop: opened > closed };
}
