// The dashboard renderer: the state reader's object, as one static HTML page in
// .local/dashboard/. No server, no CDN: the page loads the plugin's own mermaid copy.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readState } from "./state.mjs";
import { hubPaths } from "./hub.mjs";
import { renderMarkdown, inline, esc } from "./markdown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TEMPLATE = path.join(HERE, "..", "dashboard", "template.html");
export const MERMAID = path.join(HERE, "..", "..", "vendor", "mermaid", "mermaid.min.js");
export const STATE_JS = "state.js";
// The dashboard's own version: the meta tag in the template, apart from the plugin's version.
export function dashboardVersion(html) {
  const m = html && html.match(/<meta name="alper-dashboard-version" content="([^"]+)">/);
  return m ? m[1] : null;
}

// A review finding or follow-up is one line of inline markdown. The reviewer
// agents write "<kind>: <text> (spec: <ref>; evidence: <repo:path:line>)", and a
// deferred finding gets " (<M> · <F>: <judge reason>)" on the end. Any part may be
// missing. The dashboard splits the line into parts; the files stay one line.
export function parseFinding(text) {
  let rest = String(text ?? "").trim();
  const f = { label: null, note: null, possible: false, body: "", spec: null, evidence: [], source: null, reason: null };
  const src = rest.match(/\s*\((M\d+) · (F\d+): ([^]*)\)$/);
  if (src) { f.source = `${src[1]} · ${src[2]}`; f.reason = src[3].trim(); rest = rest.slice(0, src.index); }
  if (rest.endsWith(")")) {
    const at = Math.max(rest.lastIndexOf("(spec:"), rest.lastIndexOf("(evidence:"));
    if (at >= 0) {
      const inner = rest.slice(at + 1, -1);
      const sp = inner.match(/^spec:\s*([^;]*?)\s*(?:;\s*|$)/);
      const rem = sp ? inner.slice(sp[0].length) : inner;
      const ev = rem.match(/^evidence:\s*([^]*)$/);
      if (sp || ev) {
        if (sp) f.spec = sp[1];
        if (ev) f.evidence = ev[1].split(/\s*;\s*|,\s+(?=[\w.-]+:[\w.\[\]\/-])|\s+and\s+(?=[\w.-]+:[\w.\[\]\/-])/).map(s => s.trim()).filter(Boolean);
        rest = rest.slice(0, at).trim();
      }
    }
  }
  // "<label>:" or "<label> (<note>):", where the note may hold one level of parentheses and colons.
  const head = rest.match(/^(possible\s+)?([^:`()]{2,80}?)(?:\s*\(((?:[^()]|\([^()]*\)){1,240})\))?:\s+/i);
  if (head) { f.possible = !!head[1]; f.label = head[2].trim(); f.note = head[3] ? head[3].trim() : null; rest = rest.slice(head[0].length); }
  f.body = rest.trim();
  return f;
}

// One evidence item: the repo:path:line part as code, any note after it as text.
const evidenceHtml = e => {
  const m = e.match(/^([\w.-]+:[^\s]+)\s*([^]*)$/);
  // Long paths break only after a slash, never inside a name.
  return m ? `<li><code>${esc(m[1]).replace(/\//g, "/<wbr>")}</code>${m[2] ? ` <span class="muted">${inline(m[2])}</span>` : ""}</li>` : `<li>${inline(e)}</li>`;
};

// The parts of one finding as HTML, for the review and follow-up tables.
// finding: label, note, text, spec reference, and evidence. reason: the judge's
// reason. source: "M001 · F4" for a follow-up. A review row has its reason in
// its own column, so the caller passes it in `reason`.
export function findingParts(text, reason = null) {
  const f = parseFinding(text);
  const finding = `<div class="fd">`
    + (f.label ? `<div class="fd-h"><b>${inline(f.label)}</b>${f.possible ? `<span class="fd-tag">possible</span>` : ""}</div>` : "")
    + (f.note ? `<div class="fd-q">${inline(f.note)}</div>` : "")
    + (f.body ? `<div class="fd-b">${inline(f.body)}</div>` : "")
    + (f.spec ? `<div class="fd-k"><span class="lb">Spec</span> ${inline(f.spec)}</div>` : "")
    + (f.evidence.length ? `<ul class="fd-ev">${f.evidence.map(evidenceHtml).join("")}</ul>` : "")
    + `</div>`;
  const r = reason ?? f.reason;
  return { finding, reason: r ? inline(r) : "", source: f.source };
}

// Add rendered HTML next to each markdown field. Returns a new object.
export function withHtml(state) {
  const s = structuredClone(state);
  for (const spec of s.specs) {
    spec.followUpsHtml = (spec.followUps || []).map(t => findingParts(t));
    if (spec.doc) for (const sec of spec.doc) sec.html = renderMarkdown(sec.md, { headOffset: 1 });
    for (const m of spec.milestones) {
      for (const sec of m.sections) sec.html = renderMarkdown(sec.md, { headOffset: 1 });
      for (const r of m.review || []) r.html = findingParts(r.text, r.reason || "");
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
  const version = dashboardVersion(tpl) || "?";
  const json = embedJson(withHtml(state));
  const html = tpl
    .replace("__ALPER_TITLE__", esc(state.hub.name))
    .replace("__ALPER_DASH_VERSION__", esc(version))
    .replace("/*__ALPER_STATE__*/null", () => json);
  const dir = hubPaths(hub).dashboard;
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, "index.html");
  const was = fs.existsSync(out) ? dashboardVersion(fs.readFileSync(out, "utf8")) : null;
  fs.writeFileSync(out, html);
  // The open page loads this file again on each refresh, so it gets new state with no reload
  // and the live view keeps running. A browser lets a file:// page load a script, but not fetch a file.
  fs.writeFileSync(path.join(dir, STATE_JS), `window.__alperNext && window.__alperNext(${json}, ${JSON.stringify(version)});\n`);
  const mm = path.join(dir, "mermaid.min.js");
  if (fs.existsSync(MERMAID) && (!fs.existsSync(mm) || fs.statSync(mm).size !== fs.statSync(MERMAID).size)) fs.copyFileSync(MERMAID, mm);
  return { file: out, version, was, state };
}
