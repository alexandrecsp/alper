// End-to-end tests on the fixture product: setup, spec, build, brakes, resume, status, dashboard.

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeProduct, makeSpec, alper, change, git, CLI } from "./fixture.mjs";
import { spawnSync } from "node:child_process";
import { readState, statusText, counts } from "../scripts/lib/state.mjs";
import { extractState } from "../scripts/lib/dashboard.mjs";
import { loadSpec, frontier } from "../scripts/lib/plan.mjs";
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
      assert.equal(cfg.config.ceiling, 6);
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
      assert.match(r.budgetNote, /provider "devin" cannot measure cost; brake 7 stays off/);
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
      const r = ok(alper(fx.hub, "config-set", "ceiling=5", "budget.milestone.usd=10", "budget.spec.usd=50")).json;
      assert.equal(r.config.ceiling, 5);
      assert.deepEqual(r.config.budget, { milestone: { usd: 10 }, spec: { usd: 50 } });
      assert.match(fs.readFileSync(file, "utf8"), /^# Alper hub config\./);
      assert.equal(ok(alper(fx.hub, "config")).json.config.keyPattern, "^FUNC-\\d+$", "other keys stay");
      ok(alper(fx.hub, "config-set", "budget.spec.usd=null"));
      assert.deepEqual(ok(alper(fx.hub, "config")).json.config.budget, { milestone: { usd: 10 } }, "null removes a key, and no empty map stays");
      for (const [bad, why] of [["foo=1", /not an alper.yaml option/], ["ceiling=abc", /whole number/], ["keyPattern=([", /not a valid regex/], ["keyFormat={subject}", /must hold/], ["budget.milestone.usd=-3", /above 0/], ["budget.tokens=9", /budget takes/]]) {
        const e = alper(fx.hub, "config-set", bad);
        assert.equal(e.code, 2, bad);
        assert.match(e.err, why, bad);
      }
      assert.equal(ok(alper(fx.hub, "config")).json.config.ceiling, 5, "a refused value changes nothing");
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
      fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("models: {}", "models: { designer: opus }"));
      assert.equal(ok(alper(fx.hub, "model", "designer")).out, "opus");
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

  test("validate refuses: ceiling, bad key, cycle, unknown repo, missing test setup", () => {
    const fx = makeProduct({ ceiling: 2 });
    try {
      const id = makeSpec(fx, { ticketsM1: [["T001", "api", "A one"], ["T002", "api", "A two"], ["T005", "web", "W five", "T002"]] });
      let v = alper(fx.hub, "validate", id).json;
      assert.ok(v.errors.some(e => /M001 has 3 tickets; the ceiling is 2/.test(e)), JSON.stringify(v.errors));
      assert.equal(alper(fx.hub, "ceiling", id).code, 1);
      assert.equal(alper(fx.hub, "stage", id, "approved").code, 1, "approval needs a valid breakdown");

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
      fs.writeFileSync(file, planned.replace(/^\| the behavior works.*\n/m, ""));
      change(fx.api, "a.txt", "a");
      const commit = () => alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API stores a card token", "--ticket", "M001/T001");
      let r = commit();
      assert.equal(r.code, 1);
      assert.equal(r.json.stage, "test-plan");
      assert.match(r.json.errors[0], /no test plan rows/);
      fs.writeFileSync(file, planned.replace("| T001 works | returns 200 |", "| T001 works |  |"));
      r = commit();
      assert.equal(r.json.stage, "test-plan");
      assert.match(r.json.errors[0], /lack a test or an assertion/);
      assert.equal(ticket(fx, id, "M001", "T001").attempts, 0);
      fs.writeFileSync(file, planned);
      ok(commit());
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
      assert.equal(ok(alper(fx.hub, "round", id, "M001", "acceptance", "--evidence", "GET /cards returned 500")).json.acceptanceFixRounds, 1);
      const r = alper(fx.hub, "round", id, "M001", "acceptance", "--evidence", "GET /cards returned 500");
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
      assert.equal(r.milestones[0].next, "Continue the frontier.");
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
      assert.equal(alper(fx.hub, "round", id, "M001", "acceptance").code, 3);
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
      assert.match(r.milestones[0].next, /squash/);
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

      const first = JSON.parse(ok(alper(fx.hub, "dashboard")).out);
      const file = first.file;
      assert.match(first.version, /^\d+\.\d+\.\d+$/);
      assert.equal(first.changed, first.was !== first.version);
      const again = JSON.parse(ok(alper(fx.hub, "dashboard")).out);
      assert.deepEqual([again.was, again.changed], [first.version, false], "a second render finds the page on the current version");
      assert.ok(file.endsWith(path.join(".local", "dashboard", "index.html")));
      assert.ok(fs.existsSync(path.join(path.dirname(file), "mermaid.min.js")), "offline mermaid copy");
      const html = fs.readFileSync(file, "utf8");
      assert.ok(html.includes(`v${first.version}</div>`) && !html.includes("__ALPER_"), "the sidebar shows the dashboard version");
      fs.writeFileSync(file, html.replace(/(name="alper-dashboard-version" content=")[^"]+/, (_, a) => a + "0.0.1"));
      const old = JSON.parse(ok(alper(fx.hub, "dashboard")).out);
      assert.deepEqual([old.was, old.version, old.changed], ["0.0.1", first.version, true], "an old page is replaced and reported");
      assert.ok(!/cdn\.|https?:\/\/[^"'\s]*\.js/.test(html.replace(/https?:\/\/(www\.)?w3\.org[^"'\s]*/g, "")), "no CDN");
      assert.ok(!html.includes("console.log('</script>"), "embedded text cannot close the script");

      const embedded = extractState(html);
      const live = readState(fx.hub);
      const text = statusText(live);
      const strip = s => JSON.parse(JSON.stringify(s, (k, v) => (/html$/i.test(k) || k === "updated" ? undefined : v)));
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
      const stateJs = fs.readFileSync(path.join(path.dirname(file), "state.js"), "utf8");
      assert.ok(stateJs.startsWith("window.__alperNext && window.__alperNext({") && stateJs.trimEnd().endsWith(`, "${first.version}");`), "the page reads new state from state.js, with no reload");
      assert.ok(!stateJs.includes("console.log('</script>"), "state.js uses the same safe JSON");
      assert.ok(embedded.specs[0].doc.some(s => s.title === "User Stories" && /<ol class="plain">/.test(s.html)));
      assert.ok(embedded.specs[0].doc.some(s => /<pre class="mermaid"/.test(s.html)), "spec diagrams render as mermaid");
    } finally { fx.cleanup(); }
  });

  test("dashboard gets the last measured cost and the budget", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "config-set", "budget.milestone.usd=10", "budget.spec.usd=50"));
      let embedded = extractState(fs.readFileSync(JSON.parse(ok(alper(fx.hub, "dashboard")).out).file, "utf8"));
      assert.equal(embedded.specs[0].cost, null, "never measured: no cost");
      assert.deepEqual(embedded.hub.budget, { milestoneUsd: 10, milestoneMinutes: null, specUsd: 50 });
      const at = "2026-12-01T10:00:00.000Z";
      fs.writeFileSync(path.join(fx.hub, ".local", "specs", id, "cost.json"), JSON.stringify({
        canMeasure: true, provider: "claude-code", measuredAt: at,
        total: { usd: 21, activeMinutes: 40 }, planning: { usd: 6 }, build: { usd: 15 },
        milestones: { M001: { total: { usd: 6.2, activeMinutes: 12 } } },
      }));
      embedded = extractState(fs.readFileSync(JSON.parse(ok(alper(fx.hub, "dashboard")).out).file, "utf8"));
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
      ok(alper(fx.hub, "dashboard"));
    } finally { fx.cleanup(); }
  });
});
