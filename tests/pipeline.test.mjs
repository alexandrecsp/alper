// End-to-end tests on the fixture product: setup, spec, build, brakes, resume, status, dashboard.

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeProduct, makeSpec, alper, alperIn, change, git, CLI, TICKET_BODY, SHAPE, SPEC_BODY } from "./fixture.mjs";
import { spawnSync } from "node:child_process";
import { readState, statusText, counts } from "../scripts/lib/state.mjs";
import { extractState, buildPage } from "../scripts/lib/dashboard.mjs";
// The page that the dashboard server serves for a hub, built in memory.
const page = hub => buildPage(readState(hub));
import { loadSpec, loadMilestone, frontier } from "../scripts/lib/plan.mjs";
import { readDoc } from "../scripts/lib/frontmatter.mjs";
import { encodeProject } from "../scripts/lib/providers/claude-code.mjs";

const ticketFile = (fx, id, m, t) => path.join(fx.hub, ".local", "specs", id, "milestones", m, "tickets", `${t}.md`);
const msFile = (fx, id, m) => path.join(fx.hub, ".local", "specs", id, "milestones", m, "milestone.md");
const ticket = (fx, id, m, t) => readDoc(ticketFile(fx, id, m, t)).data;
const milestone = (fx, id, m) => readDoc(msFile(fx, id, m)).data;
const ok = r => { assert.equal(r.code, 0, r.err || r.out); return r; };

function buildTicket(fx, id, m, t, repo, subject) {
  ok(alper(fx.hub, "start", id, m, t));
  change(fx[repo], `${t}.txt`, `${t}\n`);
  return ok(alper(fx.hub, "commit", "--spec", id, "--repo", repo, "--subject", subject, "--ticket", `${m}/${t}`));
}

function approved(opts) {
  const fx = makeProduct(opts);
  const id = makeSpec(fx);
  ok(alper(fx.hub, "stage", id, "approved"));
  return { fx, id };
}

describe("setup", () => {
  test("hub-init writes config, folders, glossary, and ignores .local/", () => {
    const fx = makeProduct();
    try {
      for (const f of ["alper.yaml", "GLOSSARY.md", "repos/api.yaml", "repos/web.yaml", "docs/adr", ".local/specs", ".local/repos.yaml"]) assert.ok(fs.existsSync(path.join(fx.hub, f)), f);
      assert.match(fs.readFileSync(path.join(fx.hub, ".gitignore"), "utf8"), /^\.local\/$/m);
      const cfg = ok(alper(fx.hub, "config")).json;
      assert.equal(cfg.config.keyPattern, "^FUNC-\\d+$");
      assert.equal(cfg.config.ceiling, undefined, "hub-init writes no ticket ceiling");
      assert.ok(cfg.local.api && cfg.local.web);
      // a team member runs it again: nothing versioned changes
      const before = fs.readFileSync(path.join(fx.hub, "alper.yaml"), "utf8");
      ok(alper(fx.hub, "hub-init"));
      assert.equal(fs.readFileSync(path.join(fx.hub, "alper.yaml"), "utf8"), before);
    } finally { fx.cleanup(); }
  });

  test("config-review lists new options, suggests a budget, and finds changed checks", () => {
    const fx = makeProduct();
    const saved = process.env.ALPER_CLAUDE_PROJECTS;
    try {
      // a provider that cannot measure: no budget suggestion, and the reason
      ok(alper(fx.hub, "config-set", "provider=devin"));
      let r = ok(alper(fx.hub, "config-review")).json;
      assert.equal(r.suggestedBudget, null);
      assert.match(r.budgetNote, /provider "devin" cannot measure cost; a budget shows nothing/);
      ok(alper(fx.hub, "config-set", "provider=null"));
      r = ok(alper(fx.hub, "config-review")).json;
      assert.deepEqual(r.missing.map(m => m.key), ["provider", "budget", "prices", "secrets"]);
      // Claude Code with session logs for the hub, but no measured spec yet: the default
      ok(alper(fx.hub, "config-set", "provider=claude-code"));
      const projects = path.join(fx.root, "claude-projects");
      fs.mkdirSync(path.join(projects, encodeProject(fx.hub)), { recursive: true });
      process.env.ALPER_CLAUDE_PROJECTS = projects;
      r = ok(alper(fx.hub, "config-review")).json;
      assert.deepEqual(r.suggestedBudget, { milestone: { usd: 10 }, spec: { usd: 50 }, from: 0, basis: "default: no measured spec in this hub yet" });
      assert.deepEqual(r.repos.map(x => x.changed), [[], []], "a different command that still runs is the developer's choice");
      // api gains a lint script; web's profile runs a script that is gone
      fs.writeFileSync(path.join(fx.api, "package.json"), JSON.stringify({ name: "api", scripts: { test: "node check.js", lint: "node check.js" } }));
      fs.writeFileSync(path.join(fx.hub, "repos", "web.yaml"), fs.readFileSync(path.join(fx.hub, "repos", "web.yaml"), "utf8").replace("tests: node check.js", "tests: npm run unit"));
      r = ok(alper(fx.hub, "config-review")).json;
      assert.deepEqual(r.repos.find(x => x.name === "api").changed, [{ check: "lint", kind: "new", profile: null, detected: "npm run lint" }]);
      assert.deepEqual(r.repos.find(x => x.name === "web").changed, [{ check: "tests", kind: "gone", profile: "npm run unit", detected: "npm test" }]);
      // each change is one question, with its recommendation and the command that applies it
      assert.ok(r.ask.some(q => /api now has a lint check.*profile-set api "checks\.lint=npm run lint"/.test(q)), r.ask.join("\n"));
      assert.ok(r.ask.some(q => /web's tests check \(npm run unit\).*profile-set web "checks\.tests=npm test"/.test(q)), r.ask.join("\n"));
      // a spec measured before phase times, whose logs are gone now: cost.json stays, and gives the average milestone
      const id = makeSpec(fx);
      const costFile = path.join(fx.hub, ".local", "specs", id, "cost.json");
      const old = JSON.stringify({ canMeasure: true, total: { usd: 21 }, build: { usd: 15 }, milestones: {} });
      fs.writeFileSync(costFile, old);
      r = ok(alper(fx.hub, "config-review")).json;
      assert.deepEqual(r.suggestedBudget, { milestone: { usd: 15 }, spec: { usd: 35 }, from: 1, basis: "average milestone (no phase times)" });
      assert.equal(fs.readFileSync(costFile, "utf8"), old, "no records now: the last measured cost stays");
      // with phase times: twice the largest milestone
      fs.writeFileSync(costFile, JSON.stringify({ canMeasure: true, total: { usd: 21 }, build: { usd: 15 }, milestones: { M001: { total: { usd: 6.2 } }, M002: { total: { usd: 4 } } } }));
      assert.deepEqual(ok(alper(fx.hub, "config-review")).json.suggestedBudget.milestone, { usd: 13 });
    } finally {
      if (saved === undefined) delete process.env.ALPER_CLAUDE_PROJECTS; else process.env.ALPER_CLAUDE_PROJECTS = saved;
      fx.cleanup();
    }
  });

  test("config-set writes alper.yaml keys, checks values, and keeps the header", () => {
    const fx = makeProduct();
    try {
      const file = path.join(fx.hub, "alper.yaml");
      const r = ok(alper(fx.hub, "config-set", "maxParallelTracks=2", "budget.milestone.usd=10", "budget.spec.usd=50")).json;
      assert.equal(r.config.maxParallelTracks, 2);
      assert.deepEqual(r.config.budget, { milestone: { usd: 10 }, spec: { usd: 50 } });
      assert.match(fs.readFileSync(file, "utf8"), /^# Alper hub config\./);
      assert.equal(ok(alper(fx.hub, "config")).json.config.keyPattern, "^FUNC-\\d+$", "other keys stay");
      ok(alper(fx.hub, "config-set", "budget.spec.usd=null"));
      assert.deepEqual(ok(alper(fx.hub, "config")).json.config.budget, { milestone: { usd: 10 } }, "null removes a key, and no empty map stays");
      for (const [bad, why] of [["foo=1", /not an alper.yaml option/], ["maxParallelTracks=abc", /whole number/], ["ceiling=6", /not an alper.yaml option/], ["keyPattern=([", /not a valid regex/], ["keyFormat={subject}", /must hold/], ["budget.milestone.usd=-3", /above 0/], ["budget.tokens=9", /budget takes/]]) {
        const e = alper(fx.hub, "config-set", bad);
        assert.equal(e.code, 2, bad);
        assert.match(e.err, why, bad);
      }
      assert.equal(ok(alper(fx.hub, "config")).json.config.maxParallelTracks, 2, "a refused value changes nothing");
      // a hub from an older Alper: config-review lists the stale key, and config-set removes it
      fs.appendFileSync(file, "ceiling: 6\n");
      const rv = ok(alper(fx.hub, "config-review", "--no-budget")).json;
      assert.deepEqual(rv.stale, ["ceiling"]);
      assert.ok(rv.ask.some(q => /"ceiling".*alper config-set ceiling=null/.test(q)));
      ok(alper(fx.hub, "config-set", "ceiling=null"));
      assert.deepEqual(ok(alper(fx.hub, "config-review", "--no-budget")).json.stale, []);
      assert.doesNotMatch(fs.readFileSync(file, "utf8"), /ceiling/);
      ok(alper(fx.hub, "config-set", "keyFormat=[{key}] {subject}", "keyPattern=^INC\\d{7}$"));
      const cfg = ok(alper(fx.hub, "config")).json.config;
      assert.deepEqual([cfg.keyFormat, cfg.keyPattern], ["[{key}] {subject}", "^INC\\d{7}$"], "text options stay text");
    } finally { fx.cleanup(); }
  });

  test("detect finds the test command, the default branch, and the remote", () => {
    const fx = makeProduct();
    try {
      git(fx.api, "remote", "add", "origin", "git@example.com:acme/api.git");
      const d = ok(alper(fx.hub, "detect", fx.api)).json;
      assert.equal(d.checks.tests, "npm test");
      assert.equal(d.defaultBranch, "main");
      assert.equal(d.remote, "git@example.com:acme/api.git");
      fs.rmSync(path.join(fx.web, "package.json"));
      const w = ok(alper(fx.hub, "detect", fx.web)).json;
      assert.equal(w.checks.tests, null);
      assert.ok(w.notes.some(n => /no test runner/.test(n)));
    } finally { fx.cleanup(); }
  });

  test("model lookup through the CLI", () => {
    const fx = makeProduct();
    try {
      const f = path.join(fx.hub, "alper.yaml");
      fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("models: {}", "models: { architect: opus }"));
      assert.equal(ok(alper(fx.hub, "model", "architect")).out, "opus");
      assert.equal(ok(alper(fx.hub, "model", "judge")).out, "");
    } finally { fx.cleanup(); }
  });
});

describe("spec and breakdown", () => {
  test("spec IDs: next free number, slug rules", () => {
    const fx = makeProduct();
    try {
      assert.equal(ok(alper(fx.hub, "spec-id", "saved-card")).out, "001-saved-card");
      ok(alper(fx.hub, "spec-new", "saved-card"));
      assert.equal(ok(alper(fx.hub, "spec-id", "audit-log")).out, "002-audit-log");
      assert.equal(alper(fx.hub, "spec-id", "Bad_Slug").code, 1);
      assert.equal(alper(fx.hub, "spec-id", "much-too-long-slug").code, 1);
    } finally { fx.cleanup(); }
  });

  test("what-confirm: needs numbered user stories, then records whatConfirmed and phase how", () => {
    const fx = makeProduct();
    try {
      const id = alper(fx.hub, "spec-new", "saved-card").json.id;
      const bf = path.join(fx.hub, ".local", "specs", id, "brainstorm.md");
      let r = alper(fx.hub, "what-confirm", id);
      assert.equal(r.code, 1, "a template-only summary is empty");
      assert.ok(r.json.errors.some(e => /What summary/.test(e)), r.out);
      fs.writeFileSync(bf, fs.readFileSync(bf, "utf8").replace(/## What summary\n/, "## What summary\n\nGoal: customers pay faster.\n"));
      r = alper(fx.hub, "what-confirm", id);
      assert.equal(r.code, 1);
      assert.ok(r.json.errors.some(e => /numbered user stories/.test(e)), r.out);
      assert.deepEqual([readDoc(bf).data.whatConfirmed, readDoc(bf).data.phase], [false, "what"]);
      fs.writeFileSync(bf, fs.readFileSync(bf, "utf8").replace("Goal: customers pay faster.", "Goal: customers pay faster.\n\n1. As a customer, I want to save a card, so that I pay faster."));
      r = ok(alper(fx.hub, "what-confirm", id));
      assert.match(r.json.next.join("\n"), /step 5/);
      assert.deepEqual([readDoc(bf).data.whatConfirmed, readDoc(bf).data.phase], [true, "how"]);
    } finally { fx.cleanup(); }
  });

  test("spec-confirm: checks spec.md, records the confirmation, and gates the breakdown", () => {
    const fx = makeProduct();
    try {
      const id = alper(fx.hub, "spec-new", "saved-card").json.id;
      const sf = path.join(fx.hub, ".local", "specs", id, "spec.md");
      const head = (bases = "{ api: main, web: main }") => `---\nid: ${id}\ntitle: Customers pay with a saved card\nkey: FUNC-1234\nstage: spec\nbases: ${bases}\n---\n`;
      const check = () => alper(fx.hub, "spec-confirm", id, "--check").json;
      const newMs = () => alperIn(fx.hub, `## Goal\n\nIt works.\n\n${SHAPE}\n\n## Acceptance check\n\nA script.\n`, "new-milestone", id, "M001", "--title", "Customers save a card", "--stories", "1", "--check", "live", "--why", "the api and the web talk over HTTP");

      // The What is not confirmed yet: check sends the developer back to the brainstorm.
      fs.writeFileSync(sf, head() + SPEC_BODY);
      assert.match(alper(fx.hub, "spec-confirm", id, "--check").json.next.join("\n"), /brainstorm/);
      const bf = path.join(fx.hub, ".local", "specs", id, "brainstorm.md");
      fs.writeFileSync(bf, fs.readFileSync(bf, "utf8").replace(/## What summary\n/, "## What summary\n\n1. As a customer, I want to save a card, so that I pay faster.\n"));
      ok(alper(fx.hub, "what-confirm", id));

      // A spec with no bases or no diagrams is refused, and nothing is recorded.
      fs.writeFileSync(sf, head("{}") + SPEC_BODY);
      let r = alper(fx.hub, "spec-confirm", id);
      assert.equal(r.code, 1);
      assert.ok(r.json.errors.some(e => /no bases/.test(e)), r.out);
      fs.writeFileSync(sf, head() + SPEC_BODY.replace(/## Diagrams[\s\S]*?(?=\n## )/, ""));
      r = alper(fx.hub, "spec-confirm", id);
      assert.equal(r.code, 1);
      assert.ok(r.json.errors.some(e => /Diagrams/.test(e)), r.out);
      assert.equal(readDoc(sf).data.confirmed, undefined);

      // Not confirmed: check names step 4, and the breakdown is refused.
      fs.writeFileSync(sf, head() + SPEC_BODY);
      assert.equal(check().confirmed, "no");
      r = newMs();
      assert.equal(r.code, 1);
      assert.match(r.out, /not confirmed/);
      assert.ok(!fs.existsSync(path.join(fx.hub, ".local", "specs", id, "milestones", "M001")));

      // Confirmed: the breakdown starts, and a frontmatter write does not make it stale.
      ok(alper(fx.hub, "spec-confirm", id));
      let c = check();
      assert.equal(c.confirmed, "yes");
      assert.match(c.next.join("\n"), /step 5/);
      fs.writeFileSync(sf, fs.readFileSync(sf, "utf8").replace("title: Customers", "title: All customers"));
      assert.equal(check().confirmed, "yes");

      // A body change after the confirmation is stale, and check names step 4 again.
      fs.appendFileSync(sf, "\nOne more note.\n");
      c = check();
      assert.equal(c.confirmed, "stale");
      assert.match(c.next.join("\n"), /step 4/);

      // With milestones, check names the breakdown review.
      ok(alper(fx.hub, "spec-confirm", id));
      ok(newMs());
      assert.match(check().next.join("\n"), /step 6|steps 5\.4 and 6/);

      // An approved spec takes no confirmation.
      fs.writeFileSync(sf, fs.readFileSync(sf, "utf8").replace("stage: spec", "stage: approved"));
      assert.equal(alper(fx.hub, "spec-confirm", id).code, 1);
    } finally { fx.cleanup(); }
  });

  test("validate refuses: bad key, cycle, unknown repo, missing test setup; a large milestone passes", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx, { ticketsM1: [["T001", "api", "A one"], ["T002", "api", "A two"], ["T005", "web", "W five", "T002"]] });
      let v = alper(fx.hub, "validate", id).json;
      assert.ok(!v.errors.some(e => /tickets; the ceiling/.test(e)), "no ticket limit");

      const sf = path.join(fx.hub, ".local", "specs", id, "spec.md");
      fs.writeFileSync(sf, fs.readFileSync(sf, "utf8").replace("key: FUNC-1234", "key: JIRA-1"));
      v = alper(fx.hub, "validate", id).json;
      assert.ok(v.errors.some(e => /does not match/.test(e)));

      const tf = ticketFile(fx, id, "M001", "T001");
      fs.writeFileSync(tf, fs.readFileSync(tf, "utf8").replace("blockedBy: []", "blockedBy: [T005]").replace("repo: api", "repo: mobile"));
      const t2 = ticketFile(fx, id, "M001", "T002");
      fs.writeFileSync(t2, fs.readFileSync(t2, "utf8").replace("blockedBy: []", "blockedBy: [T001]"));
      v = alper(fx.hub, "validate", id).json;
      assert.ok(v.errors.some(e => /blocking edges form a cycle: T001 -> T005 -> T002 -> T001/.test(e)), JSON.stringify(v.errors));
      assert.ok(v.errors.some(e => /repo "mobile" has no profile/.test(e)));

      fs.writeFileSync(path.join(fx.hub, "repos", "web.yaml"), "name: web\nchecks:\n  tests: null\n");
      v = alper(fx.hub, "validate", id).json;
      assert.ok(v.errors.some(e => /repo "web" has no test command.*kind: test-setup/.test(e)));
      fs.writeFileSync(path.join(fx.hub, "repos", "web.yaml"), "name: web\ntestMode: no-tests\nchecks:\n  tests: null\n");
      v = alper(fx.hub, "validate", id).json;
      assert.ok(!v.errors.some(e => /repo "web" has no test command/.test(e)));
    } finally { fx.cleanup(); }
  });

  test("spec-confirm checks the Risks table; risks lists the risks to watch", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx);
      const sf = path.join(fx.hub, ".local", "specs", id, "spec.md");
      const good = fs.readFileSync(sf, "utf8");
      const risks = good.slice(good.indexOf("## Risks"));
      const withRisks = text => fs.writeFileSync(sf, good.replace(risks, text));
      const errs = () => { const r = alper(fx.hub, "spec-confirm", id); assert.equal(r.code, 1, r.out); return r.json.errors; };

      const r = ok(alper(fx.hub, "risks", id)).json;
      assert.deepEqual(r.risks.map(x => x.id), ["R1", "R2"]);
      assert.deepEqual(r.watch, [{ id: "R2", sign: "Fewer than 5% of checkouts save a card.", disposition: "accepted: the product team tracks it" }]);

      withRisks("## Further Notes\n\nNone.\n");
      assert.ok(errs().some(e => /no "## Risks" section/.test(e)));
      withRisks("## Risks\n\n<!-- a hint -->\n");
      assert.ok(errs().some(e => /needs a table .* or one line "None: <reason>"/.test(e)));
      withRisks("## Risks\n\n| ID | Risk | Evidence | Warning sign | Disposition |\n|---|---|---|---|---|\n| R1 | Tokens expire. |  | Charges fail. | story 9 |\n| R1 | Low use. | a guess | Few saves. | maybe |\n");
      const e = errs();
      assert.ok(e.some(x => /Risks R1: evidence is empty/.test(x)), JSON.stringify(e));
      assert.ok(e.some(x => /Risks R1: "## User Stories" has no story 9/.test(x)));
      assert.ok(e.some(x => /Risks R1: the ID appears twice/.test(x)));
      assert.ok(e.some(x => /the disposition must be one of .*got "maybe"/.test(x)));
      assert.equal(alper(fx.hub, "risks", id).code, 1);

      withRisks("## Risks\n\nNone: the change only renames a label, and the challenge found no risk with evidence.\n");
      ok(alper(fx.hub, "spec-confirm", id));
      assert.match(ok(alper(fx.hub, "risks", id)).json.none, /renames a label/);
    } finally { fx.cleanup(); }
  });

  test("story trace: each user story names a milestone that proves it", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx);
      let v = ok(alper(fx.hub, "validate", id)).json;
      assert.deepEqual(v.stories, { 1: ["M001"], 2: ["M002"] });

      // A story that no milestone proves: validate and approval refuse.
      ok(alper(fx.hub, "set-ms", id, "M002", "stories=none"));
      v = alper(fx.hub, "validate", id).json;
      assert.ok(v.errors.some(e => /story 2 has no milestone that proves it/.test(e)), JSON.stringify(v.errors));
      assert.equal(alper(fx.hub, "stage", id, "approved").code, 1);

      // A story number that the spec does not have: refused before any write.
      let r = alper(fx.hub, "set-ms", id, "M002", "stories=2,7");
      assert.equal(r.code, 1);
      assert.match(r.json.errors[0], /no story 7/);
      assert.deepEqual(milestone(fx, id, "M002").stories, []);
      r = alperIn(fx.hub, `## Goal\n\nIt works.\n\n${SHAPE}\n\n## Acceptance check\n\nA script.\n`, "new-milestone", id, "M003", "--title", "Refunds work", "--stories", "one", "--check", "live", "--why", "the api and the web talk over HTTP");
      assert.equal(r.code, 1);
      assert.match(r.json.errors[0], /story numbers like 1,3, or none/);
      assert.ok(!fs.existsSync(msFile(fx, id, "M003")));

      ok(alper(fx.hub, "set-ms", id, "M002", "stories=1,2"));
      v = ok(alper(fx.hub, "validate", id)).json;
      assert.deepEqual(v.stories, { 1: ["M001", "M002"], 2: ["M002"] });

      // A milestone with no stories field: an open one is an error; a built one turns the orphan check off.
      const mf = msFile(fx, id, "M002");
      fs.writeFileSync(mf, fs.readFileSync(mf, "utf8").replace(/^stories:.*\n(\s+- .*\n)*/m, ""));
      v = alper(fx.hub, "validate", id).json;
      assert.ok(v.errors.some(e => /M002 names no user stories/.test(e)), JSON.stringify(v.errors));
      fs.writeFileSync(mf, fs.readFileSync(mf, "utf8").replace("phase: pending", "phase: done"));
      v = alper(fx.hub, "validate", id).json;
      assert.ok(!v.errors.some(e => /story|stories/.test(e)), JSON.stringify(v.errors));
      assert.ok(v.warnings.some(e => /story trace is off: M002/.test(e)));
    } finally { fx.cleanup(); }
  });

  test("ticket graph: mermaid with one subgraph per repo, written into milestone.md", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx);
      const g = ok(alper(fx.hub, "graph", id, "M002")).out;
      assert.match(g, /subgraph repo_api\["api"\]/);
      assert.match(g, /T003 --> T004/);
      assert.match(fs.readFileSync(msFile(fx, id, "M002"), "utf8"), /<!-- alper:graph -->\n```mermaid\nflowchart LR/);
    } finally { fx.cleanup(); }
  });

  test("frontier: blockers done, one ticket per repo, across milestones", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx, { ticketsM1: [["T001", "api", "A1"], ["T002", "api", "A2"], ["T005", "web", "W5"], ["T006", "web", "W6", "T001"]] });
      let f = frontier(loadSpec(fx.hub, id), "M001");
      assert.deepEqual(f.ready.map(x => x.id), ["T001", "T005"], "one per repo");
      fs.writeFileSync(ticketFile(fx, id, "M001", "T001"), fs.readFileSync(ticketFile(fx, id, "M001", "T001"), "utf8").replace("status: todo", "status: in-progress"));
      f = frontier(loadSpec(fx.hub, id), "M001");
      assert.deepEqual(f.ready.map(x => x.id), ["T005"], "api is busy");
      assert.equal(f.stuck, false);
      fs.writeFileSync(ticketFile(fx, id, "M001", "T001"), fs.readFileSync(ticketFile(fx, id, "M001", "T001"), "utf8").replace("status: in-progress", "status: blocked"));
      fs.writeFileSync(ticketFile(fx, id, "M001", "T005"), fs.readFileSync(ticketFile(fx, id, "M001", "T005"), "utf8").replace("status: todo", "status: done"));
      f = frontier(loadSpec(fx.hub, id), "M001");
      assert.deepEqual(f.ready.map(x => x.id), ["T002"]);
      assert.ok(f.waiting.some(w => w.id === "T006" && w.waitingOn.includes("T001")));
    } finally { fx.cleanup(); }
  });

  test("frontier: maxParallelTracks caps the tickets in progress across repos", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx, { ticketsM1: [["T001", "api", "A1"], ["T005", "web", "W5"]] });
      assert.equal(ok(alper(fx.hub, "config")).json.config.maxParallelTracks, 3, "hub-init writes the default");
      let f = frontier(loadSpec(fx.hub, id), "M001", { cap: 1 });
      assert.deepEqual(f.ready.map(x => x.id), ["T001"]);
      assert.ok(f.waiting.some(w => w.id === "T005" && w.waitingOn.includes("cap 1 reached")));
      fs.writeFileSync(ticketFile(fx, id, "M001", "T001"), fs.readFileSync(ticketFile(fx, id, "M001", "T001"), "utf8").replace("status: todo", "status: in-progress"));
      f = frontier(loadSpec(fx.hub, id), "M001", { cap: 1 });
      assert.deepEqual(f.ready, [], "the running ticket holds the one slot");
      assert.equal(f.stuck, false);
      ok(alper(fx.hub, "config-set", "maxParallelTracks=2"));
      const r = ok(alper(fx.hub, "frontier", id, "M001")).json;
      assert.equal(r.cap, 2);
      assert.deepEqual(r.ready.map(x => x.id), ["T005"]);
      assert.equal(alper(fx.hub, "config-set", "maxParallelTracks=0").code, 2);
      assert.throws(() => frontier(loadSpec(fx.hub, id), "M001", { cap: "x" }), /whole number/);
    } finally { fx.cleanup(); }
  });

  test("commit --key: a fix outside a spec passes the same gate and key rules", () => {
    const fx = makeProduct();
    try {
      change(fx.api, "fix.txt", "fix");
      assert.equal(alper(fx.hub, "commit", "--repo", "api", "--subject", "Payment API keeps the cents").code, 2, "no --spec and no --key");
      assert.match(alper(fx.hub, "commit", "--key", "BAD", "--repo", "api", "--subject", "Payment API keeps the cents").out, /BAD/);
      assert.equal(alper(fx.hub, "commit", "--key", "FUNC-9", "--repo", "api", "--subject", "Payment API keeps the cents", "--ticket", "M001/T001").code, 1, "a ticket needs a spec");
      fs.writeFileSync(path.join(fx.api, "FAIL"), "x");
      assert.equal(alper(fx.hub, "commit", "--key", "FUNC-9", "--repo", "api", "--subject", "Payment API keeps the cents").code, 1, "the checks still gate it");
      fs.rmSync(path.join(fx.api, "FAIL"));
      const r = ok(alper(fx.hub, "commit", "--key", "FUNC-9", "--repo", "api", "--subject", "Payment API keeps the cents")).json;
      assert.equal(r.message.split(/\r?\n/)[0], "FUNC-9: Payment API keeps the cents");
    } finally { fx.cleanup(); }
  });
});

describe("build", () => {
  test("a full milestone: branches, tickets, acceptance, review, judge, squash", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      assert.equal(git(fx.api, "rev-parse", "--abbrev-ref", "HEAD"), `sdd/${id}/M001`);
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      const c1 = buildTicket(fx, id, "M001", "T001", "api", "Payment API stores a card token").json;
      assert.equal(git(fx.api, "log", "-1", "--format=%s"), "FUNC-1234: Payment API stores a card token");
      assert.equal(ticket(fx, id, "M001", "T001").commit, c1.sha);
      assert.equal(ticket(fx, id, "M001", "T001").status, "done");
      // one ticket, one commit
      change(fx.api, "extra.txt", "x");
      assert.equal(alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API stores more", "--ticket", "M001/T001").code, 1);
      git(fx.api, "reset", "--quiet", "--hard");
      buildTicket(fx, id, "M001", "T002", "web", "Checkout page offers to save the card");
      assert.equal(frontier(loadSpec(fx.hub, id), "M001").complete, true);

      ok(alper(fx.hub, "phase", id, "M001", "accepting"));
      ok(alper(fx.hub, "set-ms", id, "M001", "verified=yes"));
      ok(alper(fx.hub, "phase", id, "M001", "reviewing"));
      const added = ok(alper(fx.hub, "review", id, "M001", "add", "spec", "Saved card list shows expired cards")).json.added;
      ok(alper(fx.hub, "review", id, "M001", "add", "standards", "Possible Primitive Obsession: token as a raw string"));
      ok(alper(fx.hub, "review", id, "M001", "add", "spec", "Checkout page adds a nickname field"));
      assert.deepEqual(added, ["F1"]);
      ok(alper(fx.hub, "phase", id, "M001", "judging"));
      ok(alper(fx.hub, "review", id, "M001", "verdict", "F1", "fix", "Story 3 excludes expired cards"));
      ok(alper(fx.hub, "review", id, "M001", "verdict", "F2", "defer", "Real, but outside this slice"));
      ok(alper(fx.hub, "review", id, "M001", "verdict", "F3", "reject", "Story 8 asks for nicknames"));
      assert.equal(alper(fx.hub, "review", id, "M001", "verdict", "F3", "reject", "").code, 2, "a verdict needs a reason");
      const r1 = ok(alper(fx.hub, "round", id, "M001", "judge")).json;
      assert.equal(r1.judgeRounds, 1);
      assert.equal(milestone(fx, id, "M001").phase, "fixing");
      change(fx.web, "fix.txt", "fix");
      const fix = ok(alper(fx.hub, "commit", "--spec", id, "--repo", "web", "--subject", "Checkout page hides expired saved cards")).json;
      ok(alper(fx.hub, "review", id, "M001", "fixed", "F1", fix.sha.slice(0, 7)));
      const follow = fs.readFileSync(path.join(fx.hub, ".local", "specs", id, "follow-ups.md"), "utf8");
      assert.match(follow, /Primitive Obsession.*M001 · F2/);

      ok(alper(fx.hub, "phase", id, "M001", "squashing"));
      for (const repo of ["api", "web"]) {
        assert.equal(alper(fx.hub, "squash", id, "M001", repo, "--subject", "Fix things").code, 1, "squash commits follow the rules");
        ok(alper(fx.hub, "squash", id, "M001", repo, "--subject", repo === "api" ? "Payment API stores card tokens" : "Checkout page saves a card and hides expired cards"));
      }
      ok(alper(fx.hub, "finish-squash", id, "M001"));
      const m = milestone(fx, id, "M001");
      assert.equal(m.phase, "done");
      assert.ok(m.squash.api && m.squash.web);
      assert.equal(git(fx.api, "rev-parse", "--abbrev-ref", "HEAD"), `sdd/${id}/spec`);
      assert.equal(git(fx.api, "branch", "--list", `sdd/${id}/M001`), "");
      assert.equal(git(fx.web, "rev-list", "--count", `main..sdd/${id}/spec`), "1", "one commit per milestone on the spec branch");
      assert.equal(git(fx.web, "log", "-1", "--format=%s", `sdd/${id}/spec`), "FUNC-1234: Checkout page saves a card and hides expired cards");
      assert.ok(fs.existsSync(path.join(fx.web, "T002.txt")) && fs.existsSync(path.join(fx.web, "fix.txt")));
      // squash is safe to run again
      const again = ok(alper(fx.hub, "squash", id, "M001", "api", "--subject", "Payment API stores card tokens")).json;
      assert.equal(again.skipped, true);
      // nothing was pushed: no remotes at all
      assert.equal(git(fx.api, "remote"), "");
    } finally { fx.cleanup(); }
  });

  test("the commit prefix comes from the repo profile", () => {
    const { fx, id } = approved({ webPrefix: "{type}: " });
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      buildTicket(fx, id, "M001", "T001", "api", "Payment API stores a card token");
      ok(alper(fx.hub, "start", id, "M001", "T002"));
      change(fx.web, "w.txt", "w");
      assert.equal(alper(fx.hub, "commit", "--spec", id, "--repo", "web", "--subject", "Checkout page offers to save the card", "--ticket", "M001/T002").code, 1, "type required");
      ok(alper(fx.hub, "commit", "--spec", id, "--repo", "web", "--subject", "Checkout page offers to save the card", "--type", "feat", "--ticket", "M001/T002"));
      assert.equal(git(fx.web, "log", "-1", "--format=%s"), "feat: FUNC-1234: Checkout page offers to save the card");
      assert.equal(git(fx.api, "log", "-1", "--format=%s"), "FUNC-1234: Payment API stores a card token");
    } finally { fx.cleanup(); }
  });
});

describe("brakes", () => {
  const stopped = (fx, id) => statusText(readState(fx.hub), id);

  test("hub commits follow the hub's key rules and the message rules, and never take .local/", () => {
    const { fx, id } = approved();
    try {
      const hc = (...a) => alper(fx.hub, "hub-commit", ...a);
      assert.match(hc("--subject", "Hub records the card terms").err, /not a git repo/);
      git(fx.hub, "init", "--quiet", "--initial-branch=main");
      git(fx.hub, "config", "user.email", "fixture@example.com");
      git(fx.hub, "config", "user.name", "Fixture");
      git(fx.hub, "config", "commit.gpgsign", "false");
      const noKey = hc("--subject", "Hub records the card terms");
      assert.equal(noKey.code, 1);
      assert.match(noKey.json.errors[0], /keyPattern is \^FUNC-\\d\+\$: pass --key/);
      assert.match(hc("--subject", "Hub records the card terms", "--key", "BAD-1").json.errors[0], /does not match/);
      assert.match(hc("--subject", "Hub records the card terms, the ADR folder, the profiles, and the glossary", "--key", "FUNC-1").json.errors[0], /the limit is 60/);
      const r = ok(hc("--subject", "Hub records the card terms", "--body", "- Card token and saved card are in the glossary", "--spec", id)).json;
      assert.equal(r.message, "FUNC-1234: Hub records the card terms\n\n- Card token and saved card are in the glossary");
      assert.equal(git(fx.hub, "log", "-1", "--format=%s"), "FUNC-1234: Hub records the card terms");
      assert.ok(r.files.includes("alper.yaml") && !r.files.some(f => f.startsWith(".local/")), ".local/ stays out");
      fs.appendFileSync(path.join(fx.hub, "GLOSSARY.md"), "\n- **Wallet**: out of scope.\n");
      fs.writeFileSync(path.join(fx.hub, "notes.txt"), "not this one");
      const only = ok(hc("--subject", "Glossary marks wallets out of scope", "--key", "FUNC-2", "GLOSSARY.md")).json;
      assert.deepEqual(only.files, ["GLOSSARY.md"], "with paths, only those paths");
      assert.match(hc("--subject", "Glossary marks wallets out of scope", "--key", "FUNC-2", "GLOSSARY.md").json.errors[0], /nothing to commit/);
    } finally { fx.cleanup(); }
  });

  test("a hub with no keyPattern commits with no key", () => {
    const fx = makeProduct({ keyPattern: "" });
    try {
      git(fx.hub, "init", "--quiet", "--initial-branch=main");
      git(fx.hub, "config", "user.email", "fixture@example.com");
      git(fx.hub, "config", "user.name", "Fixture");
      git(fx.hub, "config", "commit.gpgsign", "false");
      assert.equal(ok(alper(fx.hub, "hub-commit", "--subject", "Hub has the acme profiles")).json.message, "Hub has the acme profiles");
    } finally { fx.cleanup(); }
  });

  test("a ticket without a full test plan cannot commit, and no attempt is counted", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      ok(alper(fx.hub, "start", id, "M001", "T001"));
      const file = ticketFile(fx, id, "M001", "T001");
      const planned = fs.readFileSync(file, "utf8");
      fs.writeFileSync(file, planned.replace(/^\| 1 \| the behavior works.*\n/m, ""));
      change(fx.api, "a.txt", "a");
      const commit = () => alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API stores a card token", "--ticket", "M001/T001");
      let r = commit();
      assert.equal(r.code, 1);
      assert.equal(r.json.stage, "test-plan");
      assert.match(r.json.errors[0], /no test plan rows; write them with alper plan/);
      // A table written by hand in the old shape (no Criterion column) goes back to alper plan.
      fs.writeFileSync(file, planned.replace(/\| Criterion \| Clause[^\n]*\n\|[-|]+\|\n\| 1 \| /, "| Clause | Seam | Test | Assertion |\n|---|---|---|---|\n| "));
      r = commit();
      assert.equal(r.json.stage, "test-plan");
      assert.match(r.json.errors[0], /no Criterion column; write it again with alper plan/);
      fs.writeFileSync(file, planned.replace("| T001 works | returns 200 |", "| T001 works |  |"));
      r = commit();
      assert.equal(r.json.stage, "test-plan");
      assert.match(r.json.errors.join("\n"), /assertion is empty/);
      assert.equal(ticket(fx, id, "M001", "T001").attempts, 0);
      fs.writeFileSync(file, planned);
      ok(commit());
    } finally { fx.cleanup(); }
  });

  test("alper plan checks every row and the coverage of every criterion, escapes pipes, and replaces the table", () => {
    const { fx, id } = approved();
    try {
      const file = ticketFile(fx, id, "M001", "T001");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/(- \[ \] Payment API stores a card token\n)/, "$1- [ ] The token is never logged\n"));
      const plan = rows => alperIn(fx.hub, rows, "plan", id, "M001", "T001");
      const row = (criterion, extra = {}) => ({ criterion, clause: `clause ${criterion}`, seam: "HTTP", test: `test ${criterion}`, assertion: "returns 200", ...extra });
      let r = plan([row(1)]);
      assert.equal(r.code, 1);
      assert.match(r.json.errors.join("\n"), /no row proves criterion 2 \("The token is never logged"\)/);
      r = plan([row(1), row(3)]);
      assert.match(r.json.errors.join("\n"), /criterion must be a number from 1 to 2/);
      r = plan([row(1), row(2, { test: " " })]);
      assert.match(r.json.errors.join("\n"), /row 2 \("clause 2"\): test is empty/);
      r = alperIn(fx.hub, "not json", "plan", id, "M001", "T001");
      assert.match(r.json.errors[0], /stdin is not JSON/);
      const before = fs.readFileSync(file, "utf8");
      assert.match(before, /\| 1 \| the behavior works \|/, "a refused plan writes nothing");
      ok(plan([row(1, { assertion: "conexao is 'conectada' | 'desconectada'" }), row("2", { clause: "two\nlines" })]));
      const t = loadMilestone(fx.hub, id, "M001").tickets.find(x => x.id === "T001");
      assert.equal(t.planFormat, "criterion");
      assert.deepEqual(t.testPlan.map(x => [x.criterion, x.clause, x.assertion]), [[1, "clause 1", "conexao is 'conectada' | 'desconectada'"], [2, "two lines", "returns 200"]]);
      const text = fs.readFileSync(file, "utf8");
      assert.ok(!text.includes("the behavior works"), "the old rows are gone");
      assert.match(text, /'conectada' \\\| 'desconectada'/);
      assert.ok(text.indexOf("## Test plan") < text.indexOf("## Context"));
    } finally { fx.cleanup(); }
  });

  test("only a commit that passed the gate marks the criteria, and a move back to todo clears them", () => {
    const { fx, id } = approved();
    try {
      const crit = t => loadMilestone(fx.hub, id, "M001").tickets.find(x => x.id === t).criteria.map(c => c[1]);
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      ok(alper(fx.hub, "start", id, "M001", "T001"));
      fs.writeFileSync(path.join(fx.api, "FAIL"), "");
      change(fx.api, "a.txt", "a");
      const commit = () => alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API stores a card token", "--ticket", "M001/T001");
      assert.equal(commit().json.stage, "checks");
      assert.deepEqual(crit("T001"), [0], "a failed gate marks nothing");
      fs.rmSync(path.join(fx.api, "FAIL"));
      ok(commit());
      assert.deepEqual(crit("T001"), [1]);

      // A builder stopped after it marked by hand (an older builder): resume and unblock clear the marks.
      ok(alper(fx.hub, "start", id, "M001", "T002"));
      const f2 = ticketFile(fx, id, "M001", "T002");
      const mark = () => fs.writeFileSync(f2, fs.readFileSync(f2, "utf8").replace("- [ ] Checkout", "- [x] Checkout"));
      mark();
      assert.deepEqual(crit("T002"), [1]);
      ok(alper(fx.hub, "resume", id));
      assert.equal(ticket(fx, id, "M001", "T002").status, "todo");
      assert.deepEqual(crit("T002"), [0], "resume clears the marks");
      ok(alper(fx.hub, "start", id, "M001", "T002"));
      mark();
      ok(alper(fx.hub, "block", id, "M001", "T002", "4", "No rule for expired cards"));
      fs.appendFileSync(path.join(fx.hub, ".local", "specs", id, "spec.md"), "\n- Expired cards are refused.\n");
      ok(alper(fx.hub, "unblock", id, "T002", "--reason", "added the rule"));
      assert.deepEqual(crit("T002"), [0], "unblock clears the marks");
      assert.deepEqual(crit("T001"), [1], "a done ticket keeps its marks");
    } finally { fx.cleanup(); }
  });

  test("a repo with no test command: only its test-setup ticket runs, until profile-set records a passing command", () => {
    const { fx, id } = approved();
    try {
      const prof = path.join(fx.hub, "repos", "api.yaml");
      fs.writeFileSync(prof, "# Repo profile: api. Versioned.\n" + fs.readFileSync(prof, "utf8").replace("tests: node check.js", "tests: null"));
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));

      const refused = alper(fx.hub, "start", id, "M001", "T001");
      assert.equal(refused.code, 1);
      assert.match(refused.json.error, /repo "api" has no test command.*profile-set api/);
      assert.equal(ticket(fx, id, "M001", "T001").status, "todo");

      const tf = ticketFile(fx, id, "M001", "T001");
      fs.writeFileSync(tf, fs.readFileSync(tf, "utf8").replace("kind: feature", "kind: test-setup"));
      buildTicket(fx, id, "M001", "T001", "api", "Payment API runs its tests");

      // A fix commit with no ticket runs no tests either, so it is refused too.
      change(fx.api, "fix.txt", "x");
      const fix = alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API keeps the token");
      assert.equal(fix.code, 1);
      assert.equal(fix.json.stage, "profile");

      const bad = alper(fx.hub, "profile-set", "api", "checks.tests=node missing.js");
      assert.equal(bad.code, 1, "a failing command is not recorded");
      assert.match(fs.readFileSync(prof, "utf8"), /tests: null/);
      assert.equal(alper(fx.hub, "profile-set", "api", "architecture=x").code, 2);
      assert.equal(alper(fx.hub, "profile-set", "api", "testMode=sometimes", "--no-verify").code, 2);

      ok(alper(fx.hub, "profile-set", "api", "checks.tests=node check.js"));
      const text = fs.readFileSync(prof, "utf8");
      assert.ok(text.startsWith("# Repo profile: api. Versioned.\n"), "the header comment stays");
      assert.match(text, /tests: node check\.js/);
      assert.match(text, /architecture: layered/);
      ok(alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API keeps the token"));
    } finally { fx.cleanup(); }
  });

  test("--hub works before the command and after it", () => {
    const fx = makeProduct();
    try {
      for (const args of [["--hub", fx.hub, "config"], [`--hub=${fx.hub}`, "config"], ["config", "--hub", fx.hub]]) {
        const r = spawnSync(process.execPath, [CLI, ...args], { cwd: fx.root, encoding: "utf8", windowsHide: true });
        assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
        assert.equal(JSON.parse(r.stdout).config.product, "acme");
      }
    } finally { fx.cleanup(); }
  });

  test("brake 1 and 2: no commit while checks fail; 3 failures stop the build", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      ok(alper(fx.hub, "start", id, "M001", "T001"));
      fs.writeFileSync(path.join(fx.api, "FAIL"), "");
      change(fx.api, "a.txt", "a");
      const head = git(fx.api, "rev-parse", "HEAD");
      for (const n of [1, 2]) {
        const r = alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API stores a card token", "--ticket", "M001/T001");
        assert.equal(r.code, 1);
        assert.equal(r.json.attempts, n);
      }
      assert.equal(git(fx.api, "rev-parse", "HEAD"), head, "brake 1: nothing committed");
      const r3 = alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API stores a card token", "--ticket", "M001/T001");
      assert.equal(r3.code, 3);
      assert.match(r3.json.result, /BRAKE 2/);
      const t = ticket(fx, id, "M001", "T001");
      assert.equal(t.status, "blocked");
      assert.match(t.stopReason, /Brake 2 · checks failed 3\/3[\s\S]*expected status 422/);
      assert.equal(alper(fx.hub, "stop", id, "M001", "2", "T001 failed its checks 3 times", "--ticket", "T001").code, 3);
      const s = stopped(fx, id);
      assert.match(s, /\[STOPPED\]/);
      assert.match(s, /STOP · brake 2 · M001 · T001 \(api\): T001 failed its checks 3 times/);
      assert.match(s, /\[!\] T001 api\s+blocked\s+3\/3/);
      assert.equal(alper(fx.hub, "phase", id, "M001", "accepting").code, 1, "a stopped milestone does not move");
    } finally { fx.cleanup(); }
  });

  test("brake 3: the judge loop runs 2 rounds or fewer", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "set-ms", id, "M001", "judgeRounds=0"));
      assert.equal(ok(alper(fx.hub, "round", id, "M001", "judge")).json.judgeRounds, 1);
      assert.equal(ok(alper(fx.hub, "round", id, "M001", "judge")).json.judgeRounds, 2);
      const r = alper(fx.hub, "round", id, "M001", "judge");
      assert.equal(r.code, 3);
      assert.match(stopped(fx, id), /STOP · brake 3 · M001: judge still returns fix findings after 2\/2 rounds/);
    } finally { fx.cleanup(); }
  });

  test("brakes 4 and 5: the builder blocks the ticket, the orchestrator stops", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "block", id, "M001", "T001", "4", "The spec does not say what happens to an expired card"));
      ok(alper(fx.hub, "block", id, "M001", "T002", "5", "Checkout needs a cardId field that the API contract does not have"));
      assert.equal(alper(fx.hub, "stop", id, "M001", "4", "T001 needs a decision the spec does not contain", "--ticket", "T001").code, 3);
      const second = alper(fx.hub, "stop", id, "M001", "5", "T002 needs a contract change", "--ticket", "T002");
      assert.equal(second.json.first, false, "the milestone keeps the first brake");
      const s = stopped(fx, id);
      assert.match(s, /STOP · brake 4 · M001 · T001/);
      assert.match(s, /Brake 5 · Checkout needs a cardId field/);
      assert.equal(milestone(fx, id, "M001").stopReason.brake, 4);
    } finally { fx.cleanup(); }
  });

  test("brake 6: one acceptance fix round, then stop", () => {
    const { fx, id } = approved();
    try {
      assert.equal(ok(alper(fx.hub, "round", id, "M001", "acceptance", "--cause", "api", "--evidence", "GET /cards returned 500")).json.acceptanceFixRounds, 1);
      const r = alper(fx.hub, "round", id, "M001", "acceptance", "--cause", "api", "--evidence", "GET /cards returned 500");
      assert.equal(r.code, 3);
      assert.match(stopped(fx, id), /STOP · brake 6 · M001: acceptance check failed after its fix round: GET \/cards returned 500/);
    } finally { fx.cleanup(); }
  });
});

describe("resume", () => {
  test("done with a missing SHA goes back to todo; in-progress work is stashed, never lost", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      buildTicket(fx, id, "M001", "T001", "api", "Payment API stores a card token");
      // T001's commit disappears (for example, a reset after a crash)
      git(fx.api, "reset", "--quiet", "--hard", "HEAD~1");
      git(fx.api, "reflog", "expire", "--expire=now", "--all");
      git(fx.api, "gc", "--quiet", "--prune=now");
      // T002 crashes with uncommitted work
      ok(alper(fx.hub, "start", id, "M001", "T002"));
      fs.writeFileSync(path.join(fx.web, "half.txt"), "half done");
      const r = ok(alper(fx.hub, "resume", id)).json;
      const ch = r.milestones[0].changes.join("\n");
      assert.match(ch, /T001: done, but commit .* is missing in api -> todo/);
      assert.match(ch, /T002: uncommitted work in web stashed/);
      assert.equal(ticket(fx, id, "M001", "T001").status, "todo");
      assert.equal(ticket(fx, id, "M001", "T001").commit, null);
      const t2 = ticket(fx, id, "M001", "T002");
      assert.equal(t2.status, "todo");
      assert.match(t2.stash, /^stash@\{0\} .*alper\/001-saved-card\/M001\/T002/);
      assert.equal(fs.existsSync(path.join(fx.web, "half.txt")), false);
      assert.match(git(fx.web, "stash", "show", "--include-untracked", "--name-only", "stash@{0}"), /half\.txt/);
      assert.equal(r.milestones[0].action, "Continue the frontier.");
      assert.match(r.next.at(-1), /M001 \(building\): Continue the frontier\./);
    } finally { fx.cleanup(); }
  });

  test("counters never reset; a stop stays until the developer clears its cause", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "set-ticket", id, "M001", "T001", "status=blocked", "attempts=3", "stopReason=checks"));
      ok(alper(fx.hub, "set-ms", id, "M001", "judgeRounds=2", "acceptanceFixRounds=1"));
      alper(fx.hub, "stop", id, "M001", "2", "T001 failed", "--ticket", "T001");
      let r = ok(alper(fx.hub, "resume", id)).json;
      assert.deepEqual(r.milestones[0].stillBlocked, ["T001"]);
      assert.match(r.milestones[0].stopped.unblock, /alper unblock 001-saved-card T001 --reason/);
      assert.equal(ticket(fx, id, "M001", "T001").attempts, 3);
      assert.equal(milestone(fx, id, "M001").judgeRounds, 2);
      assert.equal(milestone(fx, id, "M001").acceptanceFixRounds, 1);
      assert.equal(milestone(fx, id, "M001").stopReason.brake, 2, "resume does not end a stop");
      assert.deepEqual(r.next.at(-1), "Go to Unblock (build skill).");
      // an older hub: the developer clears the ticket by hand; resume then ends the ticket's stop
      ok(alper(fx.hub, "set-ticket", id, "M001", "T001", "attempts=0", "stopReason=null"));
      r = ok(alper(fx.hub, "resume", id)).json;
      assert.equal(ticket(fx, id, "M001", "T001").status, "todo");
      assert.equal(milestone(fx, id, "M001").stopReason, null);
    } finally { fx.cleanup(); }
  });
});

describe("unblock", () => {
  test("brake 2: unblock resets attempts, ends the milestone stop, and records the reason", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "set-ticket", id, "M001", "T001", "status=blocked", "attempts=3", "stopReason=Brake 2 · checks failed 3/3"));
      alper(fx.hub, "stop", id, "M001", "2", "T001 failed its checks 3 times", "--ticket", "T001");
      assert.equal(alper(fx.hub, "unblock", id, "T001").code, 2, "a reason is required");
      const r = ok(alper(fx.hub, "unblock", id, "T001", "--reason", "Fixed the flaky DB fixture")).json;
      assert.deepEqual([r.brake, r.reset, r.clearedStop], [2, ["attempts"], true]);
      const t = ticket(fx, id, "M001", "T001");
      assert.deepEqual([t.status, t.attempts, t.stopReason], ["todo", 0, null]);
      assert.equal(t.unblocks.length, 1);
      assert.deepEqual([t.unblocks[0].brake, t.unblocks[0].was, t.unblocks[0].reason], [2, "Brake 2 · checks failed 3/3", "Fixed the flaky DB fixture"]);
      assert.equal(milestone(fx, id, "M001").stopReason, null);
      assert.match(ok(alper(fx.hub, "status", id)).out, /unblocked 1x · last: Fixed the flaky DB fixture/);
      assert.equal(alper(fx.hub, "unblock", id, "T001", "--reason", "again").code, 1, "a ticket that is not blocked cannot be unblocked");
      ok(alper(fx.hub, "phase", id, "M001", "building"));
    } finally { fx.cleanup(); }
  });

  test("brakes 4 and 5: unblock refuses until spec.md changes; brake 4 keeps attempts", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "set-ticket", id, "M001", "T001", "attempts=1"));
      ok(alper(fx.hub, "block", id, "M001", "T001", "4", "The spec does not say what happens to an expired card"));
      alper(fx.hub, "stop", id, "M001", "4", "T001 needs a decision", "--ticket", "T001");
      const refused = alper(fx.hub, "unblock", id, "M001", "--reason", "decided");
      assert.equal(refused.code, 1);
      assert.match(refused.err, /brake 4: spec.md has not changed since T001 stopped/);
      const specFile = path.join(fx.hub, ".local", "specs", id, "spec.md");
      fs.appendFileSync(specFile, "\n- An expired card is removed from the list.\n");
      const r = ok(alper(fx.hub, "unblock", id, "M001", "--reason", "Spec: expired cards leave the list")).json;
      assert.deepEqual([r.target, r.brake, r.reset], ["T001", 4, []], "a milestone stop that names a ticket unblocks that ticket");
      const t = ticket(fx, id, "M001", "T001");
      assert.deepEqual([t.status, t.attempts, t.stopSpec], ["todo", 1, undefined]);
      // --force skips the spec check
      ok(alper(fx.hub, "block", id, "M001", "T002", "5", "Checkout needs a cardId field"));
      assert.equal(alper(fx.hub, "unblock", id, "T002", "--reason", "x").code, 1);
      ok(alper(fx.hub, "unblock", id, "T002", "--reason", "The provider already has cardId", "--force"));
    } finally { fx.cleanup(); }
  });

  test("brakes 3 and 6: unblock resets only the counter of the brake that fired", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "set-ms", id, "M001", "judgeRounds=2", "acceptanceFixRounds=1"));
      assert.equal(alper(fx.hub, "round", id, "M001", "judge").code, 3);
      assert.equal(alper(fx.hub, "unblock", id, "M002", "--reason", "x").code, 1, "a milestone that is not stopped");
      let r = ok(alper(fx.hub, "unblock", id, "M001", "--reason", "Rejected F3: spec R4 allows lazy images")).json;
      assert.deepEqual([r.brake, r.reset], [3, ["judgeRounds"]]);
      let m = milestone(fx, id, "M001");
      assert.deepEqual([m.judgeRounds, m.acceptanceFixRounds, m.stopReason], [0, 1, null]);
      assert.equal(alper(fx.hub, "round", id, "M001", "acceptance", "--cause", "api").code, 3);
      r = ok(alper(fx.hub, "unblock", id, "M001", "--reason", "Seeded the test DB the check needs")).json;
      assert.deepEqual([r.brake, r.reset], [6, ["acceptanceFixRounds"]]);
      m = milestone(fx, id, "M001");
      assert.deepEqual([m.acceptanceFixRounds, m.unblocks.length], [0, 2]);
      assert.match(ok(alper(fx.hub, "status", id)).out, /unblocked 2x/);
    } finally { fx.cleanup(); }
  });

  test("squashing: a landed squash is recorded, not repeated", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      buildTicket(fx, id, "M001", "T001", "api", "Payment API stores a card token");
      buildTicket(fx, id, "M001", "T002", "web", "Checkout page offers to save the card");
      for (const p of ["accepting", "reviewing", "judging", "fixing", "squashing"]) ok(alper(fx.hub, "phase", id, "M001", p));
      // crash: the api squash landed in git but was not recorded
      git(fx.api, "checkout", "--quiet", `sdd/${id}/spec`);
      git(fx.api, "merge", "--squash", `sdd/${id}/M001`);
      git(fx.api, "commit", "--quiet", "-m", "FUNC-1234: Payment API stores card tokens");
      const r = ok(alper(fx.hub, "resume", id)).json;
      assert.match(r.milestones[0].action, /squash/);
      const a = ok(alper(fx.hub, "squash", id, "M001", "api", "--subject", "Payment API stores card tokens")).json;
      assert.equal(a.landed, true);
      ok(alper(fx.hub, "squash", id, "M001", "web", "--subject", "Checkout page offers to save the card"));
      ok(alper(fx.hub, "finish-squash", id, "M001"));
      assert.equal(git(fx.api, "rev-list", "--count", `main..sdd/${id}/spec`), "1");
    } finally { fx.cleanup(); }
  });
});

describe("status and dashboard", () => {
  test("status text and dashboard data come from one state and agree", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      buildTicket(fx, id, "M001", "T001", "api", "Payment API stores a card token");
      ok(alper(fx.hub, "block", id, "M001", "T002", "4", "No rule for expired cards"));
      alper(fx.hub, "stop", id, "M001", "4", "T002 needs a decision", "--ticket", "T002");
      fs.mkdirSync(path.join(fx.hub, ".local", "specs", id, "milestones", "M001", "acceptance"), { recursive: true });
      fs.writeFileSync(path.join(fx.hub, ".local", "specs", id, "milestones", "M001", "acceptance", "check.md"), "---\nkind: script\ncommand: node acceptance/run.mjs\n---\n\n## What it proves\n\nA card saves.\n");
      fs.writeFileSync(path.join(fx.hub, ".local", "specs", id, "milestones", "M001", "acceptance", "run.mjs"), "console.log('</script><b>x</b>')\n");

      assert.ok(!fs.existsSync(path.join(fx.hub, ".local", "dashboard")), "commands write no page into the hub: the server builds it");
      const first = page(fx.hub);
      const html = first.html;
      assert.match(first.version, /^\d+\.\d+\.\d+$/);
      assert.ok(html.includes(`v${first.version}</div>`) && !html.includes("__ALPER_"), "the sidebar shows the dashboard version");
      assert.ok(html.includes('<script src="mermaid.min.js">'), "mermaid comes from the server, not a CDN");
      assert.ok(!/cdn\.|https?:\/\/[^"'\s]*\.js/.test(html.replace(/https?:\/\/(www\.)?w3\.org[^"'\s]*/g, "")), "no CDN");
      assert.ok(!html.includes("console.log('</script>"), "embedded text cannot close the script");

      const embedded = extractState(html);
      const live = readState(fx.hub);
      const text = statusText(live);
      // The page's copy adds HTML, drops the Markdown it was rendered from, and moves ticket
      // sections and acceptance files to parts (a tag stays); all else is the same state.
      const strip = s => {
        const o = JSON.parse(JSON.stringify(s, (k, v) => (/html$/i.test(k) || /^(updated|md|sectionsTag|filesTag)$/.test(k) ? undefined : v)));
        for (const sp of o.specs) for (const m of sp.milestones) {
          m.acceptance.files = m.acceptance.files.map(f => ({ name: f.name }));
          for (const t of m.tickets) delete t.sections;
        }
        return o;
      };
      assert.deepEqual(strip(embedded), strip(live));
      for (const spec of embedded.specs) {
        const c = counts(spec);
        assert.ok(text.includes(`tickets ${c.done}/${c.tickets} done · milestones squashed ${c.squashed}/${c.milestones} · stops ${c.stops}`));
        for (const m of spec.milestones) {
          assert.ok(text.includes(`${m.id} `) && text.includes(m.title));
          for (const t of m.tickets) assert.match(text, new RegExp(`\\] ${t.id} ${t.repo}\\s+${t.status}\\s+${t.attempts}/3`));
        }
      }
      assert.match(text, /STOP · brake 4 · M001 · T002 \(web\)/);
      assert.match(text, /acceptance: script · node acceptance\/run\.mjs/);
      const t1 = embedded.specs[0].milestones[0].tickets[0];
      assert.equal(t1.commitOk, true);
      assert.equal(t1.commitMessage, "FUNC-1234: Payment API stores a card token");
      assert.deepEqual(t1.files, ["T001.txt"], "the live view gets the paths that a ticket commit touched");
      assert.deepEqual(t1.churn, { "T001.txt": 1 }, "and the changed lines of each path");
      assert.deepEqual(embedded.specs[0].milestones[0].tickets[1].files, [], "a ticket with no commit touched no files");
      // The page gets each section's HTML only, not its Markdown source too.
      const m1 = embedded.specs[0].milestones[0];
      const secs = [...embedded.specs[0].doc, ...m1.sections];
      assert.ok(secs.length && secs.every(x => typeof x.html === "string" && !("md" in x)), "sections carry html, not md");
      // Ticket sections and acceptance files are parts: the state has their tags, and the
      // page fetches each one from doc.json when a view shows it.
      assert.ok(m1.tickets.every(t => !("sections" in t) && /^[0-9a-f]{12}$/.test(t.sectionsTag)), "ticket sections are not in the state");
      assert.deepEqual(m1.acceptance.files.map(f => Object.keys(f)), [["name"], ["name"]], "acceptance files keep only their names");
      const tp = first.parts[`t/${id}/M001/T001`], ap = first.parts[`a/${id}/M001`];
      assert.equal(tp.tag, m1.tickets[0].sectionsTag);
      assert.ok(tp.data.length && tp.data.every(x => typeof x.html === "string" && !("md" in x)), "a ticket part carries html, not md");
      assert.equal(ap.tag, m1.acceptance.filesTag);
      assert.deepEqual(ap.data.map(f => f.name), ["check.md", "run.mjs"]);
      assert.ok(ap.data.every(f => f.html && !("text" in f)), "acceptance files carry html, not text");
      assert.match(ap.data[1].html, /&lt;\/script&gt;/, "a code file is escaped");
      assert.ok(readState(fx.hub).specs[0].milestones[0].tickets[0].sections.every(x => typeof x.md === "string"), "readState keeps the Markdown");
      const stateJs = first.js;
      assert.ok(stateJs.startsWith("window.__alperNext && window.__alperNext({") && stateJs.trimEnd().endsWith(`, "${first.version}", "${first.tag}");`), "the page reads new state from state.js, with no reload");
      assert.ok(!stateJs.includes("console.log('</script>"), "state.js uses the same safe JSON");
      assert.ok(embedded.specs[0].doc.some(s => s.title === "User Stories" && /<ol class="plain">/.test(s.html)));
      assert.ok(embedded.specs[0].doc.some(s => /<pre class="mermaid"/.test(s.html)), "spec diagrams render as mermaid");
    } finally { fx.cleanup(); }
  });

  test("dashboard shows the brainstorm record, with empty template sections left out", () => {
    const { fx, id } = approved();
    try {
      const file = path.join(fx.hub, ".local", "specs", id, "brainstorm.md");
      const rec = fs.readFileSync(file, "utf8")
        .replace("greenfield: null", "greenfield: false")
        .replace("## Rounds\n", "## Rounds\n\n### What · Round 1\n- Q1 [Scope] Saved cards only · Options: A Yes; B No · Recommended: A · Answer: A\n")
        .replace("## Open questions\n", "## Open questions\n\n- Who owns refunds?\n");
      fs.writeFileSync(file, rec);
      const b = extractState(page(fx.hub).html).specs[0].brainstorm;
      assert.deepEqual([b.phase, b.greenfield, b.whatConfirmed], ["what", false, false]);
      assert.deepEqual(b.sections.map(s => s.title), ["Rounds", "Open questions"], "sections with only template hints are left out");
      assert.deepEqual(b.stats, { rounds: 1, questions: 1, openAnswers: 0, openQuestions: 1 });
      assert.match(b.sections[0].html, /class="bs-q answered"/);
      assert.equal(readState(fx.hub).specs[0].brainstorm.sections.length, 2, "status reads the same record");
    } finally { fx.cleanup(); }
  });

  test("dashboard gets the last measured cost and the budget", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "config-set", "budget.milestone.usd=10", "budget.spec.usd=50"));
      let embedded = extractState(page(fx.hub).html);
      assert.equal(embedded.specs[0].cost, null, "never measured: no cost");
      assert.deepEqual(embedded.hub.budget, { milestoneUsd: 10, milestoneMinutes: null, specUsd: 50 });
      const at = "2026-12-01T10:00:00.000Z";
      fs.writeFileSync(path.join(fx.hub, ".local", "specs", id, "cost.json"), JSON.stringify({
        canMeasure: true, provider: "claude-code", measuredAt: at,
        total: { usd: 21, activeMinutes: 40 }, planning: { usd: 6 }, build: { usd: 15 },
        milestones: { M001: { total: { usd: 6.2, activeMinutes: 12 } } },
      }));
      embedded = extractState(page(fx.hub).html);
      assert.deepEqual(embedded.specs[0].cost, {
        usd: 21, planningUsd: 6, buildUsd: 15, activeMinutes: 40, measuredAt: at, provider: "claude-code",
        milestones: { M001: { usd: 6.2, activeMinutes: 12 } },
      });
    } finally { fx.cleanup(); }
  });

  test("status with no specs", () => {
    const fx = makeProduct();
    try {
      assert.match(ok(alper(fx.hub, "status")).out, /No specs/);
      assert.ok(!page(fx.hub).html.includes("__ALPER_"));
      assert.equal(ok(alper(fx.hub, "dashboard")).json.url, null, "no server serves the hub: no url");
    } finally { fx.cleanup(); }
  });
});

describe("structured writes", () => {
  test("new-ticket and new-milestone take their body on stdin, check its shape, and write nothing on a refusal", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx);
      const t9 = ticketFile(fx, id, "M002", "T009");
      const nt = body => alperIn(fx.hub, body, "new-ticket", id, "M002", "T009", "--repo", "api", "--title", "Payment API refunds a charge", "--stdin");
      const refused = (body, re) => { const r = nt(body); assert.equal(r.code, 1); assert.match(r.json.errors[0], re); assert.ok(!fs.existsSync(t9)); };
      refused("## What to build\n\nRefunds.\n\n## Test seam\n\nHTTP.\n", /missing or empty: "## Tracer bullet", "## Acceptance criteria"/);
      refused(TICKET_BODY("Refunds").replace(":::seam", ""), /"## Tracer bullet" marks no node "seam"/);
      refused(TICKET_BODY("Refunds").replace("flowchart LR", "sequenceDiagram"), /"## Tracer bullet" is a mermaid sequenceDiagram; it must be a flowchart or graph/);
      refused(TICKET_BODY("Refunds").replace(/```mermaid[\s\S]*?```/, "A request returns a response."), /"## Tracer bullet" needs a mermaid flowchart or graph/);
      refused(TICKET_BODY("Refunds") + "\n## Notes\n\nx\n", /unknown section "## Notes"/);
      refused(TICKET_BODY("Refunds").replace("- [ ]", "- [x]"), /only alper commit marks a criterion/);
      refused(TICKET_BODY("Refunds").replace("- [ ] Refunds", "Refunds work."), /needs at least one "- \[ \] <observable behavior>" line/);
      refused(TICKET_BODY("Refunds") + "\n## Test plan\n\n| a |\n", /unknown section "## Test plan"/);
      ok(nt(TICKET_BODY("Refunds")));
      const t = loadMilestone(fx.hub, id, "M002").tickets.find(x => x.id === "T009");
      assert.deepEqual(t.criteria, [["Refunds", 0]]);
      assert.deepEqual(readDoc(t9).body.match(/^## .*$/gm), ["## What to build", "## Tracer bullet", "## Test seam", "## Acceptance criteria", "## Test plan", "## Context"]);
      assert.match(readDoc(t9).body, /\| Criterion \| Clause \| Seam \| Test \| Assertion \|/);

      const nm = body => alperIn(fx.hub, body, "new-milestone", id, "M003", "--title", "Refunds work", "--stories", "none", "--check", "live", "--why", "the api and the web talk over HTTP", "--stdin");
      assert.match(nm("## Goal\n\nRefunds work.\n").json.errors[0], /missing or empty: "## Shape", "## Acceptance check"/);
      assert.match(nm("## Goal\n\nRefunds work.\n\n## Shape\n\nThe api only.\n\n## Acceptance check\n\nA refund call returns 200.\n").json.errors[0], /"## Shape" needs a mermaid flowchart/);
      assert.ok(!fs.existsSync(msFile(fx, id, "M003")));
      ok(nm(`## Goal\n\nRefunds work.\n\n${SHAPE}\n\n## Acceptance check\n\nA refund call returns 200.\n`));
      assert.match(readDoc(msFile(fx, id, "M003")).body, /## Goal\n\nRefunds work\.\n\n## Shape\n\n```mermaid[\s\S]*<!-- alper:graph -->/);
    } finally { fx.cleanup(); }
  });

  test("validate checks the diagram slots: Journey, Module map with a subgraph for each repo, Shape, Tracer bullet", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx);
      const specFile = path.join(fx.hub, ".local", "specs", id, "spec.md");
      const orig = fs.readFileSync(specFile, "utf8");
      const errs = () => alper(fx.hub, "validate", id).json.errors;
      assert.deepEqual(errs(), []);
      fs.writeFileSync(specFile, orig.replace(/### Journey[\s\S]*?(?=### Module map)/, "### Journey\n\nNone: no user-facing path.\n\n"));
      assert.deepEqual(errs(), [], "a None line stands in for the journey");
      fs.writeFileSync(specFile, orig.replace(/### Journey[\s\S]*?(?=### Module map)/, "### Journey\n\nThe customer saves a card.\n\n"));
      assert.ok(errs().some(e => /"### Journey" needs a mermaid/.test(e)));
      fs.writeFileSync(specFile, orig.replace("  subgraph web\n", "  subgraph front\n"));
      assert.ok(errs().some(e => /each touched repo needs its own subgraph; missing: web/.test(e)));
      fs.writeFileSync(specFile, orig.replace(/## Diagrams[\s\S]*?(?=## User Stories)/, ""));
      assert.ok(errs().some(e => /no "## Diagrams" section/.test(e)));
      fs.writeFileSync(specFile, orig);
      const tf = ticketFile(fx, id, "M001", "T001");
      fs.writeFileSync(tf, fs.readFileSync(tf, "utf8").replace(":::seam", ""));
      assert.ok(errs().some(e => /T001 "## Tracer bullet" marks no node "seam"/.test(e)));
      const mf = msFile(fx, id, "M002");
      fs.writeFileSync(mf, fs.readFileSync(mf, "utf8").replace(/## Shape[\s\S]*?(?=## Acceptance check)/, ""));
      assert.ok(errs().some(e => /M002 "## Shape" needs a mermaid/.test(e)));
    } finally { fx.cleanup(); }
  });

  test("amend: start freezes each milestone past pending; check refuses a change to it; approval ends the amend", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      const s = ok(alper(fx.hub, "amend", id, "start")).json;
      assert.deepEqual(s.frozen.map(m => m.id), ["M001"]);
      assert.deepEqual(s.open, [{ id: "M002", tickets: ["T003", "T004"] }]);
      assert.equal(s.nextTicket, "T005");
      assert.equal(s.nextMilestone, "M003");
      assert.equal(loadSpec(fx.hub, id).stage, "spec", "no build runs during the amend");
      const again = ok(alper(fx.hub, "amend", id, "start")).json;
      assert.equal(again.resumed, true, "a stopped amend resumes");
      assert.match(again.next.join("\n"), /stopped partway.*\n.*Amend step 3/s);
      assert.deepEqual(again.frozen, s.frozen);
      const check = () => alper(fx.hub, "amend", id, "check");

      const t1 = ticketFile(fx, id, "M001", "T001");
      const orig = fs.readFileSync(t1, "utf8");
      fs.writeFileSync(t1, orig.replace("Payment API stores a card token.", "Payment API stores two tokens."));
      assert.ok(check().json.errors.some(e => /T001\.md is frozen .* and changed/.test(e)));
      assert.equal(alper(fx.hub, "stage", id, "approved").code, 1, "approval runs the amend check");
      fs.writeFileSync(t1, orig);

      const nt = (m, t) => alperIn(fx.hub, TICKET_BODY("Payment API refunds a charge"), "new-ticket", id, m, t, "--repo", "api", "--title", "Payment API refunds a charge", "--stdin");
      ok(nt("M001", "T005"));
      assert.ok(check().json.errors.some(e => /M001\/T005: M001 is frozen/.test(e)));
      fs.rmSync(ticketFile(fx, id, "M001", "T005"));
      ok(nt("M002", "T000"));
      assert.ok(check().json.errors.some(e => /T000 is new, so its ID must be T005 or above/.test(e)));
      fs.rmSync(ticketFile(fx, id, "M002", "T000"));

      assert.match(alper(fx.hub, "amend", id, "drop", "M001/T002").json.errors[0], /M001 is frozen/);
      const d = ok(alper(fx.hub, "amend", id, "drop", "M002/T003")).json;
      assert.deepEqual(d.unblocked, ["T004"], "T004 no longer waits on the dropped T003");
      assert.deepEqual(ticket(fx, id, "M002", "T004").blockedBy, []);
      ok(nt("M002", "T005"));
      assert.equal(check().json.ok, true, check().out);
      ok(alper(fx.hub, "stage", id, "approved"));
      assert.equal(loadSpec(fx.hub, id).stage, "approved");
      assert.match(alper(fx.hub, "amend", id, "check").json.errors[0], /not being amended/);
    } finally { fx.cleanup(); }
  });

  test("decided lists the judge's verdicts and the tester's checks, from the files", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx);
      assert.equal(ok(alper(fx.hub, "decided", id)).out.trim(), "Decided for you: nothing.");
      ok(alper(fx.hub, "review", id, "M001", "add", "spec", "Saved card list shows expired cards"));
      ok(alper(fx.hub, "review", id, "M001", "add", "standards", "Token is a raw string"));
      ok(alper(fx.hub, "review", id, "M001", "add", "spec", "Checkout page adds a nickname field"));
      ok(alper(fx.hub, "review", id, "M001", "verdict", "F1", "fix", "The spec says expired cards are hidden"));
      ok(alper(fx.hub, "review", id, "M001", "verdict", "F2", "defer", "One caller today"));
      ok(alper(fx.hub, "review", id, "M001", "verdict", "F3", "reject", "The spec asks for no nickname"));
      ok(alperIn(fx.hub, "## What it proves\n\nThe card is saved.\n", "acceptance", id, "M001", "write", "kind=unverified", "reason=no test env for the web"));
      ok(alperIn(fx.hub, "## What it proves\n\nThe saved card pays.\n\n## How to run\n\nnode check.js\n", "acceptance", id, "M002", "write", "kind=script", "command=node check.js"));
      const text = ok(alper(fx.hub, "decided", id)).out;
      assert.equal(text.trim(), [
        "Decided for you:",
        "M001:",
        "- F3 rejected: Checkout page adds a nickname field — The spec asks for no nickname",
        "- F2 deferred to follow-ups.md: Token is a raw string — One caller today",
        "- F1 fixed: Saved card list shows expired cards — The spec says expired cards are hidden",
        "- acceptance check: none, the milestone is unverified — no test env for the web",
        "M002:",
        "- acceptance check: script, node check.js",
      ].join("\n"));
      assert.deepEqual(ok(alper(fx.hub, "decided", id, "M002", "--json")).json.map(i => i.kind), ["acceptance"]);
    } finally { fx.cleanup(); }
  });

  test("validate refuses a ticket with no acceptance criteria", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx);
      const f = ticketFile(fx, id, "M001", "T001");
      fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("- [ ] Payment API stores a card token\n", ""));
      const r = alper(fx.hub, "validate", id);
      assert.equal(r.code, 1);
      assert.ok(r.json.errors.some(e => /T001 has no acceptance criteria/.test(e)), r.out);
    } finally { fx.cleanup(); }
  });

  test("acceptance write checks the fields and the prose; acceptance result writes Last run with the evidence as is", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx);
      const dir = path.join(fx.hub, ".local", "specs", id, "milestones", "M001", "acceptance");
      const check = path.join(dir, "check.md");
      const prose = "## What it proves\n\nA saved card pays.\n\n## How to run\n\n5. Put it in Desconectada:\n   `node x.mjs on`\n";
      const write = (input, ...f) => alperIn(fx.hub, input, "acceptance", id, "M001", "write", ...f);
      assert.match(write(prose, "kind=e2e", "command=npm run e2e").json.errors[0], /kind e2e needs repo and command/);
      assert.match(write(prose, "kind=e2e", "repo=nope", "command=x").json.errors[0], /repo "nope" has no profile/);
      assert.match(write(prose, "kind=smoke").json.errors[0], /kind must be one of e2e, script, unverified/);
      assert.match(write(prose, "kind=script", "command=node run.mjs", "file=run.mjs").json.errors[0], /unknown field file/);
      assert.match(write("## What it proves\n\nx\n", "kind=script", "command=node run.mjs").json.errors[0], /missing or empty: "## How to run"/);
      assert.match(write(prose + "\n## Last run\n\npass\n", "kind=script", "command=node run.mjs").json.errors[0], /unknown section "## Last run"/);
      assert.ok(!fs.existsSync(check), "a refused check writes nothing");
      assert.match(alperIn(fx.hub, "", "acceptance", id, "M001", "result", "pass").json.errors[0], /no check.md/);

      ok(write(prose, "kind=script", "command=node run.mjs"));
      assert.deepEqual(readDoc(check).data, { kind: "script", repo: null, command: "node run.mjs", reason: null });
      assert.match(readDoc(check).body, /## Last run\n\nNot run yet\./);
      assert.match(alperIn(fx.hub, "", "acceptance", id, "M001", "result", "fail").json.errors[0], /a fail needs its evidence/);
      const evidence = "$ node run.mjs\nexpected 200, got 500\n```\n- [x] not a list";
      ok(alperIn(fx.hub, evidence, "acceptance", id, "M001", "result", "fail"));
      const body = readDoc(check).body;
      assert.match(body, /## Last run\n\n- Date: \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\n- Result: fail\n\n````text\n\$ node run\.mjs\nexpected 200, got 500\n```\n- \[x\] not a list\n````/);
      ok(write(prose.replace("A saved card pays.", "A saved card pays once."), "kind=script", "command=node run.mjs"));
      assert.match(readDoc(check).body, /pays once\.[\s\S]*- Result: fail/, "a rewrite keeps the Last run");
      ok(alperIn(fx.hub, "", "acceptance", id, "M001", "result", "pass"));
      assert.match(readDoc(check).body, /- Result: pass\n*$/);
      assert.ok(!page(fx.hub).html.includes("__ALPER_"), "the page renders the check");
    } finally { fx.cleanup(); }
  });
});

test("state: the Hub view reads each repo's git, the ADRs, and the glossary", () => {
  const fx = makeProduct();
  try {
    fs.mkdirSync(path.join(fx.hub, "docs", "adr"), { recursive: true });
    fs.writeFileSync(path.join(fx.hub, "docs", "adr", "0001-cards.md"), "# 0001. Cards live in api\n\nDate: 2026-12-01 · Status: accepted · Spec: 001-cards\n\n## Context\n");
    fs.writeFileSync(path.join(fx.hub, "GLOSSARY.md"), "# Product glossary\n\nIntro.\n\n| Term | Meaning |\n|---|---|\n| Card | A saved card |\n| Wallet | The saved cards |\n");
    fs.rmSync(fx.web, { recursive: true, force: true });
    const s = readState(fx.hub);
    assert.deepEqual(s.hub.adrs, [{ file: "docs/adr/0001-cards.md", title: "0001. Cards live in api", date: "2026-12-01", status: "accepted", spec: "001-cards" }]);
    assert.equal(s.hub.glossary.terms, 2);
    assert.equal(s.hub.keyPattern, "^FUNC-\\d+$");
    const api = s.repos.find(r => r.name === "api"), web = s.repos.find(r => r.name === "web");
    assert.equal(api.found, true);
    assert.deepEqual([api.git.branch, api.git.sha, api.git.subject], ["main", git(fx.api, "rev-parse", "--short", "HEAD"), "api repo starts empty"]);
    assert.equal(api.checks.tests, "node check.js");
    assert.deepEqual([web.found, web.git], [false, null], "a repo that is not on this machine has no git");
    assert.equal(readState(fx.hub, { git: false }).repos[0].git, null, "no git when the reader skips git");
  } finally { fx.cleanup(); }
});

describe("acceptance check", () => {
  const accDir = (fx, id, m) => path.join(fx.hub, ".local", "specs", id, "milestones", m, "acceptance");
  const msBody = `## Goal\n\nRefunds work.\n\n${SHAPE}\n\n## Acceptance check\n\nA refund shows on the card.\n`;
  const writeScript = (fx, id, m, src, name = "run.mjs") => {
    fs.mkdirSync(accDir(fx, id, m), { recursive: true });
    fs.writeFileSync(path.join(accDir(fx, id, m), name), src);
    return `node .local/specs/${id}/milestones/${m}/acceptance/${name}`;
  };
  const writeCheck = (fx, id, m, command) => alperIn(fx.hub, `## What it proves\n\nA card saves.\n\n## How to run\n\n${command}\n`, "acceptance", id, m, "write", "kind=script", `command=${command}`);

  test("new-milestone needs a check: live with its reason, or review; set-ms changes it only while pending", () => {
    const fx = makeProduct();
    try {
      const id = makeSpec(fx);
      const nm = (...extra) => alperIn(fx.hub, msBody, "new-milestone", id, "M003", "--title", "Refunds work", "--stories", "none", ...extra);
      assert.equal(nm().code, 2, "--check is required");
      let r = nm("--check", "sometimes");
      assert.equal(r.code, 1);
      assert.match(r.json.errors[0], /check must be one of live, review/);
      r = nm("--check", "live");
      assert.equal(r.code, 1);
      assert.match(r.json.errors[0], /check live needs its reason/);
      assert.ok(!fs.existsSync(msFile(fx, id, "M003")), "a refusal writes nothing");
      ok(nm("--check", "review"));
      assert.deepEqual([milestone(fx, id, "M003").check, milestone(fx, id, "M003").checkReason], ["review", null]);
      assert.equal(milestone(fx, id, "M001").checkReason, "the api and the web talk over HTTP");

      assert.equal(alper(fx.hub, "set-ms", id, "M003", "check=live").code, 1, "live needs its reason");
      ok(alper(fx.hub, "set-ms", id, "M003", "check=live", "checkReason=a refund calls the processor"));
      assert.deepEqual([milestone(fx, id, "M003").check, milestone(fx, id, "M003").checkReason], ["live", "a refund calls the processor"]);
      ok(alper(fx.hub, "set-ms", id, "M003", "check=review"));
      assert.equal(milestone(fx, id, "M003").checkReason, null);
      assert.equal(alper(fx.hub, "set-ms", id, "M003", "unverifiedReason=x").code, 2, "only round --cause check writes it");

      fs.rmSync(path.dirname(msFile(fx, id, "M003")), { recursive: true }); // a milestone with no tickets cannot be approved
      ok(alper(fx.hub, "stage", id, "approved"));
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      assert.equal(alper(fx.hub, "set-ms", id, "M001", "check=review").code, 2, "a started milestone keeps its check");
    } finally { fx.cleanup(); }
  });

  test("a review milestone skips accepting; validate names the stories that only a review proves", () => {
    const { fx, id } = approved();
    try {
      assert.deepEqual(alper(fx.hub, "validate", id).json.reviewOnly, []);
      ok(alper(fx.hub, "set-ms", id, "M001", "check=review"));
      assert.deepEqual(alper(fx.hub, "validate", id).json.reviewOnly, [1]);
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      const r = ok(alper(fx.hub, "phase", id, "M001", "accepting")).json;
      assert.deepEqual([r.phase, r.skipped, r.verified], ["reviewing", "accepting", "review"]);
      assert.match(r.next.join("\n"), /spec reviewer/);
      const m = milestone(fx, id, "M001");
      assert.deepEqual([m.phase, m.verified], ["reviewing", "review"]);
      assert.match(statusText(readState(fx.hub), id), /acceptance: none, check review/);
    } finally { fx.cleanup(); }
  });

  test("a live script check enters accepting only after a dry run of its current scripts", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      const cmd = writeScript(fx, id, "M001", "console.log('dry=' + (process.env.ALPER_CHECK_DRY || 'off'));\nconsole.log('SKIP step 2: needs the milestone code');\n");
      ok(writeCheck(fx, id, "M001", cmd));
      let r = alper(fx.hub, "phase", id, "M001", "accepting");
      assert.equal(r.code, 1);
      assert.match(r.json.refused, /no dry run/);
      assert.deepEqual(r.json.next, [`Start tester with mode: write. It fixes the check until its dry run (alper acceptance ${id} M001 dry) passes, or fails only on a cause the check cannot fix.`, `alper phase ${id} M001 accepting`]);
      assert.equal(milestone(fx, id, "M001").phase, "building", "a refusal changes no phase");

      r = ok(alper(fx.hub, "acceptance", id, "M001", "dry")).json;
      assert.deepEqual([r.ok, r.exit], [true, 0]);
      const check = () => readDoc(path.join(accDir(fx, id, "M001"), "check.md"));
      assert.match(check().body, /## Dry run\n\n- Date: .*\n- Exit: 0\n\n```text\ndry=1\nSKIP step 2: needs the milestone code\n```/);
      assert.ok(check().body.indexOf("## Dry run") < check().body.indexOf("## Last run"));
      assert.equal(check().data.dry.exit, 0);

      // A change to a script after the dry run needs a new dry run.
      writeScript(fx, id, "M001", "console.log('changed');\n");
      r = alper(fx.hub, "phase", id, "M001", "accepting");
      assert.equal(r.code, 1);
      assert.match(r.json.refused, /changed after its dry run/);
      // A failed dry run is a record, not a gate.
      writeScript(fx, id, "M001", "console.error('PRECONDITION: DATABASE_URL is not set');\nprocess.exit(2);\n");
      r = alper(fx.hub, "acceptance", id, "M001", "dry");
      assert.equal(r.code, 1);
      assert.deepEqual([r.json.ok, r.json.exit], [false, 2]);
      assert.match(r.json.next.join("\n"), /DRY reason/);
      assert.match(check().body, /- Exit: 2[\s\S]*DATABASE_URL is not set/);
      // Writing the check again keeps its dry run.
      ok(writeCheck(fx, id, "M001", cmd));
      assert.match(check().body, /## Dry run[\s\S]*DATABASE_URL/);
      ok(alper(fx.hub, "phase", id, "M001", "accepting"));
    } finally { fx.cleanup(); }
  });

  test("acceptance write and dry refuse a script that does not parse; dry runs only a script check", () => {
    const { fx, id } = approved();
    try {
      const cmd = writeScript(fx, id, "M001", "const x = ;\n", "bad.mjs");
      let r = writeCheck(fx, id, "M001", cmd);
      assert.equal(r.code, 1);
      assert.match(r.json.errors[0], /does not parse.*bad\.mjs: .*SyntaxError/);
      assert.ok(!fs.existsSync(path.join(accDir(fx, id, "M001"), "check.md")), "a refusal writes nothing");
      fs.rmSync(path.join(accDir(fx, id, "M001"), "bad.mjs"));
      // A .js file with module syntax is not a syntax error.
      writeScript(fx, id, "M001", "import fs from 'node:fs';\nexport const x = fs.existsSync('.');\n", "lib.js");
      // A shell script: an error where bash runs, a warning where it does not.
      writeScript(fx, id, "M001", "if then\n", "bad.sh");
      r = writeCheck(fx, id, "M001", "bash bad.sh");
      if (r.code === 1) assert.match(r.json.errors[0], /bad\.sh: /);
      else assert.match(r.json.warnings[0], /bad\.sh: no working bash/);
      fs.rmSync(path.join(accDir(fx, id, "M001"), "bad.sh"));

      ok(alperIn(fx.hub, "## What it proves\n\nA card saves.\n", "acceptance", id, "M002", "write", "kind=unverified", "reason=no test env"));
      r = alper(fx.hub, "acceptance", id, "M002", "dry");
      assert.equal(r.code, 1);
      assert.match(r.json.errors[0], /runs only a script check/);
    } finally { fx.cleanup(); }
  });

  test("round acceptance --cause check: unverified with the reason, no brake, and the review starts", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      ok(alper(fx.hub, "phase", id, "M001", "accepting"));
      assert.equal(alper(fx.hub, "round", id, "M001", "acceptance").code, 2, "--cause is required");
      let r = alper(fx.hub, "round", id, "M001", "acceptance", "--cause", "mobile");
      assert.equal(r.code, 1);
      assert.match(r.json.errors[0], /--cause must be check or a repo of M001 \(api, web\)/);
      assert.equal(alper(fx.hub, "round", id, "M001", "acceptance", "--cause", "check").code, 1, "a broken check needs its evidence");

      r = ok(alper(fx.hub, "round", id, "M001", "acceptance", "--cause", "check", "--evidence", "run.sh line 141 compares the full folder name\nmore")).json;
      assert.deepEqual([r.brake, r.phase, r.verified], [false, "reviewing", "unverified"]);
      const m = milestone(fx, id, "M001");
      assert.deepEqual([m.phase, m.verified, m.acceptanceFixRounds, m.stopReason], ["reviewing", "unverified", 0, null]);
      assert.equal(m.unverifiedReason, "the check is broken: run.sh line 141 compares the full folder name");
      assert.match(statusText(readState(fx.hub), id), /unverified: the check is broken: run\.sh line 141/);
      assert.match(ok(alper(fx.hub, "decided", id)).out, /M001:\n- the milestone is unverified, and the build went on: the check is broken: run\.sh line 141 compares the full folder name/);
      // Outside accepting, a broken check is refused.
      assert.equal(alper(fx.hub, "round", id, "M001", "acceptance", "--cause", "check", "--evidence", "again").code, 1);
    } finally { fx.cleanup(); }
  });
});

describe("architecture draft", () => {
  test("branch puts the draft and the repo-only ADRs into next and ask; repo-docs commits them with no checkout", () => {
    const { fx, id } = approved();
    try {
      const draft = path.join(fx.hub, "repos", "api.architecture.md");
      fs.writeFileSync(draft, "# Architecture\n");
      // a draft with no place in the repo is a question for the developer, so branch exits 1
      let r = alper(fx.hub, "branch", id);
      assert.equal(r.code, 1);
      assert.equal(r.json.ok, false);
      assert.equal(r.json.ask.length, 1);
      assert.match(r.json.ask[0], /api .*architectureDoc.*profile-set api "architectureDoc=<path>"/);
      assert.deepEqual(r.json.next, []);
      assert.equal(alper(fx.hub, "profile-set", "api", "architectureDoc=../outside.md").code, 2, "a path outside the repo is refused");
      ok(alper(fx.hub, "profile-set", "api", "architectureDoc=docs/ARCHITECTURE.md"));

      // a repo-only ADR waits in the spec folder
      const adrs = path.join(fx.hub, ".local", "specs", id, "adrs", "api");
      fs.mkdirSync(adrs, { recursive: true });
      fs.writeFileSync(path.join(adrs, "0001-processor-port.md"), "# Card tokens stay behind a processor port\n");

      r = ok(alper(fx.hub, "branch", id));
      const entry = () => r.json.repos.find(e => e.repo === "api");
      const api = () => entry().architectureDraft;
      assert.equal(api().status, "to-commit");
      assert.equal(api().to, "docs/ARCHITECTURE.md");
      assert.deepEqual(entry().docs, ["docs/adr/0001-processor-port.md", "docs/ARCHITECTURE.md"]);
      assert.deepEqual(r.json.next, [`alper repo-docs ${id} api --subject "<state sentence>"`]);
      assert.deepEqual(r.json.ask, []);
      const web = r.json.repos.find(e => e.repo === "web");
      assert.equal(web.architectureDraft, undefined, "no draft, no field");
      assert.equal(web.docs, undefined, "no docs, no field");

      // repo-docs commits both on the spec branch, and leaves the working tree and its branch alone
      const sb = `sdd/${id}/spec`;
      change(fx.api, "wip.txt", "uncommitted work\n");
      const headBefore = git(fx.api, "rev-parse", "HEAD");
      const d = ok(alper(fx.hub, "repo-docs", id, "api", "--subject", "Api keeps its architecture rules in the repo"));
      assert.equal(d.json.committed, true);
      assert.deepEqual(d.json.next, []);
      assert.deepEqual(d.json.files, ["docs/adr/0001-processor-port.md", "docs/ARCHITECTURE.md"]);
      assert.equal(git(fx.api, "rev-parse", sb), d.json.sha);
      assert.match(git(fx.api, "log", "-1", "--format=%s", sb), /^FUNC-\d+: Api keeps its architecture rules in the repo$/);
      assert.equal(git(fx.api, "show", `${sb}:docs/ARCHITECTURE.md`), "# Architecture");
      assert.ok(git(fx.api, "show", `${sb}:check.js`).length > 0, "the base's files stay on the spec branch");
      assert.equal(git(fx.api, "branch", "--show-current"), "main");
      assert.equal(git(fx.api, "rev-parse", "HEAD"), headBefore);
      assert.match(git(fx.api, "status", "--porcelain"), /^A  wip\.txt$/m, "the staged work stays staged");
      git(fx.api, "reset", "--quiet");
      fs.rmSync(path.join(fx.api, "wip.txt"));

      // a second run has nothing to commit, and branch has no next
      assert.equal(ok(alper(fx.hub, "repo-docs", id, "api", "--subject", "Api keeps its architecture rules in the repo")).json.committed, false);
      r = ok(alper(fx.hub, "branch", id));
      assert.equal(api().status, "committed");
      assert.equal(entry().docs, undefined);
      assert.deepEqual(r.json.next, []);
      assert.ok(fs.existsSync(draft), "another spec from the same base still needs the draft");

      // a secret in a doc is refused, and nothing is committed
      fs.writeFileSync(path.join(adrs, "0002-keys.md"), `Use key ${"AKIA" + "Q7X2M9WB4KD3HZ5P"} for the sandbox.\n`);
      const leak = alper(fx.hub, "repo-docs", id, "api", "--subject", "Api records its keys");
      assert.equal(leak.code, 1);
      assert.equal(leak.json.stage, "secrets");
      assert.equal(git(fx.api, "rev-parse", sb), d.json.sha);
      fs.rmSync(path.join(adrs, "0002-keys.md"));

      // the doc reaches the base: the draft leaves the hub, and next commits that in the hub
      git(fx.api, "merge", "--quiet", "--ff-only", sb);
      r = ok(alper(fx.hub, "branch", id));
      assert.equal(api().status, "deleted");
      assert.deepEqual(r.json.next, [`alper hub-commit --spec ${id} --subject "<state sentence>" repos/api.architecture.md`]);
      assert.ok(!fs.existsSync(draft));

      // a milestone branch call never reports the draft
      fs.writeFileSync(draft, "# Architecture\n");
      r = ok(alper(fx.hub, "branch", id, "M001"));
      assert.ok(r.json.repos.every(e => e.architectureDraft === undefined));
      assert.deepEqual(r.json.next, []);
      assert.ok(fs.existsSync(draft));
    } finally { fx.cleanup(); }
  });
});

describe("output contract", () => {
  test("frontier names the build loop's next step, so the build skill reads no field", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      const next = () => ok(alper(fx.hub, "frontier", id, "M001")).json.next;
      assert.match(next()[0], /^Start one builder for each ticket in ready \(T001\)/);
      ok(alper(fx.hub, "start", id, "M001", "T001"));
      assert.deepEqual(next(), [`Wait for the running builders (T001). When one returns, run alper frontier ${id} M001 again.`]);
      change(fx.api, "T001.txt", "T001\n");
      ok(alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API stores a card token", "--ticket", "M001/T001"));
      ok(alper(fx.hub, "block", id, "M001", "T002", "4", "needs a decision"));
      assert.match(next()[0], /^A ticket is blocked \(T002\).*Go to Stop/);
      ok(alper(fx.hub, "set-ticket", id, "M001", "T002", "status=todo"));
      buildTicket(fx, id, "M001", "T002", "web", "Checkout page offers to save the card");
      assert.deepEqual(next(), ["Wait for tester when it still runs.", `alper phase ${id} M001 accepting`]);
      // with no budget and no history, there is nothing to tell
      assert.deepEqual(ok(alper(fx.hub, "budget", id)).json.next, []);
      assert.deepEqual(ok(alper(fx.hub, "estimate", id)).json.next, []);
    } finally { fx.cleanup(); }
  });
});
