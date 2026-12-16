// The CLI's contract with skills and agents, with no model: a strict option parser,
// and the next and ask lists in each JSON object output.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeProduct, alper } from "./fixture.mjs";
import { COMMANDS, OPTIONS, GLOBAL_OPTIONS, withContract } from "../scripts/alper.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("contract: each command has an option list", () => {
  assert.deepEqual(COMMANDS.filter(c => !OPTIONS[c]), [], "a command with no entry in OPTIONS");
  assert.deepEqual(Object.keys(OPTIONS).filter(c => !COMMANDS.includes(c)), [], "an OPTIONS entry with no command");
});

test("contract: each option that a command reads directly is in its list", () => {
  const src = fs.readFileSync(path.join(ROOT, "scripts", "alper.mjs"), "utf8");
  const body = src.slice(src.indexOf("const C = {"), src.indexOf("export const COMMANDS"));
  const at = [...body.matchAll(/^  ("?)([a-z][a-z-]*)\1: \(/gm)].map(m => [m[2], m.index]);
  const missing = [];
  at.forEach(([cmd, i], n) => {
    const chunk = body.slice(i, n + 1 < at.length ? at[n + 1][1] : body.length);
    const used = new Set([...chunk.matchAll(/opt\.([a-zA-Z_]+)/g)].map(m => m[1]).concat([...chunk.matchAll(/opt\["([\w-]+)"\]/g)].map(m => m[1])));
    if (/readInput\(opt\)/.test(chunk)) used.add("input");
    for (const o of used) if (!GLOBAL_OPTIONS.includes(o) && !OPTIONS[cmd].includes(o)) missing.push(`${cmd} --${o}`);
  });
  assert.deepEqual(missing, []);
});

test("contract: each option that a skill or agent passes to the CLI is in its command's list", () => {
  const files = ["skills", "agents"].flatMap(d => fs.readdirSync(path.join(ROOT, d), { recursive: true }).filter(f => f.endsWith(".md")).map(f => path.join(ROOT, d, f)));
  const bad = [];
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    // A command in a code span: `alper <cmd> ...` or `cli <cmd> ...`.
    for (const m of text.matchAll(/`(?:alper|cli) ([a-z][a-z-]*)([^`]*)`/g)) {
      const [, cmd, rest] = m;
      if (!OPTIONS[cmd]) continue;
      for (const o of rest.matchAll(/(?:^|\s)--([a-z][a-z-]*)/g)) {
        if (!GLOBAL_OPTIONS.includes(o[1]) && !OPTIONS[cmd].includes(o[1])) bad.push(`${path.relative(ROOT, f)}: ${cmd} --${o[1]}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test("contract: an unknown option exits 2, names the options the command takes, and runs nothing", () => {
  const fx = makeProduct();
  try {
    const before = fs.readFileSync(path.join(fx.hub, "repos", "api.yaml"), "utf8");
    const r = alper(fx.hub, "profile-set", "api", "testMode=no-tests", "--skip-checks");
    assert.equal(r.code, 2);
    assert.match(r.err, /profile-set takes no option --skip-checks; it takes --no-verify/);
    assert.equal(fs.readFileSync(path.join(fx.hub, "repos", "api.yaml"), "utf8"), before);
    assert.equal(alper(fx.hub, "spec-id", "x", "--force").code, 2);
    assert.equal(alper(fx.hub, "spec-id", "x").code, 0, "--hub is global");
  } finally { fx.cleanup(); }
});

test("contract: each JSON object output has next and ask as lists", () => {
  assert.deepEqual(withContract({ ok: true }), { ok: true, next: [], ask: [] });
  assert.deepEqual(withContract({ next: "Run x." }), { next: ["Run x."], ask: [] });
  assert.deepEqual(withContract({ next: ["a", "b"], ask: "Which one?" }), { next: ["a", "b"], ask: ["Which one?"] });
  assert.deepEqual(withContract([1, 2]), [1, 2], "a list stays a list");
  assert.equal(withContract("text"), "text");
  const fx = makeProduct();
  try {
    const r = alper(fx.hub, "config");
    assert.equal(r.code, 0);
    assert.deepEqual([r.json.next, r.json.ask], [[], []]);
  } finally { fx.cleanup(); }
});
