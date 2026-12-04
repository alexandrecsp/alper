import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { joinVariants, meta } from "../scripts/lib/proto.mjs";

// Fixtures follow the contracts in agents/designer.md.
const variant = (key, name, round = 1, kind = "ui-variant") => `<!DOCTYPE html><html><head>
<meta name="alper:kind" content="${kind}">
<meta name="alper:round" content="${round}">
<meta name="alper:variant" content="${key}">
<meta name="alper:variant-name" content="${name}">
<title>Which layout shows saved cards best?</title></head><body>
<div class="strip">PROTOTYPE · round ${round} · variant ${key}</div>
<section data-screen="list" data-stories="2,3"><h1>Saved cards</h1></section>
</body></html>`;

function tmp(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-proto-"));
  return Object.entries(files).map(([n, c]) => { const f = path.join(dir, n); fs.writeFileSync(f, c); return f; });
}

test("joiner: one page, keys and names from the meta tags, arrow keys and ?v=", () => {
  const files = tmp({ "r1-a.html": variant("A", "Cards first"), "r1-b.html": variant("B", "Form first"), "r1-c.html": variant("C", "Two columns") });
  const html = joinVariants(files);
  assert.equal(meta(html, "kind"), "ui-variant");
  assert.equal(meta(html, "round"), "1");
  assert.equal(meta(html, "joined"), "A,B,C");
  assert.match(html, /"key":"A","name":"Cards first"/);
  assert.match(html, /"key":"C","name":"Two columns"/);
  assert.match(html, /ArrowRight/);
  assert.match(html, /ArrowLeft/);
  assert.match(html, /URLSearchParams\(location\.search\)\.get\("v"\)/);
  assert.ok(!/<\/script><\/body><\/html>",/.test(html), "variant HTML is escaped inside the script");
  assert.ok(!html.slice(html.indexOf("const V =")).includes("</section>"), "no raw closing tags in the data");
});

test("joiner: refuses missing keys, duplicate keys, mixed rounds", () => {
  assert.throws(() => joinVariants(tmp({ "a.html": variant("A", "x") })), /2 or more/);
  assert.throws(() => joinVariants(tmp({ "a.html": variant("A", "x"), "b.html": "<html><head></head></html>" })), /no <meta name="alper:variant">/);
  assert.throws(() => joinVariants(tmp({ "a.html": variant("A", "x"), "b.html": variant("A", "y") })), /share the key/);
  assert.throws(() => joinVariants(tmp({ "a.html": variant("A", "x", 1), "b.html": variant("B", "y", 2) })), /mix rounds/);
});
