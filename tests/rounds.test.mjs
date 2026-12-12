// Question rounds: the CLI numbers the questions, records them, and reads the letter codes.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { main } from "../scripts/alper.mjs";
import { makeProduct, alper, alperIn } from "./fixture.mjs";

const ROUND = {
  categories: [
    { name: "Scope", questions: [
      { key: "cards", title: "Which cards", text: "Which cards does the page show?", options: ["Visa only", "Visa and Master", "All"], recommend: "B", reason: "Visa and Master - most customers use them." },
      { title: "Empty state", text: "What does a customer with no card see?", recommend: "A link to add a card", reason: "it starts the main job." },
    ] },
    { name: "Errors", questions: [
      { key: "retry", title: "Retry", text: "Does a failed charge retry?", options: ["No", "Once", "Three times"], recommend: "B", reason: "Once - one retry covers a network drop.", tags: ["What"] },
      { title: "Retry delay", text: "How long before the retry?", options: ["1 s", "10 s"], recommend: "A", reason: "1 s - the customer waits on the page.", onlyIf: { q: "retry", answer: "B" } },
      { title: "Brands", text: "Which brands get a logo?", options: ["Visa", "Master", "Amex"], recommend: "AB", reason: "AB - the cards of Q1.", tags: ["multi"] },
    ] },
  ],
};

const spec = fx => alper(fx.hub, "spec-new", "rounds").json.id;
const record = (fx, id) => fs.readFileSync(path.join(fx.hub, ".local", "specs", id, "brainstorm.md"), "utf8");
const ok = r => { assert.equal(r.code, 0, r.err || r.out); return r.json; };

test("ask numbers the questions across categories and records the round", () => {
  const fx = makeProduct();
  const id = spec(fx);
  const r = ok(alperIn(fx.hub, ROUND, "ask", "--spec", id));
  assert.equal(r.heading, "What · Round 1");
  assert.deepEqual(r.questions.map(q => q.n), [1, 2, 3, 4, 5]);
  assert.deepEqual([...r.text.matchAll(/^### ❓ Q(\d+) - /gm)].map(m => +m[1]), [1, 2, 3, 4, 5]);
  assert.match(r.text, /^### ❓ Q4 - Retry delay \(only if Q3 = B\)$/m);
  assert.match(r.text, /^### ❓ Q3 - Retry \(What\)$/m);
  assert.match(r.text, /^✅ \*\*B\*\* - Visa and Master/m);
  assert.match(r.text, /^✅ A link to add a card - it starts/m);
  assert.match(r.text, /Reply with letters/);
  const md = record(fx, id);
  assert.match(md, /^### What · Round 1$/m);
  assert.match(md, /^- Q1 \[Scope\] Which cards · Options: A Visa only; B Visa and Master; C All · Recommended: B · Answer: pending · Prereq: none$/m);
  assert.match(md, /^- Q5 \[Errors\] Brands \(multi\) · .* · Recommended: AB · Answer: pending/m);
  assert.ok(md.indexOf("### What · Round 1") < md.indexOf("## Parked for How"), "the round goes in the Rounds section");
});

test("a flip names the option that would win, and a sentence that says why; the round shows it and the record keeps it", () => {
  const fx = makeProduct();
  const id = spec(fx);
  const input = structuredClone(ROUND);
  input.categories[0].questions[0].flip = { option: "C", text: "Better if Amex passes 10% of payments." };
  const r = ok(alperIn(fx.hub, input, "ask", "--spec", id));
  assert.match(r.text, /^✅ \*\*B\*\* - Visa and Master.*\n\n🔀 \*\*C\*\* - Better if Amex passes 10% of payments\.$/m);
  assert.match(record(fx, id), /^- Q1 \[Scope\] Which cards · .* · Recommended: B · Flip: C - Better if Amex passes 10% of payments\. · Answer: pending · Prereq: none$/m);
  ok(alper(fx.hub, "answer", "--spec", id, "ok"));
  assert.match(record(fx, id), /· Flip: C - Better if Amex passes 10% of payments\. · Answer: B · /);
});

test("ask refuses a new round while the last one has open questions, then numbers the next round from Q1", () => {
  const fx = makeProduct();
  const id = spec(fx);
  ok(alperIn(fx.hub, ROUND, "ask", "--spec", id));
  const again = alperIn(fx.hub, ROUND, "ask", "--spec", id);
  assert.equal(again.code, 1);
  assert.match(again.json.errors[0], /no answer: Q1, Q2, Q3, Q4, Q5/);
  ok(alper(fx.hub, "answer", "--spec", id, "ok"));
  const r2 = ok(alperIn(fx.hub, ROUND, "ask", "--spec", id));
  assert.equal(r2.heading, "What · Round 2");
  assert.equal(r2.questions[0].n, 1);
});

test("answer reads letters, words, multi, ask again, and skips a failed only-if", () => {
  const fx = makeProduct();
  const id = spec(fx);
  ok(alperIn(fx.hub, ROUND, "ask", "--spec", id));
  const r = ok(alper(fx.hub, "answer", "--spec", id, "1c", "2=no card, a short text", "3A", "5ABC"));
  const by = Object.fromEntries(r.answers.map(a => [a.n, a]));
  assert.equal(by[1].answer, "C");
  assert.equal(by[2].answer, "no card, a short text");
  assert.equal(by[4].from, "skipped");
  assert.equal(by[5].answer, "ABC");
  assert.match(r.note, /Skipped Q4/);
  const md = record(fx, id);
  assert.match(md, /^- Q4 .* · Answer: skipped \(only if Q3 = B\) · Prereq: none$/m);
  const st = ok(alper(fx.hub, "status", id, "--json"));
  assert.ok(st, "status still reads the record");

  const fx2 = makeProduct();
  const id2 = spec(fx2);
  ok(alperIn(fx2.hub, ROUND, "ask", "--spec", id2));
  const r2 = ok(alper(fx2.hub, "answer", "--spec", id2, "3?"));
  assert.deepEqual(r2.again, ["Q3", "Q4"]);
  assert.equal(r2.answers.find(a => a.n === 4).answer, "ask again", "an only-if on a question asked again waits too");
  assert.match(r2.note, /Took the recommendation for Q1, Q2, Q5/);
});

test("answer refuses a bad reply and writes nothing", () => {
  const fx = makeProduct();
  const id = spec(fx);
  ok(alperIn(fx.hub, ROUND, "ask", "--spec", id));
  const before = record(fx, id);
  for (const [tokens, msg] of [[["9A"], /no Q9/], [["1D"], /no option D/], [["1AB"], /one letter/], [["2B"], /no options/], [["1A", "1B"], /two answers/], [["maybe"], /not an answer/]]) {
    const r = alper(fx.hub, "answer", "--spec", id, ...tokens);
    assert.equal(r.code, 1, tokens.join(" "));
    assert.match(r.json.errors[0], msg);
  }
  assert.equal(record(fx, id), before);
  ok(alper(fx.hub, "answer", "--spec", id, "ok"));
  assert.match(alper(fx.hub, "answer", "--spec", id, "ok").json.errors[0], /has an answer for each question/);
});

test("ask refuses a bad round and writes nothing", () => {
  const fx = makeProduct();
  const id = spec(fx);
  const before = record(fx, id);
  const bad = (patch, msg) => {
    const input = structuredClone(ROUND);
    patch(input.categories[0].questions[0], input);
    const r = alperIn(fx.hub, input, "ask", "--spec", id);
    assert.equal(r.code, 1);
    assert.match(r.json.errors[0], msg);
  };
  bad(q => { q.recommend = "D"; }, /no option D/);
  bad(q => { q.recommend = "AB"; }, /one letter, or add the tag multi/);
  bad(q => { q.options = ["one"]; }, /two options or more/);
  bad(q => { q.options[0] = "a; b"; }, /remove ";"/);
  bad(q => { q.title = "a · b"; }, /remove " · "/);
  bad(q => { delete q.reason; }, /reason: missing/);
  bad(q => { q.tags = ["Later"]; }, /unknown tag/);
  bad((q, i) => { i.categories[1].questions[1].onlyIf = { q: "nope", answer: "A" }; }, /onlyIf.q/);
  bad((q, i) => { i.categories[1].name = "Scope"; }, /appears twice/);
  bad(q => { q.flip = { option: "B", text: "x" }; }, /not the recommendation/);
  bad(q => { q.flip = { option: "Z", text: "x" }; }, /flip.option: give one letter/);
  bad(q => { q.flip = { option: "A" }; }, /flip.text: missing/);
  bad((q, i) => { i.categories[0].questions[1].flip = { option: "A", text: "x" }; }, /flip: needs options/);
  assert.equal(alperIn(fx.hub, "not json", "ask", "--spec", id).code, 1);
  assert.equal(record(fx, id), before);
});

test("a round outside a brainstorm goes to .local/rounds.md, and answer without --spec reads it", () => {
  const fx = makeProduct();
  const log = path.join(fx.hub, ".local", "rounds.md");
  const r = ok(alperIn(fx.hub, ROUND, "ask", "--title", "Setup · Repos"));
  assert.match(r.text, /^# Setup · Repos$/m);
  assert.equal(r.record, log);
  assert.match(fs.readFileSync(log, "utf8"), /^### Setup · Repos\n\n- Q1 \[Scope\] Which cards · .* · Answer: pending/m);
  const a = ok(alper(fx.hub, "answer", "3A"));
  assert.equal(a.heading, "Setup · Repos");
  assert.equal(a.answers.find(x => x.n === 4).from, "skipped");
  assert.match(fs.readFileSync(log, "utf8"), /^- Q3 .* · Answer: A · Prereq: none$/m);
  assert.match(fs.readFileSync(path.join(fx.hub, ".gitignore"), "utf8"), /^\.local\/$/m);
  assert.equal(alperIn(fx.hub, ROUND, "ask").code, 2, "no spec and no title is bad usage");
});

test("the log drops a forgotten round's open questions, allows a repeated title, and keeps the last rounds", () => {
  const fx = makeProduct();
  const log = path.join(fx.hub, ".local", "rounds.md");
  ok(alperIn(fx.hub, ROUND, "ask", "--title", "Discover · Next"));
  const r = ok(alperIn(fx.hub, ROUND, "ask", "--title", "Discover · Next"));
  assert.deepEqual(r.dropped, ["Q1", "Q2", "Q3", "Q4", "Q5"]);
  assert.match(fs.readFileSync(log, "utf8"), /^- Q1 .* · Answer: dropped · Prereq: none$/m);
  for (let i = 0; i < 25; i++) ok(alperIn(fx.hub, ROUND, "ask", "--title", `Discover · Review ${i}`));
  const heads = [...fs.readFileSync(log, "utf8").matchAll(/^### (.*)$/gm)].map(m => m[1]);
  assert.equal(heads.length, 20);
  assert.equal(heads[0], "Discover · Review 5");
  assert.equal(heads.at(-1), "Discover · Review 24");
});

test("ask with no hub renders the round and records nothing", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-nohub-"));
  const prev = process.cwd();
  process.chdir(dir);
  try {
    const out = [];
    const w = process.stdout.write;
    process.stdout.write = s => { out.push(s); return true; };
    let code;
    const input = path.join(dir, "in.json");
    fs.writeFileSync(input, JSON.stringify(ROUND));
    try { code = main(["ask", "--title", "Setup · Hub", "--input", input]); } finally { process.stdout.write = w; }
    assert.equal(code, 0);
    const r = JSON.parse(out.join(""));
    assert.equal(r.record, null);
    assert.match(r.text, /^### ❓ Q5 - Brands \(multi\)$/m);
    assert.equal(fs.existsSync(path.join(dir, ".local")), false);
  } finally { process.chdir(prev); }
});

test("a How round counts its own rounds", () => {
  const fx = makeProduct();
  const id = spec(fx);
  ok(alperIn(fx.hub, ROUND, "ask", "--spec", id));
  ok(alper(fx.hub, "answer", "--spec", id, "ok"));
  const file = path.join(fx.hub, ".local", "specs", id, "brainstorm.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("phase: what", "phase: how"));
  assert.equal(ok(alperIn(fx.hub, ROUND, "ask", "--spec", id)).heading, "How · Round 1");
});

// Nine questions: d is the keystone (2 held questions wait on it), b has 1, e is only if d = B.
const q = (title, extra = {}) => ({ title, text: `${title}?`, options: ["Yes", "No"], recommend: "A", reason: "yes - it is simple.", ...extra });
const BIG = {
  categories: [
    { name: "Scope", questions: [q("a", { key: "a" }), q("b", { key: "b" }), q("c")] },
    { name: "Errors", questions: [q("d", { key: "d" }), q("e", { onlyIf: { q: "d", answer: "B" } }), q("f"), q("g"), q("h"), q("i")] },
  ],
  held: [{ title: "Retry count", waitsOn: ["d"] }, { title: "Card brands", waitsOn: ["d", "b"] }],
};

test("the keystone goes first, the cap moves the rest to the next round, and the record keeps the held questions", () => {
  const fx = makeProduct();
  const id = spec(fx);
  const r = ok(alperIn(fx.hub, BIG, "ask", "--spec", id));
  assert.equal(r.keystone, "Q1");
  assert.deepEqual(r.questions.map(x => x.title), ["d", "e", "f", "g", "a", "b", "c"]);
  assert.deepEqual(r.deferred.map(x => x.title), ["h", "i"]);
  assert.equal(r.deferred[0].category, "Errors");
  assert.match(r.next, /Ask the 2 questions in deferred in the next round/);
  assert.match(r.text, /^# What · Round 1\n\n## 🔷 Errors\n\n### ❓ Q1 - d \(keystone\)$/m);
  assert.match(r.text, /^### ❓ Q2 - e \(only if Q1 = B\)$/m);
  assert.match(r.text, /^⏸ 2 more questions wait on these answers \(Q1, Q6\)\.$/m);
  assert.match(r.text, /^⏭ 2 questions move to the next round/m);
  const md = record(fx, id);
  assert.match(md, /^- Q1 \[Errors\] d \(keystone\) · /m);
  assert.match(md, /^- Held: Card brands · Waits on: Q1, Q6$/m);
  // The held lines are not questions: answer reads the round as before, and only-if still works.
  const a = ok(alper(fx.hub, "answer", "--spec", id, "ok"));
  assert.deepEqual(a.answers.map(x => x.n), [1, 2, 3, 4, 5, 6, 7]);
  assert.match(a.note, /Skipped Q2/);
});

test("roundCap comes from alper.yaml; a keystone that would pass an only-if keeps its place", () => {
  const fx = makeProduct();
  const id = spec(fx);
  ok(alper(fx.hub, "config-set", "roundCap=9"));
  assert.deepEqual(ok(alperIn(fx.hub, BIG, "ask", "--spec", id)).deferred, []);
  ok(alper(fx.hub, "answer", "--spec", id, "ok"));
  assert.equal(alper(fx.hub, "config-set", "roundCap=0").code, 2);

  const input = {
    categories: [
      { name: "Scope", questions: [q("p", { key: "p" })] },
      { name: "Errors", questions: [q("k", { key: "k" }), q("x", { onlyIf: { q: "p", answer: "A" } })] },
    ],
    held: [{ title: "Later", waitsOn: ["k"] }],
  };
  const r = ok(alperIn(fx.hub, input, "ask", "--spec", id));
  assert.equal(r.keystone, "Q2");
  assert.deepEqual(r.questions.map(x => x.title), ["p", "k", "x"]);
  assert.match(r.text, /^### ❓ Q2 - k \(keystone\)$/m);
});

test("ask refuses a held question that waits on no question of the round", () => {
  const fx = makeProduct();
  const id = spec(fx);
  const before = record(fx, id);
  for (const [held, msg] of [
    [[{ title: "Later", waitsOn: ["nope"] }], /no question of this round has the key "nope"/],
    [[{ title: "Later", waitsOn: [] }], /waitsOn: a list/],
    [[{ waitsOn: ["d"] }], /held 1: title: missing/],
  ]) {
    const r = alperIn(fx.hub, { ...BIG, held }, "ask", "--spec", id);
    assert.equal(r.code, 1);
    assert.match(r.json.errors[0], msg);
  }
  assert.equal(record(fx, id), before);
});

// A How round: the questions the developer reads in full, then the cheap-to-undo ones as one line each.
const howSpec = fx => {
  const id = spec(fx);
  const file = path.join(fx.hub, ".local", "specs", id, "brainstorm.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("phase: what", "phase: how"));
  return id;
};
const ASSUME = {
  categories: [
    { name: "Layers", questions: [q("tokens", { assume: true }), q("a", { key: "a" }), q("fonts", { assume: true, flip: { option: "B", text: "Better if the app goes offline." } })] },
    { name: "Data", questions: [q("b"), q("c"), q("d"), q("e"), q("f"), q("g"), q("h")] },
  ],
};

test("a How round shows assumed questions as one line each, after the cap, and the reply takes them unless it names one", () => {
  const fx = makeProduct();
  const id = howSpec(fx);
  const r = ok(alperIn(fx.hub, ASSUME, "ask", "--spec", id));
  assert.deepEqual(r.questions.map(x => x.title), ["a", "b", "c", "d", "e", "f", "g", "tokens", "fonts"]);
  assert.deepEqual(r.questions.filter(x => x.assumed).map(x => x.n), [8, 9]);
  assert.deepEqual(r.deferred.map(x => x.title), ["h"], "the cap counts only the asked questions");
  assert.doesNotMatch(r.text, /### ❓ Q8/);
  assert.match(r.text, /^## ⏩ Assumed\n\n.*\n\n- \*\*Q8\*\* tokens - ✅ \*\*A\*\* - yes - it is simple\.\n- \*\*Q9\*\* fonts - ✅ \*\*A\*\* - /m);
  assert.doesNotMatch(r.text, /🔀/, "an assumed question shows no flip");
  assert.match(r.text, /reply with its number and `\?`, as in `8\?`/);
  const md = record(fx, id);
  assert.match(md, /^- Q8 \[Layers\] tokens \(assumed\) · Options: A Yes; B No · Recommended: A · Answer: pending/m);
  assert.match(md, /^- Q9 \[Layers\] fonts \(assumed\) · .* · Flip: B - Better if the app goes offline\. · /m);
  const a = ok(alper(fx.hub, "answer", "--spec", id, "9B"));
  assert.match(a.note, /Took the recommendation for Q1, Q2, Q3, Q4, Q5, Q6, Q7\. Assumed Q8\./);
  assert.match(record(fx, id), /^- Q8 \[Layers\] tokens \(assumed\) · .* · Answer: A · /m);
  assert.match(record(fx, id), /^- Q9 \[Layers\] fonts \(assumed\) · .* · Answer: B · /m);
});

test("ask refuses assume outside a How round, and on a question that is always asked", () => {
  const fx = makeProduct();
  const id = spec(fx);
  const one = extra => ({ categories: [{ name: "S", questions: [q("k", { key: "k" }), q("x", extra)] }] });
  const what = alperIn(fx.hub, one({ assume: true }), "ask", "--spec", id);
  assert.equal(what.code, 1);
  assert.match(what.json.errors[0], /only a How round of a brainstorm assumes/);
  assert.match(alperIn(fx.hub, one({ assume: true }), "ask", "--title", "Spec · Risks").json.errors[0], /only a How round/);

  const how = howSpec(fx);
  const before = record(fx, how);
  for (const [input, msg] of [
    [one({ assume: true, options: undefined, recommend: "a word answer" }), /assume: needs options/],
    [one({ assume: true, tags: ["What"] }), /tag What is always asked/],
    [one({ assume: true, tags: ["multi"], recommend: "AB" }), /tag multi is always asked/],
    [one({ assume: true, onlyIf: { q: "k", answer: "A" } }), /only-if question is always asked/],
    [one({ assume: "yes" }), /assume: true or false/],
    [{ categories: [{ name: "S", questions: [q("k", { key: "k", assume: true }), q("x", { onlyIf: { q: "k", answer: "A" } })] }] }, /Q1 is assumed/],
    [{ categories: [{ name: "S", questions: [q("k", { key: "k", assume: true }), q("x")] }], held: [{ title: "Later", waitsOn: ["k"] }] }, /"k" is assumed/],
  ]) {
    const r = alperIn(fx.hub, input, "ask", "--spec", how);
    assert.equal(r.code, 1, JSON.stringify(input));
    assert.match(r.json.errors[0], msg);
  }
  assert.equal(record(fx, how), before, "a refused round writes nothing");
});
