// Cost, estimate, and brake 7, on the fixture product with fake Claude Code session logs.
// The logs follow the shape that Claude Code writes (see scripts/lib/providers/claude-code.mjs).

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeProduct, makeSpec, alper } from "./fixture.mjs";
import { updateDoc, readDoc } from "../scripts/lib/frontmatter.mjs";
import { priceOf, activeMinutes } from "../scripts/lib/cost.mjs";
import { encodeProject } from "../scripts/lib/providers/claude-code.mjs";
import { getProvider } from "../scripts/lib/providers/index.mjs";

const ok = r => { assert.equal(r.code, 0, r.err || r.out); return r; };
const MIN = 60000;
const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const iso = ms => new Date(ms).toISOString();
const OPUS = "claude-opus-5-5", SONNET = "claude-sonnet-5-5";

const cmd = (at, name, args) => JSON.stringify({ type: "user", timestamp: iso(at), message: { role: "user", content: `<command-message>alper:${name}</command-message>\n<command-name>/alper:${name}</command-name>\n<command-args>${args}</command-args>` } });
const msg = (at, id, model, output) => JSON.stringify({ type: "assistant", timestamp: iso(at), message: { id, role: "assistant", model, usage: { input_tokens: 0, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
const note = (at, text) => JSON.stringify({ type: "user", timestamp: iso(at), message: { role: "user", content: [{ type: "tool_result", content: text }] } });

// 100k output tokens: Opus $2, Sonnet $1. 50k Opus: $1.
function writeLogs(fx, id) {
  const dir = path.join(fx.root, "claude-projects", encodeProject(fx.hub));
  fs.mkdirSync(path.join(dir, "build-1", "subagents"), { recursive: true });
  fs.writeFileSync(path.join(dir, "plan-1.jsonl"), [
    cmd(T0 - 90 * MIN, "setup", "acme"),
    msg(T0 - 89 * MIN, "m-setup", OPUS, 50000), // not the spec's: setup
    cmd(T0 - 60 * MIN, "brainstorm", "customers want to save a card"),
    cmd(T0 - 60 * MIN, "brainstorm", "customers want to save a card"), // Claude Code writes a command twice
    msg(T0 - 59 * MIN, "m-plan", OPUS, 50000), // planning: $1
    note(T0 - 58 * MIN, `created .local/specs/${id}/brainstorm.md`),
  ].join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "build-1.jsonl"), [
    cmd(T0, "build", "001"),
    msg(T0 + 0.5 * MIN, "m-start", OPUS, 100000), // before the first phase change: M001 start, $2
    msg(T0 + 2 * MIN, "m-build", OPUS, 50000), // the same message twice: counted once, at its largest
    msg(T0 + 2 * MIN, "m-build", OPUS, 100000), // building, $2
    msg(T0 + 5 * MIN, "m-mystery", "claude-mystery-1", 1000), // no price
    msg(T0 + 12 * MIN, "m-accept", OPUS, 100000), // accepting, $2
    msg(T0 + 21 * MIN, "m-end", OPUS, 100000), // after done, same segment: M001 end, $2
  ].join("\n") + "\n");
  const sub = path.join(dir, "build-1", "subagents", "agent-b1.jsonl");
  fs.writeFileSync(sub, [msg(T0 + 3 * MIN, "s-1", SONNET, 100000), msg(T0 + 4 * MIN, "s-2", SONNET, 100000)].join("\n") + "\n"); // building, $2
  fs.writeFileSync(sub.replace(/\.jsonl$/, ".meta.json"), JSON.stringify({ agentType: "alper:builder" }));
  const msFile = path.join(fx.hub, ".local", "specs", id, "milestones", "M001", "milestone.md");
  updateDoc(msFile, { phases: [{ phase: "building", at: iso(T0 + 1 * MIN) }, { phase: "accepting", at: iso(T0 + 10 * MIN) }, { phase: "done", at: iso(T0 + 20 * MIN) }] });
  return path.join(fx.root, "claude-projects");
}

function setConfig(fx, extra) {
  const f = path.join(fx.hub, "alper.yaml");
  const base = fs.readFileSync(f, "utf8").split("\n# test\n")[0];
  fs.writeFileSync(f, base + "\n# test\n" + extra);
}

describe("cost", () => {
  let fx, id, saved;
  before(() => {
    fx = makeProduct();
    id = makeSpec(fx);
    ok(alper(fx.hub, "stage", id, "approved"));
    saved = process.env.ALPER_CLAUDE_PROJECTS;
    process.env.ALPER_CLAUDE_PROJECTS = writeLogs(fx, id);
    setConfig(fx, "provider: claude-code\n");
  });
  after(() => {
    if (saved === undefined) delete process.env.ALPER_CLAUDE_PROJECTS; else process.env.ALPER_CLAUDE_PROJECTS = saved;
    fx.cleanup();
  });

  test("a spec's cost: planning and build, by milestone, phase, model, and agent", () => {
    const c = ok(alper(fx.hub, "cost", id, "--json")).json;
    assert.equal(c.canMeasure, true);
    assert.equal(c.provider, "claude-code");
    assert.equal(c.sessions, 2);
    assert.equal(c.planning.usd, 1, "setup is not the spec's; the brainstorm that created the spec is");
    assert.equal(c.build.usd, 10);
    assert.equal(c.total.usd, 11);
    assert.deepEqual(Object.fromEntries(Object.entries(c.milestones.M001.phases).map(([k, b]) => [k, b.usd])), { start: 2, building: 4, accepting: 2, end: 2 });
    assert.equal(c.milestones.M001.agents["alper:builder"].usd, 2);
    assert.equal(c.models[SONNET].usd, 2);
    assert.equal(c.models[OPUS].output, 450000, "a repeated message counts once; setup is not counted");
    assert.deepEqual(c.unknownModels, ["claude-mystery-1"]);
    assert.equal(c.unattributed.messages, 0);
    assert.equal(c.build.activeMinutes, 4.5, "gaps over 5 minutes are idle");
    assert.ok(fs.existsSync(path.join(fx.hub, ".local", "specs", id, "cost.json")));
    const text = ok(alper(fx.hub, "cost", id)).out;
    assert.match(text, /total\s+\$11\.00/);
    assert.match(text, /alper:builder\s+\$2\.00/);
    assert.match(text, /No price for: claude-mystery-1/);
    const s = ok(alper(fx.hub, "status", id)).out;
    assert.match(s, /cost \$11\.00 \(planning \$1\.00 · build \$10\.00\)/);
    assert.match(s, /M001 .*\n.* · cost \$10\.00/);
  });

  test("estimate: no history, then the build cost of each ticket in the hub's measured specs", () => {
    ok(alper(fx.hub, "cost", id));
    const none = ok(alper(fx.hub, "estimate", id)).json;
    assert.deepEqual(none.history, []);
    assert.match(none.note, /No history yet/);
    ok(alper(fx.hub, "set-ticket", id, "M001", "T001", "status=done"));
    ok(alper(fx.hub, "set-ticket", id, "M001", "T002", "status=done"));
    const next = makeSpec(fx);
    const e = ok(alper(fx.hub, "estimate", next)).json;
    assert.equal(e.tickets, 4);
    assert.deepEqual(e.perTicket, { low: 5, median: 5, high: 5 });
    assert.deepEqual(e.usd, { low: 20, median: 20, high: 20 });
    fs.rmSync(path.join(fx.hub, ".local", "specs", next), { recursive: true, force: true });
    ok(alper(fx.hub, "set-ticket", id, "M001", "T001", "status=todo"));
    ok(alper(fx.hub, "set-ticket", id, "M001", "T002", "status=todo"));
  });

  test("brake 7: over budget stops the milestone; unblock needs more budget", () => {
    setConfig(fx, "provider: claude-code\nbudget:\n  milestone:\n    usd: 9\n");
    const r = alper(fx.hub, "frontier", id, "M001");
    assert.equal(r.code, 3);
    assert.match(r.json.result, /BRAKE 7/);
    assert.deepEqual(r.json.ready, []);
    const stop = readDoc(path.join(fx.hub, ".local", "specs", id, "milestones", "M001", "milestone.md")).data.stopReason;
    assert.equal(stop.brake, 7);
    assert.match(stop.text, /M001 cost \$10\.00; its budget is \$9\.00/);
    const refused = alper(fx.hub, "unblock", id, "M001", "--reason", "more money");
    assert.equal(refused.code, 1);
    assert.match(refused.err, /still over budget/);
    const u = ok(alper(fx.hub, "unblock", id, "M001", "--reason", "M001 has a large migration", "--budget", "+2")).json;
    assert.deepEqual([u.brake, u.budgetExtra], [7, { usd: 2, minutes: 0 }]);
    const b = ok(alper(fx.hub, "budget", id, "M001")).json;
    assert.deepEqual([b.on, b.over, b.limits.milestoneUsd, b.used.milestoneUsd], [true, false, 11, 10]);
    ok(alper(fx.hub, "frontier", id, "M001"));
    // the spec budget counts planning, and every milestone's extra
    setConfig(fx, "provider: claude-code\nbudget:\n  spec:\n    usd: 8\n");
    assert.match(ok(alper(fx.hub, "budget", id, "M001")).json.reasons[0], /001-saved-card cost \$11\.00; its budget is \$10\.00/);
  });

  test("brake 7 is off when the provider cannot measure, or finds no records", () => {
    setConfig(fx, "provider: devin\nbudget:\n  milestone:\n    usd: 1\n");
    const b = ok(alper(fx.hub, "budget", id, "M001")).json;
    assert.equal(b.on, false);
    assert.match(b.reason, /provider "devin" cannot measure cost; brake 7 is off/);
    ok(alper(fx.hub, "frontier", id, "M001"));
    assert.match(ok(alper(fx.hub, "cost", id)).out, /not available \(provider "devin" cannot measure cost\)/);
    setConfig(fx, "provider: claude-code\nbudget:\n  milestone:\n    usd: 1\n");
    const saved = process.env.ALPER_CLAUDE_PROJECTS;
    process.env.ALPER_CLAUDE_PROJECTS = path.join(fx.root, "nowhere");
    try {
      const n = ok(alper(fx.hub, "budget", id, "M001")).json;
      assert.equal(n.on, false);
      assert.match(n.reason, /no Claude Code session logs for this hub/);
    } finally { process.env.ALPER_CLAUDE_PROJECTS = saved; }
    setConfig(fx, "provider: claude-code\n");
    assert.equal(ok(alper(fx.hub, "budget", id, "M001")).json.reason, "no budget in alper.yaml");
  });
});

test("price: input, output, cache read, and 5-minute and 1-hour cache writes", () => {
  const u = { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 2e6, cache_creation: { ephemeral_1h_input_tokens: 1e6 } };
  assert.equal(Math.round(priceOf(OPUS, u) * 100) / 100, 4 + 20 + 0.2 + 5 + 8);
  assert.equal(priceOf("claude-opus-5-5[1m]", { output_tokens: 1e6 }), 20);
  assert.equal(priceOf("claude-mystery-1", u), null);
  assert.equal(priceOf("claude-mystery-1", { output_tokens: 1e6 }, { "claude-mystery-1": { input: 1, output: 3, cacheRead: 0.1 } }), 3);
});

test("active minutes leave out idle gaps", () => {
  assert.equal(activeMinutes([0, MIN, 3 * MIN, 20 * MIN]), 3);
  assert.equal(activeMinutes([]), 0);
});

test("provider: alper.yaml, then ALPER_PROVIDER, then Claude Code when CLAUDECODE is set", () => {
  assert.equal(getProvider({ provider: "devin" }, { CLAUDECODE: "1" }).canMeasure, false);
  assert.equal(getProvider({}, { ALPER_PROVIDER: "claude-code" }).name, "claude-code");
  assert.equal(getProvider({}, { CLAUDECODE: "1" }).canMeasure, true);
  assert.deepEqual([getProvider({}, {}).name, getProvider({}, {}).canMeasure], ["unknown", false]);
});
