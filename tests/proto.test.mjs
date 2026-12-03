import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { joinVariants, storyTrace, readStoryNumbers, readScreens, gapCount, meta } from "../scripts/lib/proto.mjs";

// Fixtures follow the contracts in agents/designer.md.
const variant = (key, name, round = 1, kind = "wireframe") => `<!DOCTYPE html><html><head>
<meta name="alper:kind" content="${kind}">
<meta name="alper:round" content="${round}">
<meta name="alper:variant" content="${key}">
<meta name="alper:variant-name" content="${name}">
<title>Which layout shows saved cards best?</title></head><body>
<div class="strip">PROTOTYPE · ${kind} · round ${round} · variant ${key}</div>
<section data-screen="list" data-stories="2,3"><h1>Saved cards</h1></section>
</body></html>`;

function tmp(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-proto-"));
  return Object.entries(files).map(([n, c]) => { const f = path.join(dir, n); fs.writeFileSync(f, c); return f; });
}

test("joiner: one page, keys and names from the meta tags, arrow keys and ?v=", () => {
  const files = tmp({ "r1-a.html": variant("A", "Cards first"), "r1-b.html": variant("B", "Form first"), "r1-c.html": variant("C", "Two columns") });
  const html = joinVariants(files);
  assert.equal(meta(html, "kind"), "wireframe");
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

const STORIES = `# Spec
## User Stories

1. As a customer, I want to save a card.
2. As a customer, I want to see my cards.
3. As a customer, I want to remove a card.
4. As an on-call engineer, I want an alert.

## Implementation Decisions
5. not a story
`;

test("story trace: screens with no story, stories with no screen, unknown stories", () => {
  const html = `<section data-screen="checkout" data-stories="1"></section>
    <section data-screen="cards" data-stories="2, 9"></section>
    <section data-screen="settings" data-stories=""></section>
    <section class="other"></section>`;
  assert.deepEqual(readStoryNumbers(STORIES), ["1", "2", "3", "4"]);
  assert.equal(readScreens(html).length, 3);
  const r = storyTrace(html, readStoryNumbers(STORIES), { noUi: ["4"] });
  assert.deepEqual(r.screensWithoutStory, ["settings"]);
  assert.deepEqual(r.unknownStories, [{ screen: "cards", story: "9" }]);
  assert.deepEqual(r.storiesWithoutScreen, ["3"]);
});

test("gap count: stop when a round opens more gaps than it closes", () => {
  const md = `---
frozen: no
---

| ID | Opened | Closed | Area | Decision the stories do not settle | Drawing assumes | Answer → where written |
|---|---|---|---|---|---|---|
| G1 | 1 | 2 | empty-state | Empty list | A line | As drawn → story 4 |
| G2 | 1 | 2 | data | Source | API | Story 5 |
| G3 | 2 |  | role | Admin | Same view | |
| G4 | 2 |  | navigation | After save | List | |
| G5 | 2 |  | lifecycle | Expiry | Hidden | |
`;
  assert.deepEqual(gapCount(md, 1), { round: 1, opened: 2, closed: 0, open: 3, stop: true });
  assert.deepEqual(gapCount(md, 2), { round: 2, opened: 3, closed: 2, open: 3, stop: true });
  const md2 = md.replace("| G5 | 2 |  |", "| G5 | 1 | 2 |").replace("| G4 | 2 |  |", "| G4 | 1 | 2 |");
  assert.equal(gapCount(md2, 2).stop, false);
});
