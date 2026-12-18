// Mockups: the record, the build, the rounds and their IDs, and the harvest into a spec.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { makeProduct, makeSpec, alper, alperIn } from "./fixture.mjs";
import { readDoc } from "../scripts/lib/frontmatter.mjs";
import { parseRound, MockupError } from "../scripts/lib/mockup.mjs";
import { readState } from "../scripts/lib/state.mjs";

const ok = r => { assert.equal(r.code, 0, r.err || r.out); return r; };
const dirOf = (fx, name) => path.join(fx.hub, ".local", "mockups", name);
const TEMPLATE = "<script>const DATA = /*__MOCKUP_DATA__*/; const META = /*__MOCKUP_META__*/;</script>";

function fakeMockup(fx, name = "report") {
  ok(alperIn(fx.hub, "Profit for each asset, from contracts and calls.", "mockup", "new", name, "--source", "fake"));
  const dir = dirOf(fx, name);
  fs.writeFileSync(path.join(dir, "data.json"), JSON.stringify({ assets: [{ id: 1, name: "</script><b>x" }] }));
  fs.writeFileSync(path.join(dir, "template.html"), TEMPLATE);
  return dir;
}

const ROUND = (decisions, checks = "- none", extra = "") => `## Reaction\nlooks good, but split the value by period\n\n## Decisions\n${decisions}\n\n## Checks\n${checks}\n${extra}`;

test("new writes the record in .local/mockups and refuses a bad name, a bad source, or no seed", () => {
  const fx = makeProduct();
  const r = ok(alperIn(fx.hub, "An idea.", "mockup", "new", "report", "--source", "real")).json;
  assert.equal(r.dir, dirOf(fx, "report"));
  const { data, body } = readDoc(path.join(r.dir, "mockup.md"));
  assert.equal(data.status, "active");
  assert.equal(data.source, "real");
  assert.equal(data.rounds, 0);
  assert.match(body, /## Seed\n\nAn idea\./);
  assert.ok(fs.readFileSync(path.join(fx.hub, ".gitignore"), "utf8").includes(".local/"), "the real data stays out of git");
  assert.equal(alperIn(fx.hub, "x", "mockup", "new", "report", "--source", "real").code, 1, "the name exists");
  assert.equal(alperIn(fx.hub, "x", "mockup", "new", "Bad_Name", "--source", "fake").code, 1);
  assert.equal(alperIn(fx.hub, "x", "mockup", "new", "other", "--source", "maybe").code, 1);
  assert.equal(alperIn(fx.hub, "  ", "mockup", "new", "other", "--source", "fake").code, 1);
  assert.equal(alper(fx.hub, "mockup", "new", "x", "--sauce", "fake").code, 2, "an unknown option");
});

test("build puts the data and the meta into the template, safe inside a script", () => {
  const fx = makeProduct();
  const dir = fakeMockup(fx);
  const r = ok(alper(fx.hub, "mockup", "build", "report")).json;
  const html = fs.readFileSync(r.page, "utf8");
  assert.ok(!html.includes("/*__MOCKUP_DATA__*/"));
  assert.ok(html.includes("\\u003c/script>"), "a < in the data cannot close the script");
  assert.match(html, /const META = \{"name":"report","source":"fake","snapshot":null,"round":0/);
  assert.equal(r.snapshot, null);

  fs.writeFileSync(path.join(dir, "template.html"), "<p>no mark</p>");
  assert.match(alper(fx.hub, "mockup", "build", "report").json.errors[0], /must hold \/\*__MOCKUP_DATA__\*\/ once/);
  fs.writeFileSync(path.join(dir, "template.html"), TEMPLATE);
  fs.writeFileSync(path.join(dir, "data.json"), "{oops");
  assert.match(alper(fx.hub, "mockup", "build", "report").json.errors[0], /not JSON/);
});

test("real data needs the extract command and a page that shows its snapshot; refresh gives the steps", () => {
  const fx = makeProduct();
  ok(alperIn(fx.hub, "A report.", "mockup", "new", "live", "--source", "real"));
  const dir = dirOf(fx, "live");
  fs.writeFileSync(path.join(dir, "data.json"), "{}");
  fs.writeFileSync(path.join(dir, "template.html"), "<script>const DATA = /*__MOCKUP_DATA__*/;</script>");
  assert.match(alper(fx.hub, "mockup", "build", "live").json.errors[0], /--extract/);
  assert.match(alper(fx.hub, "mockup", "build", "live", "--extract", "psql -f data.sql").json.errors[0], /snapshot/);
  assert.equal(alper(fx.hub, "mockup", "refresh", "live").code, 1, "no extract recorded yet");
  fs.writeFileSync(path.join(dir, "template.html"), TEMPLATE);
  assert.match(alper(fx.hub, "mockup", "build", "live", "--extract", "psql -f data.sql").json.errors[0], /records the date of its data: pass --as-of/);
  const r = ok(alper(fx.hub, "mockup", "build", "live", "--extract", "psql -f data.sql", "--as-of", "2026-09-12")).json;
  assert.equal(r.snapshot, "2026-09-12", "the date of the source, not of the extract");
  assert.match(fs.readFileSync(r.page, "utf8"), /"snapshot":"2026-09-12"/);
  ok(alper(fx.hub, "mockup", "build", "live"));
  assert.equal(ok(alper(fx.hub, "mockup", "show", "live")).json.snapshot, "2026-09-12", "the same data keeps its date");
  const f = ok(alper(fx.hub, "mockup", "refresh", "live")).json;
  assert.deepEqual(f.next, [`In ${dir}, run: psql -f data.sql`, "alper mockup build live --as-of <the date to which the source is true>"]);
  fs.writeFileSync(path.join(dir, "data.json"), '{"new":true}');
  assert.match(alper(fx.hub, "mockup", "build", "live").json.errors[0], /data.json changed since the snapshot date/);
  for (const bad of ["2026-13-01", "2026-02-30", "12/09/2026", "2999-01-01"]) assert.equal(alper(fx.hub, "mockup", "build", "live", "--as-of", bad).code, 1, bad);
  ok(alper(fx.hub, "mockup", "build", "live", "--as-of", "2026-12-01"));
  fakeMockup(fx);
  assert.match(alper(fx.hub, "mockup", "refresh", "report").json.errors[0], /fake data/);
  assert.match(alper(fx.hub, "mockup", "build", "report", "--as-of", "2026-09-12").json.errors[0], /fake data has no date/);
});

test("parseRound needs the three sections, list lines, and an arrow in each check", () => {
  assert.throws(() => parseRound("## Reaction\nx\n\n## Decisions\n- none"), /## Checks/);
  assert.throws(() => parseRound(ROUND("")), /write "- none"/);
  assert.throws(() => parseRound(ROUND("a rule without a dash")), /"- " item/);
  assert.throws(() => parseRound(ROUND("- none", "- contract 1 gives 459k")), /no arrow/);
  assert.throws(() => parseRound(ROUND("- (replaces C1) x")), /replaces only decisions/);
  assert.throws(() => parseRound("## Reaction\n\n## Decisions\n- none\n\n## Checks\n- none"), MockupError);
  const r = parseRound(ROUND("- (replaces D1, D2) Split by period", "- contract 1 at 15k → 459k", "\n## Drops\n- D3: no longer needed"));
  assert.deepEqual(r.decisions, [{ text: "Split by period", replaces: ["D1", "D2"] }]);
  assert.deepEqual(r.drops, [{ id: "D3", reason: "no longer needed" }]);
});

test("rounds give IDs, replace and drop earlier ones, and log each round", () => {
  const fx = makeProduct();
  const dir = fakeMockup(fx);
  const r1 = ok(alperIn(fx.hub, ROUND("- Income = monthly value × share × months\n- Share = 100% / assets in the contract", "- contract 1 at 1000 for 19.97 months → 3328.33"), "mockup", "round", "report")).json;
  assert.equal(r1.round, 1);
  assert.deepEqual(r1.added.decisions.map(d => d.id), ["D1", "D2"]);
  assert.deepEqual(r1.added.checks.map(c => c.id), ["C1"]);

  const r2 = ok(alperIn(fx.hub, ROUND("- (replaces D2) Share = 100% / assets in the period", "- (replaces C1) contract 1 at 15000 → 459000", "\n## Drops\n- D1: replaced by the period rule"), "mockup", "round", "report")).json;
  assert.deepEqual(r2.added.decisions, [{ id: "D3", text: "Share = 100% / assets in the period", replaces: ["D2"] }]);
  assert.deepEqual(r2.dropped, ["D1"]);
  assert.deepEqual(r2.live, { decisions: 1, checks: 1 });

  const show = ok(alper(fx.hub, "mockup", "show", "report")).json;
  assert.deepEqual(show.decisions.map(d => d.id), ["D3"]);
  assert.deepEqual(show.checks.map(c => c.id), ["C2"]);
  assert.equal(show.rounds, 2);
  const body = readDoc(path.join(dir, "mockup.md")).body;
  assert.match(body, /\| D2 \| 1 \| Share = 100% \/ assets in the contract \| replaced by D3 \|/);
  assert.match(body, /\| D1 \| 1 \| .* \| dropped in round 2 \|/);
  const log = fs.readFileSync(path.join(dir, "rounds.md"), "utf8");
  assert.match(log, /## Round 2 · .*\n\n### Reaction\n\nlooks good/);
  assert.match(log, /- D3 Share = 100% \/ assets in the period \(replaces D2\)/);

  assert.match(alperIn(fx.hub, ROUND("- (replaces D2) again"), "mockup", "round", "report").json.errors[0], /D2 is replaced by D3/);
  assert.match(alperIn(fx.hub, ROUND("- (replaces D9) x"), "mockup", "round", "report").json.errors[0], /D9 does not exist/);
  assert.equal(ok(alper(fx.hub, "mockup", "show", "report")).json.rounds, 2, "a refused round writes nothing");
});

test("a pipe in a rule stays in its cell; the tenth round offers a harvest", () => {
  const fx = makeProduct();
  fakeMockup(fx);
  ok(alperIn(fx.hub, ROUND("- Status is open | closed"), "mockup", "round", "report"));
  assert.equal(ok(alper(fx.hub, "mockup", "show", "report")).json.decisions[0].rule, "Status is open | closed");
  let r;
  for (let i = 2; i <= 10; i++) r = ok(alperIn(fx.hub, ROUND("- none"), "mockup", "round", "report")).json;
  assert.equal(r.offerHarvest, true);
  assert.match(r.next[1], /offer a harvest/);
});

test("park, and the next round makes it active again; list counts what no harvest took", () => {
  const fx = makeProduct();
  fakeMockup(fx);
  ok(alperIn(fx.hub, ROUND("- Rule one\n- Rule two"), "mockup", "round", "report"));
  ok(alper(fx.hub, "mockup", "park", "report"));
  assert.equal(ok(alper(fx.hub, "mockup", "list")).json.mockups[0].status, "parked");
  ok(alperIn(fx.hub, ROUND("- none"), "mockup", "round", "report"));
  const m = ok(alper(fx.hub, "mockup", "list")).json.mockups[0];
  assert.equal(m.status, "active");
  assert.equal(m.notHarvested, 2);
  assert.match(alper(fx.hub, "mockup", "show", "nope").json.errors[0], /no mockup "nope"; known: report/);
});

test("harvest needs a fixture for each check, asks about open checks, and links the part to the spec", () => {
  const fx = makeProduct();
  const id = makeSpec(fx);
  const dir = fakeMockup(fx);
  ok(alperIn(fx.hub, ROUND("- Share by period\n- Value changes from a date on", "- contract 1 at 15000 → 459000"), "mockup", "round", "report"));

  const asked = alper(fx.hub, "mockup", "harvest", "report", "--spec", id, "--decisions", "D1", "--checks", "none");
  assert.equal(asked.code, 1);
  assert.match(asked.json.ask[0], /C1 \(contract 1 at 15000 → 459000\)/);
  const noFix = alper(fx.hub, "mockup", "harvest", "report", "--spec", id, "--decisions", "D1", "--checks", "C1");
  assert.equal(noFix.code, 1);
  assert.match(noFix.json.next[0], /fixtures[\\/]C1\.json/);
  assert.equal(alper(fx.hub, "mockup", "harvest", "report", "--spec", id, "--decisions", "D7", "--checks", "none", "--why", "x").code, 1);
  assert.equal(alper(fx.hub, "mockup", "harvest", "report", "--spec", "999-none", "--decisions", "D1", "--checks", "none", "--why", "x").code !== 0, true);

  fs.mkdirSync(path.join(dir, "fixtures"));
  fs.writeFileSync(path.join(dir, "fixtures", "C1.json"), JSON.stringify({ contracts: [{ id: 1, value: 15000 }] }));
  assert.match(alper(fx.hub, "mockup", "harvest", "report", "--spec", id, "--decisions", "D1", "--checks", "C1").json.errors[0], /must be \{ "call"/, "a fixture names its call, args, and expect");
  fs.writeFileSync(path.join(dir, "fixtures", "C1.json"), JSON.stringify({ call: "income", args: [{ id: 1, value: 15000 }], expect: 459000 }));
  const r = ok(alper(fx.hub, "mockup", "harvest", "report", "--spec", id, "--decisions", "D1", "--checks", "C1")).json;
  assert.deepEqual(r.decisions, [{ id: "D1", rule: "Share by period" }]);
  assert.deepEqual(r.left, ["D2"]);
  const spec = path.join(fx.hub, ".local", "specs", id);
  assert.ok(fs.existsSync(path.join(spec, "fixtures", "report-C1.json")), "the spec holds its own copy of the fixture");
  assert.match(fs.readFileSync(path.join(spec, "fixtures", "checks.md"), "utf8"), /- report-C1: contract 1 at 15000 → 459000 \(fixture: report-C1\.json\)/);
  assert.match(readDoc(path.join(spec, "brainstorm.md")).body, /## Mockups\n\n- report \(\d{4}-\d{2}-\d{2}\): rules D1; checks C1\./);

  const show = ok(alper(fx.hub, "mockup", "show", "report")).json;
  assert.deepEqual(show.decisions.find(d => d.id === "D1").specs, [id]);
  assert.equal(show.harvests.length, 1);
  assert.equal(ok(alper(fx.hub, "mockup", "list")).json.mockups[0].notHarvested, 1);

  const links = readState(fx.hub).specs.find(s => s.id === id).links;
  assert.equal(links.length, 1);
  assert.equal(links[0].label, "report");
  assert.equal(links[0].file, ".local/mockups/report/mockup.html");
  assert.deepEqual(links[0].rules, ["D1 Share by period"]);

  const second = ok(alper(fx.hub, "mockup", "harvest", "report", "--spec", id, "--decisions", "D2", "--checks", "none", "--why", "only the look")).json;
  assert.equal(second.ok, true);
  assert.match(readDoc(path.join(spec, "brainstorm.md")).body, /rules D2; checks none \(only the look\)/);
});

const write = (dir, files) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
const LAYOUT = "<html><style>/*@include style.css*/</style><body><!-- @include screens/list.html --><script>const DATA = /*__MOCKUP_DATA__*/;\n/*@include rules.js*/</script></body></html>";
const RULES = "const RULES = { income: (value, share, months) => Math.round(value * share * months * 100) / 100, split: n => Array.from({ length: n }, () => 1 / n) };";

test("build puts the src/ pieces in place, and refuses a missing piece, a loop, a way out, an unused file, or two sources", () => {
  const fx = makeProduct();
  const dir = fakeMockup(fx, "app");
  fs.rmSync(path.join(dir, "template.html"));
  write(dir, { "src/layout.html": LAYOUT, "src/style.css": "body{color:red}", "src/screens/list.html": "<ul id=list></ul>", "src/rules.js": RULES });
  const r = ok(alper(fx.hub, "mockup", "build", "app")).json;
  assert.equal(r.from, "src/layout.html");
  assert.equal(r.pieces, 4);
  const html = fs.readFileSync(r.page, "utf8");
  for (const t of ["body{color:red}", "<ul id=list></ul>", "const RULES = {", "const DATA = {"]) assert.ok(html.includes(t), t);
  assert.ok(!/@include/.test(html));

  write(dir, { "src/old.js": "x" });
  assert.match(alper(fx.hub, "mockup", "build", "app").json.errors[0], /no "@include" takes src\/old\.js/);
  fs.rmSync(path.join(dir, "src", "old.js"));
  write(dir, { "src/style.css": "/*@include style.css*/" });
  assert.match(alper(fx.hub, "mockup", "build", "app").json.errors[0], /includes itself/);
  write(dir, { "src/style.css": "/*@include ../data.json*/" });
  assert.match(alper(fx.hub, "mockup", "build", "app").json.errors[0], /outside the src\/ folder/);
  write(dir, { "src/style.css": "/*@include nope.css*/" });
  assert.match(alper(fx.hub, "mockup", "build", "app").json.errors[0], /no file/);
  write(dir, { "src/style.css": "/*@include base:x.css*/" });
  assert.match(alper(fx.hub, "mockup", "build", "app").json.errors[0], /has no base/);
  write(dir, { "src/style.css": "b{}", "template.html": TEMPLATE });
  assert.match(alper(fx.hub, "mockup", "build", "app").json.errors[0], /both template\.html and src\/layout\.html/);
});

test("an area mockup takes the shell from its base, and a build of the base names the areas to build again", () => {
  const fx = makeProduct();
  const shell = fakeMockup(fx, "shell");
  write(shell, { "src/nav.html": "<nav>Contratos</nav><!-- @include brand.html -->", "src/brand.html": "<b>Multitec</b>", "src/rules.js": RULES });
  assert.equal(alperIn(fx.hub, "x", "mockup", "new", "area", "--source", "fake", "--base", "nope").code, 1, "the base must exist");
  ok(alperIn(fx.hub, "Contracts.", "mockup", "new", "contracts", "--source", "fake", "--base", "shell"));
  assert.match(alperIn(fx.hub, "x", "mockup", "new", "deep", "--source", "fake", "--base", "contracts").json.errors[0], /one level only/);
  const area = dirOf(fx, "contracts");
  write(area, { "data.json": "{}", "src/layout.html": "<!-- @include base:nav.html --><script>const DATA = /*__MOCKUP_DATA__*/;\n/*@include rules.js*/</script>", "src/rules.js": "/*@include base:rules.js*/\nObject.assign(RULES, { double: x => x * 2 });" });
  const r = ok(alper(fx.hub, "mockup", "build", "contracts")).json;
  const html = fs.readFileSync(r.page, "utf8");
  assert.ok(html.includes("<nav>Contratos</nav><b>Multitec</b>"), "a base piece takes its own pieces from the base");
  assert.equal(r.pieces, 2, "base pieces are not this mockup's files");
  const b = ok(alper(fx.hub, "mockup", "build", "shell")).json;
  assert.deepEqual(b.dependents, ["contracts"]);
  assert.equal(b.next[0], "alper mockup build contracts");
  assert.equal(ok(alper(fx.hub, "mockup", "list")).json.mockups.find(m => m.name === "contracts").base, "shell");

  ok(alperIn(fx.hub, ROUND("- none", "- income of 1000 at 50% for 2 months → 1000"), "mockup", "round", "contracts"));
  write(area, { "fixtures/C1.json": JSON.stringify({ call: "double", args: [500], expect: 1000 }) });
  assert.deepEqual(ok(alper(fx.hub, "mockup", "check", "contracts")).json.passed, ["C1"], "the area's rules hold the base's rules too");
});

test("check runs each fixture through RULES, and names a fail, a missing fixture, and a bad rules file", () => {
  const fx = makeProduct();
  const dir = fakeMockup(fx, "calc");
  assert.match(alper(fx.hub, "mockup", "check", "calc").json.errors[0], /no src\/rules\.js/);
  write(dir, { "src/rules.js": RULES });
  const r = ok(alperIn(fx.hub, ROUND("- Income = value × share × months", "- 1000 at 50% for 19.97 months → 9985\n- 3 assets → a third each\n- 2 at 0 → 0"), "mockup", "round", "calc")).json;
  assert.match(r.next[0], /Write fixtures\/C1\.json, fixtures\/C2\.json, fixtures\/C3\.json/);
  assert.equal(r.next[1], "alper mockup check calc");

  write(dir, {
    "fixtures/C1.json": JSON.stringify({ call: "income", args: [1000, 0.5, 19.97], expect: 9985 }),
    "fixtures/C2.json": JSON.stringify({ call: "split", args: [3], expect: [0.3333, 0.3333, 0.3333], tolerance: 0.0001 }),
  });
  let c = alper(fx.hub, "mockup", "check", "calc");
  assert.equal(c.code, 1);
  assert.deepEqual([c.json.passed, c.json.failed, c.json.missing], [["C1", "C2"], [], ["C3"]]);
  write(dir, { "fixtures/C3.json": JSON.stringify({ call: "income", args: [2, 0, 5], expect: 1 }) });
  c = alper(fx.hub, "mockup", "check", "calc").json;
  assert.deepEqual(c.failed, ["C3"]);
  assert.deepEqual([c.results[0].got, c.results[0].expect], [0, 1]);
  write(dir, { "fixtures/C3.json": JSON.stringify({ call: "nope", args: [], expect: 0 }) });
  assert.match(alper(fx.hub, "mockup", "check", "calc").json.results[0].error, /RULES has no function "nope"; it has: income, split/);

  ok(alperIn(fx.hub, ROUND("- none", "- none", "\n## Drops\n- C3: wrong example"), "mockup", "round", "calc"));
  assert.deepEqual(ok(alper(fx.hub, "mockup", "check", "calc")).json.passed, ["C1", "C2"], "a dropped check does not run");

  write(dir, { "src/rules.js": "const RULES = { a: () => document.title };" });
  write(dir, { "fixtures/C1.json": JSON.stringify({ call: "a", args: [], expect: "x" }) });
  assert.match(alper(fx.hub, "mockup", "check", "calc").json.results[0].error, /a threw: document is not defined/, "a rule reads no page");
  write(dir, { "src/rules.js": "const NOPE = 1;" });
  assert.match(alper(fx.hub, "mockup", "check", "calc").json.errors[0], /defines no RULES/);
  write(dir, { "src/rules.js": "const RULES = {" });
  assert.match(alper(fx.hub, "mockup", "check", "calc").json.errors[0], /does not run on its own/);
});

test("build puts the notes tool at the end of the page, once, and not in the sources", () => {
  const fx = makeProduct();
  const dir = fakeMockup(fx);
  fs.writeFileSync(path.join(dir, "template.html"), `<html><body><p>page</p>${TEMPLATE}</body></html>`);
  const r = ok(alper(fx.hub, "mockup", "build", "report")).json;
  assert.equal(r.notesKey, "alper-notes:report");
  const html = fs.readFileSync(r.page, "utf8");
  assert.equal(html.split("<script data-alper-notes>").length, 2, "one tool");
  assert.ok(html.indexOf("data-alper-notes") < html.lastIndexOf("</body>"), "before </body>");
  assert.match(html, /\(\{"mockup":"report","key":"alper-notes:report","round":0\}\);\n<\/script>/);
  assert.ok(!fs.readFileSync(path.join(dir, "template.html"), "utf8").includes("alper-notes"), "the sources stay as they are");
  ok(alper(fx.hub, "mockup", "build", "report"));
  assert.equal(fs.readFileSync(r.page, "utf8").split("<script data-alper-notes>").length, 2, "a new build does not add a second tool");

  const tool = fs.readFileSync(new URL("../templates/mockup-notes.js", import.meta.url), "utf8");
  assert.ok(!/<\/script/i.test(tool) && !tool.includes("<!--"), "the tool cannot close or break its script tag");
  new vm.Script(`${tool}({});`); // it parses

  fs.writeFileSync(path.join(dir, "template.html"), TEMPLATE);
  ok(alper(fx.hub, "mockup", "build", "report"));
  assert.match(fs.readFileSync(r.page, "utf8"), /<\/script>\n<script data-alper-notes>[\s\S]*<\/script>\n$/, "a page with no </body> gets the tool at its end");
});

test("notes turns the page's notes into reaction lines, and refuses notes that are not this mockup's", () => {
  const fx = makeProduct();
  fakeMockup(fx);
  const notes = {
    mockup: "report", key: "alper-notes:report", notes: [
      { id: "N1", round: 0, route: "#/item/7", note: "this total\nmust drop the fees", rect: { x: 10, y: 20, w: 100, h: 30 }, target: { selector: "#total", text: ["Total", "R$ 1.240", "x", "y"], about: "asset 7" } },
      { id: "N2", route: "#/", note: 'the "late" badge is wrong', target: { text: [] } },
    ],
  };
  const r = ok(alperIn(fx.hub, notes, "mockup", "notes", "report")).json;
  assert.equal(r.count, 2);
  assert.equal(r.reaction, `- N1 (#/item/7 · on asset 7 · over "Total", "R$ 1.240", "x"): this total must drop the fees\n- N2 (#/): the "late" badge is wrong`);
  assert.equal(r.notes[0].selector, "#total");
  assert.match(r.next.at(-1), /window\.alperNotes\.clear\(\)/);

  const none = ok(alperIn(fx.hub, { mockup: "report", notes: [] }, "mockup", "notes", "report")).json;
  assert.equal(none.count, 0);
  assert.match(none.next[0], /no notes/);

  const err = (input) => alperIn(fx.hub, input, "mockup", "notes", "report");
  assert.match(err({ ...notes, mockup: "other" }).json.errors[0], /from the mockup "other"/);
  assert.match(err("{oops").json.errors[0], /not JSON/);
  assert.match(err([]).json.errors[0], /"notes" list/);
  assert.match(err({ mockup: "report", notes: [{ id: "N1", note: "  " }] }).json.errors[0], /N1 has no text/);
  assert.equal(alperIn(fx.hub, notes, "mockup", "notes", "nope").code, 1, "no such mockup");
});
