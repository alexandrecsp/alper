// Ports (what each flow serves, calls, publishes, and consumes) and `knowledge impact`
// (which rules, ports, and flows a change touches). No model: the CLI only matches.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseFeature, parsePort, parsePortKey, portName, buildGraph, checkKnowledge, knowledgeImpact, parseDiff, readFlows, KnowledgeError } from "../scripts/lib/knowledge.mjs";
import { makeProduct, alper, git } from "./fixture.mjs";

function hubWith(files) {
  const hub = fs.mkdtempSync(path.join(os.tmpdir(), "alper-ports-hub-"));
  fs.writeFileSync(path.join(hub, "alper.yaml"), "product: shop\n");
  fs.mkdirSync(path.join(hub, "knowledge"));
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(hub, "knowledge", n), t);
  return hub;
}
function repoWith(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-ports-repo-"));
  for (const [n, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); fs.writeFileSync(path.join(dir, n), t); }
  return dir;
}
const lines = (n, at) => Array.from({ length: n }, (_, i) => at[i + 1] || "  # line").join("\n") + "\n";

// Checkout publishes order.created; invoicing consumes it. They share no code.
const CHECKOUT = `# repos: api@abc1234
# port: in http post /api/orders/:id/ | api:src/orders.rb:3 [Orders#place]
# port: out event order.created | api:src/orders.rb:10 [Orders#place]
# port: out http POST /v1/charges @Stripe | api:src/pay.rb:2 [Pay#charge]
Feature: Checkout
  @confirmed @id:pay-first
  Rule: The order is paid before it is placed
    # evidence: api:src/orders.rb:5 [Orders#place] charges first
    Scenario: a
      Given x
  Rule: The total has no tax
    # evidence: api:src/orders.rb:20 [Orders#total]
    Scenario: b
      Given y
`;
const INVOICE = `# repos: worker@def5678
# port: in event order.created | worker:src/consumer.rb:4 [InvoiceConsumer#handle]
Feature: Invoicing
  Rule: An invoice for each order
    # evidence: worker:src/consumer.rb:6 [InvoiceConsumer#handle]
    Scenario: c
      Given z
`;

test("port: the name is written one way, so two peers meet", () => {
  assert.equal(portName("http", "post /api/orders/:id/"), "POST /api/orders/{}");
  assert.equal(portName("http", "GET /a/{orderId}/b/<int:n>/[slug]?x=1"), "GET /a/{}/b/{}/{}");
  assert.equal(portName("http", "GET /"), "GET /");
  assert.equal(portName("event", "  order.created "), "order.created");
  const p = parsePort("out http POST /v1/charges @Stripe | api:src/pay.rb:2 [Pay#charge]");
  assert.deepEqual([p.dir, p.kind, p.name, p.system, p.key, p.evidence.symbol, p.problems], ["out", "http", "POST /v1/charges", "stripe", "http POST /v1/charges @stripe", "Pay#charge", []]);
  assert.deepEqual(parsePortKey("event order.created"), { dir: null, kind: "event", name: "order.created", system: null, key: "event order.created" });
  assert.equal(parsePortKey("api:src/a.rb:3 [A#b]"), null, "an evidence ref is not a port");
});

test("port: a bad port line is a problem the check reports, not a parse failure", () => {
  assert.match(parsePort("in queue x | api:a.rb:1").problems[0], /the kind is one of/);
  assert.match(parsePort("event x | api:a.rb:1").problems[0], /no direction/);
  assert.match(parsePort("in http /orders | api:a.rb:1").problems[0], /"<METHOD> \/<path>"/);
  assert.match(parsePort("in event x").problems[0], /no evidence/);
  assert.throws(() => parseFeature("Feature: F\n  Rule: R\n    # port: in event x | api:a.rb:1\n    Scenario: s\n      Given g\n", "f"), KnowledgeError, "a port belongs to the flow, not to a rule");
});

test("graph: two flows that share no code meet at a port, in the direction the data goes", () => {
  const a = parseFeature(CHECKOUT, "checkout"), b = parseFeature(INVOICE, "invoicing");
  assert.equal(a.ports.length, 3);
  const g = buildGraph([a, b], [{ id: "refund", name: "Refund", risk: "high", entries: [], ports: [parsePort("in event order.created | api:src/r.rb:1 [R#x]")] }]);
  const port = g.nodes.find(n => n.id === "p:event order.created");
  assert.deepEqual([port.kind, port.label, port.portKind], ["port", "order.created", "event"]);
  const on = g.links.filter(l => l.source === port.id || l.target === port.id).map(l => `${l.source} -${l.kind}-> ${l.target}`).sort();
  assert.deepEqual(on, ["f:checkout -out-> p:event order.created", "p:event order.created -in-> f:invoicing", "p:event order.created -in-> w:refund"]);
  assert.ok(g.nodes.some(n => n.id === "p:http POST /api/orders/{}"), "the route is written one way");
});

test("check: port evidence is checked, and a port with no peer in the hub is a warning", () => {
  const api = repoWith({ "src/orders.rb": lines(30, { 3: "  def place", 20: "  def total" }), "src/pay.rb": lines(5, { 2: "  def charge" }) });
  const worker = repoWith({ "src/consumer.rb": lines(10, { 4: "  def handle" }) });
  const hub = hubWith({ "checkout.feature": CHECKOUT, "invoicing.feature": INVOICE });
  const dir = path.join(hub, "knowledge");
  const r = checkKnowledge(dir, { repoDirs: { api, worker } });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings.filter(w => /^port /.test(w)), [], "the event has both sides; the route is an entry point; stripe is outside the hub");

  fs.writeFileSync(path.join(dir, "invoicing.feature"), INVOICE.replace("in event order.created", "in event order.paid").replace("consumer.rb:4", "consumer.rb:99"));
  const r2 = checkKnowledge(dir, { repoDirs: { api, worker } });
  assert.ok(r2.errors.some(e => /invoicing port in event order\.paid: worker:src\/consumer\.rb:99: the file has/.test(e)), r2.errors.join(" | "));
  assert.ok(r2.warnings.some(w => /^port out event order\.created \(checkout\): no peer/.test(w)), r2.warnings.join(" | "));
  assert.ok(r2.warnings.some(w => /^port in event order\.paid \(invoicing\): no peer/.test(w)));
  assert.ok(!r2.warnings.some(w => /http POST/.test(w)));

  fs.writeFileSync(path.join(dir, "invoicing.feature"), INVOICE.replace("in event order.created", "in queue x"));
  assert.ok(checkKnowledge(dir, { repoDirs: { api, worker } }).errors.some(e => /invoicing: port "in queue x/.test(e)));
});

test("catalog: a flow's ports are read and checked like the feature's", () => {
  const hub = hubWith({ "flows.yaml": `flows:\n  - id: a\n    name: A\n    risk: low\n    entries: ["api:src/a.rb:1"]\n    ports:\n      - "in http GET /a | api:src/a.rb:1 [A#get]"\n      - "in nope x | api:src/a.rb:1"\n` });
  const r = readFlows(path.join(hub, "knowledge"));
  assert.equal(r.flows[0].ports[0].key, "http GET /a");
  assert.ok(r.errors.some(e => /flow a: port "in nope x/.test(e)));
});

test("diff: the old side's lines and git's function context of each hunk", () => {
  const d = parseDiff(`diff --git a/src/orders.rb b/src/orders.rb
index 1..2 100644
--- a/src/orders.rb
+++ b/src/orders.rb
@@ -5 +5 @@ class Orders
-x
+y
@@ -22,0 +23,2 @@   def total
+a
+b
diff --git a/src/new.rb b/src/new.rb
new file mode 100644
--- /dev/null
+++ b/src/new.rb
@@ -0,0 +1 @@
+n
`, "api");
  assert.deepEqual(d, [
    { repo: "api", path: "src/orders.rb", added: false, hunks: [{ from: 5, to: 5, fn: "class Orders" }, { from: 22, to: 23, fn: "def total" }] },
    { repo: "api", path: "src/new.rb", added: true, hunks: [{ from: 0, to: 1, fn: "" }] },
  ]);
});

test("impact: rules by line, unit, or file; ports with the flows on each side; what nothing covers", () => {
  const hub = hubWith({ "checkout.feature": CHECKOUT, "invoicing.feature": INVOICE,
    "flows.yaml": `flows:\n  - id: checkout\n    name: Checkout\n    risk: high\n    entries: ["api:src/orders.rb:3 [Orders#place]"]\n  - id: refund\n    name: Refund\n    risk: high\n    entries: ["api:src/orders.rb:20 [Orders#total]"]\n` });
  const dir = path.join(hub, "knowledge");
  const changes = [
    { repo: "api", path: "src/orders.rb", added: false, hunks: [{ from: 10, to: 10, fn: "def place" }] },
    { repo: "api", path: "src/other.rb", added: false, hunks: [{ from: 1, to: 1, fn: "" }] },
  ];
  const r = knowledgeImpact(dir, { changes });
  assert.deepEqual(r.rules.map(x => [x.rule, x.match, x.status]), [["checkout/pay-first", "unit", "confirmed"], ["checkout/the-total-has-no-tax", "file", "inferred"]], "a unit match ranks over a file match");
  const ev = r.ports.find(p => p.key === "event order.created");
  assert.deepEqual(ev.in, [{ feature: "invoicing", evidence: "worker:src/consumer.rb:4" }], "the consumer in another repo is named");
  assert.deepEqual(ev.hits, [{ feature: "checkout", dir: "out", match: "line" }]);
  assert.deepEqual(r.flows, [{ flow: "refund", name: "Refund", risk: "high", match: "file" }], "a flow nobody discovered yet, on the same file");
  assert.deepEqual(r.uncovered, ["api:src/other.rb"]);
  assert.equal(r.coverage.discovered, 1);
  assert.match(r.next, /1 of 2 flows are discovered/);

  const q = knowledgeImpact(dir, { targets: ["event order.created", "out event order.gone", "worker:src/consumer.rb [InvoiceConsumer#handle]", "nonsense"] });
  assert.deepEqual(q.ports.map(p => [p.key, p.out.length, p.in.length]), [["event order.created", 1, 1], ["event order.gone", 0, 0]]);
  assert.deepEqual(q.rules.map(x => [x.rule, x.match]), [["invoicing/an-invoice-for-each-order", "unit"]]);
  assert.deepEqual(q.unread, ["nonsense"]);

  const none = knowledgeImpact(path.join(hubWith({}), "knowledge"), { targets: ["api:src/a.rb"] });
  assert.match(none.next, /no knowledge/);
});

test("cli: knowledge impact reads the diff of a hub repo", () => {
  const fx = makeProduct();
  try {
    fs.mkdirSync(path.join(fx.api, "src"));
    fs.writeFileSync(path.join(fx.api, "src", "orders.rb"), lines(30, { 3: "  def place", 20: "  def total" }));
    git(fx.api, "add", "-A"); git(fx.api, "commit", "--quiet", "-m", "orders");
    const base = git(fx.api, "rev-parse", "--short", "HEAD");
    fs.mkdirSync(path.join(fx.hub, "knowledge"), { recursive: true });
    fs.writeFileSync(path.join(fx.hub, "knowledge", "checkout.feature"), CHECKOUT.replace("abc1234", base));
    git(fx.api, "checkout", "--quiet", "-b", "work");
    fs.writeFileSync(path.join(fx.api, "src", "orders.rb"), lines(30, { 3: "  def place", 5: "  charge_later", 20: "  def total" }));
    git(fx.api, "commit", "--quiet", "-am", "charge later");
    const r = alper(fx.hub, "knowledge", "impact", "--repo", "api", "--diff", "main...work");
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json.rules.map(x => [x.rule, x.match]), [["checkout/pay-first", "line"], ["checkout/the-total-has-no-tax", "file"]]);
    assert.deepEqual(r.json.stale, [{ feature: "checkout", repos: [{ repo: "api", was: base, now: git(fx.api, "rev-parse", "--short=" + base.length, "HEAD") }] }]);
    const bad = alper(fx.hub, "knowledge", "impact", "--repo", "nope", "--diff", "main...work");
    assert.notEqual(bad.code, 0);
    const pr = alper(fx.hub, "pr", "context", "work", "--repo", "api");
    assert.equal(pr.json.knowledge, path.join(fx.hub, "knowledge"));
  } finally { fx.cleanup(); }
});
