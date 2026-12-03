// The dashboard renderer: the state reader's object, as one static HTML page in
// .local/dashboard/. No server, no CDN: the page loads the plugin's own mermaid copy.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readState } from "./state.mjs";
import { hubPaths } from "./hub.mjs";
import { renderMarkdown, esc } from "./markdown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TEMPLATE = path.join(HERE, "..", "dashboard", "template.html");
export const MERMAID = path.join(HERE, "..", "..", "vendor", "mermaid", "mermaid.min.js");

// Add rendered HTML next to each markdown field. Returns a new object.
export function withHtml(state) {
  const s = structuredClone(state);
  for (const spec of s.specs) {
    if (spec.doc) for (const sec of spec.doc) sec.html = renderMarkdown(sec.md, { headOffset: 1 });
    for (const m of spec.milestones) {
      for (const sec of m.sections) sec.html = renderMarkdown(sec.md, { headOffset: 1 });
      for (const f of m.acceptance.files) f.html = f.markdown ? renderMarkdown(f.text, { headOffset: 1 }) : `<pre class="code">${esc(f.text)}</pre>`;
      for (const t of m.tickets) for (const sec of t.sections) sec.html = renderMarkdown(sec.md, { headOffset: 1 });
    }
  }
  return s;
}

// JSON that is safe inside a <script> element.
const LS = new RegExp(String.fromCharCode(0x2028), "g"), PS = new RegExp(String.fromCharCode(0x2029), "g");
export const embedJson = obj => JSON.stringify(obj).replace(/</g, "\\u003c").replace(LS, "\\u2028").replace(PS, "\\u2029");

export function extractState(html) {
  const m = html.match(/const STATE = (.*?);\n/);
  return m ? JSON.parse(m[1]) : null;
}

export function renderDashboard(hub, opts = {}) {
  const state = opts.state || readState(hub);
  const tpl = fs.readFileSync(TEMPLATE, "utf8");
  const html = tpl
    .replace("__ALPER_TITLE__", esc(state.hub.name))
    .replace("/*__ALPER_STATE__*/null", () => embedJson(withHtml(state)));
  const dir = hubPaths(hub).dashboard;
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, "index.html");
  fs.writeFileSync(out, html);
  const mm = path.join(dir, "mermaid.min.js");
  if (fs.existsSync(MERMAID) && (!fs.existsSync(mm) || fs.statSync(mm).size !== fs.statSync(MERMAID).size)) fs.copyFileSync(MERMAID, mm);
  return { file: out, state };
}
