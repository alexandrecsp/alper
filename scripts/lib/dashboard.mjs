// The dashboard renderer: the state reader's object, as one static HTML page in
// .local/dashboard/. No CDN: the page loads the plugin's own mermaid copy.
// The dashboard server (server/) serves the same page from memory.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readState, stamp } from "./state.mjs";
import { hubPaths } from "./hub.mjs";
import { renderMarkdown, inline, esc } from "./markdown.mjs";
import { parseRoundLine, isOpen } from "./brainstorm.mjs";
export { parseRoundLine };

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
  const opts = q.options.map(o => {
    const r = rec.picks.includes(o.letter), a = !open && ans.picks.includes(o.letter);
    return `<li class="${r ? "bs-rec " : ""}${a ? "bs-pick" : ""}"><span class="bs-l">${o.letter}</span><span class="bs-ot">${inline(o.text)}</span>`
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
export function withHtml(state) {
  const s = structuredClone(state);
  if (s.hub.glossary) s.hub.glossary.html = md(s.hub.glossary.md);
  for (const spec of s.specs) {
    spec.followUpsHtml = (spec.followUps || []).map(t => findingParts(t));
    if (spec.doc) for (const sec of spec.doc) sec.html = md(sec.md);
    if (spec.brainstorm) {
      const b = spec.brainstorm;
      for (const sec of b.sections) sec.html = sec.title.toLowerCase() === "rounds" ? roundsHtml(sec.md).html : md(sec.md);
    }
    for (const m of spec.milestones) {
      for (const sec of m.sections) sec.html = md(sec.md);
      for (const r of m.review || []) r.html = findingParts(r.text, r.reason || "");
      for (const f of m.acceptance.files) f.html = f.markdown ? md(f.text) : `<pre class="code">${esc(f.text)}</pre>`;
      for (const t of m.tickets) for (const sec of t.sections) sec.html = md(sec.md);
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

// The page and its state.js for one state, in memory. The file renderer and the
// dashboard server (server/) both use it, so the two pages are the same.
export function buildPage(state) {
  const tpl = fs.readFileSync(TEMPLATE, "utf8");
  const version = dashboardVersion(tpl) || "?";
  const json = embedJson(withHtml(state));
  const html = tpl
    .replace("__ALPER_TITLE__", esc(state.hub.name))
    .replaceAll("__ALPER_DASH_VERSION__", esc(version))
    .replace("/*__ALPER_STATE__*/null", () => json);
  // The open page loads state.js again on each refresh, so it gets new state with no reload
  // and the live view keeps running. A browser lets a file:// page load a script, but not fetch a file.
  const js = `window.__alperNext && window.__alperNext(${json}, ${JSON.stringify(version)});\n`;
  return { html, js, version };
}

// The state.js that tells an open page its state is old: { at, error }.
export const staleJs = mark => `window.__alperStale && window.__alperStale(${embedJson(mark)});\n`;

export function renderDashboard(hub, opts = {}) {
  const state = opts.state || readState(hub);
  const { html, js, version } = buildPage(state);
  const dir = hubPaths(hub).dashboard;
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, "index.html");
  const was = fs.existsSync(out) ? dashboardVersion(fs.readFileSync(out, "utf8")) : null;
  fs.writeFileSync(out, html);
  fs.writeFileSync(path.join(dir, STATE_JS), js);
  const mm = path.join(dir, "mermaid.min.js");
  if (fs.existsSync(MERMAID) && (!fs.existsSync(mm) || fs.statSync(mm).size !== fs.statSync(MERMAID).size)) fs.copyFileSync(MERMAID, mm);
  return { file: out, version, was, state };
}

// A redraw failed: the open page keeps old state. Replace state.js with a stale mark, so
// the page says so on its next refresh. index.html stays as it is. The next redraw that
// works writes full state again, and that clears the mark.
export function markStale(hub, error) {
  const dir = hubPaths(hub).dashboard;
  if (!fs.existsSync(path.join(dir, "index.html"))) return null;
  const mark = { at: stamp(Date.now()), error: String(error && error.message || error).slice(0, 300) };
  fs.writeFileSync(path.join(dir, STATE_JS), staleJs(mark));
  return mark;
}
