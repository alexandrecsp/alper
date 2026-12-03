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

// Replace the text between <!-- alper:NAME --> and <!-- /alper:NAME -->, or add the block at the end.
export function replaceBlock(body, name, content) {
  const open = `<!-- alper:${name} -->`, close = `<!-- /alper:${name} -->`;
  const block = `${open}\n${content.trim()}\n${close}`;
  const a = body.indexOf(open), b = body.indexOf(close);
  if (a >= 0 && b > a) return body.slice(0, a) + block + body.slice(b + close.length);
  return body.replace(/\s*$/, "\n\n") + block + "\n";
}
