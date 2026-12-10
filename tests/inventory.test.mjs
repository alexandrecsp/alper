import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { git } from "../scripts/lib/git.mjs";
import { isTest, isLogic, cutAreas, inventory, hotspots } from "../scripts/lib/inventory.mjs";

test("inventory: test files in many languages' conventions", () => {
  for (const p of ["spec/models/user_spec.rb", "src/a/__tests__/x.tsx", "pkg/quote_test.go", "app/test_quote.py",
    "src/quote.test.ts", "src/Quote.spec.js", "src/main/java/QuoteTest.java", "Billing.Tests/QuoteTests.cs", "src/__mocks__/api.ts", "src/test-utils/render.tsx"])
    assert.equal(isTest(p), true, p);
  for (const p of ["src/quote.ts", "app/services/contest.rb", "lib/latest.py", "src/Attestation.java"])
    assert.equal(isTest(p), false, p);
});

test("inventory: logic files leave out tests, docs, styles, and tool folders", () => {
  for (const p of ["README.md", "src/a.css", "x/__snapshots__/a.snap", "package-lock.json", ".github/workflows/ci.yml", "LICENSE"])
    assert.equal(isLogic(p), false, p);
  for (const p of ["config/routes.rb", "openapi.yaml", "db/schema.sql", "src/app.tsx"])
    assert.equal(isLogic(p), true, p);
});

test("inventory: a folder over the budget splits; small folders pack together", () => {
  const f = (p, lines) => ({ path: p, ext: path.extname(p), lines, test: false, doubts: 0, commits: 0 });
  const files = [f("src/a/x.ts", 60), f("src/a/y.ts", 50), f("src/b/x.ts", 30), f("src/c/x.ts", 20), f("src/main.ts", 10), f("lib/u.ts", 5)];
  const areas = cutAreas(files, 100);
  // src (170) splits: a (110) is over and has no sub-folder, so it stays whole; b, c, and src's own file pack into one.
  const paths = areas.map(a => a.paths.join(" ")).sort();
  assert.deepEqual(paths, ["lib/", "src/a/", "src/b/ src/c/ src/*"].sort());
  assert.equal(areas.reduce((n, a) => n + a.files, 0), files.length, "every file is in one area");
  assert.equal(cutAreas(files, 1000).length, 1, "under the budget: one area");
});

test("inventory: a repo's tracked files, cut into areas, with doubts and recent commits", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-inv-"));
  const put = (p, s) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), s); };
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "t@t"]); git(dir, ["config", "user.name", "t"]);
  put("src/billing/quote.ts", "export function quote() {\n  // TODO: rounding\n  return 1;\n}\n");
  put("src/billing/quote.test.ts", "test('q', () => {});\n");
  put("src/auth/login.ts", "export const login = () => 1;\n");
  put("README.md", "# x\n");
  put("ignored.ts", "x\n");
  put(".gitignore", "ignored.ts\n");
  put("logo.bin", Buffer.from([0, 1, 2, 3]));
  git(dir, ["add", "-A"]); git(dir, ["commit", "-q", "-m", "one"]);
  put("src/billing/quote.ts", "export function quote() {\n  // TODO: rounding\n  return 2;\n}\n");
  git(dir, ["commit", "-q", "-am", "two"]);

  const r = inventory({ api: dir }, { budget: 3 });
  const repo = r.repos[0];
  assert.equal(repo.repo, "api");
  assert.equal(repo.skipped.binary, 1);
  assert.equal(repo.files, 5, "tracked text files only: .gitignore, README, 2 sources, 1 test");
  assert.equal(repo.testFiles, 1);
  assert.equal(repo.logicFiles, 2, "the test, README, and the dot file are not logic");
  assert.equal(repo.doubts, 1);
  const billing = r.areas.find(a => a.paths.includes("src/billing/"));
  assert.ok(billing, JSON.stringify(r.areas));
  assert.equal(billing.commits, 2, "both commits touched quote.ts");
  assert.equal(billing.doubts, 1);
  assert.ok(r.areas.every(a => /^A\d+$/.test(a.id)));
  assert.equal(r.areas.reduce((n, a) => n + a.files, 0), repo.logicFiles);
});

test("hotspots: the whole app as areas, hottest first, with hot and cold folders; tests and docs left out", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-hot-"));
  const put = (p, s) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), s); };
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "t@t"]); git(dir, ["config", "user.name", "t"]);
  put("src/orders/intake.ts", "a\n"); put("src/orders/price.ts", "a\n"); put("src/auth/login.ts", "a\n");
  put("src/legacy/big.ts", "x\n".repeat(20));
  put("src/orders/intake.test.ts", "t\n"); put("README.md", "# x\n");
  git(dir, ["add", "-A"]);
  const old = "2020-01-01T00:00:00Z";
  process.env.GIT_COMMITTER_DATE = old;
  try { git(dir, ["commit", "-q", "-m", "one", "--date", old]); } finally { delete process.env.GIT_COMMITTER_DATE; }
  for (const n of [2, 3]) {
    put("src/orders/intake.ts", `a${n}\n`); put("src/orders/intake.test.ts", `t${n}\n`); put("README.md", `# ${n}\n`);
    git(dir, ["commit", "-q", "-am", `c${n}`]);
  }
  put("src/orders/price.ts", "b\n"); git(dir, ["commit", "-q", "-am", "c4"]);

  const r = hotspots({ api: dir }, { top: 2, budget: 2 });
  const repo = r.repos[0];
  assert.equal(repo.commits, 3, "the old commit is out of the window");
  assert.equal(repo.logicFiles, 4, "the test and the README are not logic");
  assert.equal(repo.changedFiles, 2);
  assert.deepEqual(repo.files.map(f => [f.path, f.changes]), [["src/orders/intake.ts", 2], ["src/orders/price.ts", 1]]);
  assert.deepEqual(repo.folders, [{ path: "src/orders/", changes: 3, files: 2, lines: 2 }]);
  assert.deepEqual(repo.cold.map(f => [f.path, f.lines]), [["src/legacy/", 20], ["src/auth/", 1]], "the biggest unchanged folders");

  // The areas cover every logic file, hottest first, then the biggest.
  assert.equal(r.areas.reduce((n, a) => n + a.files, 0), repo.logicFiles);
  assert.deepEqual(r.areas.map(a => [a.id, a.paths, a.changes]),
    [["A1", ["src/orders/"], 3], ["A2", ["src/legacy/"], 0], ["A3", ["src/auth/"], 0]]);
  assert.match(r.next, /rank little/, "3 commits in the window: churn says little");
  assert.match(r.next, /coverage/);
});
