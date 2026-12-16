// Handoffs: where they go, what write refuses, how list and consume work, and the status line.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeProduct, makeSpec, alper } from "./fixture.mjs";
import { writeHandoff, listHandoffs, missingSections, HandoffError } from "../scripts/lib/handoff.mjs";
import { readDoc } from "../scripts/lib/frontmatter.mjs";
import { readState, statusText } from "../scripts/lib/state.mjs";

const ok = r => { assert.equal(r.code, 0, r.err || r.out); return r; };
const BODY = `## Goal
Fix the plugin's frontier when a ticket has no repo.

## Verified
- alper frontier exits 1 on T003 (ran it).

## Assumed
- none

## Next step
Run \`node --test tests/pipeline.test.mjs\`.

## Suggested skills
- alper:tdd when you write the fix.
`;

test("a handoff about other work goes to .local/handoffs/ and names its origin", () => {
  const fx = makeProduct();
  const id = makeSpec(fx);
  const r = writeHandoff(fx.hub, { slug: "plugin-fix", body: BODY, from: id, phase: "build", focus: "frontier fix", date: "2026-12-04" });
  assert.equal(r.file, path.join(fx.hub, ".local", "handoffs", "2026-12-04-plugin-fix.md"));
  const { data } = readDoc(r.file);
  assert.equal(data.from, id);
  assert.equal(data.spec, null);
  assert.equal(data.consumed, null);
});

test("a handoff about a spec goes to the spec folder; the same name gets a suffix", () => {
  const fx = makeProduct();
  const id = makeSpec(fx);
  const a = writeHandoff(fx.hub, { slug: "retry", body: BODY, spec: id, date: "2026-12-04" });
  const b = writeHandoff(fx.hub, { slug: "retry", body: BODY, spec: id, date: "2026-12-04" });
  assert.equal(a.file, path.join(fx.hub, ".local", "specs", id, "handoffs", "2026-12-04-retry.md"));
  assert.equal(b.name, "2026-12-04-retry-2");
});

test("write refuses a missing section, a bad slug, and a secret, and writes nothing", () => {
  const fx = makeProduct();
  assert.deepEqual(missingSections("## Goal\nx"), ["Verified", "Assumed", "Next step", "Suggested skills"]);
  assert.throws(() => writeHandoff(fx.hub, { slug: "x", body: "## Goal\nx" }), HandoffError);
  assert.throws(() => writeHandoff(fx.hub, { slug: "Bad_Slug", body: BODY }), HandoffError);
  const key = "AKIA" + "Q7X2M9WB4KD3HZ5P";
  assert.throws(() => writeHandoff(fx.hub, { slug: "leak", body: BODY + `\nkey ${key}\n` }), e => e instanceof HandoffError && e.findings.length === 1);
  assert.equal(fs.existsSync(path.join(fx.hub, ".local", "handoffs")), false);
});

test("list shows pending handoffs, consume hides them, status names them", () => {
  const fx = makeProduct();
  const id = makeSpec(fx);
  writeHandoff(fx.hub, { slug: "plugin-fix", body: BODY, from: id, focus: "frontier fix", date: "2026-12-01" });
  writeHandoff(fx.hub, { slug: "retry", body: BODY, spec: id, date: "2026-12-04" });

  const list = ok(alper(fx.hub, "handoff", "list")).json.handoffs;
  assert.deepEqual(list.map(h => h.name), ["2026-12-04-retry", "2026-12-01-plugin-fix"]);
  assert.deepEqual(ok(alper(fx.hub, "handoff", "list", "--spec", id)).json.handoffs.map(h => h.name), ["2026-12-04-retry"]);
  // --about: in the spec's folder or written from it; --phase: only that phase
  writeHandoff(fx.hub, { slug: "unrelated", body: BODY, phase: "build", date: "2026-12-02" });
  writeHandoff(fx.hub, { slug: "build-cause", body: BODY, from: id, phase: "build", date: "2026-12-03" });
  const names = (...args) => ok(alper(fx.hub, "handoff", "list", ...args)).json.handoffs.map(h => h.name);
  assert.deepEqual(names("--about", id), ["2026-12-04-retry", "2026-12-03-build-cause", "2026-12-01-plugin-fix"]);
  assert.deepEqual(names("--about", id, "--phase", "build"), ["2026-12-03-build-cause"]);
  assert.deepEqual(names("--phase", "build"), ["2026-12-03-build-cause", "2026-12-02-unrelated"]);
  ok(alper(fx.hub, "handoff", "consume", "2026-12-02-unrelated"));
  ok(alper(fx.hub, "handoff", "consume", "2026-12-03-build-cause"));
  assert.match(ok(alper(fx.hub, "handoff", "show", "2026-12-01-plugin")).out, /## Next step/);

  const text = statusText(readState(fx.hub, { git: false }));
  assert.match(text, /Pending handoffs[\s\S]*2026-12-01-plugin-fix \(from .+\): frontier fix/);
  assert.match(text, /handoff 2026-12-04-retry · \.local\/specs\/.+\/handoffs\/2026-12-04-retry\.md/);

  ok(alper(fx.hub, "handoff", "consume", "2026-12-01-plugin-fix"));
  assert.equal(alper(fx.hub, "handoff", "consume", "2026-12-01-plugin-fix").code, 1);
  assert.deepEqual(listHandoffs(fx.hub).map(h => h.name), ["2026-12-04-retry"]);
  assert.equal(listHandoffs(fx.hub, { all: true }).length, 4);
  assert.doesNotMatch(statusText(readState(fx.hub, { git: false })), /Pending handoffs/);
});
