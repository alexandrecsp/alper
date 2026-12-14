// A product's inventory for /alper:knowledge's catalog: facts that hold in any stack, cut into
// areas that one explorer each can read. No LLM, no stack-specific pattern: the files git
// tracks, their lines, which look like tests, doubt comments, and recent commits. Entry points
// are not here on purpose: finding them needs each stack's idioms, so the explorers find them.
import fs from "node:fs";
import path from "node:path";
import { git } from "./git.mjs";

export const DEFAULT_BUDGET = 40000; // lines of code in one area: a guess, to tune on real runs
export const DEFAULT_DAYS = 90;
const MAX_BYTES = 1024 * 1024;       // a bigger file is data or generated: counted, not read
const DOUBT_RE = /\b(TODO|FIXME|HACK|XXX)\b/;

// Test conventions of many languages: a test folder, or a test file name.
// tests/, spec/, __tests__/, e2e/ | foo_test.go, test_foo.py, foo.test.ts, foo_spec.rb, FooTest.java, FooTests.cs
const TEST_DIR_RE = /(^|\/)(tests?|specs?|__tests__|__mocks__|mocks?|fixtures?|e2e|testing|test[-_]?utils?|stories|cypress|playwright)\//i;
const TEST_FILE_RE = /(^test_|_test\.|\.test\.|_spec\.|\.spec\.|[a-z0-9]Tests?\.[a-z]+$)/;
export const isTest = p => TEST_DIR_RE.test(p) || TEST_FILE_RE.test(path.posix.basename(p));

// Formats that hold no business logic in any stack: docs, styles, snapshots, lock files.
// Config and schema formats (.yaml, .json, .sql, .xml) stay: they can declare entry points.
// A dot file or folder (.github/, .eslintrc) holds the tools' config, not the product's.
const NO_LOGIC_RE = /\.(md|mdx|rst|txt|adoc|css|scss|sass|less|snap|lock|csv|svg|map)$|(^|\/)(LICENSE|CHANGELOG|NOTICE)[^/]*$|-lock\.(json|yaml)$|(^|\/)\.[^/]+(\/|$)/i;
export const isLogic = p => !isTest(p) && !NO_LOGIC_RE.test(p);

// One repo: a record per tracked text file.
export function scanRepo(dir, { days = DEFAULT_DAYS } = {}) {
  const ls = git(dir, ["ls-files", "-z"]).out.split("\0").filter(Boolean);
  const commits = {};
  const log = git(dir, ["log", `--since=${days}.days`, "--name-only", "--format=%x00", "--no-renames"], { allowFail: true });
  if (log.ok) for (const block of log.out.split("\0")) {
    for (const f of new Set(block.split("\n").map(s => s.trim()).filter(Boolean))) commits[f] = (commits[f] || 0) + 1;
  }
  const files = [], skipped = { binary: 0, large: 0, missing: 0 };
  for (const p of ls) {
    let st;
    try { st = fs.statSync(path.join(dir, p)); } catch { skipped.missing++; continue; }
    if (!st.isFile()) { skipped.missing++; continue; }
    if (st.size > MAX_BYTES) { skipped.large++; continue; }
    const buf = fs.readFileSync(path.join(dir, p));
    if (buf.subarray(0, 8000).includes(0)) { skipped.binary++; continue; }
    const text = buf.toString("utf8");
    let lines = 0, doubts = 0;
    for (const l of text.split("\n")) { if (l.trim()) lines++; if (DOUBT_RE.test(l)) doubts++; }
    files.push({ path: p, ext: path.posix.extname(p).toLowerCase() || path.posix.basename(p), lines, test: isTest(p), doubts, commits: commits[p] || 0 });
  }
  return { files, skipped };
}

function sum(files) {
  const s = { files: files.length, lines: 0, testFiles: 0, testLines: 0, doubts: 0, commits: 0 };
  const ext = {};
  for (const f of files) {
    s.lines += f.lines; s.doubts += f.doubts; s.commits += f.commits;
    if (f.test) { s.testFiles++; s.testLines += f.lines; }
    ext[f.ext] = (ext[f.ext] || 0) + f.lines;
  }
  s.exts = Object.entries(ext).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([e]) => e);
  return s;
}

// Cut one repo's files into areas of at most `budget` lines, where the folders allow it.
// A folder over the budget is split into its sub-folders; its own files form one piece.
// Small pieces of the same folder are packed together, so the areas stay few.
export function cutAreas(files, budget = DEFAULT_BUDGET) {
  const areas = [];
  const walk = (prefix, list) => {
    const total = list.reduce((n, f) => n + f.lines, 0);
    if (total <= budget || !list.some(f => f.path.slice(prefix.length).includes("/"))) {
      areas.push({ paths: [prefix || "."], list });
      return;
    }
    const groups = new Map();
    for (const f of list) {
      const rest = f.path.slice(prefix.length);
      const i = rest.indexOf("/");
      const key = i < 0 ? "" : rest.slice(0, i + 1);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    }
    const pieces = [];
    for (const [key, sub] of groups) {
      const lines = sub.reduce((n, f) => n + f.lines, 0);
      if (key && lines > budget) walk(prefix + key, sub);
      else pieces.push({ path: key ? prefix + key : prefix + "*", lines, list: sub });
    }
    // Pack the small pieces, biggest first, into areas under the budget.
    pieces.sort((a, b) => b.lines - a.lines);
    const bins = [];
    for (const p of pieces) {
      const bin = bins.find(b => b.lines + p.lines <= budget);
      if (bin) { bin.paths.push(p.path); bin.lines += p.lines; bin.list.push(...p.list); }
      else bins.push({ paths: [p.path], lines: p.lines, list: [...p.list] });
    }
    for (const b of bins) areas.push({ paths: b.paths, list: b.list });
  };
  walk("", files);
  return areas.map(a => ({ paths: a.paths, ...sum(a.list) }));
}

// The inventory of the named repos: { repo: dir }. Area ids run A1, A2, ... across repos,
// biggest first in each repo, so a brief can name an area and the check can count it.
export function inventory(repoDirs, { budget = DEFAULT_BUDGET, days = DEFAULT_DAYS } = {}) {
  const repos = [], areas = [];
  let n = 0;
  for (const [repo, dir] of Object.entries(repoDirs)) {
    const head = git(dir, ["rev-parse", "HEAD"], { allowFail: true }).out.slice(0, 9) || null;
    const { files, skipped } = scanRepo(dir, { days });
    // Only logic files make areas. Tests are evidence of a unit: each explorer finds its
    // area's tests. The repo totals still count every file.
    const logic = files.filter(f => isLogic(f.path));
    const cut = cutAreas(logic, budget).sort((a, b) => b.lines - a.lines);
    for (const a of cut) areas.push({ id: `A${++n}`, repo, ...a });
    repos.push({ repo, head, ...sum(files), logicFiles: logic.length, logicLines: logic.reduce((s, f) => s + f.lines, 0), skipped, areas: cut.length });
  }
  return { budget, days, repos, areas };
}

// The map for /alper:improve-codebase: the whole app cut into areas (the same cut as the
// inventory), each with its recent changes, so a survey can cover all of it and say what it
// did not read. A deeper module pays back where the code keeps changing, so the areas come
// hottest first. Churn alone misses large, stable code, so the map also lists the biggest
// folders that did not change. `changes` counts commits per file; a folder or an area sums
// its files' counts, so one commit that touches 3 of its files counts 3 there.
export const DEFAULT_TOP = 15;
const TOP_FOLDERS = 5;
const FEW_COMMITS = 10; // fewer commits in the window: churn says little about the repo

export function hotspots(repoDirs, { days = DEFAULT_DAYS, top = DEFAULT_TOP, budget = DEFAULT_BUDGET } = {}) {
  const repos = [], areas = [];
  let n = 0;
  const byChange = (a, b) => b.changes - a.changes || b.lines - a.lines || (a.path || "").localeCompare(b.path || "");
  for (const [repo, dir] of Object.entries(repoDirs)) {
    const count = git(dir, ["rev-list", "--count", `--since=${days}.days`, "HEAD"], { allowFail: true });
    const commits = count.ok ? Number(count.out) || 0 : 0;
    const logic = scanRepo(dir, { days }).files.filter(f => isLogic(f.path));
    const changed = logic.filter(f => f.commits > 0);
    const files = changed.map(f => ({ path: f.path, changes: f.commits, lines: f.lines })).sort(byChange).slice(0, top);
    const folders = new Map();
    for (const f of logic) {
      const d = path.posix.dirname(f.path);
      const e = folders.get(d) || { path: d === "." ? "." : d + "/", changes: 0, files: 0, lines: 0 };
      e.changes += f.commits; e.files++; e.lines += f.lines;
      folders.set(d, e);
    }
    const all = [...folders.values()];
    const hot = all.filter(f => f.changes > 0).sort(byChange).slice(0, TOP_FOLDERS);
    const cold = all.filter(f => !f.changes).sort((a, b) => b.lines - a.lines || a.path.localeCompare(b.path)).slice(0, TOP_FOLDERS);
    const cut = cutAreas(logic, budget).map(a => ({ repo, paths: a.paths, files: a.files, lines: a.lines, changes: a.commits }));
    cut.sort((a, b) => b.changes - a.changes || b.lines - a.lines);
    for (const a of cut) areas.push({ id: `A${++n}`, ...a });
    repos.push({
      repo, commits, logicFiles: logic.length, logicLines: logic.reduce((s, f) => s + f.lines, 0),
      changedFiles: changed.length, files, folders: hot, cold, areas: cut.length,
    });
  }
  const quiet = repos.every(r => !r.changedFiles);
  const young = !quiet && repos.every(r => r.commits < FEW_COMMITS);
  return {
    days, top, budget, repos, areas,
    next: quiet
      ? `No logic file changed in ${days} days, so the changes rank nothing. Pick areas by size, run again with a larger --days, or ask the developer for a direction. List each area you do not survey in the review's coverage section.`
      : young
        ? `Fewer than ${FEW_COMMITS} commits in ${days} days: the changes rank little. Weigh each area's lines as much as its changes. List each area you do not survey in the review's coverage section.`
        : "The areas cover the whole app, hottest first. Pick up to 6: the hot areas, and a cold area when it is large or the hot code calls into it. List each area you do not survey in the review's coverage section. A direction from the developer wins over this list.",
  };
}
