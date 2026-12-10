// HTML documents: what `alper html build` refuses, what it renders, and where it writes.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeProduct, alperIn } from "./fixture.mjs";
import { buildHtml, checkSafety, MERMAID, MERMAID_FILE } from "../scripts/lib/html.mjs";

const card = (id, strength = "strong", extra = "") => `
<article class="candidate" id="${id}" data-strength="${strength}" data-dependency="in-process"${extra}>
  <h2>Deepen the ${id} module</h2>
  <ul class="files" data-part="files"><li>api/src/${id}.ts</li></ul>
  <div class="ba">
    <div data-part="before"><span class="lb">Before</span><div class="stack"><div class="band">A</div><div class="band">B</div></div></div>
    <div data-part="after"><span class="lb">After</span><div class="band thick">A and B</div></div>
  </div>
  <div class="facts">
    <span class="lb">Problem</span><p data-part="problem">Two shallow modules pass the order on.</p>
    <span class="lb">Solution</span><p data-part="solution">One module hides both.</p>
    <ul class="wins" data-part="wins"><li>Tests cross one interface</li></ul>
  </div>
</article>`;

const REVIEW = (top = "intake") => `<section id="candidates">${card("intake")}${card("pricing", "worth-exploring")}</section>
<section id="top"><h2>Top recommendation</h2><div class="top"><p><a href="#${top}">Deepen intake</a></p></div></section>
<section id="coverage"><h2>Coverage</h2><ul><li>A3 src/reports/: 900 lines, 0 changes</li></ul></section>`;

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "alper-html-"));

test("a review with a hub goes to .local/reports/, with the shell, the header, and a badge per candidate", () => {
  const fx = makeProduct();
  const r = alperIn(fx.hub, REVIEW(), "html", "build", "architecture-review", "--title", "Architecture review: <acme>");
  assert.equal(r.code, 0, r.out);
  assert.equal(path.dirname(r.json.file), path.join(fx.hub, ".local", "reports"));
  assert.match(path.basename(r.json.file), /^architecture-review-\d{4}-\d{2}-\d{2}-\d{6}\.html$/);
  assert.deepEqual(r.json.candidates, [{ id: "intake", strength: "strong" }, { id: "pricing", strength: "worth-exploring" }]);
  assert.equal(r.json.mermaid, false);
  const page = fs.readFileSync(r.json.file, "utf8");
  assert.match(page, /^<!doctype html>/);
  assert.match(page, /<title>Architecture review: &lt;acme&gt;<\/title>/, "the title is escaped");
  assert.match(page, /class="legend"/);
  assert.match(page, /<span class="badge s-strong">■ Strong<\/span> <span class="badge tag">in-process<\/span>/);
  assert.match(page, /◧ Worth exploring/);
  assert.doesNotMatch(page, /<script/, "no mermaid in the body, so no script in the page");
  assert.doesNotMatch(page, /\{\{\w+\}\}/, "every slot is filled");
  assert.equal(fs.existsSync(path.join(fx.hub, ".local", "reports", MERMAID_FILE)), false);
  fx.cleanup();
});

test("a body with a mermaid block gets the plugin's own mermaid next to the file, and no CDN", () => {
  const dir = tmp();
  const body = `<section><pre class="mermaid">flowchart LR\n  A --> B</pre><p>{{title}} stays as it is</p></section>`;
  const r = buildHtml({ kind: "doc", title: "Doc", body, tmp: dir });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(path.dirname(r.file), path.join(dir, "alper-reports"), "no hub: the OS temp folder");
  const copy = path.join(dir, "alper-reports", MERMAID_FILE);
  assert.equal(fs.statSync(copy).size, fs.statSync(MERMAID).size);
  const page = fs.readFileSync(r.file, "utf8");
  assert.match(page, /<script src="mermaid\.min\.js"><\/script>/);
  assert.doesNotMatch(page, /https?:\/\/[^"]*\.(js|css)/, "no resource from the network");
  assert.match(page, /\{\{title\}\} stays as it is/, "the body's own braces are not slots");
  const again = buildHtml({ kind: "doc", title: "Doc", body, tmp: dir, now: new Date(0) });
  assert.notEqual(again.file, r.file);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the safety checks refuse scripts, handlers, loads, and imports, and allow links and data URLs", () => {
  const bad = [
    "<script>alert(1)</script>",
    '<link rel="stylesheet" href="x.css">',
    '<div onclick="x()">a</div>',
    '<img src="https://cdn.example.com/a.png">',
    '<img src="./a.png">',
    '<a href="javascript:void(0)">a</a>',
    "<style>@import 'x.css';</style>",
    '<div style="background: url(https://x/y.png)"></div>',
    "<iframe></iframe>",
  ];
  for (const b of bad) assert.ok(checkSafety(b).length, b);
  const good = [
    '<a href="https://example.com/doc">doc</a>',
    '<img src="data:image/png;base64,AAAA">',
    '<svg><path marker-end="url(#arrow)"/><use href="#m"/></svg>',
    '<div style="height: 40%">a</div>',
  ];
  for (const g of good) assert.deepEqual(checkSafety(g), [], g);
});

test("a review that lacks a part, a valid strength, a slug id, one top link, or a coverage list writes nothing", () => {
  const dir = tmp();
  const cases = [
    [REVIEW().replace('data-part="problem"', ""), /lacks the part data-part="problem"/],
    [REVIEW().replace('data-strength="strong"', 'data-strength="high"'), /data-strength is "high"/],
    [REVIEW().replace('data-dependency="in-process"', 'data-dependency="service"'), /data-dependency is "service"/],
    [REVIEW().replace(/id="intake"/, 'id="Order Intake"').replace("#intake", "#Order Intake"), /spec slug/],
    [REVIEW("nothing"), /links #nothing, which is not a candidate/],
    [REVIEW().replace('<p><a href="#intake">Deepen intake</a></p>', ""), /links 0 candidates/],
    [REVIEW().replace('<ul class="wins" data-part="wins"><li>Tests cross one interface</li></ul>', '<p data-part="wins">Better</p>'), /as <li> items/],
    [REVIEW().replace(/<section id="top">[\s\S]*?<\/section>/, ""), /lacks <section id="top">/],
    [REVIEW().replace(/<section id="coverage">[\s\S]*$/, ""), /lacks <section id="coverage">/],
    [REVIEW().replace(/<ul><li>A3[^]*?<\/ul>/, "<p>All read.</p>"), /coverage section has no <li>/],
    ["<section><p>no cards</p></section>", /no <article class="candidate">/],
  ];
  for (const [body, re] of cases) {
    const r = buildHtml({ kind: "architecture-review", title: "R", body, tmp: dir });
    assert.equal(r.ok, false, String(re));
    assert.ok(r.errors.some(e => re.test(e)), `${re}: ${r.errors.join(" | ")}`);
  }
  assert.equal(fs.existsSync(path.join(dir, "alper-reports")), false, "nothing was written");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a secret in the body is refused; an unknown kind or no title is a usage error", () => {
  const fx = makeProduct();
  const secret = alperIn(fx.hub, `<p>token ghp_${"a1B2c3D4e5".repeat(4)}</p>`, "html", "build", "doc", "--title", "T");
  assert.equal(secret.code, 1);
  assert.ok(secret.json.findings.length, secret.out);
  assert.equal(fs.existsSync(path.join(fx.hub, ".local", "reports")), false);
  const kind = alperIn(fx.hub, "<p>a</p>", "html", "build", "poster", "--title", "T");
  assert.equal(kind.code, 1);
  assert.match(kind.json.errors[0], /unknown kind "poster"/);
  const title = alperIn(fx.hub, "<p>a</p>", "html", "build", "doc");
  assert.match(title.json.errors[0], /--title/);
  fx.cleanup();
});
