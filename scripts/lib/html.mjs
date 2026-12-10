// HTML documents that Alper writes for a person to read, such as the architecture review of
// /alper:improve-codebase. The model writes only the body (the sections, the cards, and the
// diagrams) by the `html` skill, and sends it on stdin. The CLI:
//   - checks the body: no script, no event handler, no resource from the network, no secret,
//     and the parts that its kind needs;
//   - renders the fixed parts: the page shell and its CSS, the header, the legend, and the badges;
//   - writes one file: <hub>/.local/reports/<kind>-<stamp>.html, or <tmp>/alper-reports/ with no hub;
//   - copies the plugin's own mermaid next to the file when the body draws a mermaid diagram,
//     so the page works offline (no CDN, like the dashboard).
// A body that fails a check writes nothing.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { hubPaths, readConfig, SLUG_RE } from "./hub.mjs";
import { scanLines, allowList, describeFindings } from "./secrets.mjs";
import { checkMermaid, htmlItems } from "./mermaid-check.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SHELL = path.join(ROOT, "templates", "html-shell.html");
export const MERMAID = path.join(ROOT, "vendor", "mermaid", "mermaid.min.js");
export const MERMAID_FILE = "mermaid.min.js";

export class HtmlError extends Error {}

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const textOf = html => String(html).replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
const attr = (attrs, name) => {
  const m = String(attrs).match(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "i"));
  return m ? m[2] : null;
};

// ---------------------------------------------------------------- safety

// The tags that only the shell may write: the page runs no script of the model's, and loads nothing.
const SHELL_ONLY = ["html", "head", "body", "script", "link", "meta", "base", "iframe", "frame", "object", "embed", "form"];

export function checkSafety(body) {
  const errors = [];
  for (const t of SHELL_ONLY) if (new RegExp(`<${t}\\b`, "i").test(body)) errors.push(`the body holds a <${t}> tag; the shell writes the page's head and its only scripts`);
  const handler = body.match(/<[^>]*\son[a-z]+\s*=/i);
  if (handler) errors.push(`the body holds an event handler (${handler[0].match(/on[a-z]+/i)[0]}); the page is static`);
  for (const m of body.matchAll(/\s(src|srcset|poster)\s*=\s*(["'])(.*?)\2/gi))
    if (!/^data:/i.test(m[3].trim())) errors.push(`${m[1]}="${m[3]}" loads a file; draw it as inline SVG, or embed it as a data: URL`);
  for (const m of body.matchAll(/\s(?:xlink:)?href\s*=\s*(["'])(.*?)\1/gi))
    if (/^\s*(javascript|vbscript):/i.test(m[2])) errors.push(`href="${m[2]}" runs code; the page is static`);
  if (/@import\b/i.test(body)) errors.push("the body holds a CSS @import; the shell holds the CSS");
  for (const m of body.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi))
    if (!/^(data:|#)/i.test(m[2].trim())) errors.push(`url(${m[2]}) loads a file; only data: URLs and #ids work offline`);
  return errors;
}

// ------------------------------------------------------------------ kinds

export const STRENGTHS = { strong: "Strong", "worth-exploring": "Worth exploring", speculative: "Speculative" };
const STRENGTH_GLYPH = { strong: "■", "worth-exploring": "◧", speculative: "□" };
// The dependency categories of the patterns skill's MODULES.md.
export const DEPENDENCIES = ["in-process", "local-stand-in", "owned-remote", "not-owned"];
export const REVIEW_PARTS = ["files", "before", "after", "problem", "solution", "wins"];

const candidates = body => [...body.matchAll(/<article\b([^>]*)>([\s\S]*?)<\/article>/gi)]
  .filter(m => /(^|\s)candidate(\s|$)/.test(attr(m[1], "class") || ""))
  .map(m => ({ attrs: m[1], inner: m[2], id: attr(m[1], "id"), strength: attr(m[1], "data-strength"), dependency: attr(m[1], "data-dependency") }));

// The part with data-part="<name>": its inner HTML, or null.
const part = (inner, name) => {
  const m = inner.match(new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\sdata-part\\s*=\\s*["']${name}["'][^>]*>([\\s\\S]*?)</\\1>`, "i"));
  return m ? m[2] : null;
};

function checkReview(body) {
  const errors = [];
  if (!/<section\b[^>]*\sid\s*=\s*["']candidates["']/i.test(body)) errors.push('the body lacks <section id="candidates">');
  const list = candidates(body);
  if (!list.length) errors.push('the body has no <article class="candidate">');
  const ids = new Set();
  list.forEach((c, i) => {
    const at = `candidate ${i + 1}${c.id ? ` (#${c.id})` : ""}`;
    if (!c.id) errors.push(`${at}: give the article an id`);
    else if (!SLUG_RE.test(c.id)) errors.push(`${at}: the id becomes the spec slug: use a-z, 0-9, and -, 12 characters or fewer`);
    else if (ids.has(c.id)) errors.push(`${at}: the id is used twice`);
    else ids.add(c.id);
    if (!/<h2\b/i.test(c.inner)) errors.push(`${at}: give it an <h2> title`);
    if (!STRENGTHS[c.strength]) errors.push(`${at}: data-strength is "${c.strength ?? ""}"; use ${Object.keys(STRENGTHS).join(", ")}`);
    if (c.dependency !== null && !DEPENDENCIES.includes(c.dependency)) errors.push(`${at}: data-dependency is "${c.dependency}"; use ${DEPENDENCIES.join(", ")}, or leave it out`);
    for (const p of REVIEW_PARTS) {
      const inner = part(c.inner, p);
      if (inner === null) errors.push(`${at}: it lacks the part data-part="${p}"`);
      else if (!textOf(inner) && !/<(svg|pre|div)\b/i.test(inner)) errors.push(`${at}: the part "${p}" is empty`);
    }
    const wins = part(c.inner, "wins");
    if (wins !== null && !/<li\b/i.test(wins)) errors.push(`${at}: write the wins as <li> items`);
  });
  const top = body.match(/<section\b[^>]*\sid\s*=\s*["']top["'][^>]*>([\s\S]*?)<\/section>/i);
  if (!top) errors.push('the body lacks <section id="top"> with the top recommendation');
  else {
    const links = [...top[1].matchAll(/href\s*=\s*["']#([^"']+)["']/gi)].map(m => m[1]);
    if (links.length !== 1) errors.push(`the top recommendation links ${links.length} candidates; link exactly one (href="#<id>")`);
    else if (!ids.has(links[0])) errors.push(`the top recommendation links #${links[0]}, which is not a candidate`);
  }
  // A review that reads part of the app must say which part, so nobody takes it as a clean bill.
  const coverage = body.match(/<section\b[^>]*\sid\s*=\s*["']coverage["'][^>]*>([\s\S]*?)<\/section>/i);
  if (!coverage) errors.push('the body lacks <section id="coverage"> with the areas surveyed and not surveyed');
  else if (!/<li\b/i.test(coverage[1])) errors.push('the coverage section has no <li> item; list each area not surveyed, or "All areas surveyed"');
  return errors;
}

// The badge row after each candidate's title: its strength (a glyph and a label, never color
// alone) and its dependency category.
function renderReview(body) {
  return body.replace(/<article\b([^>]*)>([\s\S]*?)<\/article>/gi, (whole, attrs, inner) => {
    if (!/(^|\s)candidate(\s|$)/.test(attr(attrs, "class") || "")) return whole;
    const s = attr(attrs, "data-strength"), d = attr(attrs, "data-dependency");
    const badges = `<p class="badges"><span class="badge s-${s}">${STRENGTH_GLYPH[s]} ${STRENGTHS[s]}</span>${d ? ` <span class="badge tag">${esc(d)}</span>` : ""}</p>`;
    return `<article${attrs}>${inner.replace(/<\/h2>/i, m => m + "\n" + badges)}</article>`;
  });
}

const REVIEW_LEGEND = `<ul class="legend">
<li><span class="lg-mod"></span>module</li>
<li><span class="lg-deep"></span>deep module</li>
<li><span class="lg-seam"></span>seam</li>
<li><span class="lg-leak"></span>leak across a seam</li>
</ul>`;

export const KINDS = {
  doc: { label: "Document", legend: "", check: () => [], render: b => b },
  "architecture-review": { label: "Architecture review", legend: REVIEW_LEGEND, check: checkReview, render: renderReview },
};

// ------------------------------------------------------------------ build

export const usesMermaid = body => /class\s*=\s*["'][^"']*\bmermaid\b/i.test(body);

const stamp = d => {
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export function reportsDir(hub, tmp = os.tmpdir()) {
  return hub ? hubPaths(hub).reports : path.join(tmp, "alper-reports");
}

// Check the body, render the page, and write it. Returns { ok, file, ... } or { ok: false, errors, findings }.
export function buildHtml({ hub = null, kind, title, body, now = new Date(), tmp = os.tmpdir() }) {
  const k = KINDS[kind];
  if (!k) throw new HtmlError(`unknown kind "${kind}"; use ${Object.keys(KINDS).join(", ")}`);
  if (!title || !String(title).trim()) throw new HtmlError("give the page a --title");
  const text = String(body || "").replace(/\r\n?/g, "\n").trim();
  if (!text) throw new HtmlError("the body is empty; pass it on stdin");

  const errors = [...checkSafety(text), ...k.check(text), ...checkMermaid(htmlItems(text, "body"))];
  const lines = text.split("\n").map((t, i) => ({ file: "body", line: i + 1, text: t }));
  const findings = describeFindings(scanLines(lines, [], allowList(hub ? readConfig(hub) : null)));
  if (errors.length || findings.length) return { ok: false, errors, findings };

  const dir = reportsDir(hub, tmp);
  fs.mkdirSync(dir, { recursive: true });
  let file = path.join(dir, `${kind}-${stamp(now)}.html`);
  for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${kind}-${stamp(now)}-${n}.html`);

  const mermaid = usesMermaid(text);
  if (mermaid) {
    const dest = path.join(dir, MERMAID_FILE);
    if (!fs.existsSync(dest) || fs.statSync(dest).size !== fs.statSync(MERMAID).size) fs.copyFileSync(MERMAID, dest);
  }

  const vars = {
    title: esc(title.trim()),
    kind,
    label: esc(k.label),
    date: now.toISOString().slice(0, 10),
    legend: k.legend,
    mermaid: mermaid ? fs.readFileSync(SHELL, "utf8").match(/<!-- mermaid -->([\s\S]*?)<!-- \/mermaid -->/)[1] : "",
    body: k.render(text),
  };
  // One pass, so a "{{...}}" inside the body stays as it is.
  const page = fs.readFileSync(SHELL, "utf8")
    .replace(/<!-- mermaid -->[\s\S]*?<!-- \/mermaid -->/, "{{mermaid}}")
    .replace(/\{\{(\w+)\}\}/g, (m, key) => (key in vars ? vars[key] : m));
  fs.writeFileSync(file, page);

  const result = { ok: true, file, kind, mermaid };
  if (kind === "architecture-review") result.candidates = candidates(text).map(c => ({ id: c.id, strength: c.strength }));
  result.next = "Give the developer the absolute path of the file. Then ask your next question in chat.";
  return result;
}

// Open a file with the system's default program. Returns true when the opener started.
export function openFile(file) {
  const [cmd, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", file]]
    : process.platform === "darwin" ? ["open", [file]] : ["xdg-open", [file]];
  try {
    const p = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true });
    p.on("error", () => {});
    p.unref();
    return true;
  } catch { return false; }
}
