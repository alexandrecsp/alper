import fs from "node:fs";
import { parseYaml, stringifyYaml } from "./yaml.mjs";

// A markdown file with YAML frontmatter between two "---" lines.

export function parseDoc(text) {
  const t = String(text).replace(/\r\n?/g, "\n");
  const m = t.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: t };
  return { data: parseYaml(m[1]) || {}, body: m[2] };
}

export function formatDoc(data, body) {
  return "---\n" + stringifyYaml(data) + "---\n" + (body.startsWith("\n") ? body : "\n" + body);
}

export function readDoc(file) {
  return parseDoc(fs.readFileSync(file, "utf8"));
}

export function writeDoc(file, data, body) {
  fs.writeFileSync(file, formatDoc(data, body));
}

// Change some frontmatter fields and keep the body.
export function updateDoc(file, patch) {
  const { data, body } = readDoc(file);
  const next = typeof patch === "function" ? patch({ ...data }) : { ...data, ...patch };
  writeDoc(file, next, body);
  return next;
}

// Split a markdown body into its "## " sections: [{ title, text }].
// Text before the first "## " heading has the title "". HTML comments (template hints) are dropped.
export function sections(body) {
  const out = [];
  let cur = { title: "", lines: [] };
  let fence = false;
  for (const line of body.split("\n")) {
    if (/^(```|~~~)/.test(line)) fence = !fence;
    const h = !fence && line.match(/^## +(.*?)\s*$/);
    if (h) { out.push(cur); cur = { title: h[1], lines: [] }; } else cur.lines.push(line);
  }
  out.push(cur);
  return out
    .map(s => ({ title: s.title, text: s.lines.join("\n").replace(/<!--[\s\S]*?-->/g, "").replace(/\n{3,}/g, "\n\n").trim() }))
    .filter(s => s.title || s.text);
}

export function section(body, title) {
  const want = title.toLowerCase();
  const s = sections(body).find(x => x.title.toLowerCase() === want || x.title.toLowerCase().startsWith(want));
  return s ? s.text : "";
}

// The "## " headings of a body, outside code fences: [{ title, line }].
function headings(lines) {
  const out = [];
  let fence = false;
  lines.forEach((line, i) => {
    if (/^(```|~~~)/.test(line)) fence = !fence;
    const h = !fence && line.match(/^## +(.*?)\s*$/);
    if (h) out.push({ title: h[1], line: i });
  });
  return out;
}

// Replace the text of the "## <title>" section. With no such section, insert it before
// the "## <before>" section, or else add it at the end.
export function setSection(body, title, text, before = null) {
  const lines = body.split("\n");
  const hs = headings(lines);
  const i = hs.findIndex(h => h.title.toLowerCase() === title.toLowerCase());
  const block = [`## ${title}`, "", ...String(text).trim().split("\n"), ""];
  if (i >= 0) {
    const end = i + 1 < hs.length ? hs[i + 1].line : lines.length;
    lines.splice(hs[i].line, end - hs[i].line, ...block);
    return lines.join("\n").replace(/\n*$/, "\n");
  }
  const b = before ? hs.find(h => h.title.toLowerCase() === before.toLowerCase()) : null;
  if (b) { lines.splice(b.line, 0, ...block); return lines.join("\n"); }
  return body.replace(/\s*$/, "\n\n") + block.join("\n");
}

// Rewrite the "- [ ]" / "- [x]" lines of the "## <title>" section. fn(index, checked) returns
// the new checked value. index counts only items with text (an HTML comment is not text).
export function setChecks(body, title, fn) {
  const lines = body.split("\n");
  const hs = headings(lines);
  const i = hs.findIndex(h => h.title.toLowerCase().startsWith(title.toLowerCase()));
  if (i < 0) return body;
  const end = i + 1 < hs.length ? hs[i + 1].line : lines.length;
  let n = 0;
  for (let j = hs[i].line + 1; j < end; j++) {
    const m = lines[j].match(/^(\s*[-*]\s+\[)( |x|X)(\]\s+)(.*)$/);
    if (!m || !m[4].replace(/<!--[\s\S]*?-->/g, "").trim()) continue;
    lines[j] = m[1] + (fn(n++, m[2] !== " ") ? "x" : " ") + m[3] + m[4];
  }
  return lines.join("\n");
}

// Change the body and keep the frontmatter.
export function updateBody(file, fn) {
  const { data, body } = readDoc(file);
  const next = fn(body);
  if (next !== body) writeDoc(file, data, next);
  return next;
}

// Replace the text between <!-- alper:NAME --> and <!-- /alper:NAME -->, or add the block at the end.
export function replaceBlock(body, name, content) {
  const open = `<!-- alper:${name} -->`, close = `<!-- /alper:${name} -->`;
  const block = `${open}\n${content.trim()}\n${close}`;
  const a = body.indexOf(open), b = body.indexOf(close);
  if (a >= 0 && b > a) return body.slice(0, a) + block + body.slice(b + close.length);
  return body.replace(/\s*$/, "\n\n") + block + "\n";
}
