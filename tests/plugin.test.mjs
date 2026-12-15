// The plugin's files agree with each other: manifests, skill and agent frontmatter,
// and every CLI command that a skill or agent names.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseDoc } from "../scripts/lib/frontmatter.mjs";
import { COMMANDS as CLI_COMMANDS } from "../scripts/alper.mjs";
import { dashboardVersion } from "../scripts/lib/dashboard.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = p => fs.readFileSync(path.join(ROOT, p), "utf8");

const COMMANDS = ["setup", "brainstorm", "prototype", "spec", "build", "status", "dashboard", "hub-sanitization", "handoff", "pull-request", "improve-codebase"];
const INTERNAL = ["commit", "tdd", "patterns", "review", "judge-rules", "writing-for-agents", "html"];
const AGENTS = ["explorer", "architect", "builder", "tester", "spec-reviewer", "standards-reviewer", "judge", "designer"];

test("manifests parse", () => {
  const p = JSON.parse(read(".claude-plugin/plugin.json"));
  assert.equal(p.name, "alper");
  const m = JSON.parse(read(".claude-plugin/marketplace.json"));
  assert.equal(m.plugins[0].name, "alper");
});

test("skills: one folder each, frontmatter name matches, internal skills are hidden", () => {
  for (const s of [...COMMANDS, ...INTERNAL]) {
    const { data, body } = parseDoc(read(`skills/${s}/SKILL.md`));
    assert.equal(data.name, s);
    assert.ok(data.description && data.description.length > 40, `${s} needs a description`);
    assert.ok(body.trim().length > 200, `${s} has a body`);
    if (INTERNAL.includes(s)) assert.equal(data["user-invocable"], false, `${s} is internal`);
    else assert.notEqual(data["user-invocable"], false, `${s} is a command`);
  }
  assert.equal(parseDoc(read("skills/build/SKILL.md")).data["disable-model-invocation"], true);
});

test("agents: name, tools, and a default model", () => {
  for (const a of AGENTS) {
    const { data } = parseDoc(read(`agents/${a}.md`));
    assert.equal(data.name, a);
    assert.ok(data.tools, `${a} has tools`);
    assert.ok(["haiku", "sonnet", "opus"].includes(data.model), `${a} has a default model`);
  }
  const readOnly = ["spec-reviewer", "standards-reviewer", "judge"];
  for (const a of readOnly) assert.ok(!/\b(Write|Edit)\b/.test(parseDoc(read(`agents/${a}.md`)).data.tools), `${a} is read only`);
});

test("every CLI command named in a skill or agent exists", () => {
  const known = new Set(CLI_COMMANDS);
  const files = [
    ...[...COMMANDS, ...INTERNAL].map(s => `skills/${s}/SKILL.md`),
    ...fs.readdirSync(path.join(ROOT, "skills", "prototype")).map(f => `skills/prototype/${f}`),
    ...AGENTS.map(a => `agents/${a}.md`),
  ];
  const missing = [];
  for (const f of files) {
    for (const m of read(f).matchAll(/`(?:alper|cli) ([a-z][a-z-]+)/g)) if (!known.has(m[1])) missing.push(`${f}: ${m[1]}`);
  }
  assert.deepEqual(missing, []);
});

test("skill links to plugin files resolve", () => {
  const bad = [];
  for (const s of [...COMMANDS, ...INTERNAL]) {
    const dir = path.join(ROOT, "skills", s);
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".md"))) {
      const text = fs.readFileSync(path.join(dir, f), "utf8");
      for (const m of text.matchAll(/\]\(([^)#\s]+\.(?:md|yaml))\)/g)) if (!fs.existsSync(path.resolve(dir, m[1]))) bad.push(`${s}/${f} -> ${m[1]}`);
      for (const m of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+\.(?:md|mjs|yaml))/g)) if (!fs.existsSync(path.join(ROOT, m[1]))) bad.push(`${s}/${f} -> ${m[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});

// The page's own files besides the template: its CSS and its ES modules, sorted.
const uiFiles = () => fs.readdirSync(path.join(ROOT, "scripts/dashboard"), { recursive: true })
  .map(f => String(f).split(path.sep).join("/")).filter(f => /\.(js|css)$/.test(f)).sort();

// The dashboard page carries its own version. A change to any of its files (the template,
// its CSS, its ES modules) without a version bump fails here. The record holds the version
// and a hash of the files with the version tag taken out, so the tag alone cannot satisfy it.
test("dashboard: a change to the page's files comes with a version bump", () => {
  const RECORD = "tests/dashboard-version.json";
  const tpl = read("scripts/dashboard/template.html").replace(/\r\n/g, "\n");
  const version = dashboardVersion(tpl);
  assert.match(version || "", /^\d+\.\d+\.\d+$/, "the template has an alper-dashboard-version meta tag");
  const hash = crypto.createHash("sha256").update(tpl.replace(/<meta name="alper-dashboard-version"[^>]*>/, ""));
  for (const rel of uiFiles()) hash.update("\0" + rel + "\0").update(read("scripts/dashboard/" + rel).replace(/\r\n/g, "\n"));
  const sha256 = hash.digest("hex");
  const rec = JSON.parse(read(RECORD));
  const update = `Then set ${RECORD} to ${JSON.stringify({ version, sha256 })}`;
  if (version === rec.version) {
    assert.equal(sha256, rec.sha256, `The dashboard's files changed, but its version is still ${version}. Bump alper-dashboard-version in scripts/dashboard/template.html, then update ${RECORD}.`);
  } else {
    const [a, b] = [version, rec.version].map(v => v.split(".").map(Number));
    assert.ok(a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2]))), `The dashboard version went from ${rec.version} to ${version}. It must go up.`);
    assert.fail(`The dashboard version is now ${version}. ${update}`);
  }
});

// Every .md file of every skill.
const skillFiles = () => [...COMMANDS, ...INTERNAL].flatMap(s =>
  fs.readdirSync(path.join(ROOT, "skills", s)).filter(f => f.endsWith(".md")).map(f => `skills/${s}/${f}`));

// The field names of an agent's brief table: the backticked names in the first column.
const briefFields = agent => {
  const text = read(`agents/${agent}.md`);
  const table = text.slice(text.indexOf("## The brief"), text.indexOf("\n## ", text.indexOf("## The brief") + 5));
  const fields = new Set();
  for (const row of table.split("\n").filter(l => l.startsWith("| `")))
    for (const m of row.split("|")[1].matchAll(/`([^`]+)`/g)) fields.add(m[1]);
  return fields;
};

test("each brief field that a skill passes is in the agent's brief table", () => {
  const bad = [];
  for (const f of skillFiles()) {
    for (const para of read(f).split(/\n\s*\n/)) {
      const agents = [...para.matchAll(/[Ss]tart (?:one |1 |\d+ )?`([a-z-]+)`/g)].map(m => m[1]).filter(a => AGENTS.includes(a));
      if (new Set(agents).size !== 1) continue;
      const fields = briefFields(agents[0]);
      const at = para.search(/[Bb]rief(?: for each| holds the same fields)?:/);
      if (at < 0) continue;
      let rest = para.slice(at);
      while (/\([^()]*\)/.test(rest)) rest = rest.replace(/\([^()]*\)/g, "");
      rest = rest.split(/\.\s|\n\s*\d+\.\s/)[0];
      for (const m of rest.matchAll(/`([a-z][A-Za-z]*)(?::[^`]*)?`/g))
        if (!fields.has(m[1]) && !AGENTS.includes(m[1])) bad.push(`${f}: ${agents[0]} has no brief field "${m[1]}"`);
    }
  }
  assert.deepEqual(bad, []);
});

test("each numbered step of a skill ends on a check", () => {
  const bad = [];
  // writing-for-agents numbers its rules, not steps.
  for (const f of skillFiles().filter(f => !f.includes("writing-for-agents"))) {
    const parts = read(f).replace(/```[\s\S]*?```/g, "").split(/\n(?=## )/);
    for (const p of parts) {
      const head = p.split("\n")[0];
      if (!/^## \d+\./.test(head)) continue;
      if (!/Done when|Check:|The step ends when|ends when|Then go to|go to step/.test(p)) bad.push(`${f}: ${head}`);
    }
  }
  assert.deepEqual(bad, []);
});
