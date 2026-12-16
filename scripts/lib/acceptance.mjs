// The acceptance check's scripts: their syntax check, their fingerprint, and the dry run.
// The tester writes the scripts with its own tools; the CLI checks them and runs the dry run,
// so the dry run's record does not depend on the tester's word.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { readDoc, writeDoc, setSection } from "./frontmatter.mjs";
import { stamp } from "./state.mjs";

export class CheckError extends Error {}

export const DRY_ENV = "ALPER_CHECK_DRY";
export const DRY_TIMEOUT_S = 600;
const OUTPUT_LINES = 40;
const SKIP_DIRS = new Set(["node_modules", ".git"]);

// Every file of the acceptance folder except check.md, as paths from the folder, sorted.
function scriptFiles(dir) {
  const out = [];
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(r); }
      else if (e.isFile() && r !== "check.md") out.push(r);
    }
  };
  if (fs.existsSync(dir)) walk("");
  return out.sort();
}

// A fingerprint of the check: its command and every script file. A dry run records it,
// so a change to the check after its dry run shows.
export function checkHash(dir, command) {
  const h = crypto.createHash("sha256").update(String(command || "")).update("\0");
  for (const f of scriptFiles(dir)) h.update(f).update("\0").update(fs.readFileSync(path.join(dir, f))).update("\0");
  return h.digest("hex").slice(0, 12);
}

// Whether `bash` runs here. On Windows, the `bash` on the PATH can be a WSL stub with no distribution.
let bashOk;
function hasBash() {
  if (bashOk === undefined) {
    const r = spawnSync("bash", ["-c", "echo ok"], { encoding: "utf8", windowsHide: true, timeout: 15000 });
    bashOk = !r.error && r.status === 0 && r.stdout.trim() === "ok";
  }
  return bashOk;
}

// The ESM errors of a .js file that node parses as CommonJS (no module syntax detection before Node 22).
const ESM_IN_CJS = /Cannot use import statement|Unexpected token 'export'|import\.meta/;

const short = text => String(text || "").replace(/\r\n?/g, "\n").split("\n").map(l => l.trim()).filter(Boolean).slice(0, 6).join(" | ");

// Syntax check of each script: node --check for .mjs, .cjs, and .js; bash -n for .sh.
// Returns { errors, warnings }. An error names the file and the parser's message.
export function syntaxCheck(dir) {
  const errors = [], warnings = [];
  for (const f of scriptFiles(dir)) {
    const file = path.join(dir, f);
    const ext = path.extname(f).toLowerCase();
    if ([".mjs", ".cjs", ".js"].includes(ext)) {
      const r = spawnSync(process.execPath, ["--check", file], { encoding: "utf8", windowsHide: true });
      if (r.status !== 0 && !(ext === ".js" && ESM_IN_CJS.test(r.stderr))) errors.push(`${f}: ${short(r.stderr) || "node --check failed"}`);
    } else if (ext === ".sh") {
      if (!hasBash()) { warnings.push(`${f}: no working bash here, so its syntax was not checked`); continue; }
      // The script goes on stdin: a WSL bash cannot read a Windows path.
      const r = spawnSync("bash", ["-n"], { input: fs.readFileSync(file, "utf8"), encoding: "utf8", windowsHide: true });
      if (r.status !== 0) errors.push(`${f}: ${short(r.stderr) || "bash -n failed"}`);
    }
  }
  return { errors, warnings };
}

// Refuse a check whose scripts do not parse. Nothing is written then.
export function refuseBadSyntax(dir) {
  const { errors, warnings } = syntaxCheck(dir);
  if (errors.length) throw new CheckError(`a script of the check does not parse; fix it and run the command again: ${errors.join("; ")}`);
  return warnings;
}

// The dry run: run the check's command from the hub with ALPER_CHECK_DRY=1, before the
// milestone's code exists. The script checks its preconditions, runs each step that needs
// no new code, and prints SKIP for the others. The result goes to check.md: the `dry`
// field (time, exit code, fingerprint) and the "Dry run" section (the last lines of output).
// A failed dry run is a record, not a refusal: the tester fixes the check and runs it again.
export function runDry(hub, dir, { timeoutS = DRY_TIMEOUT_S } = {}) {
  const file = path.join(dir, "check.md");
  if (!fs.existsSync(file)) throw new CheckError(`no check.md in ${dir}; write it first with alper acceptance write`);
  const { data, body } = readDoc(file);
  if (data.kind !== "script") throw new CheckError(`a dry run runs only a script check; this check is ${data.kind || "of no kind"}`);
  const warnings = refuseBadSyntax(dir);
  const started = Date.now();
  const r = spawnSync(String(data.command), {
    cwd: hub, shell: true, encoding: "utf8", windowsHide: true,
    env: { ...process.env, [DRY_ENV]: "1" }, timeout: timeoutS * 1000, maxBuffer: 64 * 1024 * 1024,
  });
  const timedOut = !!(r.error && r.error.code === "ETIMEDOUT");
  const exit = timedOut ? null : r.status;
  const output = `${r.stdout || ""}${r.stderr ? (r.stdout ? "\n" : "") + r.stderr : ""}`.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  const tail = output.split("\n").slice(-OUTPUT_LINES).join("\n");
  const at = stamp(started);
  const ticks = Math.max(3, ...[...tail.matchAll(/`+/g)].map(m => m[0].length + 1));
  const fence = "`".repeat(ticks);
  const text = [`- Date: ${at}`, `- Exit: ${timedOut ? `timeout after ${timeoutS} s` : exit}`, ...(tail ? ["", fence + "text", tail, fence] : [])].join("\n");
  const hash = checkHash(dir, data.command);
  writeDoc(file, { ...data, dry: { at: new Date(started).toISOString(), exit, hash } }, setSection(body, "Dry run", text, "Last run"));
  return { file, at, exit, ok: exit === 0, timedOut, warnings };
}

// Why a live check cannot enter accepting, or null. Only a script check needs a dry run,
// and the dry run must be of the check as it is now.
export function dryRunGap(dir) {
  const file = path.join(dir, "check.md");
  if (!fs.existsSync(file)) return null;
  const { data } = readDoc(file);
  if (data.kind !== "script") return null;
  if (!data.dry || !data.dry.hash) return "its script check has no dry run";
  if (data.dry.hash !== checkHash(dir, data.command)) return "its script check changed after its dry run";
  return null;
}
