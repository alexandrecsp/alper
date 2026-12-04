// Hub and repo hygiene: the secret scan in alper commit and hub-commit, and prune.
// The fake secrets are built at run time, so this file holds no token that a scanner
// (or a push protection rule) would flag.

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeProduct, makeSpec, alper, change, git } from "./fixture.mjs";
import { scanLines, globToRegex, entropy } from "../scripts/lib/secrets.mjs";
import { readDoc } from "../scripts/lib/frontmatter.mjs";

const ok = r => { assert.equal(r.code, 0, r.err || r.out); return r; };
const AWS = "AKIA" + "Q7X2M9WB4KD3HZ5P";
const GH = "ghp" + "_" + "aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3fG5";
const RAND = "q8Zr" + "Lw2Xv9Tn4Kp7Hc3Yj6";
const line = (text, file = "src/a.js") => [{ file, line: 1, text }];
const ticketData = (fx, id, m, t) => readDoc(path.join(fx.hub, ".local", "specs", id, "milestones", m, "tickets", `${t}.md`)).data;

function approved() {
  const fx = makeProduct();
  const id = makeSpec(fx);
  ok(alper(fx.hub, "stage", id, "approved"));
  return { fx, id };
}

function hubRepo(fx) {
  git(fx.hub, "init", "--quiet", "--initial-branch=main");
  git(fx.hub, "config", "user.email", "fixture@example.com");
  git(fx.hub, "config", "user.name", "Fixture");
  git(fx.hub, "config", "commit.gpgsign", "false");
}

describe("secret scan rules", () => {
  test("finds keys, tokens, private keys, and secret files", () => {
    const rules = text => scanLines(line(text)).map(f => f.rule);
    assert.deepEqual(rules(`const k = "${AWS}";`), ["AWS access key"]);
    assert.deepEqual(rules(`token: ${GH}`), ["GitHub token"]);
    assert.deepEqual(rules("-----BEGIN " + "RSA PRIVATE KEY-----"), ["private key"]);
    assert.deepEqual(rules(`API_KEY = "${RAND}"`), ["secret in an assignment"]);
    assert.deepEqual(rules(`DATABASE_URL=postgres://app:${RAND}@db.prod.acme.io/app`), ["password in a URL"]);
    const files = scanLines([], [".env", "config/.env.production", ".env.example", "certs/server.pem", "src/key.js"]).map(f => f.file);
    assert.deepEqual(files, [".env", "config/.env.production", "certs/server.pem"]);
  });

  test("leaves placeholders, env reads, local URLs, and words alone", () => {
    for (const text of [
      `API_KEY = "\${process.env.API_KEY}"`,
      `password: "changeme-changeme-changeme"`,
      `const token = process.env.TOKEN;`,
      `DATABASE_URL=postgres://app:${RAND}@localhost:5432/app`,
      `secret: "aaaaaaaaaaaaaaaaaaaa"`,
      `const tokenizer = "wordpiece-tokenizer-v2";`,
    ]) assert.deepEqual(scanLines(line(text)), [], text);
  });

  test("the hint never prints the whole value", () => {
    const [f] = scanLines(line(`k="${AWS}"`));
    assert.ok(!f.hint.includes(AWS));
    assert.match(f.hint, /^AKIA…\(20 chars\)$/);
  });

  test("globs: * stays in a folder, ** crosses folders, a bare name matches anywhere", () => {
    assert.ok(globToRegex("test/fixtures/**").test("test/fixtures/a/b.json"));
    assert.ok(!globToRegex("test/*.json").test("test/a/b.json"));
    assert.ok(globToRegex("**/*.snap").test("src/x/__snapshots__/a.snap"));
    assert.ok(globToRegex("*.snap").test("deep/a.snap"));
    assert.deepEqual(scanLines(line(`k="${AWS}"`, "test/fixtures/keys.js"), [], ["test/fixtures/**"]), []);
    assert.ok(entropy(RAND) > 3.5 && entropy("aaaaaaaa") === 0);
  });
});

describe("secret scan in the CLI", () => {
  test("alper commit refuses a staged secret, counts an attempt, and commits after the fix", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      ok(alper(fx.hub, "start", id, "M001", "T001"));
      const head = git(fx.api, "rev-parse", "HEAD");
      change(fx.api, "client.js", `export const key = "${AWS}";\n`);
      const commit = () => alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API stores a card token", "--ticket", "M001/T001");
      const r = commit();
      assert.equal(r.code, 1);
      assert.equal(r.json.stage, "secrets");
      assert.equal(r.json.findings[0].rule, "AWS access key");
      assert.equal(r.json.findings[0].file, "client.js");
      assert.ok(!r.out.includes(AWS), "the output never holds the secret");
      assert.equal(git(fx.api, "rev-parse", "HEAD"), head, "no commit");
      assert.equal(ticketData(fx, id, "M001", "T001").attempts, 1);
      change(fx.api, "client.js", "export const key = process.env.PAYMENT_KEY;\n");
      ok(commit());
    } finally { fx.cleanup(); }
  });

  test("secrets.allow lets the developer pass a false positive", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "config-set", "secrets.allow=[test/fixtures/**]"));
      assert.deepEqual(ok(alper(fx.hub, "config")).json.config.secrets.allow, ["test/fixtures/**"]);
      assert.equal(alper(fx.hub, "config-set", "secrets.allow=yes").code, 2);
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      ok(alper(fx.hub, "start", id, "M001", "T001"));
      fs.mkdirSync(path.join(fx.api, "test", "fixtures"), { recursive: true });
      change(fx.api, "test/fixtures/keys.js", `export const fake = "${AWS}";\n`);
      ok(alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API stores a card token", "--ticket", "M001/T001"));
    } finally { fx.cleanup(); }
  });

  test("alper hub-commit refuses a secret and unstages the file", () => {
    const fx = makeProduct({ keyPattern: "" });
    try {
      hubRepo(fx);
      fs.writeFileSync(path.join(fx.hub, "docs", "adr", "0001-token.md"), `# Token\n\nUse token ${GH} for the sandbox.\n`);
      const r = alper(fx.hub, "hub-commit", "--subject", "Hub records the token decision");
      assert.equal(r.code, 1);
      assert.equal(r.json.stage, "secrets");
      assert.match(r.json.errors[1], /docs\/adr\/0001-token\.md:3: GitHub token/);
      assert.ok(!git(fx.hub, "diff", "--cached", "--name-only").includes("0001-token.md"), "the file is unstaged");
      assert.equal(git(fx.hub, "rev-list", "--all", "--count"), "0", "no commit");
    } finally { fx.cleanup(); }
  });
});

describe("hub sanitization checks", () => {
  test("hub-scan finds a secret that the hub already committed, and honors secrets.allow", () => {
    const fx = makeProduct({ keyPattern: "" });
    try {
      assert.equal(ok(alper(fx.hub, "hub-scan")).json.repo, false, "no git repo: nothing to scan");
      hubRepo(fx);
      ok(alper(fx.hub, "hub-commit", "--subject", "Hub has the acme profiles"));
      assert.deepEqual(ok(alper(fx.hub, "hub-scan")).json.findings, []);
      // A secret that reached a commit before the scan existed.
      fs.writeFileSync(path.join(fx.hub, "docs", "adr", "0002-sandbox.md"), `# Sandbox\n\nKey: ${AWS}\n`);
      git(fx.hub, "add", "-A");
      git(fx.hub, "commit", "--quiet", "-m", "Hub records the sandbox");
      const r = alper(fx.hub, "hub-scan");
      assert.equal(r.code, 1);
      assert.deepEqual(r.json.report, ["docs/adr/0002-sandbox.md:3: AWS access key (AKIA…(20 chars))"]);
      assert.ok(!r.out.includes(AWS));
      ok(alper(fx.hub, "config-set", "secrets.allow=[docs/adr/0002-sandbox.md]"));
      assert.deepEqual(ok(alper(fx.hub, "hub-scan")).json.findings, []);
    } finally { fx.cleanup(); }
  });

  test("config-review --no-budget skips the cost measure and still reports repos", () => {
    const fx = makeProduct();
    try {
      const r = ok(alper(fx.hub, "config-review", "--no-budget")).json;
      assert.equal(r.suggestedBudget, null);
      assert.match(r.budgetNote, /--no-budget/);
      assert.deepEqual(r.repos.map(x => x.name), ["api", "web"]);
      assert.ok(r.missing.some(m => m.key === "secrets"));
    } finally { fx.cleanup(); }
  });
});

describe("prune", () => {
  const age = (dir, days) => {
    const t = new Date(Date.now() - days * 86400000);
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else fs.utimesSync(p, t, t); } };
    walk(dir);
  };

  test("lists idle specs, archives one, deletes only merged branches, and keeps its ID", () => {
    const { fx, id } = approved();
    try {
      const dir = path.join(fx.hub, ".local", "specs", id);
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "start", id, "M001", "T001"));
      change(fx.api, "T001.txt", "T001\n");
      ok(alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API stores a card token", "--ticket", "M001/T001"));
      git(fx.api, "checkout", "--quiet", "main");
      git(fx.web, "checkout", "--quiet", "main");
      git(fx.web, "branch", `prototype/${id}-picker`);

      assert.deepEqual(ok(alper(fx.hub, "prune")).json.candidates, [], "a fresh spec is not a candidate");
      age(dir, 40);
      const list = ok(alper(fx.hub, "prune")).json;
      assert.equal(list.candidates.length, 1);
      const c = list.candidates[0];
      assert.match(c.reason, /no write for 40 days/);
      assert.ok(c.plan.deleteBranches.includes(`web:sdd/${id}/M001`), "an empty branch is in the base");
      assert.ok(c.plan.keep.some(k => k.branch === `api:sdd/${id}/M001` && /not in main/.test(k.why)), "unmerged work stays");
      assert.ok(c.plan.keep.some(k => k.branch === `web:prototype/${id}-picker`), "prototype branches stay");
      assert.equal(ok(alper(fx.hub, "prune", "--days", "60")).json.candidates.length, 0);

      const r = ok(alper(fx.hub, "prune", id)).json.archived[0];
      assert.ok(fs.existsSync(path.join(fx.hub, ".local", "archive", id, "spec.md")));
      assert.ok(!fs.existsSync(dir));
      assert.ok(r.deleted.includes(`web:sdd/${id}/spec`));
      assert.equal(git(fx.web, "branch", "--list", `sdd/${id}/*`), "");
      assert.notEqual(git(fx.api, "branch", "--list", `sdd/${id}/M001`), "", "unmerged branch kept");
      assert.notEqual(git(fx.web, "branch", "--list", `prototype/${id}-picker`), "");
      assert.ok(!ok(alper(fx.hub, "status")).out.includes(id), "status no longer shows it");
      assert.equal(ok(alper(fx.hub, "spec-id", "next")).out, "002-next", "the archived ID is not reused");
    } finally { fx.cleanup(); }
  });

  test("a done spec whose branches are squash merged is a candidate at once", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "start", id, "M001", "T001"));
      change(fx.api, "T001.txt", "T001\n");
      ok(alper(fx.hub, "commit", "--spec", id, "--repo", "api", "--subject", "Payment API stores a card token", "--ticket", "M001/T001"));
      git(fx.api, "checkout", "--quiet", "main");
      git(fx.api, "merge", "--quiet", "--squash", `sdd/${id}/M001`);
      git(fx.api, "commit", "--quiet", "-m", "Payment API stores a card token");
      for (const m of ["M001", "M002"]) ok(alper(fx.hub, "phase", id, m, "done"));
      git(fx.web, "checkout", "--quiet", "main");
      const c = ok(alper(fx.hub, "prune")).json.candidates[0];
      assert.equal(c.id, id);
      assert.match(c.reason, /^done/);
      assert.ok(c.plan.deleteBranches.includes(`api:sdd/${id}/M001`), "a squash merge counts as merged");
    } finally { fx.cleanup(); }
  });

  test("a running spec with a recent write needs --force", () => {
    const { fx, id } = approved();
    try {
      ok(alper(fx.hub, "branch", id, "M001"));
      ok(alper(fx.hub, "phase", id, "M001", "building"));
      const r = alper(fx.hub, "prune", id);
      assert.equal(r.code, 1);
      assert.match(r.json.errors[0], /running.*--force/);
      ok(alper(fx.hub, "prune", id, "--force"));
    } finally { fx.cleanup(); }
  });
});
