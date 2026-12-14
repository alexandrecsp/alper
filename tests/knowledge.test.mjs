// The knowledge: the ontology in knowledge/<context>.yaml. Parse, graph, state, check, set.
// No model: the CLI reads, checks, and records.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseContext, parseEvidence, parseFit, readKnowledge, buildGraph, summarize, elementsOf, checkKnowledge, setElement, proposeConcept, glossaryMarkdown, unitName, readCatalog, knowledgeState, KnowledgeError } from "../scripts/lib/knowledge.mjs";
import { alper, alperIn } from "./fixture.mjs";
import { readState } from "../scripts/lib/state.mjs";
import { buildPage, extractState } from "../scripts/lib/dashboard.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXAMPLES = path.join(ROOT, "mockups", "knowledge");

const FRETE = `name: Frete
language: pt
repos: [api@abc1234, web@def5678]
inferred: 2026-12-04
description: |
  Texto livre.
concepts:
  - id: carrinho
    name: Carrinho
    kind: entity
    synonyms: [cart]
    avoid: [pedido]
    definition: Os itens ainda não pagos.
    status: confirmed
    confidence: high
    lives:
      - api:src/quote.ts:3 [Cart]
    attributes:
      - id: subtotal
        name: Subtotal
        meaning: Soma dos itens, em BRL.
        evidence:
          - api:src/quote.ts:10 [Cart.subtotal]
    relations:
      - id: usa-cupom
        name: usa
        to: promocoes/cupom
        cardinality: 0..1
        evidence:
          - api:src/quote.ts:12 [Cart.coupon]
      - id: tem-itens
        name: tem
        to: item
        cardinality: 1..n
        evidence:
          - api:src/quote.ts:14 [Cart.items]
    states:
      - id: aberto
        name: Aberto
      - id: pago
        name: Pago
    transitions:
      - id: pagar
        from: aberto
        to: pago
        trigger: O cliente paga.
        evidence:
          - api:src/quote.ts:20 [Cart.pay]
  - id: item
    name: Item
    kind: entity
    definition: Um produto no carrinho.
    lives:
      - api:src/quote.ts:30 [Item]
rules:
  - id: por-cep
    about: carrinho
    statement: O frete vem da tabela, pelo CEP.
    status: confirmed
    confidence: medium
    evidence:
      - api:src/quote.ts:18 [Cart.quote] a tabela
    notes:
      - PO confirmou
    examples:
      - case: CEP válido
        given:
          CEP: 01310-100
        then:
          frete: R$10,00
  - id: gratis-sp
    about: carrinho.subtotal
    statement: Frete grátis acima de R$300.
    suspect: true
    evidence:
      - api:src/totals.ts:47 [totals]
    suspects:
      - usa o subtotal antes do cupom
    dev:
      - o servidor lê o CEP do corpo | outro endereço
    examples:
      - case: Limite
        given:
          subtotal: R$350
        then:
          frete: R$0,00
          total: R$350,00
`;

function hubWith(files) {
  const hub = fs.mkdtempSync(path.join(os.tmpdir(), "alper-knowledge-hub-"));
  fs.writeFileSync(path.join(hub, "alper.yaml"), "product: shop\n");
  fs.mkdirSync(path.join(hub, "knowledge"));
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(hub, "knowledge", n), t);
  return hub;
}
function repoWith(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-knowledge-repo-"));
  for (const [n, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); fs.writeFileSync(path.join(dir, n), t); }
  return dir;
}
const linesWith = (n, at) => Array.from({ length: n }, (_, i) => at[i + 1] || "  # line").join("\n") + "\n";
const QUOTE = linesWith(40, { 3: "class Cart", 10: "  def subtotal", 12: "  def coupon", 14: "  def items", 18: "  def quote", 20: "  def pay", 30: "class Item" });

test("parser: concepts, parts, rules, ids, the default status, and examples as block maps", () => {
  const c = parseContext(FRETE, "frete");
  assert.deepEqual(c.problems, []);
  assert.deepEqual([c.name, c.lang, c.description], ["Frete", "pt", "Texto livre."]);
  assert.deepEqual(c.meta.repos, [{ repo: "api", sha: "abc1234" }, { repo: "web", sha: "def5678" }]);
  const [cart, item] = c.concepts;
  assert.deepEqual([cart.id, cart.status, cart.confidence, cart.synonyms, cart.avoid], ["frete/carrinho", "confirmed", "high", ["cart"], ["pedido"]]);
  assert.equal(cart.lives[0].code, "api:src/quote.ts#Cart");
  assert.deepEqual(cart.attributes.map(a => [a.id, a.status, a.concept]), [["frete/carrinho.subtotal", "inferred", "frete/carrinho"]], "the default status is inferred");
  assert.deepEqual(cart.relations.map(r => [r.to, r.cardinality]), [["promocoes/cupom", "0..1"], ["frete/item", "1..n"]], "a relation names a concept here or in another context");
  assert.deepEqual(cart.transitions.map(t => [t.id, t.from, t.to]), [["frete/carrinho.pagar", "aberto", "pago"]]);
  assert.equal(item.id, "frete/item");
  const [a, b] = c.rules;
  assert.deepEqual([a.id, a.about, a.status, a.suspect, a.notes], ["frete/por-cep", "frete/carrinho", "confirmed", false, ["PO confirmou"]]);
  assert.deepEqual(b.examples[0], { case: "Limite", given: { subtotal: "R$350" }, then: { frete: "R$0,00", total: "R$350,00" } }, "a decimal comma stays in a block map");
  assert.deepEqual([b.about, b.suspect, b.suspects, b.dev], ["frete/carrinho.subtotal", true, ["usa o subtotal antes do cupom"], ["o servidor lê o CEP do corpo | outro endereço"]]);
  assert.equal(elementsOf(c).length, 10, "2 concepts, 1 attribute, 2 relations, 2 states, 1 transition, 2 rules");
});

test("parser: each problem is reported, and one bad element does not hide the others", () => {
  const bad = `name: X
repos: [api]
colour: blue
concepts:
  - id: Bad Id
    definition: x
    lives: [api:a.rb:1]
  - id: ok
    definition: ok
    status: maybe
    confidence: sure
    lives:
      - api:a.rb:1
    relations:
      - id: r
        to: nobody
        cardinality: many
        evidence: [api:a.rb:2]
    states:
      - id: a
    transitions:
      - id: t
        from: a
        to: z
        evidence: [api:a.rb:3]
  - id: none
    definition: no code
rules:
  - id: r1
    about: ghost
    statement: s
    suspect: yes
    evidence: [api:a.rb:4]
    examples:
      - case: c
        given: 3
        then:
          x: 1
  - id: r2
    statement: s
    status: proposed
    suspect: true
    notes:
      - PO: unquoted
  - id: ok
    about: ok
    statement: same id as the concept
    evidence: [api:a.rb:5]
    examples:
      - case: c
        given:
          a: 1
        then:
          b: 2
`;
  const c = parseContext(bad, "x");
  const has = re => assert.ok(c.problems.some(p => re.test(p)), `a problem matches ${re}:\n${c.problems.join("\n")}`);
  has(/^x: unknown field "colour"/);
  has(/repos "api" has no commit/);
  has(/concept Bad Id: id must be/);
  has(/x\/ok: status "maybe" is not one of/);
  has(/x\/ok: confidence "sure"/);
  has(/x\/ok\.r: to "nobody" is not a concept of x/);
  has(/x\/ok\.r: cardinality "many"/);
  has(/x\/ok\.t: to "z" is not a state of x\/ok/);
  has(/x\/none: no lives/);
  has(/x\/r1: about "ghost" is not a concept/);
  has(/x\/r1: suspect is true or false/);
  has(/x\/r1: example #1: given must be a block map/);
  has(/x\/r2: no about/);
  has(/x\/r2: suspect with no suspects line/);
  has(/x\/r2: proposed with no fits line/);
  has(/x\/r2: each notes line is text; quote a line that holds ": "/);
  has(/x\/r2: no example with concrete values/);
  has(/x\/ok: two elements have this id/);
  assert.throws(() => parseContext("a: [\n", "y"), KnowledgeError, "YAML that does not parse throws");
  assert.match(parseContext("context: other\nname: Z\n", "z").problems[0], /context "other" is not the file's name/);
});

test("evidence and fit lines", () => {
  assert.deepEqual(parseEvidence("payments:src/pix/charge.ts:19-24 expiresIn"), { ref: "payments:src/pix/charge.ts:19-24", repo: "payments", path: "src/pix/charge.ts", line: 19, symbol: null, file: "payments:src/pix/charge.ts", code: "payments:src/pix/charge.ts", note: "expiresIn" });
  const a = parseEvidence("lago-api:app/services/x.rb:21 [Credits::X#call] checks the fees");
  assert.deepEqual([a.symbol, a.code, a.note], ["Credits::X#call", "lago-api:app/services/x.rb#Credits::X#call", "checks the fees"]);
  assert.deepEqual(parseFit("breaks checkout/frete-gratis-sp | limita a SP"), { kind: "breaks", ref: "checkout/frete-gratis-sp", reason: "limita a SP" });
  assert.deepEqual(parseFit("new | sem regra parecida"), { kind: "new", ref: null, reason: "sem regra parecida" });
});

test("examples: the mockups read clean; relations cross contexts; a fit is an edge; rules meet at a unit", () => {
  const { contexts, errors } = readKnowledge(EXAMPLES);
  assert.deepEqual(errors, []);
  assert.deepEqual(contexts.map(c => c.id), ["checkout", "pagamento", "promocoes"]);
  const g = buildGraph(contexts);
  const has = (s, t, kind) => assert.ok(g.links.some(l => l.source === s && l.target === t && l.kind === kind), `${s} -${kind}-> ${t}`);
  has("k:checkout/carrinho", "k:promocoes/cupom", "relation");
  has("k:pagamento/pedido", "k:checkout/carrinho", "relation");
  has("r:promocoes/cupom-frete-gratis-vip", "r:checkout/frete-gratis-sp", "breaks");
  has("k:pagamento/pedido", "r:pagamento/pix-expira", "about");
  const totals = g.links.filter(l => l.target === "c:api:src/checkout/totals.ts#computeTotals").map(l => l.source);
  assert.ok(totals.includes("r:checkout/frete-gratis-sp") && totals.includes("r:promocoes/cupom-sobre-subtotal"), "two contexts' rules meet at one unit");
  const keys = g.links.map(l => `${l.source} ${l.target} ${l.kind}`);
  assert.equal(new Set(keys).size, keys.length, "no duplicate links");
  assert.equal(new Set(g.nodes.map(n => n.id)).size, g.nodes.length, "no duplicate nodes");
  const s = summarize(contexts);
  assert.equal(s.rules, Object.values(s.rulesBy).reduce((a, b) => a + b, 0));
  assert.equal(s.relations, Object.values(s.relationsBy).reduce((a, b) => a + b, 0));
});

test("state: the hub state carries the knowledge; a bad file is reported, not fatal; the catalog is not a context", () => {
  const hub = hubWith({ "frete.yaml": FRETE, "broken.yaml": "a: [\n", "contexts.yaml": "contexts: []\n" });
  const k = readState(hub, { git: false }).knowledge;
  assert.equal(k.summary.rules, 2);
  assert.deepEqual(k.contexts.map(c => c.id), ["frete"]);
  assert.equal(k.errors.length, 1);
  assert.match(k.errors[0], /broken/);
  assert.ok(k.graph.nodes.length > 0);
});

test("state: a hub with no knowledge folder has empty knowledge", () => {
  const hub = fs.mkdtempSync(path.join(os.tmpdir(), "alper-knowledge-none-"));
  fs.writeFileSync(path.join(hub, "alper.yaml"), "product: shop\n");
  const k = readState(hub, { git: false }).knowledge;
  assert.deepEqual([k.contexts, k.errors, k.summary.rules], [[], [], 0]);
});

test("dashboard: one page holds the views; the knowledge rides in the same state", () => {
  const hub = hubWith({ "frete.yaml": FRETE.replace("O frete vem da tabela, pelo CEP.", '"O frete </script><b>x</b>"') });
  const r = buildPage(readState(hub));
  assert.ok(!r.html.includes("__ALPER_"), "every placeholder is filled");
  assert.ok(["mode-hub", "mode-ws", "mode-kn"].every(id => r.html.includes(`id="${id}"`)), "the switch");
  assert.ok(!r.html.includes("frete </script><b>"), "rule text cannot close the script");
  assert.equal(extractState(r.html).knowledge.contexts[0].rules[0].statement, "O frete </script><b>x</b>");
  assert.ok(r.js.includes('"knowledge":{'), "the refresh brings new knowledge with no reload");
});

test("check: evidence must point at a real file, line, and code unit; peers and repos are warnings", () => {
  const api = repoWith({ "src/quote.ts": QUOTE, "src/totals.ts": linesWith(50, { 47: "function totals" }) });
  const hub = hubWith({ "frete.yaml": FRETE
    .replace("api:src/quote.ts:30 [Item]", "api:src/quote.ts:99 [Item]")
    .replace("api:src/quote.ts:20 [Cart.pay]", "api:src/quote.ts:20 [Cart.ghost]")
    .replace("api:src/totals.ts:47 [totals]", "api:src/totals.ts:47")
    .replace("      - api:src/quote.ts:10 [Cart.subtotal]", "      - web:src/a.ts:1 [A]") });
  const r = checkKnowledge(path.join(hub, "knowledge"), { repoDirs: { api }, head: () => "9999999aaaa" });
  const has = (list, re) => assert.ok(r[list].some(e => re.test(e)), `${list} has ${re}:\n${r[list].join("\n")}`);
  has("errors", /^frete\/item: api:src\/quote\.ts:99: the file has 41 lines/);
  has("errors", /^frete\/carrinho\.pagar: .*"ghost" \(from \[Cart\.ghost\]\) is not in the file/);
  has("errors", /no local path for repo "web"/);
  has("warnings", /api moved from abc1234 to 9999999/);
  has("warnings", /frete\/gratis-sp: api:src\/totals\.ts:47: no \[code unit\]/);
  has("warnings", /^frete\/carrinho\.usa-cupom: to promocoes\/cupom: no such concept in the hub yet/);
  assert.ok(!r.errors.some(e => e.startsWith("frete/por-cep")), "the good rule passes");
  assert.deepEqual([r.contexts, r.rules], [1, 2]);

  const fit = hubWith({ "a.yaml": `name: A\nrepos: [api@1]\nrules:\n  - id: p\n    about: k\n    statement: s\n    status: proposed\n    fits:\n      - breaks a/nope | x\n    examples:\n      - case: c\n        given:\n          a: 1\n        then:\n          b: 2\nconcepts:\n  - id: k\n    definition: d\n    status: proposed\n` });
  assert.ok(checkKnowledge(path.join(fit, "knowledge"), { repoDirs: { api } }).errors.some(e => /a\/p: fit names "a\/nope", which is not a rule id/.test(e)));
  assert.match(checkKnowledge(path.join(fit, "knowledge"), { repoDirs: { api }, only: "zzz" }).errors[0], /no knowledge\/zzz\.yaml/);
});

test("set: changes a rule's status, flag, and notes in place, and leaves every other line", () => {
  const hub = hubWith({ "frete.yaml": FRETE });
  const dir = path.join(hub, "knowledge"), file = path.join(dir, "frete.yaml");
  const r = setElement(dir, "frete/gratis-sp", { status: "wrong", suspect: false, note: "PO: the limit must use the total after the coupon" });
  assert.deepEqual([r.kind, r.status, r.suspect, r.notes], ["rule", "wrong", false, 1]);
  const after = fs.readFileSync(file, "utf8");
  assert.equal(after.split("\n").length, FRETE.split("\n").length + 3, "one status line and two notes lines are new; the suspect line changes in place");
  assert.ok(after.includes("  - id: gratis-sp\n    status: wrong\n    about: carrinho.subtotal\n    statement: Frete grátis acima de R$300.\n    suspect: false\n"), after);
  assert.ok(after.endsWith('          total: R$350,00\n    notes:\n      - "PO: the limit must use the total after the coupon"\n'), "the note goes at the end of the rule, quoted because it holds \": \"");
  const c = parseContext(after, "frete");
  assert.deepEqual(c.problems, []);
  assert.deepEqual(c.rules[1].suspects, ["usa o subtotal antes do cupom"], "the reason stays as history when the flag comes off");
  assert.equal(c.rules[0].status, "confirmed", "the other rule is untouched");
  assert.equal(setElement(dir, "frete/por-cep", { note: "second" }).notes, 2, "a note appends to the list");
  assert.equal(setElement(dir, "frete/carrinho.usa-cupom", { status: "confirmed" }).status, "confirmed", "a relation of a concept");
  assert.equal(setElement(dir, "frete/item", { status: "wrong", note: "não existe" }).status, "wrong", "the last concept, with no status line yet");
  assert.deepEqual(parseContext(fs.readFileSync(file, "utf8"), "frete").problems, []);
  assert.throws(() => setElement(dir, "frete/nope", { status: "confirmed" }), /no element frete\/nope/);
  assert.throws(() => setElement(dir, "frete/por-cep", { status: "maybe" }), /status must be/);
  assert.throws(() => setElement(dir, "frete/carrinho", { suspect: true }), /only a rule has the suspect flag/);
  assert.throws(() => setElement(dir, "Frete", { status: "wrong" }), /is not <context>\/<element>/);
});

test("set: a notes list written on one line becomes a block list with the new note", () => {
  const hub = hubWith({ "frete.yaml": FRETE.replace("    notes:\n      - PO confirmou\n", "    notes: [PO confirmou]\n") });
  const dir = path.join(hub, "knowledge");
  assert.equal(setElement(dir, "frete/por-cep", { note: "again" }).notes, 2);
  assert.deepEqual(parseContext(fs.readFileSync(path.join(dir, "frete.yaml"), "utf8"), "frete").rules[0].notes, ["PO confirmou", "again"]);
});

const CATALOG = `contexts:
  - id: frete
    name: Frete
    kind: value
    risk: high
    why: decides money
    entries:
      - "api:src/quote.ts:18 [Cart.quote] the quote"
  - id: login
    name: Login
    kind: entity
    risk: medium
    why: access
    concepts: [Usuário, Sessão]
    entries:
      - "api:src/quote.ts:18 [Cart.quote] shares the unit"
      - "api:src/auth.rb:3 [Auth#login]"
`;

test("catalog: a context not discovered is a grey node that meets elements at shared code", () => {
  const hub = hubWith({ "frete.yaml": FRETE, "contexts.yaml": CATALOG });
  const k = knowledgeState(path.join(hub, "knowledge"));
  assert.deepEqual(k.errors, []);
  assert.deepEqual([k.summary.catalog, k.summary.discovered], [2, 1]);
  assert.ok(!k.graph.nodes.some(n => n.id === "w:frete"), "a discovered context is its file, not a grey node");
  const login = k.graph.nodes.find(n => n.id === "w:login");
  assert.deepEqual([login.kind, login.risk], ["catalog", "medium"]);
  assert.deepEqual(k.graph.links.filter(l => l.source === "w:login").map(l => l.target).sort(), ["c:api:src/auth.rb#Auth#login", "c:api:src/quote.ts#Cart.quote"]);
  assert.ok(k.graph.links.some(l => l.source === "r:frete/por-cep" && l.target === "c:api:src/quote.ts#Cart.quote"), "the grey context and the rule meet at one code node");
  assert.equal(k.contexts[0].entry.risk, "high", "a discovered context knows its catalog entry");
  assert.deepEqual(k.catalog[1].concepts, ["Usuário", "Sessão"]);
});

test("catalog: bad entries are errors, and the rest still reads", () => {
  const r = readCatalog(path.join(hubWith({ "contexts.yaml": `contexts:
  - id: Bad Id
    name: X
    risk: urgent
    entries: []
  - id: ok
    name: Ok
    kind: entity
    risk: low
    entries: ["api:src/a.rb:1"]
    leads: nope
` }), "knowledge"));
  for (const re of [/id must be/, /risk must be/, /no entries/, /leads must be a list/]) assert.ok(r.errors.some(e => re.test(e)), String(re));
  assert.equal(r.contexts.length, 2);
  assert.deepEqual(readCatalog(path.join(hubWith({}), "knowledge")), { exists: false, contexts: [], errors: [] }, "no catalog is not an error");
});

test("stale: a context whose repo moved on since it was inferred", () => {
  const hub = hubWith({ "frete.yaml": FRETE });
  assert.deepEqual(knowledgeState(path.join(hub, "knowledge"), { head: () => "abc1234ffff" }).contexts[0].stale.filter(s => s.repo === "api"), []);
  const moved = knowledgeState(path.join(hub, "knowledge"), { head: r => (r === "api" ? "9999999aaaa" : null) });
  assert.deepEqual(moved.contexts[0].stale, [{ repo: "api", was: "abc1234", now: "9999999" }]);
  assert.equal(moved.summary.stale, 1);
});

test("check: the catalog's entries and leads are checked too, and a context missing from it is a warning", () => {
  const api = repoWith({ "src/quote.ts": QUOTE });
  const hub = hubWith({ "frete.yaml": FRETE, "contexts.yaml": `contexts:\n  - id: other\n    name: Other\n    risk: low\n    why: x\n    entries:\n      - "api:src/quote.ts:5 [Cart#ghost]"\n    leads:\n      - "api:src/quote.ts:18 [Cart.quote] the end date drops the last day"\n      - "api:src/quote.ts:5 [Cart#nope] a guessed unit"\n` });
  const k = knowledgeState(path.join(hub, "knowledge"));
  assert.equal(k.catalog[0].leads[0].note, "the end date drops the last day");
  assert.equal(k.summary.leads, 2);
  const r = checkKnowledge(path.join(hub, "knowledge"), { repoDirs: { api } });
  assert.ok(r.errors.some(e => /^context other: .*"ghost"/.test(e)), r.errors.join(" | "));
  assert.ok(r.errors.some(e => /^context other lead: .*"nope"/.test(e)), r.errors.join(" | "));
  assert.ok(r.warnings.some(w => /^frete: not in contexts\.yaml/.test(w)));
});

test("unit names: the check reads the last name in any language's notation", () => {
  const cases = { "Credits::X#call?": "call?", "billing.Invoice.total": "total", "(*Invoice).Total": "Total", "Billing.total/2": "total", "totalFor": "totalFor", "App\\Svc->run()": "run", "Invoice::STATUSES": "STATUSES" };
  for (const [sym, name] of Object.entries(cases)) assert.equal(unitName(sym), name, sym);
});

test("dev: a finding for the developer is counted apart from the expert's notes", () => {
  const c = parseContext(FRETE, "frete");
  assert.deepEqual(c.rules[0].notes, ["PO confirmou"]);
  assert.deepEqual(c.rules[1].dev, ["o servidor lê o CEP do corpo | outro endereço"]);
  const s = summarize([c]);
  assert.deepEqual([s.dev, s.suspects, s.examples], [1, 1, 2]);
});

test("propose: a term becomes a proposed concept; a new context gets its file; a code concept is refused", () => {
  const hub = hubWith({ "frete.yaml": FRETE });
  const dir = path.join(hub, "knowledge"), file = path.join(dir, "frete.yaml");
  const before = fs.readFileSync(file, "utf8");
  const r = proposeConcept(dir, "frete/lista", "name: Lista de desejos\nkind: entity\ndefinition: \"Itens: para depois.\"\nsynonyms: [wishlist]\navoid:\n  - favoritos\ndistinct:\n  - Carrinho\n");
  assert.deepEqual([r.element, r.status, r.replaced, r.created], ["frete/lista", "proposed", false, false]);
  const after = fs.readFileSync(file, "utf8");
  assert.ok(after.startsWith(before.slice(0, before.indexOf("rules:"))), "the lines before stay as they are");
  const c = parseContext(after, "frete");
  assert.deepEqual(c.problems, parseContext(before, "frete").problems);
  const k = c.concepts.find(x => x.id === "frete/lista");
  assert.deepEqual([k.name, k.type, k.definition, k.synonyms, k.avoid, k.distinct, k.status, k.lives], ["Lista de desejos", "entity", "Itens: para depois.", ["wishlist"], ["favoritos"], ["Carrinho"], "proposed", []]);
  assert.equal(c.rules.length, parseContext(before, "frete").rules.length);

  // A proposed concept is replaced: the brainstorm settled a new meaning.
  const again = proposeConcept(dir, "frete/lista", "name: Lista de desejos\nkind: value\ndefinition: Itens salvos.\n");
  assert.equal(again.replaced, true);
  const c2 = parseContext(fs.readFileSync(file, "utf8"), "frete");
  assert.deepEqual(c2.concepts.filter(x => x.id === "frete/lista").map(x => [x.type, x.definition, x.synonyms]), [["value", "Itens salvos.", []]]);

  // A greenfield context: its file, with no repos line, and a clean check.
  const g = proposeConcept(dir, "assinaturas/plano", "name: Plano\nkind: entity\ndefinition: O que o cliente paga todo mês.\n", { contextName: "Assinaturas" });
  assert.equal(g.created, true);
  const gc = parseContext(fs.readFileSync(path.join(dir, "assinaturas.yaml"), "utf8"), "assinaturas");
  assert.deepEqual([gc.name, gc.problems, gc.concepts.map(x => x.id)], ["Assinaturas", [], ["assinaturas/plano"]]);
  assert.deepEqual(checkKnowledge(dir, { repoDirs: {}, only: "assinaturas" }).errors, []);

  for (const [id, src, re] of [
    ["frete/carrinho", "name: Carrinho\nkind: entity\ndefinition: x\n", /already a concept \(confirmed\)/],
    ["frete/novo", "name: Novo\ndefinition: x\nkind: thing\n", /kind "thing" is not one of entity, value, event, role/],
    ["frete/novo", "name: Novo\n", /no definition/],
    ["frete/novo", "name: Novo\ndefinition: x\nstatus: confirmed\n", /unknown field "status"/],
    ["Frete/novo", "name: N\ndefinition: x\n", /not <context>\/<concept>/],
  ]) assert.throws(() => proposeConcept(dir, id, src), e => e instanceof KnowledgeError && re.test(e.message), id + " " + src);
  fs.rmSync(hub, { recursive: true, force: true });
});

test("glossary: one row for each concept that is not wrong, by name, with its status; the template is an empty one", () => {
  const c = parseContext(FRETE.replace("name: Item\n", "name: Item | linha\n"), "frete");
  c.concepts.push({ ...c.concepts[0], id: "frete/velho", name: "Antigo", status: "wrong" });
  const md = glossaryMarkdown([c]);
  const rows = md.split("\n").filter(l => l.startsWith("| ") && !l.startsWith("| Term"));
  assert.deepEqual(rows, [
    "| Carrinho | entity | Os itens ainda não pagos. | pedido | cart |  | Frete | confirmed |",
    "| Item \\| linha | entity | Um produto no carrinho. |  |  |  | Frete | inferred |",
  ]);
  assert.equal(glossaryMarkdown([]), fs.readFileSync(path.join(ROOT, "templates", "GLOSSARY.md"), "utf8").replace(/\r\n/g, "\n"));
});

test("cli: knowledge propose and set write the glossary; knowledge glossary refuses while a file has an error", () => {
  const hub = hubWith({ "frete.yaml": FRETE });
  const gl = path.join(hub, "GLOSSARY.md");
  const p = alperIn(hub, "name: Lista\nkind: entity\ndefinition: Itens salvos.\ndistinct: [Carrinho]\n", "knowledge", "propose", "frete/lista");
  assert.equal(p.code, 0, p.out);
  assert.deepEqual([p.json.status, p.json.glossary.written, p.json.glossary.terms], ["proposed", true, 3]);
  assert.match(fs.readFileSync(gl, "utf8"), /\| Lista \| entity \| Itens salvos\. \|  \|  \| Carrinho \| Frete \| proposed \|/);
  const no = alperIn(hub, "name: Carrinho\nkind: entity\ndefinition: x\n", "knowledge", "propose", "frete/carrinho");
  assert.equal(no.code, 1);
  const s = alper(hub, "knowledge", "set", "frete/item", "--status", "wrong");
  assert.equal(s.code, 0, s.out);
  assert.deepEqual([s.json.glossary.terms, s.json.glossary.changed], [2, true]);
  assert.doesNotMatch(fs.readFileSync(gl, "utf8"), /\| Item \|/);
  assert.equal(alper(hub, "knowledge", "glossary").json.changed, false);
  fs.writeFileSync(path.join(hub, "knowledge", "broken.yaml"), "a: [\n");
  const b = alper(hub, "knowledge", "glossary");
  assert.equal(b.code, 1);
  assert.match(b.json.reason, /1 error/);
  fs.rmSync(hub, { recursive: true, force: true });
});

test("tests: a rule's confidence is high only with a test case that checks it, and the check reads each test line", () => {
  const ctx = (confidence, tests) => `name: Caixa
repos: [api@abc1234]
concepts:
  - id: conta
    name: Conta
    kind: entity
    definition: O que o cliente deve.
    lives:
      - api:src/conta.ts:1 [Conta]
rules:
  - id: arredonda
    about: conta
    statement: O total arredonda para cima.
    confidence: ${confidence}
    evidence:
      - api:src/conta.ts:3 [total]
${tests ? `    tests:\n${tests.map(t => `      - ${t}`).join("\n")}\n` : ""}    examples:
      - case: Centavo
        given:
          itens: R$1,005
        then:
          total: R$1,01
`;
  const bare = parseContext(ctx("high"), "caixa");
  assert.deepEqual(bare.problems, ["caixa/arredonda: confidence high needs a tests line: a test case that checks the rule; with none, the confidence is medium or low"]);
  assert.deepEqual(parseContext(ctx("medium"), "caixa").problems, []);

  const good = parseContext(ctx("high", ["api:test/conta.test.ts:2 [arredonda] R$1,005 vira R$1,01"]), "caixa");
  assert.deepEqual(good.problems, []);
  assert.deepEqual(good.rules[0].tests.map(t => [t.path, t.line, t.symbol]), [["test/conta.test.ts", 2, "arredonda"]]);
  assert.equal(summarize([good]).tested, 1);

  const api = repoWith({ "src/conta.ts": "class Conta {\n\n  total() {}\n}\n", "test/conta.test.ts": "describe('Conta', () => {\n  it('arredonda', () => {})\n})\n" });
  const ok = hubWith({ "caixa.yaml": ctx("high", ["api:test/conta.test.ts:2 [arredonda]"]) });
  assert.deepEqual(checkKnowledge(path.join(ok, "knowledge"), { repoDirs: { api } }).errors, []);
  const bad = hubWith({ "caixa.yaml": ctx("high", ["api:test/nada.test.ts:2 [arredonda]"]) });
  const errs = checkKnowledge(path.join(bad, "knowledge"), { repoDirs: { api } }).errors;
  assert.ok(errs.some(e => e.startsWith("caixa/arredonda test:")), errs.join(" | "));
  for (const d of [api, ok, bad]) fs.rmSync(d, { recursive: true, force: true });
});
