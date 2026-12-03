// A small YAML subset, enough for Alper's config, repo profiles, and frontmatter.
//
// Supported:
//   key: value            maps, nested by indentation (spaces only)
//   - value               lists of scalars or of maps ("- key: value")
//   { a: 1, b: x }        flow maps (one line)
//   [a, b]                flow lists (one line)
//   "text", 'text'        quoted strings ("..." uses JSON escapes)
//   key: |                literal block strings
//   null, ~, true, false, numbers
//   # comments            on their own line, or after a value with a space before "#"
//
// Not supported: anchors, tags, multi-document streams, folded (">") blocks.

export class YamlError extends Error {}

export function parseYaml(text) {
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (/^\s*(#.*)?$/.test(raw)) { rows.push({ blank: true, raw, i }); continue; }
    if (/^\t/.test(raw)) throw new YamlError(`line ${i + 1}: tabs are not allowed for indentation`);
    const indent = raw.match(/^ */)[0].length;
    rows.push({ indent, text: raw.slice(indent), raw, i });
  }
  const st = { rows, pos: 0 };
  skipBlank(st);
  if (st.pos >= rows.length) return {};
  const v = parseBlock(st, rows[st.pos].indent);
  skipBlank(st);
  if (st.pos < rows.length) throw new YamlError(`line ${rows[st.pos].i + 1}: unexpected indentation`);
  return v;
}

function skipBlank(st) { while (st.pos < st.rows.length && st.rows[st.pos].blank) st.pos++; }

function parseBlock(st, indent) {
  const first = st.rows[st.pos];
  return first.text.startsWith("- ") || first.text === "-" ? parseList(st, indent) : parseMap(st, indent);
}

function parseList(st, indent) {
  const out = [];
  for (;;) {
    skipBlank(st);
    const row = st.rows[st.pos];
    if (!row || row.indent < indent) break;
    if (row.indent > indent) throw new YamlError(`line ${row.i + 1}: unexpected indentation`);
    if (!(row.text.startsWith("- ") || row.text === "-")) break;
    const rest = row.text === "-" ? "" : row.text.slice(2).replace(/^ +/, "");
    const innerIndent = indent + row.text.length - rest.length;
    if (rest === "") {
      st.pos++; skipBlank(st);
      const next = st.rows[st.pos];
      out.push(next && next.indent > indent ? parseBlock(st, next.indent) : null);
    } else if (isMapEntry(rest)) {
      // "- key: value" starts a map whose keys sit at innerIndent
      st.rows[st.pos] = { ...row, indent: innerIndent, text: rest };
      out.push(parseMap(st, innerIndent));
    } else {
      st.pos++;
      out.push(parseScalar(stripComment(rest), row.i));
    }
  }
  return out;
}

function isMapEntry(text) {
  if (/^["'[{]/.test(text)) return /^("([^"\\]|\\.)*"|'([^']|'')*')\s*:(\s|$)/.test(text);
  return /^[^\s#][^:]*?:(\s|$)/.test(text);
}

function parseMap(st, indent) {
  const out = {};
  for (;;) {
    skipBlank(st);
    const row = st.rows[st.pos];
    if (!row || row.indent < indent) break;
    if (row.indent > indent) throw new YamlError(`line ${row.i + 1}: unexpected indentation`);
    if (row.text.startsWith("- ")) break;
    const m = row.text.match(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:]+?)\s*:(?:\s+(.*))?$/);
    if (!m) throw new YamlError(`line ${row.i + 1}: expected "key: value"`);
    const key = m[1].startsWith('"') || m[1].startsWith("'") ? parseScalar(m[1], row.i) : m[1].trim();
    const rest = stripComment(m[2] ?? "");
    st.pos++;
    if (rest === "|" || rest === "|-" || rest === "|+") {
      out[key] = parseLiteral(st, indent, rest);
    } else if (rest === "") {
      skipBlank(st);
      const next = st.rows[st.pos];
      if (next && (next.indent > indent || (next.indent === indent && next.text.startsWith("- ")))) {
        out[key] = parseBlock(st, next.indent);
      } else out[key] = null;
    } else out[key] = parseScalar(rest, row.i);
  }
  return out;
}

function parseLiteral(st, indent, mode) {
  const lines = [];
  let blockIndent = null;
  while (st.pos < st.rows.length) {
    const row = st.rows[st.pos];
    const lead = row.raw.match(/^ */)[0].length;
    if (row.raw.trim() === "") { lines.push(""); st.pos++; continue; }
    if (lead <= indent) break;
    if (blockIndent === null) blockIndent = lead;
    if (lead < blockIndent) break;
    lines.push(row.raw.slice(blockIndent));
    st.pos++;
  }
  // Give trailing blank lines back to the caller.
  let back = 0;
  while (lines.length && lines[lines.length - 1] === "") { lines.pop(); back++; }
  st.pos -= back;
  const body = lines.join("\n");
  return mode === "|-" ? body : body + "\n";
}

function stripComment(s) {
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === "\\" && q === '"') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { if (i === 0 || /[\s[{,:]/.test(s[i - 1])) q = c; continue; }
    if (c === "#" && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd();
  }
  return s.trimEnd();
}

export function parseScalar(s, line = 0) {
  s = s.trim();
  if (s === "" || s === "~" || s === "null") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s.startsWith('"')) {
    try { return JSON.parse(s); } catch { throw new YamlError(`line ${line + 1}: bad double-quoted string`); }
  }
  if (s.startsWith("'")) {
    if (!s.endsWith("'") || s.length < 2) throw new YamlError(`line ${line + 1}: bad single-quoted string`);
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith("{") || s.startsWith("[")) return parseFlow(s, line);
  return s;
}

function parseFlow(s, line) {
  let i = 0;
  const err = msg => new YamlError(`line ${line + 1}: ${msg}`);
  const ws = () => { while (/\s/.test(s[i] ?? "")) i++; };
  const value = () => {
    ws();
    if (s[i] === "{") {
      i++; const o = {}; ws();
      if (s[i] === "}") { i++; return o; }
      for (;;) {
        ws(); const k = token(":"); if (s[i] !== ":") throw err("expected ':' in flow map");
        i++; o[parseScalar(k, line) ?? ""] = value(); ws();
        if (s[i] === ",") { i++; continue; }
        if (s[i] === "}") { i++; return o; }
        throw err("expected ',' or '}'");
      }
    }
    if (s[i] === "[") {
      i++; const a = []; ws();
      if (s[i] === "]") { i++; return a; }
      for (;;) {
        a.push(value()); ws();
        if (s[i] === ",") { i++; continue; }
        if (s[i] === "]") { i++; return a; }
        throw err("expected ',' or ']'");
      }
    }
    return parseScalar(token(""), line);
  };
  const token = extraStop => {
    ws(); const start = i;
    if (s[i] === '"') { i++; while (i < s.length && s[i] !== '"') { if (s[i] === "\\") i++; i++; } i++; return s.slice(start, i); }
    if (s[i] === "'") { i++; while (i < s.length) { if (s[i] === "'" && s[i + 1] === "'") { i += 2; continue; } if (s[i] === "'") break; i++; } i++; return s.slice(start, i); }
    while (i < s.length && !",]}".includes(s[i]) && !(extraStop && s[i] === extraStop && /[\s]/.test(s[i + 1] ?? " "))) i++;
    return s.slice(start, i).trim();
  };
  const v = value(); ws();
  if (i < s.length) throw err("unexpected text after flow value");
  return v;
}

// ---------------------------------------------------------------- serialize

const PLAIN = /^[A-Za-z0-9_./@][A-Za-z0-9_ ./@()+=-]*$/;

export function scalarToYaml(v) {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  const s = String(v);
  if (s === "" || !PLAIN.test(s) || /\s$/.test(s) || /^(true|false|null|~|-?\d+(\.\d+)?)$/.test(s) || s.includes(": ") || s.includes(" #")) return JSON.stringify(s);
  return s;
}

const isPlainObject = v => v !== null && typeof v === "object" && !Array.isArray(v);

export function stringifyYaml(obj, indent = 0) {
  const pad = " ".repeat(indent);
  let out = "";
  for (const [k, v] of Object.entries(obj)) {
    const key = /^[A-Za-z_][A-Za-z0-9_-]*$/.test(k) ? k : JSON.stringify(k);
    out += pad + key + ":" + valueToYaml(v, indent) + "\n";
  }
  return out;
}

function valueToYaml(v, indent) {
  const pad = " ".repeat(indent);
  if (typeof v === "string" && v.includes("\n")) {
    const body = v.endsWith("\n") ? v.slice(0, -1) : v;
    return " |" + (v.endsWith("\n") ? "" : "-") + "\n" + body.split("\n").map(l => (l ? pad + "  " + l : "")).join("\n");
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return " []";
    if (v.every(x => !isPlainObject(x) && !Array.isArray(x) && !(typeof x === "string" && x.includes("\n")))) {
      const flow = "[" + v.map(scalarToYaml).join(", ") + "]";
      if (flow.length <= 80) return " " + flow;
    }
    return "\n" + v.map(x => {
      if (isPlainObject(x)) {
        const inner = stringifyYaml(x, indent + 4).replace(/\n$/, "");
        return pad + "  - " + inner.trimStart();
      }
      return pad + "  -" + valueToYaml(x, indent + 2);
    }).join("\n");
  }
  if (isPlainObject(v)) {
    const entries = Object.entries(v);
    if (entries.length === 0) return " {}";
    if (entries.every(([, x]) => !isPlainObject(x) && !Array.isArray(x) && !(typeof x === "string" && x.includes("\n")))) {
      const flow = "{ " + entries.map(([k, x]) => `${/^[A-Za-z_][A-Za-z0-9_-]*$/.test(k) ? k : JSON.stringify(k)}: ${scalarToYaml(x)}`).join(", ") + " }";
      if (flow.length <= 80) return " " + flow;
    }
    return "\n" + stringifyYaml(v, indent + 2).replace(/\n$/, "");
  }
  return " " + scalarToYaml(v);
}
