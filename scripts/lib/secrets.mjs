// The secret scan. alper commit and alper hub-commit run it on the staged change, so a
// key, a token, or a private key file never reaches a commit. It reads only the added
// lines, and it has no dependencies. Each rule aims at few false positives: a rule that
// fires on test data stops the build for nothing.
//
// The developer allows a path with `secrets.allow` in alper.yaml: a list of globs, for
// example [test/fixtures/**, "**/*.snap"]. builder never writes in the hub, so an agent
// cannot allow its own leak.

import fs from "node:fs";
import path from "node:path";
import { git, isRepo } from "./git.mjs";

// --------------------------------------------------------------- rules

// Files that hold secrets by their name. A template of one (.env.example) is fine.
const FILE_RULES = [
  { rule: "env file", test: f => /^\.env(\..+)?$/.test(f) && !/\.(example|sample|template|dist|defaults?|schema)$/.test(f) },
  { rule: "private key file", test: f => /^id_(rsa|dsa|ecdsa|ed25519)$/.test(f) || /\.(pem|key|p12|pfx|jks|keystore)$/.test(f) },
];

// Lines that hold a secret by their content. The order matters: the first match names the line.
const LINE_RULES = [
  { rule: "private key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/ },
  { rule: "AWS access key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { rule: "GitHub token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/ },
  { rule: "GitLab token", re: /\bglpat-[A-Za-z0-9_-]{20,}\b/ },
  { rule: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { rule: "Stripe live key", re: /\b[rs]k_live_[A-Za-z0-9]{20,}\b/ },
  { rule: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { rule: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { rule: "OpenAI API key", re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{40,}/ },
  { rule: "npm token", re: /\bnpm_[A-Za-z0-9]{36}\b|_authToken=[A-Za-z0-9_-]{20,}/ },
  { rule: "password in a URL", re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]+:([^\s@/'"]{3,})@([^\s/:'"]+)/i, check: m => !placeholder(m[1]) && !localHost(m[2]) },
  {
    rule: "secret in an assignment",
    re: /\b[\w.-]*(?:api[_-]?key|secret|token|passw(?:or)?d|private[_-]?key|access[_-]?key|client[_-]?secret)(?![a-z])[\w.-]*["']?\s*[:=]\s*["'`]([^"'`\s]{16,})["'`]/i,
    check: m => !placeholder(m[1]) && entropy(m[1]) >= 3.5,
  },
];

const placeholder = v => /^(?:\$\{|\$\(|\{\{|<|%|\*+$|x{3,}|\.{3})|password|changeme|example|dummy|fake|placeholder|secret|your[_-]|test|sample|redacted|process\.env|import\.meta/i.test(v);
const localHost = h => /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal|[\w.-]*example\.(?:com|org|net)|db|postgres|mysql|redis|mongo)$/i.test(h);

// Shannon entropy in bits for each character. A random key is above 3.5; a word is below.
export function entropy(s) {
  const n = {};
  for (const c of s) n[c] = (n[c] || 0) + 1;
  return Object.values(n).reduce((e, k) => e - (k / s.length) * Math.log2(k / s.length), 0);
}

// ---------------------------------------------------------------- globs

// A glob as in .gitignore: "*" stays in one folder, "**" crosses folders, and a glob
// with no "/" matches the file name in any folder.
export function globToRegex(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      i++;
      if (glob[i + 1] === "/") { i++; re += "(?:.*/)?"; } else re += ".*";
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(glob.includes("/") ? `^${re}$` : `(?:^|/)${re}$`);
}

export const allowList = config => {
  const a = config?.secrets?.allow;
  return (Array.isArray(a) ? a : a ? [a] : []).map(String);
};

// --------------------------------------------------------------- scan

const mask = v => (v.length <= 8 ? "****" : `${v.slice(0, 4)}…(${v.length} chars)`);

// Scan text lines. Each line is { file, line, text }. Returns the findings.
export function scanLines(lines, files = [], allow = []) {
  const allowed = allow.map(globToRegex);
  const skip = f => allowed.some(re => re.test(f));
  const found = [];
  for (const f of files) {
    if (skip(f)) continue;
    const base = f.split("/").pop();
    const hit = FILE_RULES.find(r => r.test(base));
    if (hit) found.push({ file: f, line: null, rule: hit.rule, hint: base });
  }
  for (const { file, line, text } of lines) {
    if (skip(file)) continue;
    for (const r of LINE_RULES) {
      const m = text.match(r.re);
      if (m && (!r.check || r.check(m))) { found.push({ file, line, rule: r.rule, hint: mask(m[1] || m[0]) }); break; }
    }
  }
  return found;
}

// The added lines of the staged change in one git repo, with their line numbers.
export function stagedLines(dir) {
  const diff = git(dir, ["diff", "--cached", "-U0", "--no-color", "--no-ext-diff", "--no-renames"]).out;
  const lines = [];
  let file = null, n = 0;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+++ ")) { file = l === "+++ /dev/null" ? null : l.slice(6); continue; }
    if (l.startsWith("@@")) { const m = l.match(/\+(\d+)/); n = m ? Number(m[1]) : 0; continue; }
    if (file && l.startsWith("+")) lines.push({ file, line: n++, text: l.slice(1) });
  }
  const files = git(dir, ["diff", "--cached", "--name-only", "--diff-filter=ACMR"]).out.split("\n").filter(Boolean);
  return { lines, files };
}

export function scanStaged(dir, config) {
  const { lines, files } = stagedLines(dir);
  return scanLines(lines, files, allowList(config));
}

// The files that git tracks at HEAD in one repo, scanned whole. For the hub: a secret
// that is already in a commit. Binary files and files over 1 MB are skipped.
export function scanTracked(dir, config) {
  if (!isRepo(dir)) return { repo: false, files: 0, skipped: 0, findings: [] };
  const files = git(dir, ["ls-files", "-z"]).out.split("\0").filter(Boolean);
  const lines = [];
  let skipped = 0;
  for (const file of files) {
    const p = path.join(dir, file);
    let text;
    try { if (fs.statSync(p).size > 1024 * 1024) { skipped++; continue; } text = fs.readFileSync(p, "utf8"); } catch { continue; }
    if (text.includes("\0")) { skipped++; continue; }
    text.split(/\r?\n/).forEach((t, i) => lines.push({ file, line: i + 1, text: t }));
  }
  return { repo: true, files: files.length, skipped, findings: scanLines(lines, files, allowList(config)) };
}

export const describeFindings = list => list.map(f => `${f.file}${f.line ? `:${f.line}` : ""}: ${f.rule} (${f.hint})`);
