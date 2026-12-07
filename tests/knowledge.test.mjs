import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFeature, parseEvidence, parseVerdict, readKnowledge, buildGraph, summarize, KnowledgeError } from "../scripts/lib/knowledge.mjs";
import { readState } from "../scripts/lib/state.mjs";
import { renderDashboard, extractState } from "../scripts/lib/dashboard.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXAMPLES = path.join(ROOT, "mockups", "knowledge");

const PT = `# language: pt
# repos: api@abc1234 web@def5678
# inferred: 2026-12-04
Funcionalidade: Frete
  Texto livre.

  @confirmed @confidence:high @id:por-cep
  Regra: Frete pelo CEP
    # evidence: api:src/quote.ts:18 a tabela
    # note: PO confirmou

    Cenário: CEP válido
      Dado um carrinho
      Quando o cliente informa o CEP
      Então o resumo mostra "R$ 10"
      E o botão fica ativo

  @suspect
  Regra: Frete grátis acima de R$300
    # suspect: usa o subtotal antes do cupom
    # evidence: api:src/totals.ts:47

    Esquema do Cenário: Limite
      # evidence: api:src/quote.ts:30
      Dado um subtotal de <valor>
      Então o frete é <frete>

      Exemplos:
        | valor | frete |
        | 350   | 0     |
`;

test("parser: Portuguese keywords, tags, status, evidence, outline examples", () => {
  const f = parseFeature(PT, "frete");
  assert.equal(f.name, "Frete");
  assert.equal(f.lang, "pt");
  assert.equal(f.description, "Texto livre.");
  assert.deepEqual(f.meta.repos, [{ repo: "api", sha: "abc1234" }, { repo: "web", sha: "def5678" }]);
  assert.equal(f.meta.inferred, "2026-12-04");
  assert.equal(f.rules.length, 2);
  const [a, b] = f.rules;
  assert.equal(a.id, "frete/por-cep");
  assert.equal(a.status, "confirmed");
  assert.equal(a.confidence, "high");
  assert.deepEqual(a.notes, ["PO confirmou"]);
  assert.equal(a.evidence[0].file, "api:src/quote.ts");
  assert.equal(a.evidence[0].line, 18);
  assert.deepEqual(a.scenarios[0].steps.map(s => s.kind), ["given", "when", "then", "and"]);
  assert.equal(b.id, "frete/frete-gratis-acima-de-r-300");
  assert.equal(b.status, "inferred", "the default status");
  assert.equal(b.flagged, true);
  assert.equal(b.scenarios[0].kind, "outline");
  assert.deepEqual(b.scenarios[0].examples[0].rows, [["valor", "frete"], ["350", "0"]]);
  assert.equal(b.scenarios[0].evidence[0].line, 30);
});

test("parser: English keywords, scenarios with no rule, doc strings and step tables", () => {
  const f = parseFeature(`Feature: Login
  Scenario: Good password
    Given a user
      | name | role |
      | ana  | po   |
    When she signs in with
      """
      secret
      """
    Then she sees the home page
`, "login");
  assert.equal(f.rules.length, 1);
  assert.equal(f.rules[0].implicit, true);
  const st = f.rules[0].scenarios[0].steps;
  assert.deepEqual(st[0].table, [["name", "role"], ["ana", "po"]]);
  assert.deepEqual(st[1].doc, ["secret"]);
});

test("parser: refuses a file with no feature, or text it does not know", () => {
  assert.throws(() => parseFeature("Scenario: x\n", "x"), KnowledgeError);
  assert.throws(() => parseFeature("Feature: a\n  Scenario: b\n    Given c\n    nonsense here\n", "x"), /unexpected/);
  assert.throws(() => parseFeature("Feature: a\nFeature: b\n", "x"), /one feature/);
});

test("evidence and verdict lines", () => {
  assert.deepEqual(parseEvidence("payments:src/pix/charge.ts:19-24 expiresIn"), { ref: "payments:src/pix/charge.ts:19-24", repo: "payments", path: "src/pix/charge.ts", line: 19, symbol: null, file: "payments:src/pix/charge.ts", code: "payments:src/pix/charge.ts", note: "expiresIn" });
  assert.equal(parseEvidence("api:src/a.ts").line, null);
  assert.deepEqual(parseVerdict("breaks checkout-frete/frete-gratis-sp | limita a SP"), { kind: "breaks", ref: "checkout-frete/frete-gratis-sp", reason: "limita a SP" });
  assert.deepEqual(parseVerdict("new | sem regra parecida"), { kind: "new", ref: null, reason: "sem regra parecida" });
});

test("a proposed rule reads \"# fit:\" and the old \"# verdict:\" key", () => {
  const src = k => `Feature: a
  @proposed
  Rule: b
    # ${k}: new | none like it
    Scenario: c
      Given d
`;
  for (const k of ["fit", "verdict"]) assert.equal(parseFeature(src(k), "a").rules[0].verdicts[0].kind, "new", k);
});

test("graph: two rules that use one file (no unit named) meet at one node; a verdict is an edge", () => {
  const { features, errors } = readKnowledge(EXAMPLES);
  assert.deepEqual(errors, []);
  const g = buildGraph(features);
  const totals = g.links.filter(l => l.target === "c:api:src/checkout/totals.ts").map(l => l.source);
  assert.ok(totals.length >= 3, "totals.ts is shared by shipping, coupons, and payment rules");
  assert.ok(g.links.some(l => l.kind === "breaks" && l.source === "r:cupons/cupom-frete-gratis-vip" && l.target === "r:checkout-frete/frete-gratis-sp"));
  assert.equal(new Set(g.nodes.map(n => n.id)).size, g.nodes.length, "no duplicate nodes");
  const s = summarize(features);
  assert.equal(s.rules, s.inferred + s.confirmed + s.wrong + s.proposed);
});

test("evidence: the code unit in brackets is the graph key; with no unit, the file is", () => {
  const a = parseEvidence("lago-api:app/services/x.rb:21 [Credits::X#call] checks the fees");
  assert.equal(a.symbol, "Credits::X#call");
  assert.equal(a.code, "lago-api:app/services/x.rb#Credits::X#call");
  assert.equal(a.note, "checks the fees");
  const f = parseFeature(`Feature: F
  Rule: A
    # evidence: api:src/a.ts:3 [calc]
    Scenario: a
      Given x
  Rule: B
    # evidence: api:src/a.ts:40 [calc] another line, same unit
    # evidence: api:src/a.ts:90 [other]
    Scenario: b
      Given y
`, "f");
  const g = buildGraph([f]);
  const calc = g.links.filter(l => l.target === "c:api:src/a.ts#calc");
  assert.equal(calc.length, 2, "two rules meet at one method");
  assert.ok(g.nodes.some(n => n.id === "c:api:src/a.ts#other" && n.kind === "code" && n.label === "other"));
  assert.ok(!g.nodes.some(n => n.id === "c:api:src/a.ts"), "no file node when the evidence names a unit");
});

function hubWith(files) {
  const hub = fs.mkdtempSync(path.join(os.tmpdir(), "alper-knowledge-hub-"));
  fs.writeFileSync(path.join(hub, "alper.yaml"), "product: shop\n");
  fs.mkdirSync(path.join(hub, "knowledge"));
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(hub, "knowledge", n), t);
  return hub;
}

test("state: the hub state carries the knowledge; a bad file is reported, not fatal", () => {
  const hub = hubWith({ "frete.feature": PT, "broken.feature": "not gherkin\n" });
  const k = readState(hub, { git: false }).knowledge;
  assert.equal(k.summary.rules, 2);
  assert.equal(k.features[0].id, "frete");
  assert.equal(k.errors.length, 1);
  assert.match(k.errors[0], /broken/);
  assert.ok(k.graph.nodes.length > 0);
});

test("state: a hub with no knowledge folder has empty knowledge", () => {
  const hub = fs.mkdtempSync(path.join(os.tmpdir(), "alper-knowledge-none-"));
  fs.writeFileSync(path.join(hub, "alper.yaml"), "product: shop\n");
  const k = readState(hub, { git: false }).knowledge;
  assert.deepEqual([k.features, k.errors, k.summary.rules], [[], [], 0]);
});

test("dashboard: one page holds both views; the knowledge rides in the same state", () => {
  const hub = hubWith({ "frete.feature": PT.replace("Frete pelo CEP", "Frete pelo CEP </script><b>x</b>") });
  const r = renderDashboard(hub);
  const html = fs.readFileSync(r.file, "utf8");
  assert.ok(!html.includes("__ALPER_"), "every placeholder is filled, the version in both views too");
  assert.ok(['mode-hub', 'mode-ws', 'mode-kn'].every(id => html.includes(`id="${id}"`)), "the switch");
  assert.ok(!html.includes("CEP </script><b>"), "rule text cannot close the script");
  const st = extractState(html);
  assert.equal(st.knowledge.features[0].rules[0].name, "Frete pelo CEP </script><b>x</b>");
  const js = fs.readFileSync(path.join(path.dirname(r.file), "state.js"), "utf8");
  assert.ok(js.includes('"knowledge":{'), "the refresh brings new knowledge with no reload");
});

import { checkKnowledge, setRule, unitName } from "../scripts/lib/knowledge.mjs";

function repoWith(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-knowledge-repo-"));
  for (const [n, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); fs.writeFileSync(path.join(dir, n), t); }
  return dir;
}
const QUOTE = Array.from({ length: 30 }, (_, i) => i === 17 ? "  def quote" : i === 2 ? "class Quote" : "  # line").join("\n");

test("check: evidence must point at a real file, line, and code unit", () => {
  const api = repoWith({ "src/quote.rb": QUOTE });
  const hub = hubWith({ "frete.feature": `# repos: api@abc1234
Feature: Frete
  @id:ok
  Rule: Good
    # evidence: api:src/quote.rb:18 [Quote#quote]
    Scenario: a
      Given x
  Rule: Bad
    # evidence: api:src/quote.rb:99 [Quote#quote]
    # evidence: api:src/missing.rb:1 [Quote#quote]
    # evidence: api:src/quote.rb:5 [Quote#ghost]
    # evidence: web:src/a.ts:1
    Scenario: b
      Given y
  @suspect
  Rule: Flag with no reason
    # evidence: api:src/quote.rb:18
    Scenario: c
      Given z
  @proposed
  Rule: Proposal with no verdict
    Scenario: d
      Given w
` });
  const r = checkKnowledge(path.join(hub, "knowledge"), { repoDirs: { api }, head: () => "def5678aaaa" });
  const has = re => assert.ok(r.errors.some(e => re.test(e)), `an error matches ${re}: ${r.errors.join(" | ")}`);
  has(/frete\/bad: api:src\/quote\.rb:99: the file has 30 lines/);
  has(/frete\/bad: api:src\/missing\.rb:1: the file is not there/);
  has(/"ghost" \(from \[Quote#ghost\]\) is not in the file/);
  has(/no local path for repo "web"/);
  has(/@suspect with no "# suspect:"/);
  has(/@proposed with no "# fit:"/);
  assert.ok(!r.errors.some(e => e.startsWith("frete/ok")), "the good rule passes");
  assert.ok(r.warnings.some(w => /api moved from abc1234 to def5678/.test(w)), "a repo that moved on is a warning");
  assert.ok(r.warnings.some(w => /no \[code unit\]/.test(w)));
  assert.equal(unitName("Credits::X#call?"), "call?");
  assert.equal(unitName("Invoice::STATUSES"), "STATUSES");
});

test("set: changes a rule's status, flag, and notes in place, and pins its id", () => {
  const hub = hubWith({ "frete.feature": PT });
  const dir = path.join(hub, "knowledge");
  const r = setRule(dir, "frete/frete-gratis-acima-de-r-300", { status: "wrong", suspect: false, note: "PO: the limit must use the total after the coupon" });
  assert.deepEqual([r.status, r.suspect, r.notes], ["wrong", false, 1]);
  const text = fs.readFileSync(path.join(dir, "frete.feature"), "utf8");
  assert.match(text, /  @wrong @id:frete-gratis-acima-de-r-300\n  Regra: Frete grátis acima de R\$300\n    # suspect: [^\n]+\n    # evidence: [^\n]+\n    # note: PO: the limit/, "the note goes after the rule's own comments");
  assert.equal(parseFeature(text, "frete").rules[1].suspect.length, 1, "the reason stays as history when the flag comes off");
  const f = parseFeature(text, "frete");
  assert.equal(f.rules[0].status, "confirmed", "the other rule is untouched");
  assert.equal(f.rules[1].scenarios[0].examples[0].rows.length, 2, "the scenarios are untouched");
  const again = setRule(dir, "frete/frete-gratis-acima-de-r-300", { status: "confirmed" });
  assert.equal(again.status, "confirmed");
  assert.throws(() => setRule(dir, "frete/nope", { status: "confirmed" }), /no rule frete\/nope/);
  assert.throws(() => setRule(dir, "frete/por-cep", { status: "maybe" }), /status must be/);
});

import { readFlows, knowledgeState } from "../scripts/lib/knowledge.mjs";

const FLOWS = `flows:
  - id: frete
    name: Frete
    risk: high
    why: decides money
    entries:
      - "api:src/quote.rb:18 [Quote#quote] the quote"
  - id: login
    name: Login
    risk: medium
    why: access
    entries:
      - "api:src/quote.rb:18 [Quote#quote] shares the unit"
      - "api:src/auth.rb:3 [Auth#login]"
`;

test("catalog: a flow not discovered is a grey node that meets rules at shared code", () => {
  const hub = hubWith({ "frete.feature": PT.replace("api:src/quote.ts:18 a tabela", "api:src/quote.rb:18 [Quote#quote] a tabela"), "flows.yaml": FLOWS });
  const k = knowledgeState(path.join(hub, "knowledge"));
  assert.deepEqual(k.errors, []);
  assert.deepEqual([k.summary.flows, k.summary.discovered], [2, 1]);
  assert.ok(!k.graph.nodes.some(n => n.id === "w:frete"), "a discovered flow is its feature, not a grey node");
  const login = k.graph.nodes.find(n => n.id === "w:login");
  assert.deepEqual([login.kind, login.risk], ["flow", "medium"]);
  const touches = k.graph.links.filter(l => l.source === "w:login").map(l => l.target).sort();
  assert.deepEqual(touches, ["c:api:src/auth.rb#Auth#login", "c:api:src/quote.rb#Quote#quote"]);
  assert.ok(k.graph.links.some(l => l.source === "r:frete/por-cep" && l.target === "c:api:src/quote.rb#Quote#quote"), "the grey flow and the rule meet at one code node");
  assert.equal(k.features[0].flow.risk, "high", "a discovered feature knows its flow");
});

test("catalog: bad entries in flows.yaml are errors, and the rest still reads", () => {
  const hub = hubWith({ "flows.yaml": `flows:
  - id: Bad Id
    name: X
    risk: urgent
    entries: []
  - id: ok
    name: Ok
    risk: low
    entries: ["api:src/a.rb:1"]
` });
  const r = readFlows(path.join(hub, "knowledge"));
  assert.ok(r.errors.some(e => /id must be/.test(e)));
  assert.ok(r.errors.some(e => /risk must be/.test(e)));
  assert.ok(r.errors.some(e => /no entries/.test(e)));
  assert.equal(r.flows.length, 2);
  assert.deepEqual(readFlows(path.join(hubWith({}), "knowledge")), { exists: false, flows: [], errors: [] }, "no catalog is not an error");
});

test("stale: a feature whose repo moved on since it was inferred", () => {
  const hub = hubWith({ "frete.feature": PT });
  const same = knowledgeState(path.join(hub, "knowledge"), { head: () => "abc1234ffff" });
  assert.deepEqual(same.features[0].stale.filter(s => s.repo === "api"), []);
  const moved = knowledgeState(path.join(hub, "knowledge"), { head: r => (r === "api" ? "9999999aaaa" : null) });
  assert.deepEqual(moved.features[0].stale, [{ repo: "api", was: "abc1234", now: "9999999" }]);
  assert.equal(moved.summary.stale, 1);
});

test("check: the catalog's entries are checked too, and a feature missing from it is a warning", () => {
  const api = repoWith({ "src/quote.rb": QUOTE });
  const hub = hubWith({ "frete.feature": `# repos: api@abc1234\nFeature: Frete\n  Rule: R\n    # evidence: api:src/quote.rb:18 [Quote#quote]\n    Scenario: a\n      Given x\n`,
    "flows.yaml": `flows:\n  - id: other\n    name: Other\n    risk: low\n    why: x\n    entries:\n      - "api:src/quote.rb:5 [Quote#ghost]"\n` });
  const r = checkKnowledge(path.join(hub, "knowledge"), { repoDirs: { api } });
  assert.ok(r.errors.some(e => /flow other: .*"ghost"/.test(e)), r.errors.join(" | "));
  assert.ok(r.warnings.some(w => /frete: not in flows\.yaml/.test(w)));
});

test("language: an unknown Gherkin language is an error, not a silent English parse", () => {
  assert.throws(() => parseFeature("# language: de\nFunktionalität: x\n", "x"), /language "de" is not supported/);
});

test("unit names: the check reads the last name in any language's notation", () => {
  const cases = { "Credits::X#call?": "call?", "billing.Invoice.total": "total", "(*Invoice).Total": "Total", "Billing.total/2": "total", "totalFor": "totalFor", "App\Svc->run()": "run", "Invoice::STATUSES": "STATUSES" };
  for (const [sym, name] of Object.entries(cases)) assert.equal(unitName(sym), name, sym);
});

test("dev: a finding for the developer is its own line, apart from the expert's notes", () => {
  const f = parseFeature(`# language: pt
# repos: api@abc1234
Funcionalidade: F
  @inferred @id:r1
  Regra: R
    # evidence: api:src/a.ts:1 [A.run]
    # note: Qual preço vale?
    # dev: o servidor lê o técnico do corpo, não do login | outro usuário fecha o chamado

    Cenário: c
      # dev: a tela esconde o botão em Encerrado
      Dado x
`, "f");
  const r = f.rules[0];
  assert.deepEqual(r.notes, ["Qual preço vale?"]);
  assert.deepEqual(r.dev, ["o servidor lê o técnico do corpo, não do login | outro usuário fecha o chamado"]);
  assert.deepEqual(r.scenarios[0].dev, ["a tela esconde o botão em Encerrado"]);
  assert.equal(summarize([f]).dev, 2);
});

test("catalog: a flow's leads are read, counted, and checked like evidence", () => {
  const api = repoWith({ "src/quote.rb": QUOTE });
  const hub = hubWith({ "flows.yaml": `flows:\n  - id: other\n    name: Other\n    risk: low\n    entries:\n      - "api:src/quote.rb:18 [Quote#quote]"\n    leads:\n      - "api:src/quote.rb:18 [Quote#quote] the end date drops the last day"\n      - "api:src/quote.rb:5 [Quote#ghost] a guessed unit"\n` });
  const k = knowledgeState(path.join(hub, "knowledge"));
  assert.deepEqual(k.errors, []);
  assert.equal(k.flows[0].leads[0].note, "the end date drops the last day");
  assert.equal(k.summary.leads, 2);
  const r = checkKnowledge(path.join(hub, "knowledge"), { repoDirs: { api } });
  assert.ok(r.errors.some(e => /flow other lead: .*"ghost"/.test(e)), r.errors.join(" | "));
  const bad = readFlows(path.join(hubWith({ "flows.yaml": `flows:\n  - id: x\n    name: X\n    risk: low\n    entries: ["api:a.rb:1"]\n    leads: nope\n` }), "knowledge"));
  assert.ok(bad.errors.some(e => /leads must be a list/.test(e)));
});
