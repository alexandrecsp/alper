// PR bodies: where the file goes with and without a hub, the spec of a head branch,
// and what pr check refuses.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeProduct, makeSpec, alper, git } from "./fixture.mjs";
import { prContext, checkBody, slugOf, EXCLUDE_PATTERN } from "../scripts/lib/pr.mjs";

const BODY = `## Summary

\`\`\`diff
 checkout
+  chargeSavedCard
\`\`\`

## Evidence

- **Before:** \`pays with a saved card\` fails: 404.
  **After:** it passes.

## Merge Danger

**Door:** two-way

**Blast Radius:** checkout
`;

test("with a hub, the body goes to .local/prs/ under the repo's name, with the spec of a spec branch", () => {
  const fx = makeProduct();
  const id = makeSpec(fx);
  const c = prContext({ hub: fx.hub, repo: "api", head: `sdd/${id}/spec` });
  assert.equal(c.file, path.join(fx.hub, ".local", "prs", `api--${slugOf(`sdd/${id}/spec`)}.md`));
  assert.equal(c.repo.name, "api");
  assert.equal(c.spec.id, id);
  assert.ok(c.spec.spec.endsWith("spec.md"));
  assert.equal(c.profile, path.join(fx.hub, "repos", "api.yaml"));
  assert.ok(c.glossary);

  const byPath = prContext({ hub: fx.hub, repo: fx.web, head: "feature/x" });
  assert.equal(byPath.repo.name, "web");
  assert.equal(byPath.spec, null);
});

test("without a hub, the body goes to the repo root, and git ignores it locally, once", () => {
  const fx = makeProduct();
  const c = prContext({ repo: fx.api, head: "Feature/Saved Card" });
  assert.equal(c.file, path.join(fx.api, ".alper-pr-feature-saved-card.md"));
  assert.equal(c.hub, null);
  assert.equal(c.profile, null);
  fs.writeFileSync(c.file, BODY);
  assert.equal(git(fx.api, "status", "--porcelain"), "");
  prContext({ repo: fx.api, head: "other" });
  const exclude = fs.readFileSync(path.join(fx.api, ".git", "info", "exclude"), "utf8");
  assert.equal(exclude.split("\n").filter(l => l === EXCLUDE_PATTERN).length, 1);
});

test("context refuses a folder that is not a git repo", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-nogit-"));
  assert.throws(() => prContext({ repo: dir, head: "x" }), /not a git repo/);
});

test("check passes a full body", () => {
  assert.deepEqual(checkBody(BODY), { ok: true, problems: [], findings: [] });
});

test("check refuses a missing section, the wrong order, a bad door, an empty blast radius, and a secret", () => {
  assert.match(checkBody(BODY.replace("## Evidence", "## Proof")).problems[0], /lacks the sections: ## Evidence/);
  const swapped = BODY.replace("## Summary", "## TMP").replace("## Evidence", "## Summary").replace("## TMP", "## Evidence");
  assert.match(checkBody(swapped).problems.join(), /not in this order/);
  assert.match(checkBody(BODY.replace("two-way", "maybe")).problems.join(), /write one-way or two-way/);
  assert.match(checkBody(BODY.replace("**Door:** two-way", "")).problems.join(), /lacks a \*\*Door:\*\* line/);
  assert.match(checkBody(BODY.replace("**Blast Radius:** checkout", "**Blast Radius:** <one word>")).problems.join(), /blast radius is empty/);
  const leak = checkBody(BODY + "\nghp_" + "a".repeat(36) + "\n");
  assert.equal(leak.ok, false);
  assert.match(leak.findings[0], /GitHub token/);
});

test("the CLI: context finds the hub, check exits 1 on a problem", () => {
  const fx = makeProduct();
  const c = alper(fx.hub, "pr", "context", "main", "--repo", "api");
  assert.equal(c.code, 0, c.err);
  assert.equal(c.json.repo.name, "api");
  const file = path.join(fx.root, "body.md");
  fs.writeFileSync(file, BODY);
  assert.equal(alper(fx.hub, "pr", "check", file).code, 0);
  fs.writeFileSync(file, BODY.replace("## Evidence", ""));
  const bad = alper(fx.hub, "pr", "check", file);
  assert.equal(bad.code, 1);
  assert.equal(bad.json.ok, false);
});
