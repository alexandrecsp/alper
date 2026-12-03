import { test } from "node:test";
import assert from "node:assert/strict";
import { parseYaml, stringifyYaml } from "../scripts/lib/yaml.mjs";
import { parseDoc, formatDoc, sections, replaceBlock } from "../scripts/lib/frontmatter.mjs";
import { checkKey, formatMessage, checkMessage, checkSubject } from "../scripts/lib/commit.mjs";
import { modelFor } from "../scripts/lib/model.mjs";
import { checkSlug } from "../scripts/lib/hub.mjs";
import { renderMarkdown } from "../scripts/lib/markdown.mjs";
import { normalizeProfile } from "../scripts/lib/hub.mjs";

// ------------------------------------------------------------------ yaml

test("yaml: maps, lists, flow values, quotes, blocks", () => {
  const y = parseYaml(`# config
product: acme
keyPattern: '^FUNC-\\d+$'
keyFormat: "{key}: {subject}"
ceiling: 6
models: { designer: opus, judge: opus }
empty:
list: [a, b]
checks:
  types: null
  tests: pnpm test   # comment
items:
  - one
  - name: two
    deep: [1, 2]
text: |
  line 1
  line 2
after: x
`);
  assert.equal(y.product, "acme");
  assert.equal(y.keyPattern, "^FUNC-\\d+$");
  assert.equal(y.keyFormat, "{key}: {subject}");
  assert.equal(y.ceiling, 6);
  assert.deepEqual(y.models, { designer: "opus", judge: "opus" });
  assert.equal(y.empty, null);
  assert.deepEqual(y.list, ["a", "b"]);
  assert.deepEqual(y.checks, { types: null, tests: "pnpm test" });
  assert.deepEqual(y.items, ["one", { name: "two", deep: [1, 2] }]);
  assert.equal(y.text, "line 1\nline 2\n");
  assert.equal(y.after, "x");
});

test("yaml: stringify round-trips", () => {
  const o = {
    id: "T006", title: "Payment API: charges a card", status: "blocked", attempts: 3, commit: null,
    blockedBy: ["T004", "T005"], squash: { api: "a41c9e2" }, flag: true, n: "007",
    stopReason: "Brake 2 · checks failed 3/3\n$ pnpm test\n  ✕ rejects amount",
    nested: { brake: 2, ticket: "T006", text: "multi\nline" }, regex: "^FUNC-\\d+$", hash: "a # b", empty: "",
  };
  assert.deepEqual(parseYaml(stringifyYaml(o)), o);
});

test("yaml: rejects tabs", () => assert.throws(() => parseYaml("a:\n\tb: 1")));

test("frontmatter: parse, format, sections, blocks", () => {
  const d = parseDoc("---\nid: T1\nstatus: todo\n---\n\n## What to build\n\nX\n\n```\n## not a heading\n```\n\n## Test seam\n\nHTTP\n");
  assert.equal(d.data.id, "T1");
  const s = sections(d.body);
  assert.deepEqual(s.map(x => x.title), ["What to build", "Test seam"]);
  assert.match(s[0].text, /not a heading/);
  assert.deepEqual(parseDoc(formatDoc(d.data, d.body)).data, d.data);
  const b = replaceBlock("a\n<!-- alper:g -->\nold\n<!-- /alper:g -->\nz", "g", "new");
  assert.equal(b, "a\n<!-- alper:g -->\nnew\n<!-- /alper:g -->\nz");
});

// ------------------------------------------------------------------ keys and commits

const cfg = { keyPattern: "^FUNC-\\d+$", keyFormat: "{key}: {subject}" };
const plain = normalizeProfile({ name: "api" });
const cc = normalizeProfile({ name: "web", commitPrefix: "{type}: " });

test("commit key: matches the hub pattern", () => {
  assert.equal(checkKey(cfg, "FUNC-1234").ok, true);
  assert.equal(checkKey(cfg, "FUNC-12a").ok, false);
  assert.equal(checkKey(cfg, "").ok, false);
  assert.equal(checkKey({ keyPattern: "^INC\\d{7}$" }, "INC1243548").ok, true);
  assert.equal(checkKey({ keyPattern: "" }, "").ok, true);
  assert.equal(checkKey({ keyPattern: "" }, "FUNC-1").ok, false);
  assert.equal(checkKey({ keyPattern: "([" }, "x").ok, false);
});

test("commit subject: a state sentence, not a task", () => {
  for (const bad of ["Add validation to payment endpoint", "Fix login bug", "Refactor user service", "Address review findings", "update deps", "Handles errors", "We now reject amounts", "feat: Payment API works", ""]) {
    assert.ok(checkSubject(bad).length, `should reject: ${bad}`);
  }
  for (const good of ["Payment API rejects amounts above the customer's credit limit", "Login form shows an error when the password is wrong", "User lookup goes through one repository interface, not three SQL queries"]) {
    assert.deepEqual(checkSubject(good), [], good);
  }
});

test("commit message: key format, prefix, body, trailers", () => {
  const s = "Payment API rejects amounts above the credit limit";
  assert.equal(formatMessage({ config: cfg, profile: plain, key: "FUNC-1234", subject: s }).message, `FUNC-1234: ${s}`);
  assert.equal(formatMessage({ config: { keyPattern: "^FUNC-\\d+$", keyFormat: "{key} {subject}" }, profile: plain, key: "FUNC-1", subject: s }).message, `FUNC-1 ${s}`);
  assert.equal(formatMessage({ config: { keyPattern: "" }, profile: plain, key: null, subject: s }).message, s);
  assert.equal(formatMessage({ config: cfg, profile: cc, key: "FUNC-1", subject: s, type: "feat" }).message, `feat: FUNC-1: ${s}`);
  assert.equal(formatMessage({ config: cfg, profile: cc, key: "FUNC-1", subject: s }).ok, false, "type required");
  assert.equal(formatMessage({ config: cfg, profile: cc, key: "FUNC-1", subject: s, type: "nope" }).ok, false);
  assert.equal(formatMessage({ config: cfg, profile: plain, key: "BAD", subject: s }).ok, false);
  assert.equal(formatMessage({ config: cfg, profile: plain, key: "FUNC-1", subject: s, body: "a\nb\nc\nd" }).ok, false, "body over 3 lines");
  assert.equal(formatMessage({ config: cfg, profile: plain, key: "FUNC-1", subject: s, body: "Co-Authored-By: x" }).ok, false, "trailer");
  const ok = formatMessage({ config: cfg, profile: plain, key: "FUNC-1", subject: s, body: "The limit comes from the account." });
  assert.equal(ok.message, `FUNC-1: ${s}\n\nThe limit comes from the account.`);
});

test("commit message check: full messages", () => {
  const ctx = { config: cfg, profile: cc, key: "FUNC-1234" };
  assert.equal(checkMessage("fix: FUNC-1234: Login form shows an error when the password is wrong", ctx).ok, true);
  assert.equal(checkMessage("FUNC-1234: Login form shows an error", ctx).ok, false, "missing prefix");
  assert.equal(checkMessage("fix: FUNC-9: Login form shows an error", ctx).ok, false, "wrong key");
  assert.equal(checkMessage("fix: FUNC-1234: Fix login bug", ctx).ok, false, "task verb");
  assert.equal(checkMessage("fix: FUNC-1234: Login form shows an error\nno blank line", ctx).ok, false);
});

// ------------------------------------------------------------------ model, slug, markdown

test("model lookup: entry, no entry, no map", () => {
  assert.equal(modelFor({ models: { designer: "opus" } }, "designer"), "opus");
  assert.equal(modelFor({ models: { designer: "opus" } }, "judge"), null);
  assert.equal(modelFor({}, "judge"), null);
  assert.equal(modelFor({ models: null }, "judge"), null);
});

test("spec slug rules", () => {
  assert.deepEqual(checkSlug("saved-card"), []);
  assert.deepEqual(checkSlug("a1"), []);
  assert.ok(checkSlug("-card").length);
  assert.ok(checkSlug("card-").length);
  assert.ok(checkSlug("Saved").length);
  assert.ok(checkSlug("thirteen-char").length);
});

test("markdown: escapes HTML, renders tables, tasks, mermaid", () => {
  const h = renderMarkdown("Text <script>x</script> **b** `c<d>`\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] open\n\n```mermaid\nflowchart LR\n a-->b\n```\n\n1. one\n2. two");
  assert.ok(!h.includes("<script>"));
  assert.match(h, /&lt;script&gt;/);
  assert.match(h, /<b>b<\/b>/);
  assert.match(h, /<code>c&lt;d&gt;<\/code>/);
  assert.match(h, /<table>.*<td>1<\/td>/s);
  assert.match(h, /<li class="ok">done<\/li>/);
  assert.match(h, /<pre class="mermaid" data-code="flowchart LR\n a--&gt;b">/);
  assert.match(h, /<ol class="plain"><li>one<\/li><li>two<\/li><\/ol>/);
  assert.ok(!renderMarkdown("[x](javascript:alert(1))").includes("javascript:"));
});
