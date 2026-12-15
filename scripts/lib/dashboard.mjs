// The dashboard page builder: the state reader's object, as one HTML page and its state.js.
// Only the dashboard server (server/) serves it, from memory; nothing is written to a hub.
// No CDN: the page loads the plugin's own mermaid copy from the server.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderMarkdown, inline, esc } from "./markdown.mjs";
import { parseRoundLine, isOpen } from "./brainstorm.mjs";
export { parseRoundLine };

const HERE = path.dirname(fileURLToPath(import.meta.url));
// The page's own files: template.html, dashboard.css, and the ES modules in js/.
export const UI_DIR = path.join(HERE, "..", "dashboard");
export const TEMPLATE = path.join(UI_DIR, "template.html");
const UI_TYPES = new Set([".js", ".css"]);
// A file the page loads from /ui/<rel>: a .js or .css file under UI_DIR, never outside it.
export function uiFile(rel) {
  const file = path.resolve(UI_DIR, rel);
  const inside = path.relative(UI_DIR, file);
  if (!inside || inside.startsWith("..") || path.isAbsolute(inside) || !UI_TYPES.has(path.extname(file))) return null;
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
}
export const MERMAID = path.join(HERE, "..", "..", "vendor", "mermaid", "mermaid.min.js");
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

// The letters that open a reply ("B", "ACD", "**B** - reason"), when they all name options.
// rest: the words after the letters.
function pickLetters(value, letters) {
  const m = String(value ?? "").match(/^\*{0,2}([A-Z]{1,8})\*{0,2}(?=$|[\s,.;:)–-])\s*[-–:,]?\s*([^]*)$/);
  if (!m || !letters.size || ![...m[1]].every(c => letters.has(c))) return { picks: [], rest: String(value ?? "").trim() };
  return { picks: [...new Set(m[1])], rest: m[2].trim() };
}

function questionHtml(q) {
  const letters = new Set(q.options.map(o => o.letter));
  const rec = pickLetters(q.recommended, letters);
  const accepted = q.answer != null && /^(ok|recommended|rec)\b/i.test(q.answer.trim());
  const ans = accepted ? { picks: rec.picks, rest: q.answer.trim().replace(/^(ok|recommended|rec)\b\s*[-–:,]?\s*/i, "") } : pickLetters(q.answer, letters);
  const open = isOpen(q.answer);
  const differs = !open && rec.picks.length > 0 && ans.picks.length > 0 && rec.picks.slice().sort().join("") !== ans.picks.slice().sort().join("");
  const state = open ? "open" : differs ? "differs" : "answered";
  const badge = { open: "Open", differs: "Not the recommendation", answered: "Answered" }[state];
  // The flip sits under the option it names: "C - <text>", or "C when <text>" in an older record.
  const fm = q.flip ? q.flip.match(/^([A-Z])\s+(?:-|–|when)\s+([^]+)$/) : null;
  const flip = fm && letters.has(fm[1]) ? { letter: fm[1], text: fm[2] } : null;
  const opts = q.options.map(o => {
    const r = rec.picks.includes(o.letter), a = !open && ans.picks.includes(o.letter);
    const f = flip && flip.letter === o.letter ? `<span class="bs-flip">🔀 ${inline(flip.text)}</span>` : "";
    return `<li class="${r ? "bs-rec " : ""}${a ? "bs-pick" : ""}"><span class="bs-l">${o.letter}</span><span class="bs-ot">${inline(o.text)}${f}</span>`
      + `<span class="bs-marks">${a ? `<span class="bs-mk bs-pick">Answer</span>` : ""}${r ? `<span class="bs-mk bs-rec">Recommended</span>` : ""}</span></li>`;
  }).join("");
  // Text that the option list does not show already: free words, or a reply with no letters.
  const recText = q.options.length ? rec.rest : (q.recommended || "");
  const ansText = open ? "" : q.options.length ? ans.rest : q.answer;
  const line = (label, html, cls = "") => html ? `<div class="bs-kv ${cls}"><span class="lb">${label}</span><span>${html}</span></div>` : "";
  return `<div class="bs-q ${state}">
    <div class="bs-qh"><span class="bs-n mono">Q${q.n}</span><b>${inline(q.title || "(no title)")}</b>${q.tags.map(t => `<span class="bs-tag">${esc(t)}</span>`).join("")}<span class="bs-st">${badge}</span></div>
    ${opts ? `<ul class="bs-opts">${opts}</ul>` : ""}
    ${line("Recommended", recText ? inline(recText) : "", "bs-rec")}
    ${line("🔀 Flip", q.flip && !flip ? inline(q.flip) : "")}
    ${line("Answer", ansText ? inline(ansText) : "", "bs-pick")}
    ${line("Prereq", q.prereq ? inline(q.prereq) : "")}
    ${q.extra.length || q.notes.length ? `<div class="bs-notes md">${md([...q.extra, ...q.notes].join("\n\n"))}</div>` : ""}
  </div>`;
}

// The Rounds section of the brainstorm record as question cards, one group per round.
// Lines that are not questions stay markdown, in place. Returns { html, rounds, questions, open }.
export function roundsHtml(text) {
  const rounds = [];
  let cur = null;
  const round = title => { cur = { title, items: [] }; rounds.push(cur); };
  for (const raw of String(text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const h = raw.match(/^#{2,5}\s+(.*?)\s*#*\s*$/);
    if (h) { round(h[1]); continue; }
    if (!cur) round(null);
    const li = raw.match(/^[-*+]\s+(.*)$/);
    const q = li && parseRoundLine(li[1]);
    const last = cur.items[cur.items.length - 1];
    if (q) cur.items.push({ q });
    else if (/^\s+\S/.test(raw) && last && last.q) last.q.notes.push(raw.trim().replace(/^[-*+]\s+/, ""));
    else if (last && !last.q) last.md += "\n" + raw;
    else if (raw.trim()) cur.items.push({ md: raw });
  }
  let questions = 0, open = 0;
  const html = rounds.filter(r => r.title || r.items.length).map(r => {
    const qs = r.items.filter(x => x.q);
    questions += qs.length; open += qs.filter(x => isOpen(x.q.answer)).length;
    const phase = (r.title || "").match(/^(What|How)\b/i);
    let cat = null;
    const body = r.items.map(x => {
      if (!x.q) return `<div class="md">${md(x.md)}</div>`;
      const c = x.q.category && x.q.category !== cat ? `<div class="bs-cat">${esc(x.q.category)}</div>` : "";
      if (x.q.category) cat = x.q.category;
      return c + questionHtml(x.q);
    }).join("");
    return `<section class="bs-round">
      ${r.title ? `<div class="bs-rh">${phase ? `<span class="bs-phase ${phase[1].toLowerCase()}">${esc(phase[1])}</span>` : ""}<span>${inline(phase ? r.title.slice(phase[0].length).replace(/^\s*·\s*/, "") : r.title)}</span><span class="n mono">${qs.length} ${qs.length === 1 ? "question" : "questions"}</span></div>` : ""}
      ${body}
    </section>`;
  }).join("");
  return { html, rounds: rounds.filter(r => r.title).length, questions, open };
}

// Markdown to HTML for one field. A renderer bug in one field shows that field as plain
// text: it must not stop the whole dashboard from being written.
function md(text) {
  try { return renderMarkdown(text, { headOffset: 1 }); } catch { return `<pre class="code">${esc(text || "")}</pre>`; }
}

// Add rendered HTML next to each markdown field. Returns a new object.
// The page shows only the HTML of a section, so the Markdown source is dropped after it is
// rendered: sending both made the page's state about 1 MB larger. The glossary keeps its
// Markdown, which the page shows when the HTML is empty. readState (and /alper:status)
// keeps the Markdown; only the page's copy loses it.
const toHtml = (sec, render = md) => { sec.html = render(sec.md); delete sec.md; };
export function withHtml(state) {
  const s = structuredClone(state);
  if (s.hub.glossary) s.hub.glossary.html = md(s.hub.glossary.md);
  for (const spec of s.specs) {
    spec.followUpsHtml = (spec.followUps || []).map(t => findingParts(t));
    if (spec.doc) for (const sec of spec.doc) toHtml(sec);
    if (spec.brainstorm) {
      const b = spec.brainstorm;
      for (const sec of b.sections) toHtml(sec, sec.title.toLowerCase() === "rounds" ? x => roundsHtml(x).html : md);
    }
    for (const m of spec.milestones) {
      for (const sec of m.sections) toHtml(sec);
      for (const r of m.review || []) r.html = findingParts(r.text, r.reason || "");
      for (const f of m.acceptance.files) {
        f.html = f.markdown ? md(f.text) : `<pre class="code">${esc(f.text)}</pre>`;
        delete f.text; delete f.markdown;
      }
      for (const t of m.tickets) for (const sec of t.sections) toHtml(sec);
    }
  }
  return s;
}

// JSON that is safe inside a <script> element.
const LS = new RegExp(String.fromCharCode(0x2028), "g"), PS = new RegExp(String.fromCharCode(0x2029), "g");
export const embedJson = obj => JSON.stringify(obj).replace(/</g, "\\u003c").replace(LS, "\\u2028").replace(PS, "\\u2029");

export function extractState(html) {
  const m = html.match(/\n  state: (.*)\n\};\n/);
  return m ? JSON.parse(m[1]) : null;
}

// The parts of the page's state that a view needs only when it is open: each ticket's
// sections, and each milestone's acceptance files. They are most of the state's size. They
// leave the state, the state keeps a tag for each, and the page fetches a part from
// doc.json?k=<key> when it shows it. A part's tag changes when its content changes, so the
// page's state changes too, and the page fetches the part again.
//   t/<spec>/<milestone>/<ticket>   the ticket's sections:  t.sectionsTag
//   a/<spec>/<milestone>            the acceptance files:   m.acceptance.filesTag (files keep their names)
const hash = s => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);
export function splitParts(s) {
  const parts = {};
  const put = (key, data) => { const tag = hash(JSON.stringify(data)); parts[key] = { tag, data }; return tag; };
  for (const spec of s.specs) for (const m of spec.milestones) {
    m.acceptance.filesTag = put(`a/${spec.id}/${m.id}`, m.acceptance.files);
    m.acceptance.files = m.acceptance.files.map(f => ({ name: f.name }));
    for (const t of m.tickets) { t.sectionsTag = put(`t/${spec.id}/${m.id}/${t.id}`, t.sections); delete t.sections; }
  }
  return parts;
}

// The page and its state.js for one state, in memory, and the parts that the page fetches
// when a view needs them. The dashboard server serves all three.
export function buildPage(state) {
  const tpl = fs.readFileSync(TEMPLATE, "utf8");
  const version = dashboardVersion(tpl) || "?";
  const page = withHtml(state);
  const parts = splitParts(page);
  const json = embedJson(page);
  // The tag names this state and this template. The open page sends back the tag it has,
  // and the server answers sameJs when nothing changed, not the whole state again.
  const tag = crypto.createHash("sha256").update(version).update("\n").update(json).digest("hex").slice(0, 16);
  const html = tpl
    .replace("__ALPER_TITLE__", esc(state.hub.name))
    .replaceAll("__ALPER_DASH_VERSION__", esc(version))
    .replace("__ALPER_STATE_TAG__", tag)
    .replace("/*__ALPER_STATE__*/null", () => json);
  // The open page loads state.js again on each refresh, so it gets new state with no reload
  // and the live view keeps running.
  const js = `window.__alperNext && window.__alperNext(${json}, ${JSON.stringify(version)}, ${JSON.stringify(tag)});\n`;
  return { html, js, version, tag, parts };
}

// The state.js for an open page whose state is still the newest: no state, only "no change".
export const sameJs = () => "window.__alperSame && window.__alperSame();\n";

// The state.js that tells an open page its state is old: { at, error }. The server sends it
// when it cannot read the hub, so the page keeps its last state and says so.
export const staleJs = mark => `window.__alperStale && window.__alperStale(${embedJson(mark)});\n`;
