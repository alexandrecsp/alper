// A small markdown-to-HTML renderer for the dashboard. All text is escaped:
// raw HTML in the markdown shows as text, never as markup.
// Supports: headings, paragraphs, lists (nested by indent, task boxes), tables,
// fenced code (```mermaid becomes a diagram), block quotes, rules, inline code,
// bold, italics, links, and line breaks.

export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function inline(text) {
  const codes = [];
  let s = String(text).replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    const safe = /^(https?:|#|\.{0,2}\/|[\w.-]+(\/|\.|$))/i.test(href) && !/^javascript:/i.test(href) ? href : "#";
    return `<a href="${safe}">${label}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/__([^_]+)__/g, "<b>$1</b>");
  s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<i>$2</i>").replace(/(^|[^\w])_([^_\s][^_]*?)_(?!\w)/g, "$1<i>$2</i>");
  s = s.replace(/&lt;br\s*\/?&gt;/g, "<br>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[Number(i)])}</code>`);
}

const splitRow = line => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, "|"));

export function renderMarkdown(md, opts = {}) {
  const lines = String(md || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  const headOffset = opts.headOffset || 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) { i++; continue; }
    const fence = line.match(/^(```|~~~)\s*([\w-]*)/);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].startsWith(fence[1])) body.push(lines[i++]);
      i++;
      const code = body.join("\n");
      if (fence[2] === "mermaid") out.push(`<figure class="dia"><div class="body"><pre class="mermaid" data-code="${esc(code)}">${esc(code)}</pre></div></figure>`);
      else out.push(`<pre class="code">${esc(code)}</pre>`);
      continue;
    }
    if (/^<!--/.test(line.trim())) { while (i < lines.length && !lines[i].includes("-->")) i++; i++; continue; }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) { const n = Math.min(6, h[1].length + headOffset); out.push(`<h${n}>${inline(h[2])}</h${n}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(splitRow(lines[i++]));
      out.push(`<div class="tbl"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(`<blockquote class="note">${renderMarkdown(body.join("\n"))}</blockquote>`);
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const block = [];
      while (i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || (/^\s+\S/.test(lines[i]) && block.length))) block.push(lines[i++]);
      out.push(renderList(block));
      continue;
    }
    const para = [];
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^(#{1,6}\s|```|~~~|\s*>|\s*\|)/.test(lines[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) para.push(lines[i++].trim());
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    else { out.push(`<p>${inline(lines[i])}</p>`); i++; }
  }
  return out.join("\n");
}

function renderList(lines) {
  const indentOf = l => l.match(/^\s*/)[0].length;
  const base = indentOf(lines[0]);
  const ordered = /^\s*\d+[.)]/.test(lines[0]);
  const items = [];
  for (const l of lines) {
    const m = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (m && m[1].length <= base) items.push({ text: m[3], sub: [] });
    else if (items.length) items[items.length - 1].sub.push(l);
  }
  const task = items.some(it => /^\[( |x|X)\]\s/.test(it.text));
  const lis = items.map(it => {
    const t = it.text.match(/^\[( |x|X)\]\s+(.*)$/);
    // Indented lines under an item: plain lines before the first nested item continue the
    // item's text; the nested list starts at that first nested item.
    const first = it.sub.findIndex(s => /^\s*([-*+]|\d+[.)])\s+/.test(s));
    const lead = first < 0 ? it.sub : it.sub.slice(0, first);
    const sub = first < 0 ? "" : renderList(it.sub.slice(first));
    const extra = lead.length ? " " + inline(lead.map(s => s.trim()).join(" ")) : "";
    if (t) return `<li class="${t[1] !== " " ? "ok" : ""}">${inline(t[2])}${extra}${sub}</li>`;
    return `<li>${inline(it.text)}${extra}${sub}</li>`;
  }).join("");
  if (task) return `<ul class="crit">${lis}</ul>`;
  return ordered ? `<ol class="plain">${lis}</ol>` : `<ul class="plain">${lis}</ul>`;
}
