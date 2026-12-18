import { test } from "node:test";
import assert from "node:assert/strict";
import { parseYaml, stringifyYaml } from "../scripts/lib/yaml.mjs";
import { parseDoc, formatDoc, sections, replaceBlock } from "../scripts/lib/frontmatter.mjs";
import { checkKey, formatMessage, checkMessage, checkSubject, deriveKeyRules } from "../scripts/lib/commit.mjs";
import { alper } from "./fixture.mjs";
import { modelFor } from "../scripts/lib/model.mjs";
import { checkSlug } from "../scripts/lib/hub.mjs";
import { renderMarkdown } from "../scripts/lib/markdown.mjs";
import { normalizeProfile } from "../scripts/lib/hub.mjs";
import { parseFinding, findingParts, staleJs, parseRoundLine, roundsHtml } from "../scripts/lib/dashboard.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// ------------------------------------------------------------------ yaml

test("yaml: maps, lists, flow values, quotes, blocks", () => {
  const y = parseYaml(`# config
product: acme
keyPattern: '^FUNC-\\d+$'
keyFormat: "{key}: {subject}"
ceiling: 6
models: { architect: opus, judge: opus }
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
  assert.deepEqual(y.models, { architect: "opus", judge: "opus" });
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

test("key-derive: key rules from one sample subject", () => {
  const cases = [
    ["FUNC-123: Login works", "^FUNC-\\d+$", "{key}: {subject}", "FUNC-123"],
    ["FUNC-123 Login works", "^FUNC-\\d+$", "{key} {subject}", "FUNC-123"],
    ["[FUNC-1234] Login works", "^FUNC-\\d+$", "[{key}] {subject}", "FUNC-1234"],
    ["(ABC2-45) - Login works", "^ABC2-\\d+$", "({key}) - {subject}", "ABC2-45"],
    ["INC1234567 Login works", "^INC\\d+$", "{key} {subject}", "INC1234567"],
  ];
  for (const [sample, keyPattern, keyFormat, key] of cases) {
    const r = deriveKeyRules(sample);
    assert.deepEqual(r, { ok: true, key, keyPattern, keyFormat }, sample);
    assert.equal(formatMessage({ config: r, profile: plain, key, subject: "Login works" }).message, sample, "the commit rules rebuild the sample");
  }
  assert.equal(deriveKeyRules("INC1234567 Login works", { fixedWidth: true }).keyPattern, "^INC\\d{7}$");
  for (const bad of ["Login works", "[FUNC-1) Login works", "FUNC-123:Login works", "FUNC- 1 Login", ""]) {
    assert.equal(deriveKeyRules(bad).ok, false, bad);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-kd-"));
  try {
    const r = alper(dir, "key-derive", "[FUNC-9] Login works", "--fixed-width");
    assert.equal(r.code, 0);
    assert.deepEqual([r.json.keyPattern, r.json.keyFormat], ["^FUNC-\\d{1}$", "[{key}] {subject}"]);
    assert.match(r.json.next.join("\n"), /hub-init/);
    const e = alper(dir, "key-derive", "Login works");
    assert.equal(e.code, 1);
    assert.match(e.json.errors[0], /no tracker key/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("commit subject: a state sentence, not a task", () => {
  for (const bad of ["Add validation to payment endpoint", "Fix login bug", "Refactor user service", "Address review findings", "update deps", "Handles errors", "We now reject amounts", "feat: Payment API works", ""]) {
    assert.ok(checkSubject(bad).length, `should reject: ${bad}`);
  }
  for (const good of ["Payment API rejects amounts above the credit limit", "Login form shows an error when the password is wrong", "User lookup goes through one repository"]) {
    assert.deepEqual(checkSubject(good), [], good);
  }
  const long = checkSubject("Vista list and Itens da Vista list return imageStr null without reading the image column");
  assert.match(long[0], /the subject has 88 characters; the limit is 60\. .* the body as bullets/);
  assert.deepEqual(checkSubject("x".repeat(60)), []);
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
  const body = b => formatMessage({ config: cfg, profile: plain, key: "FUNC-1", subject: s, body: b });
  assert.match(body("The limit comes from the account.").errors[0], /the body is a bullet list/);
  assert.match(body(Array.from({ length: 7 }, (_, i) => `- item ${i}`).join("\n")).errors[0], /7 bullets; the limit is 6/);
  assert.match(body("- " + "x".repeat(99)).errors[0], /a bullet has 101 characters; the limit is 100/);
  assert.equal(body("Co-Authored-By: x").ok, false, "trailer");
  const ok = body("- The limit comes from the account\n- A 422 names the limit");
  assert.equal(ok.message, `FUNC-1: ${s}\n\n- The limit comes from the account\n- A 422 names the limit`);
  assert.equal(checkMessage(ok.message, { config: cfg, profile: plain, key: "FUNC-1" }).ok, true);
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
  assert.equal(modelFor({ models: { architect: "opus" } }, "architect"), "opus");
  assert.equal(modelFor({ models: { architect: "opus" } }, "judge"), null);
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

test("markdown: an indented plain line under a list item continues the item and does not throw", () => {
  const h = renderMarkdown("5. Put it in Desconectada:\n   `node x.mjs on`\n6. Next");
  assert.match(h, /<ol class="plain"><li>Put it in Desconectada: <code>node x.mjs on<\/code><\/li><li>Next<\/li><\/ol>/);
  const n = renderMarkdown("- a\n  more text\n  - nested\n- b");
  assert.match(n, /<li>a more text<ul class="plain"><li>nested<\/li><\/ul><\/li><li>b<\/li>/);
});

test("dashboard: the stale mark that the server sends is safe JSON in a script", () => {
  const js = staleJs({ at: "2026-12-07 10:00:00", error: "Cannot read </script> 'match'" });
  assert.ok(js.startsWith("window.__alperStale && window.__alperStale({") && js.endsWith("});\n"));
  assert.ok(!js.includes("</script>"), "the error text cannot close the script");
  const mark = JSON.parse(js.slice(js.indexOf("(", js.indexOf("&&")) + 1, js.lastIndexOf(")")));
  assert.deepEqual(mark, { at: "2026-12-07 10:00:00", error: "Cannot read </script> 'match'" });
});

test("finding: a deferred standards finding splits into label, body, evidence, source, and reason", () => {
  const t = "possible Duplicated Code: the list `{ id, name }` is copied in two use-cases (evidence: mono:apps/api/a.ts:15,18; mono:apps/api/b.ts:18-24) (M001 · F4: True smell, but the pick is a Prisma select.)";
  const f = parseFinding(t);
  assert.deepEqual(f, {
    label: "Duplicated Code", note: null, possible: true, body: "the list `{ id, name }` is copied in two use-cases", spec: null,
    evidence: ["mono:apps/api/a.ts:15,18", "mono:apps/api/b.ts:18-24"], source: "M001 · F4", reason: "True smell, but the pick is a Prisma select.",
  });
  const { finding: h, reason, source } = findingParts(t);
  assert.equal(source, "M001 · F4");
  assert.equal(reason, "True smell, but the pick is a Prisma select.");
  assert.match(h, /<b>Duplicated Code<\/b><span class="fd-tag">possible<\/span><\/div>/);
  assert.match(h, /<code>\{ id, name \}<\/code>/);
  assert.match(h, /<li><code>mono:apps\/<wbr>api\/<wbr>a\.ts:15,18<\/code><\/li>/);
});

test("finding: a spec finding keeps its spec reference; evidence splits on ', ' and ' and ' before a repo, with notes", () => {
  const f = parseFinding("wrong: Saved card list shows expired cards (spec: story 3; evidence: web:src/a.tsx:42 (the 'x ?? y' line) and web:src/b.tsx:7, api:c.ts:1)");
  assert.equal(f.label, "wrong"); assert.equal(f.possible, false);
  assert.equal(f.spec, "story 3"); assert.equal(f.source, null);
  assert.deepEqual(f.evidence, ["web:src/a.tsx:42 (the 'x ?? y' line)", "web:src/b.tsx:7", "api:c.ts:1"]);
  const n = parseFinding("possible Speculative Generality (pick 'none' for web image loader (v2)): the prop is unused (evidence: web:a.tsx:15)");
  assert.deepEqual([n.label, n.note, n.body], ["Speculative Generality", "pick 'none' for web image loader (v2)", "the prop is unused"]);
  assert.equal(parseFinding("Tests (spec: behavior through a seam): the tests assert Prisma calls").note, "spec: behavior through a seam");
  assert.match(findingParts("wrong: x (evidence: web:src/a.tsx:42 (the line))").finding, /<li><code>web:src\/<wbr>a\.tsx:42<\/code> <span class="muted">\(the line\)<\/span><\/li>/);
});

test("finding: a review row passes its own reason; the note sits on its own line", () => {
  const p = findingParts("Tests (spec: behavior through a seam): copied twice (evidence: web:a.tsx:1)", "Real duplicate in this slice, see `a.tsx`.");
  assert.equal(p.source, null);
  assert.equal(p.reason, "Real duplicate in this slice, see <code>a.tsx</code>.");
  assert.match(p.finding, /<div class="fd-h"><b>Tests<\/b><\/div><div class="fd-q">spec: behavior through a seam<\/div><div class="fd-b">copied twice<\/div>/);
  assert.equal(findingParts("wrong: x (evidence: a:b.ts:1)", "").reason, "");
});

test("finding: text with no known shape renders as inline markdown, and HTML stays escaped", () => {
  const f = parseFinding("A plain note with `code` and (parens) but no evidence");
  assert.equal(f.label, null); assert.deepEqual(f.evidence, []); assert.equal(f.body, "A plain note with `code` and (parens) but no evidence");
  const p = findingParts("possible Smell: <script>alert(1)</script> (evidence: r:<b>.ts:1) (M002 · F1: <i>no</i>)");
  const h = p.finding + p.reason;
  assert.ok(!/<script>|<b>\.ts|<i>no/.test(h), h);
  assert.match(h, /&lt;script&gt;/);
});

// ------------------------------------------------------------------ brainstorm rounds

test("dashboard: a brainstorm record line splits into its parts", () => {
  const q = parseRoundLine("Q2 [Scope] Which cards show (multi) (What) · Options: A Visa only; B Visa and Master; C All · Recommended: B · Answer: AC - also Amex · Prereq: 1.Q1");
  assert.deepEqual([q.n, q.category, q.title, q.tags], [2, "Scope", "Which cards show", ["multi", "What"]]);
  assert.deepEqual(q.options, [{ letter: "A", text: "Visa only" }, { letter: "B", text: "Visa and Master" }, { letter: "C", text: "All" }]);
  assert.deepEqual([q.recommended, q.answer, q.prereq], ["B", "AC - also Amex", "1.Q1"]);
  assert.equal(parseRoundLine("Q1 Title · Prereq: none").prereq, null, "a prereq of none is no prereq");
  assert.equal(parseRoundLine("Took the recommendation for Q2."), null, "a line that is not a question is null");
});

test("dashboard: the rounds section becomes question cards, and other lines stay markdown", () => {
  const r = roundsHtml(`### What · Round 1
- Q1 [Users] Who pays · Options: A Guests; B Members · Recommended: B · Answer: B
- Q2 [Users] Who refunds · Options: A Staff; B Bot · Recommended: A · Answer: B
  The bot handles small refunds.
- Q3 [Data] Card storage · Options: A Token; B Raw · Recommended: A · Answer:

Took the recommendation for Q1.

### How · Round 1
- Q1 [Contracts] Event or call · Recommended: event, it decouples the repos · Answer: ok`);
  assert.deepEqual([r.rounds, r.questions, r.open], [2, 4, 1]);
  assert.equal((r.html.match(/class="bs-q answered"/g) || []).length, 2, "Q1 and How Q1 take the recommendation");
  assert.match(r.html, /class="bs-q differs"[^]*Who refunds/, "an answer apart from the recommendation is marked");
  assert.match(r.html, /class="bs-q open"[^]*Card storage/, "an empty answer is open");
  assert.match(r.html, /bs-notes[^]*The bot handles small refunds/, "an indented line is a note on its question");
  assert.match(r.html, /<p>Took the recommendation for Q1\.<\/p>/, "a plain line stays markdown");
  assert.equal((r.html.match(/class="bs-cat"/g) || []).length, 3, "a category label shows where the category changes");
  assert.match(r.html, /bs-phase what[^]*bs-phase how/);
  assert.ok(!roundsHtml("- Q1 <script>x</script> · Answer: A").html.includes("<script>"), "text is escaped");
});

test("dashboard: a flip sits under the option it names, in the new and the old record format", () => {
  for (const flip of ["C - Better if Amex passes 10%.", "C when Amex passes 10%."]) {
    const { html } = roundsHtml(`- Q1 [Scope] Cards · Options: A Visa; B Visa and Master; C All · Recommended: B · Flip: ${flip} · Answer: B`);
    assert.match(html, /<span class="bs-l">C<\/span><span class="bs-ot">All<span class="bs-flip">🔀 [^<]*Amex passes 10%/, flip);
    assert.doesNotMatch(html, /class="lb">🔀 Flip/, "no separate Flip line when the option exists");
  }
  const { html } = roundsHtml(`- Q1 [Scope] Cards · Options: A Visa; B Master · Recommended: B · Flip: Z - text · Answer: B`);
  assert.match(html, /class="lb">🔀 Flip<\/span><span>Z - text/, "a flip that names no option keeps its own line");
});

// ------------------------------------------------------------------ git: commit facts

test("git: commitFacts reads many commits in one batch, and caches only the found ones", async () => {
  const { commitFacts } = await import("../scripts/lib/git.mjs");
  const { git } = await import("./fixture.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-facts-"));
  try {
    git(dir, "init", "-q");
    git(dir, "config", "user.email", "t@t"); git(dir, "config", "user.name", "t");
    fs.writeFileSync(path.join(dir, "a.txt"), "1\n2\n");
    fs.writeFileSync(path.join(dir, "b.bin"), Buffer.from([0, 1, 2, 0]));
    git(dir, "add", "."); git(dir, "commit", "-q", "-m", "First\n\nBody line");
    const one = git(dir, "rev-parse", "HEAD").trim();
    fs.writeFileSync(path.join(dir, "a.txt"), "1\n3\n");
    git(dir, "commit", "-qam", "Second");
    const two = git(dir, "rev-parse", "HEAD").trim();
    const missing = "0".repeat(40);

    const f = commitFacts(dir, [two, one.slice(0, 8), missing, one, null]);
    assert.deepEqual(f.get(one.slice(0, 8)), { message: "First\n\nBody line", churn: { "a.txt": 2, "b.bin": 1 } }, "a short sha works; a binary file counts as 1 line");
    assert.deepEqual(f.get(one), f.get(one.slice(0, 8)), "two spellings of one commit get the same facts");
    assert.deepEqual(f.get(two), { message: "Second", churn: { "a.txt": 2 } });
    assert.equal(f.has(missing), false, "a commit git cannot find has no entry");
    assert.equal(commitFacts(dir, ["zzz"]).size, 0, "a bad sha is not an error");

    // A found commit comes from the cache, even after git can no longer read it.
    fs.renameSync(path.join(dir, ".git"), path.join(dir, ".git-off"));
    assert.deepEqual(commitFacts(dir, [two]).get(two).message, "Second");
    assert.equal(commitFacts(dir, [missing]).size, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
