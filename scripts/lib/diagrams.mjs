// The diagram slots of the spec, the milestone, and the ticket (skills/spec/DIAGRAMS.md).
// The model draws each diagram; this module checks only what a script can check: the slot
// holds a mermaid block of the right type, the marks it must carry, and one subgraph for
// each repo when the map spans repos.

// Each ```mermaid block of a text, with its diagram type (the first word of its first line).
export function mermaidBlocks(text) {
  const out = [];
  for (const m of String(text || "").replace(/\r\n?/g, "\n").matchAll(/```mermaid[^\n]*\n([\s\S]*?)```/g)) {
    const first = m[1].split("\n").map(l => l.trim()).find(l => l && !l.startsWith("%%")) || "";
    out.push({ type: first.split(/\s+/)[0], code: m[1] });
  }
  return out;
}

// A node marked with a class: "x:::seam", or "class a,b seam".
export const hasMark = (code, cls) => new RegExp(`:::${cls}\\b|^\\s*class\\s+[^\\n]*\\s${cls}\\s*$`, "m").test(code);

const FLOW = ["flowchart", "graph"];

// The "### " subsections of a "## " section's text, by lowercased title.
export function subsections(text) {
  const out = {};
  let cur = null, fence = false;
  for (const line of String(text || "").split("\n")) {
    if (/^(```|~~~)/.test(line)) fence = !fence;
    const h = !fence && line.match(/^### +(.*?)\s*$/);
    if (h) { cur = h[1].toLowerCase(); out[cur] = []; } else if (cur) out[cur].push(line);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join("\n").trim()]));
}

// The errors of one slot. `types`: the diagram types it takes. `marks`: classes that must
// mark at least one node. `none`: a line "None: <reason>" may stand in for the diagram.
export function slotErrors(text, { what, types = FLOW, marks = [], none = false }) {
  const blocks = mermaidBlocks(text);
  if (!blocks.length) {
    if (none && /^none:\s*\S/im.test(String(text || ""))) return [];
    return [`${what} needs a mermaid ${types.join(" or ")}${none ? ', or a line "None: <reason>"' : ""}`];
  }
  const errors = [];
  const b = blocks.find(x => types.includes(x.type));
  if (!b) return [`${what} is a mermaid ${blocks[0].type || "block with no type"}; it must be a ${types.join(" or ")}`];
  for (const cls of marks) if (!hasMark(b.code, cls)) errors.push(`${what} marks no node "${cls}" (node:::${cls})`);
  return errors;
}

// The spec's "## Diagrams": a Journey and a Module map. A map that spans repos holds one
// subgraph for each touched repo, so each arrow across a subgraph's edge is a contract.
export function specDiagramErrors(diagramsText, touchedRepos = []) {
  if (!diagramsText) return ['spec.md has no "## Diagrams" section'];
  const sub = subsections(diagramsText);
  const errors = [
    ...slotErrors(sub.journey, { what: 'spec.md "### Journey"', types: ["flowchart", "graph", "sequenceDiagram"], none: true }),
    ...slotErrors(sub["module map"], { what: 'spec.md "### Module map"' }),
  ];
  const map = mermaidBlocks(sub["module map"]).find(b => FLOW.includes(b.type));
  if (map && touchedRepos.length > 1) {
    const titles = [...map.code.matchAll(/^\s*subgraph\s+([^\s[]+)(?:\s*\[\s*"?([^"\]]+)"?\s*\])?/gm)].map(m => [m[1], m[2]]).flat().filter(Boolean);
    const missing = touchedRepos.filter(r => !titles.includes(r));
    if (missing.length) errors.push(`spec.md "### Module map" spans repos, so each touched repo needs its own subgraph; missing: ${missing.join(", ")}`);
  }
  return errors;
}
