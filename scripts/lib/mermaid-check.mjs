// Mermaid syntax check with the plugin's own mermaid (vendor/mermaid), the same file that the
// dashboard and `alper html build` render with: a block that passes here renders there.
//
// mermaid.parse is async and loads a 5 MB bundle, and the CLI's checks are sync. So
// checkMermaid() runs this file as a child process, once for all the blocks of a command,
// and only when there is a block. The child parses each block and prints the errors.
//
// The bundle has no DOM in Node. Its DOMPurify then returns an object with no sanitize or
// addHook, and parse throws. The loader gives that object no-op functions: the check only
// parses, it renders nothing, so nothing needs sanitizing. When a new mermaid version changes
// the code that this stub matches, the load fails with an error that says so.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MERMAID_BUNDLE = path.join(HERE, "..", "..", "vendor", "mermaid", "mermaid.min.js");

// The DOMPurify early return when no DOM is found: "return r.isSupported=!1,r;".
const NO_DOM = /return (\w+)\.isSupported=!1,\1;/;

export class MermaidError extends Error {}

// Load the bundle in a sandbox, with the DOMPurify stub. Returns the mermaid API.
export function loadMermaid(file = MERMAID_BUNDLE) {
  let src = fs.readFileSync(file, "utf8");
  if (!NO_DOM.test(src)) throw new MermaidError(`${file}: the DOMPurify stub found no match; this mermaid version needs a new stub in scripts/lib/mermaid-check.mjs`);
  src = src.replace(NO_DOM, (m, r) => `return ${r}.isSupported=!1,${["sanitize=s=>s", "addHook=()=>{}", "removeHook=()=>{}", "removeHooks=()=>{}", "removeAllHooks=()=>{}", "setConfig=()=>{}", "clearConfig=()=>{}"].map(f => `${r}.${f}`).join(",")},${r};`);
  const ctx = { console: { log() {}, info() {}, warn() {}, error() {}, debug() {} }, setTimeout, clearTimeout, queueMicrotask, structuredClone, URL, TextEncoder, TextDecoder };
  ctx.globalThis = ctx; ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: "mermaid.min.js" });
  const m = ctx.__esbuild_esm_mermaid_nm?.mermaid?.default;
  if (!m || typeof m.parse !== "function") throw new MermaidError(`${file}: no mermaid.parse after load`);
  m.initialize({ startOnLoad: false, securityLevel: "loose" });
  return m;
}

// Parser token names, as the characters a writer typed.
const TOKENS = { PS: "(", PE: ")", SQS: "[", SQE: "]", DIAMOND_START: "{", DIAMOND_STOP: "}", PIPE: "|", TAGSTART: "<", TAGEND: ">", STR: "a quoted string", NEWLINE: "end of line", EOF: "end of block", LINK: "an arrow", COLON: ":", SEMI: ";" };
const LABEL_CHARS = ["(", ")", "[", "]", "{", "}", "|", "<", ">"];

// One parse error in one line: the line of the block, its text, and what the parser expected.
export function describeError(message, code) {
  const msg = String(message || "").trim();
  const lines = msg.split("\n").map(l => l.trim()).filter(Boolean);
  const at = msg.match(/on line (\d+)/);
  const line = at ? Number(at[1]) : null;
  const src = line ? (String(code).split("\n")[line - 1] || "").trim() : "";
  const got = msg.match(/got '([^']+)'/);
  const expecting = msg.match(/Expecting (.+?), got/);
  let what;
  const past = line && line > String(code).replace(/\n+$/, "").split("\n").length;
  if (past) {
    what = "the block ends too early: a subgraph, loop, alt, or opt block needs its 'end'";
  } else if (got) {
    const tok = TOKENS[got[1]];
    what = `unexpected ${tok ? `"${tok}"` : got[1]}`;
    if (tok && LABEL_CHARS.includes(tok)) what += `; a label that holds ( ) [ ] { } or | needs double quotes: id["text (x)"]`;
    else if (got[1] === "NEWLINE" || got[1] === "EOF") what += "; the line or the block ends too early (a missing label, ':' text, or 'end')";
    else if (got[1] === "LINK") what += "; an arrow needs a node on each side";
  } else {
    what = lines[0].replace(/\s*\|.*$/, "").slice(0, 160);
  }
  return { line, text: src, message: what };
}

// Parse each item ({ what, code }) in this process. Returns the errors as strings, and the
// index of each item that failed.
export async function parseAll(items, file = MERMAID_BUNDLE) {
  const m = loadMermaid(file);
  const errors = [], bad = [];
  for (const [i, { what, code }] of items.entries()) {
    try { await m.parse(code); }
    catch (e) {
      bad.push(i);
      const d = describeError(e?.message || e, code);
      errors.push(`${what}: mermaid syntax error${d.line ? ` on line ${d.line} of the block` : ""}${d.text ? ` ("${d.text.slice(0, 80)}")` : ""}: ${d.message}`);
    }
  }
  return { errors, bad };
}

// A block that parsed once parses again with the same bundle: the cache keeps an empty file for
// each good block, named by a hash of the bundle and the code. Only good blocks are kept, so a
// lost cache costs time, never a wrong pass.
export const CACHE_DIR = path.join(os.tmpdir(), "alper-mermaid-ok");
let bundleId = null;
const blockKey = code => {
  bundleId ??= (() => { const st = fs.statSync(MERMAID_BUNDLE); return `${st.size}:${st.mtimeMs}`; })();
  return crypto.createHash("sha256").update(bundleId + "\0" + code).digest("hex").slice(0, 32);
};
const cached = code => { try { return fs.existsSync(path.join(CACHE_DIR, blockKey(code))); } catch { return false; } };
const remember = codes => {
  try { fs.mkdirSync(CACHE_DIR, { recursive: true }); for (const c of codes) fs.writeFileSync(path.join(CACHE_DIR, blockKey(c)), ""); } catch { /* a cache that cannot write only costs time */ }
};

// Sync, for the CLI's checks: parse the items in a child process. Returns the errors as strings.
export function checkMermaid(items) {
  const list = (items || []).filter(i => i && String(i.code || "").trim() && !cached(i.code));
  if (!list.length) return [];
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { input: JSON.stringify(list), encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new MermaidError(`the mermaid check failed to run: ${(r.stderr || r.error?.message || "").trim().split("\n")[0]}`);
  const { errors, bad } = JSON.parse(r.stdout);
  remember(list.filter((_, i) => !bad.includes(i)).map(i => i.code));
  return errors;
}

// Each ```mermaid block of a markdown text, as items for checkMermaid. `what` names the
// document; a block is named by the "## " or "### " heading above it, when there is one.
export function markdownItems(text, what) {
  const items = [];
  let heading = null, fence = null, start = 0, buf = [];
  String(text || "").replace(/\r\n?/g, "\n").split("\n").forEach((line, i) => {
    if (fence === null) {
      const h = line.match(/^#{2,3} +(.*?)\s*$/);
      if (h) heading = h[0].trim();
      const f = line.match(/^(```|~~~)\s*mermaid\b/);
      if (f) { fence = f[1]; start = i + 1; buf = []; }
      else if (/^(```|~~~)/.test(line)) fence = line.slice(0, 3) + "other";
    } else if (fence.endsWith("other")) {
      if (line.startsWith(fence.slice(0, 3))) fence = null;
    } else if (line.startsWith(fence)) {
      items.push({ what: `${what}${heading ? ` "${heading}"` : ""} (block at line ${start})`, code: buf.join("\n") });
      fence = null;
    } else buf.push(line);
  });
  return items;
}

// Each <pre class="mermaid"> or <div class="mermaid"> of an HTML body, unescaped, as items.
export function htmlItems(text, what) {
  const items = [];
  const re = /<(pre|div)\b[^>]*class\s*=\s*["'][^"']*\bmermaid\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/gi;
  for (const m of String(text || "").matchAll(re)) {
    const line = String(text).slice(0, m.index).split("\n").length;
    const code = m[2].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
    items.push({ what: `${what} (mermaid block at line ${line})`, code });
  }
  return items;
}

// Child process: the items as JSON on stdin, the errors as JSON on stdout.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const input = fs.readFileSync(0, "utf8");
  parseAll(JSON.parse(input || "[]"))
    .then(r => { process.stdout.write(JSON.stringify(r)); })
    .catch(e => { process.stderr.write(String(e?.message || e) + "\n"); process.exitCode = 1; });
}
