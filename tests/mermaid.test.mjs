// Mermaid syntax check: the plugin's own mermaid parses each block in Node, and each
// command that takes a diagram refuses one that does not parse.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeProduct, makeSpec, alper, alperIn, SHAPE, TICKET_BODY } from "./fixture.mjs";
import { loadMermaid, parseAll, checkMermaid, markdownItems, htmlItems, MERMAID_BUNDLE } from "../scripts/lib/mermaid-check.mjs";
import { buildHtml } from "../scripts/lib/html.mjs";
import { checkBody } from "../scripts/lib/pr.mjs";

const BAD_PAREN = "flowchart LR\n  a[Call foo(x)] --> b";
const fence = code => "```mermaid\n" + code + "\n```";

test("the vendored mermaid loads in Node with the DOMPurify stub", () => {
  // A new mermaid version that moves the stub's match fails here, not in a developer's run.
  const m = loadMermaid(MERMAID_BUNDLE);
  assert.equal(typeof m.parse, "function");
});

test("parse: valid diagrams of each kind pass, broken ones name the line and the fix", async () => {
  const good = [
    "flowchart LR\n  a[Start] --> b{ok?}\n  b -- yes --> c((done))\n  c:::seam\n  classDef seam fill:#f00",
    "flowchart LR\n  subgraph api\n    a --> b\n  end",
    'flowchart LR\n  a["Call foo(x)"] --> b',
    "sequenceDiagram\n  A->>B: hi\n  B-->>A: ok",
    "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy",
    "erDiagram\n  CUSTOMER ||--o{ ORDER : places",
  ].map((code, i) => ({ what: `good ${i}`, code }));
  assert.deepEqual((await parseAll(good)).errors, []);

  const { errors, bad } = await parseAll([
    { what: "paren", code: BAD_PAREN },
    { what: "arrow", code: "flowchart LR\n  a --> --> b" },
    { what: "seq", code: "sequenceDiagram\n  A->>B hi" },
    { what: "type", code: "flowchat LR\n  a --> b" },
    { what: "subgraph", code: "flowchart LR\n  subgraph api\n  a --> b" },
  ]);
  assert.deepEqual(bad, [0, 1, 2, 3, 4]);
  assert.match(errors[0], /^paren: mermaid syntax error on line 2 of the block \("a\[Call foo\(x\)\] --> b"\): unexpected "\("; a label .* needs double quotes/);
  assert.match(errors[1], /^arrow: .*line 2.*unexpected "an arrow"; an arrow needs a node on each side/);
  assert.match(errors[2], /^seq: .*line 2.*unexpected "end of line"/);
  assert.match(errors[3], /^type: .*No diagram type detected/);
  assert.match(errors[4], /^subgraph: .*ends too early.*'end'/);
});

test("markdownItems and htmlItems find only mermaid blocks, with where each one is", () => {
  const md = `# T\n\n## Shape\n\n${fence("flowchart LR\n  a --> b")}\n\n\`\`\`js\nnot a diagram\n\`\`\`\n\n### Journey\n\n${fence("sequenceDiagram\n  A->>B: x")}\n`;
  const items = markdownItems(md, "spec.md");
  assert.deepEqual(items.map(i => i.what), ['spec.md "## Shape" (block at line 5)', 'spec.md "### Journey" (block at line 16)']);
  assert.equal(items[0].code, "flowchart LR\n  a --> b");

  const html = `<p>x</p>\n<pre class="mermaid">\nflowchart LR\n  a[&quot;A &amp; B&quot;] --&gt; b\n</pre>`;
  const h = htmlItems(html, "body");
  assert.equal(h.length, 1);
  assert.match(h[0].what, /line 2/);
  assert.match(h[0].code, /a\["A & B"\] --> b/);
});

test("checkMermaid: one child process for all blocks, and a good block is cached", () => {
  const code = `flowchart LR\n  n${Date.now()} --> m`;
  assert.deepEqual(checkMermaid([{ what: "x", code }]), []);
  const t = Date.now();
  assert.deepEqual(checkMermaid([{ what: "x", code }]), []);
  assert.ok(Date.now() - t < 100, "a cached block starts no child process");
  assert.equal(checkMermaid([{ what: "x", code: BAD_PAREN }]).length, 1);
  assert.equal(checkMermaid([{ what: "x", code: BAD_PAREN }]).length, 1, "a bad block is never cached");
  assert.deepEqual(checkMermaid([]), []);
});

test("alper mermaid-check: markdown and HTML files, exit 1 with the errors", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-mm-"));
  try {
    const good = path.join(dir, "good.md"), bad = path.join(dir, "bad.md"), page = path.join(dir, "page.html");
    fs.writeFileSync(good, `## A\n\n${fence("flowchart LR\n  a --> b")}\n`);
    fs.writeFileSync(bad, `## A\n\n${fence(BAD_PAREN)}\n`);
    fs.writeFileSync(page, `<pre class="mermaid">${BAD_PAREN}</pre>`);
    let r = alper(dir, "mermaid-check", good);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.json, { ok: true, blocks: 1, next: [], ask: [] });
    r = alper(dir, "mermaid-check", good, bad, page);
    assert.equal(r.code, 1);
    assert.equal(r.json.blocks, 3);
    assert.equal(r.json.errors.length, 2);
    assert.match(r.json.next.join("\n"), /Fix each block/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("new-milestone, new-ticket, validate, html build, and pr check refuse a block that does not parse", () => {
  const fx = makeProduct();
  try {
    const id = makeSpec(fx);
    const badShape = `## Goal\n\nIt works.\n\n## Shape\n\n${fence(BAD_PAREN)}\n\n## Acceptance check\n\nA script.\n`;
    let r = alperIn(fx.hub, badShape, "new-milestone", id, "M003", "--title", "Customers see their cards", "--stories", "1", "--check", "live", "--why", "the api and the web talk over HTTP");
    assert.equal(r.code, 1, r.out);
    assert.match(r.json.errors[0], /^milestone body "## Shape" .*mermaid syntax error/);
    assert.ok(!fs.existsSync(path.join(fx.hub, ".local", "specs", id, "milestones", "M003")));

    const badTicket = TICKET_BODY("Web shows the cards").replace("## Test seam", `${fence("flowchart LR\n  a --> --> b:::seam")}\n\n## Test seam`);
    r = alperIn(fx.hub, badTicket, "new-ticket", id, "M002", "T009", "--repo", "web", "--title", "Web shows the cards", "--seam", "HTTP");
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /mermaid syntax error/);

    // A block broken by hand after the write: validate finds it in an open milestone.
    assert.equal(alper(fx.hub, "validate", id).code, 0);
    const ms = path.join(fx.hub, ".local", "specs", id, "milestones", "M002", "milestone.md");
    fs.writeFileSync(ms, fs.readFileSync(ms, "utf8").replace(SHAPE, `## Shape\n\n${fence(BAD_PAREN)}`));
    const v = alper(fx.hub, "validate", id);
    assert.equal(v.code, 1);
    assert.ok(v.json.errors.some(e => /^M002 "## Shape" .*mermaid syntax error/.test(e)), v.out);

    const h = buildHtml({ kind: "doc", title: "T", body: `<pre class="mermaid">${BAD_PAREN}</pre>`, tmp: fx.root });
    assert.equal(h.ok, false);
    assert.ok(h.errors.some(e => /mermaid syntax error/.test(e)), JSON.stringify(h.errors));

    assert.ok(checkBody(`## Summary\n\n${fence(BAD_PAREN)}\n`).problems.some(p => /mermaid syntax error/.test(p)));
  } finally { fx.cleanup(); }
});
