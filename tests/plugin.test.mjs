// The plugin's files agree with each other: manifests, skill and agent frontmatter,
// and every CLI command that a skill or agent names.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseDoc } from "../scripts/lib/frontmatter.mjs";
import { COMMANDS as CLI_COMMANDS } from "../scripts/alper.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = p => fs.readFileSync(path.join(ROOT, p), "utf8");

const COMMANDS = ["setup", "brainstorm", "prototype", "spec", "build", "status", "dashboard"];
const INTERNAL = ["commit", "tdd", "patterns", "review", "judge-rules", "writing-for-agents"];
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
