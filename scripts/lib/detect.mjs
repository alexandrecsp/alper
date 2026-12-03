// Facts that a script can find in a repo. `explorer` adds the facts that need reading.

import fs from "node:fs";
import path from "node:path";
import { git, isRepo, defaultBranch } from "./git.mjs";

const exists = (dir, f) => fs.existsSync(path.join(dir, f));
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };

function packageManager(dir) {
  if (exists(dir, "pnpm-lock.yaml")) return "pnpm";
  if (exists(dir, "yarn.lock")) return "yarn";
  if (exists(dir, "bun.lockb") || exists(dir, "bun.lock")) return "bun";
  return "npm";
}

export function detectRepo(dir) {
  const out = { path: dir, git: isRepo(dir), remote: null, defaultBranch: null, stack: [], checks: { types: null, lint: null, tests: null }, testRunner: null, commitlint: false, commitPrefix: null, themeHints: [], notes: [] };
  if (!fs.existsSync(dir)) { out.notes.push("path does not exist"); return out; }
  if (out.git) {
    out.remote = git(dir, ["remote", "get-url", "origin"], { allowFail: true }).out || null;
    out.defaultBranch = defaultBranch(dir);
  }

  const pkg = readJson(path.join(dir, "package.json"));
  if (pkg) {
    out.stack.push("node");
    const pm = packageManager(dir);
    const run = s => (pm === "npm" ? `npm run ${s}` : `${pm} ${s}`);
    const sc = pkg.scripts || {};
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const pick = names => names.find(n => sc[n]);
    const t = pick(["typecheck", "type-check", "types", "tsc", "check-types"]);
    if (t) out.checks.types = run(t);
    else if (exists(dir, "tsconfig.json") && deps.typescript) out.checks.types = `${pm === "npm" ? "npx" : pm} tsc --noEmit`;
    const l = pick(["lint", "eslint"]);
    if (l) out.checks.lint = run(l);
    if (sc.test && !/no test specified/.test(sc.test)) out.checks.tests = pm === "npm" ? "npm test" : `${pm} test`;
    out.testRunner = ["vitest", "jest", "mocha", "ava", "@playwright/test", "cypress"].find(d => deps[d]) || (out.checks.tests ? "script" : null);
    if (deps["@commitlint/cli"] || pkg.commitlint || ["commitlint.config.js", "commitlint.config.cjs", "commitlint.config.mjs", "commitlint.config.ts", ".commitlintrc", ".commitlintrc.json", ".commitlintrc.yml"].some(f => exists(dir, f))) {
      out.commitlint = true;
      out.commitPrefix = "{type}: ";
      out.notes.push("commitlint found: a Conventional Commits prefix is likely required; confirm the type list");
    }
    for (const f of ["tailwind.config.js", "tailwind.config.ts", "tailwind.config.cjs", "src/theme.ts", "src/theme.js", "src/styles/tokens.css", "src/styles/variables.css", "theme.config.ts"]) if (exists(dir, f)) out.themeHints.push(f);
    for (const d of ["src/components/ui", "src/components", "components"]) if (exists(dir, d)) { out.themeHints.push(d + "/"); break; }
  }
  if (exists(dir, "pyproject.toml") || exists(dir, "setup.py") || exists(dir, "requirements.txt")) {
    out.stack.push("python");
    const py = exists(dir, "pyproject.toml") ? fs.readFileSync(path.join(dir, "pyproject.toml"), "utf8") : "";
    if (/mypy/.test(py)) out.checks.types ??= "mypy .";
    if (/ruff/.test(py)) out.checks.lint ??= "ruff check .";
    if (/pytest/.test(py) || exists(dir, "pytest.ini") || exists(dir, "tests")) { out.checks.tests ??= "pytest"; out.testRunner ??= "pytest"; }
  }
  if (exists(dir, "go.mod")) {
    out.stack.push("go");
    out.checks.types ??= "go vet ./...";
    out.checks.tests ??= "go test ./...";
    out.testRunner ??= "go test";
  }
  if (exists(dir, "Cargo.toml")) {
    out.stack.push("rust");
    out.checks.types ??= "cargo check";
    out.checks.lint ??= "cargo clippy -- -D warnings";
    out.checks.tests ??= "cargo test";
    out.testRunner ??= "cargo test";
  }
  if (exists(dir, "Makefile")) {
    const mk = fs.readFileSync(path.join(dir, "Makefile"), "utf8");
    if (/^test:/m.test(mk)) { out.checks.tests ??= "make test"; out.testRunner ??= "make test"; }
    if (/^lint:/m.test(mk)) out.checks.lint ??= "make lint";
  }
  if (!out.stack.length) out.notes.push("no known stack files found");
  if (!out.checks.tests) out.notes.push("no test runner found: pick a test setup ticket (default) or testMode: no-tests");
  return out;
}
