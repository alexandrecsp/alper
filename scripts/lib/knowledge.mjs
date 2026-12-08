// Knowledge: the product's behavior as BDD, inferred from the code, for the expert to read:
// the person who knows how the product must behave (a PO, an analyst, a domain specialist).
// The hub keeps it in knowledge/*.feature (versioned). This module reads those files for the
// state reader; the dashboard's Knowledge view draws them. Read only: Alper changes the files
// in a Claude Code session, never from the page.
//
// The file format is Gherkin, with Alper's tags and comments on top:
//
//   # language: pt                        optional; English keywords when it is missing
//   # repos: api@3f2a91c web@8b04d11      the commit of each repo when the file was inferred
//   # inferred: 2026-12-04
//   # port: in http POST /cart/quote | api:src/routes/cart.ts:40 [CartController.quote]
//   # port: out event order.created | api:src/orders/place.ts:88 [PlaceOrder.call]
//   # port: out http POST /v1/charges @stripe | api:src/pay/stripe.ts:20 [Stripe.charge]
//   Funcionalidade: Frete no checkout
//     Free text: the description.
//
//     @inferred @confidence:high @id:frete-gratis-sp
//     Regra: Frete grátis acima de R$300 para SP
//       # evidence: api:src/shipping/rules.ts:42 [FreeShipping.applies] the threshold
//       # suspect: the threshold reads the subtotal before the step that changes it
//       # note: a question for the expert, or the expert's own words
//       # dev: the finding | the harm      work for the developer, which the expert cannot decide
//       # fit: breaks checkout-frete/frete-gratis-sp | the reason      (proposed rules only; "# verdict:" is the old key, still read)
//
//       Cenário: Pedido de R$350 em SP
//         # evidence: ...
//         Dado ...
//
// An evidence line names the code unit in brackets after the reference: the method or the
// function that holds the line. The graph links rules by that unit, not by the file: two rules
// meet only when they depend on the same logic. With no unit, the file is the unit.
//
// The rule is the unit the expert decides on. Its status is one tag: @inferred (the default),
// @confirmed, @wrong, or @proposed. @suspect is a flag on top of the status: the code does
// something that looks like a bug in a business rule. Only the tag flags the rule; its
// "# suspect:" lines say why, and stay as history when the flag comes off. A scenario is an example of its rule.
// The file has two readers. "# note:" is for the expert: a question, or the expert's own words.
// "# dev:" is for the developer: code to fix that leaves the rule as it is (a guard only the
// client applies, a screen that offers what the server refuses). The expert cannot decide it.
//
// A port is a place where the flow meets the world outside its code: a route it serves, an
// event it publishes or consumes, a call it makes. "# port:" lines go before the first rule:
// a port belongs to the flow. "<in|out> <kind> <name> [@system] | <evidence>". The kind is one
// of PORT_KINDS. "@system" names a peer outside the hub's repos (a payment provider). Two
// flows with the same kind and name meet at one port node, even when they share no code: a
// publisher in one repo and its consumer in another. So write the name as the peer sees it:
// the full path a client calls (with the mount prefix), the topic as it goes on the wire.

import fs from "node:fs";
import path from "node:path";
import { parseYaml } from "./yaml.mjs";

export const STATUSES = ["inferred", "confirmed", "wrong", "proposed"];
export const CONFIDENCE = ["high", "medium", "low"];

// The keywords of each language Alper reads. Gherkin has more languages; add them here.
const KW = {
  en: {
    feature: ["Feature", "Business Need", "Ability"],
    rule: ["Rule"],
    background: ["Background"],
    scenario: ["Scenario Outline", "Scenario Template", "Scenario", "Example"],
    examples: ["Examples", "Scenarios"],
    step: ["Given", "When", "Then", "And", "But", "*"],
  },
  pt: {
    feature: ["Funcionalidade", "Característica", "Caracteristica"],
    rule: ["Regra"],
    background: ["Contexto", "Cenário de Fundo", "Cenario de Fundo", "Fundo"],
    scenario: ["Esquema do Cenário", "Esquema do Cenario", "Delineação do Cenário", "Delineacao do Cenario", "Cenário", "Cenario", "Exemplo"],
    examples: ["Exemplos", "Cenários", "Cenarios"],
    step: ["Dado", "Dada", "Dados", "Dadas", "Quando", "Então", "Entao", "E", "Mas", "*"],
  },
};

// The canonical step kind, so the page can color steps in any language.
const STEP_KIND = {
  Given: "given", Dado: "given", Dada: "given", Dados: "given", Dadas: "given",
  When: "when", Quando: "when",
  Then: "then", "Então": "then", Entao: "then",
  And: "and", E: "and", But: "and", Mas: "and", "*": "and",
};

export const slug = s => String(s).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "x";

function header(line, words) {
  for (const w of words) if (line.startsWith(w + ":")) return { word: w, text: line.slice(w.length + 1).trim() };
  return null;
}
function step(line, words) {
  for (const w of words) if (line === w || line.startsWith(w + " ")) return { word: w, kind: STEP_KIND[w] || "and", text: line.slice(w.length).trim() };
  return null;
}

const BOM = new RegExp("^" + String.fromCharCode(0xFEFF));

export class KnowledgeError extends Error {}

// One evidence line: "repo:path:line [unit] note". `code` is the graph key: the file and the
// unit, with no line, so two rules that use one method meet at one node.
export function parseEvidence(s) {
  const m = String(s).trim().match(/^([\w.-]+):([^\s:]+)(?::(\d+)(?:-(\d+))?)?\s*(?:\[([^\]]+)\])?\s*([^]*)$/);
  if (!m) return { ref: String(s).trim(), repo: null, path: null, line: null, symbol: null, file: null, code: null, note: "" };
  const file = `${m[1]}:${m[2]}`, symbol = m[5] ? m[5].trim() : null;
  return { ref: `${file}${m[3] ? ":" + m[3] + (m[4] ? "-" + m[4] : "") : ""}`, repo: m[1], path: m[2], line: m[3] ? Number(m[3]) : null, symbol, file, code: symbol ? `${file}#${symbol}` : file, note: m[6].trim() };
}

// "breaks <feature>/<rule> | reason", "fits <ref> | reason", "new | reason", "ambiguous | reason"
export function parseVerdict(s) {
  const [head, ...rest] = String(s).split("|");
  const [kind, ref] = head.trim().split(/\s+/, 2);
  return { kind: (kind || "").toLowerCase(), ref: ref || null, reason: rest.join("|").trim() };
}

// ------------------------------------------------------------------ ports

export const PORT_KINDS = ["http", "event", "rpc", "graphql", "job", "webhook"];
export const PORT_DIRS = ["in", "out"];
const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "ANY"];
// An "in" port of these kinds is an entry point: a client outside the hub can call it, so it
// needs no peer in the hub. Every other port inside the hub has a peer on its other side.
const OPEN_IN = new Set(["http", "graphql", "rpc", "webhook", "job"]);

// The name two peers must share, written one way: an http method in capitals, each path
// parameter as {} (":id", "{id}", "<int:id>", "[id]"), no query, no trailing slash.
export function portName(kind, name) {
  let s = String(name).trim().replace(/\s+/g, " ");
  if (kind === "http" || kind === "webhook") {
    const m = s.match(/^([A-Za-z]+)\s+(\S+)$/);
    if (!m) return s;
    let p = m[2].replace(/[?#].*$/, "").replace(/\/{2,}/g, "/")
      .replace(/\{[^}]*\}|<[^>]*>|\[[^\]]*\]|:[A-Za-z_]\w*/g, "{}");
    if (p.length > 1) p = p.replace(/\/+$/, "");
    return `${m[1].toUpperCase()} ${p}`;
  }
  return s;
}

// "[in|out] <kind> <name> [@system]": a port, with no evidence. With no direction, the port
// stands for both sides (a query: "which flows touch this event?"). Returns null when the text
// does not start with a direction or a kind.
export function parsePortKey(s) {
  const m = String(s).trim().match(/^(?:(in|out)\s+)?([a-z]+)\s+(.+?)\s*$/i);
  if (!m || !PORT_KINDS.includes(m[2].toLowerCase())) return null;
  const kind = m[2].toLowerCase();
  let name = m[3], system = null;
  const sys = name.match(/\s+@([\w.-]+)$/);
  if (sys) { system = sys[1].toLowerCase(); name = name.slice(0, sys.index); }
  name = portName(kind, name);
  return { dir: m[1] ? m[1].toLowerCase() : null, kind, name, system, key: `${kind} ${name}${system ? " @" + system : ""}` };
}

// One "# port:" line: "<in|out> <kind> <name> [@system] | <evidence>". `problems` holds what
// the check refuses; the parse never throws, so one bad port does not hide a file.
export function parsePort(s) {
  const [head, ...rest] = String(s).split("|");
  const raw = String(s).trim();
  const k = parsePortKey(head);
  const evidence = rest.length ? parseEvidence(rest.join("|")) : null;
  const problems = [];
  if (!k) problems.push(`port "${raw}" is not "<in|out> <kind> <name> | <evidence>"; the kind is one of ${PORT_KINDS.join(", ")}`);
  else {
    if (!k.dir) problems.push(`port "${raw}" has no direction: in or out`);
    if ((k.kind === "http" || k.kind === "webhook") && !new RegExp(`^(${HTTP_METHODS.join("|")}) /`).test(k.name))
      problems.push(`port "${raw}": an ${k.kind} port is "<METHOD> /<path>", the path as a client calls it`);
  }
  if (!evidence) problems.push(`port "${raw}" has no evidence after "|"`);
  return { ...(k || { dir: null, kind: null, name: head.trim(), system: null, key: null }), raw, evidence, problems };
}

function applyComment(target, key, value) {
  if (key === "evidence") target.evidence.push(parseEvidence(value));
  else if (key === "suspect") target.suspect.push(value);
  else if (key === "note") target.notes.push(value);
  else if (key === "dev") target.dev.push(value);
  else if ((key === "fit" || key === "verdict") && target.verdicts) target.verdicts.push(parseVerdict(value));
}

// Parse one .feature file. id: the feature's id (the file name without .feature).
export function parseFeature(text, id = "feature") {
  const lines = String(text).replace(BOM, "").split(/\r?\n/);
  let lang = "en";
  const meta = { repos: [], inferred: null };
  const feature = { id, name: null, description: [], tags: [], lang, meta, ports: [], rules: [], background: null, file: null };
  let tags = [], tagLines = [], rule = null, scen = null, block = null; // block: where free text goes
  let docString = null; // the open """ block of the current step

  const newRule = (name, t) => {
    const tagIds = t.filter(x => x.startsWith("id:")).map(x => x.slice(3));
    const status = STATUSES.find(s => t.includes(s)) || "inferred";
    const conf = t.find(x => x.startsWith("confidence:"));
    const r = {
      id: `${id}/${tagIds[0] || slug(name)}`, name, status, implicit: false,
      confidence: conf && CONFIDENCE.includes(conf.slice(11)) ? conf.slice(11) : null,
      tags: t.filter(x => !STATUSES.includes(x) && x !== "suspect" && !x.startsWith("id:") && !x.startsWith("confidence:")),
      flagged: t.includes("suspect"), description: [], evidence: [], suspect: [], notes: [], dev: [], verdicts: [], scenarios: [],
    };
    feature.rules.push(r);
    return r;
  };
  const ensureRule = () => rule || (rule = Object.assign(newRule("(no rule)", []), { implicit: true }));

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();

    if (docString) {
      if (line.startsWith(docString.fence)) { docString = null; continue; }
      docString.step.doc.push(raw.replace(new RegExp(`^\\s{0,${docString.indent}}`), ""));
      continue;
    }
    if (!line) { if (block === feature.description || (rule && block === rule.description)) block?.push(""); continue; }

    if (line.startsWith("#")) {
      const c = line.slice(1).trim();
      const kv = c.match(/^([\w-]+):\s*([^]*)$/);
      if (kv) {
        const key = kv[1].toLowerCase(), value = kv[2].trim();
        if (key === "language") {
          if (!(value in KW)) throw new KnowledgeError(`${id}: language "${value}" is not supported; use one of ${Object.keys(KW).join(", ")}, or add its keywords to KW`);
          lang = value; feature.lang = lang; continue;
        }
        if (!feature.name && key === "repos") { meta.repos = value.split(/\s+/).filter(Boolean).map(x => { const [repo, sha] = x.split("@"); return { repo, sha: sha || null }; }); continue; }
        if (!feature.name && key === "inferred") { meta.inferred = value; continue; }
        if (key === "port") {
          if (rule || scen) throw new KnowledgeError(`${id}: line ${i + 1}: a "# port:" line goes before the first rule: a port belongs to the flow`);
          feature.ports.push(parsePort(value)); continue;
        }
        const target = scen || rule;
        if (target) applyComment(target, key, value);
      }
      continue;
    }
    if (line.startsWith("@")) { tagLines.push(i); tags.push(...line.split(/\s+/).filter(t => t.startsWith("@")).map(t => t.slice(1))); continue; }

    const kw = KW[lang];
    let h;
    if ((h = header(line, kw.feature))) {
      if (feature.name) throw new KnowledgeError(`${id}: line ${i + 1}: a file holds one feature`);
      feature.name = h.text; feature.tags = tags; tags = []; tagLines = []; block = feature.description; continue;
    }
    if (!feature.name) throw new KnowledgeError(`${id}: line ${i + 1}: expected "${kw.feature[0]}:" first, got "${line}"`);
    if ((h = header(line, kw.rule))) { rule = newRule(h.text, tags); rule.line = i; rule.tagLines = tagLines; tags = []; tagLines = []; scen = null; block = rule.description; continue; }
    if ((h = header(line, kw.background))) {
      scen = { name: h.text, kind: "background", tags, steps: [], examples: [], evidence: [], suspect: [], notes: [], dev: [] };
      tags = []; tagLines = [];
      if (rule) rule.background = scen; else feature.background = scen;
      block = null; continue;
    }
    if ((h = header(line, kw.scenario))) {
      const r = ensureRule();
      scen = { name: h.text, kind: /outline|template|esquema|delinea/i.test(h.word) ? "outline" : "scenario", tags, steps: [], examples: [], evidence: [], suspect: [], notes: [], dev: [] };
      tags = []; tagLines = []; r.scenarios.push(scen); block = null; continue;
    }
    if ((h = header(line, kw.examples))) {
      if (!scen) throw new KnowledgeError(`${id}: line ${i + 1}: examples with no scenario`);
      scen.examples.push({ name: h.text, rows: [] }); block = null; continue;
    }
    if (line.startsWith("|")) {
      const cells = line.replace(/^\||\|$/g, "").split("|").map(c => c.trim());
      if (scen?.examples.length) scen.examples.at(-1).rows.push(cells);
      else if (scen?.steps.length) (scen.steps.at(-1).table ||= []).push(cells);
      continue;
    }
    if (line.startsWith('"""') || line.startsWith("```")) {
      const st = scen?.steps.at(-1);
      if (st) { st.doc = []; docString = { fence: line.slice(0, 3), indent: raw.indexOf(line[0]), step: st }; }
      continue;
    }
    const s = scen && step(line, kw.step);
    if (s) { scen.steps.push(s); continue; }
    if (block) { block.push(line); continue; }
    throw new KnowledgeError(`${id}: line ${i + 1}: unexpected "${line}"`);
  }
  if (!feature.name) throw new KnowledgeError(`${id}: no feature`);
  const trim = a => a.join("\n").trim();
  feature.description = trim(feature.description);
  for (const r of feature.rules) r.description = trim(r.description);
  return feature;
}

// Read every knowledge/*.feature file. Returns { features, errors }: one bad file does not
// hide the others.
export function readKnowledge(dir) {
  const features = [], errors = [];
  if (!fs.existsSync(dir)) return { features, errors };
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith(".feature")).sort()) {
    try {
      const f = parseFeature(fs.readFileSync(path.join(dir, name), "utf8"), name.slice(0, -".feature".length));
      f.file = name;
      features.push(f);
    } catch (e) { errors.push(e instanceof KnowledgeError ? e.message : `${name}: ${e.message}`); }
  }
  return { features, errors };
}

// The graph: features, rules, code units, and ports are nodes. A feature holds its rules; a
// rule points at the code units of its evidence (its own and its scenarios'). Two rules that
// use one unit meet at that unit: that is where one rule can break another. A proposed rule's
// verdict that names another rule ("breaks" or "fits") is an edge of its own. A port links to
// each flow that serves or calls it, in the direction the data goes: "out" from the flow to
// the port, "in" from the port to the flow. Two flows that share no code meet at a port.
export function buildGraph(features, flows = []) {
  const nodes = [], links = [], byId = new Map();
  const add = n => { if (!byId.has(n.id)) { byId.set(n.id, n); nodes.push(n); } return byId.get(n.id); };
  const ruleIds = new Set(features.flatMap(f => f.rules.map(r => r.id)));
  const portLinks = (owner, ports) => {
    const seen = new Set();
    for (const p of ports || []) {
      if (!p.key || !p.dir || seen.has(p.dir + " " + p.key)) continue;
      seen.add(p.dir + " " + p.key);
      add({ id: `p:${p.key}`, kind: "port", label: p.name, ref: p.key, portKind: p.kind, system: p.system });
      links.push(p.dir === "out" ? { source: owner, target: `p:${p.key}`, kind: "out" } : { source: `p:${p.key}`, target: owner, kind: "in" });
    }
  };
  for (const f of features) {
    add({ id: `f:${f.id}`, kind: "feature", label: f.name, ref: f.id });
    portLinks(`f:${f.id}`, f.ports);
    for (const r of f.rules) {
      add({ id: `r:${r.id}`, kind: "rule", label: r.name, ref: r.id, status: r.status, flagged: r.flagged });
      links.push({ source: `f:${f.id}`, target: `r:${r.id}`, kind: "holds" });
      const codes = new Map();
      for (const e of [...r.evidence, ...r.scenarios.flatMap(s => s.evidence)]) if (e.code) codes.set(e.code, e);
      for (const [code, e] of codes) {
        add({ id: `c:${code}`, kind: "code", label: e.symbol || e.path.split("/").pop(), ref: code, repo: e.repo, path: e.path, symbol: e.symbol });
        links.push({ source: `r:${r.id}`, target: `c:${code}`, kind: "uses" });
      }
      for (const v of r.verdicts) if (v.ref && ruleIds.has(v.ref) && (v.kind === "breaks" || v.kind === "fits"))
        links.push({ source: `r:${r.id}`, target: `r:${v.ref}`, kind: v.kind });
    }
  }
  // A flow of the catalog that nobody discovered yet is a grey node. It points at the code
  // units of its entry points, so it meets the rules that already use them.
  const discovered = new Set(features.map(f => f.id));
  for (const w of flows) {
    if (discovered.has(w.id)) continue;
    add({ id: `w:${w.id}`, kind: "flow", label: w.name, ref: w.id, risk: w.risk });
    for (const e of w.entries) if (e.code) {
      add({ id: `c:${e.code}`, kind: "code", label: e.symbol || e.path.split("/").pop(), ref: e.code, repo: e.repo, path: e.path, symbol: e.symbol });
      links.push({ source: `w:${w.id}`, target: `c:${e.code}`, kind: "touches" });
    }
    portLinks(`w:${w.id}`, w.ports);
  }
  return { nodes, links };
}

// Each port key, with every flow on each side: { key: { in: [owner], out: [owner] } }. An owner
// is { feature } for a discovered flow, or { flow } for a flow of the catalog. A discovered
// flow's feature file wins over its catalog entry, as in the graph.
export function portIndex(features, flows = []) {
  const idx = new Map();
  const put = (owner, p) => {
    if (!p.key || !p.dir) return;
    if (!idx.has(p.key)) idx.set(p.key, { kind: p.kind, name: p.name, system: p.system, in: [], out: [] });
    const side = idx.get(p.key)[p.dir];
    if (!side.some(o => o.feature === owner.feature && o.flow === owner.flow)) side.push({ ...owner, evidence: p.evidence ? p.evidence.ref : null });
  };
  const discovered = new Set(features.map(f => f.id));
  for (const f of features) for (const p of f.ports || []) put({ feature: f.id }, p);
  for (const w of flows) if (!discovered.has(w.id)) for (const p of w.ports || []) put({ flow: w.id }, p);
  return idx;
}

// The ports with no peer in the hub: an event that nobody here publishes, or an "out" port
// that nothing here serves or consumes. An "in" route, operation, webhook, or job needs no peer
// (a client outside the hub calls it), and a port to an @system lives outside the hub.
// Until most flows are discovered, most ports have no known peer: this is a warning, not an error.
export function unmatchedPorts(idx) {
  const list = [];
  for (const [key, e] of idx) {
    if (e.system) continue;
    if (e.in.length && !e.out.length && !OPEN_IN.has(e.kind)) list.push({ key, dir: "in", owners: e.in, missing: "a flow that publishes or calls it" });
    if (e.out.length && !e.in.length) list.push({ key, dir: "out", owners: e.out, missing: "a flow that serves or consumes it" });
  }
  return list;
}

export function summarize(features, flows = []) {
  const count = Object.fromEntries(STATUSES.map(s => [s, 0]));
  let flagged = 0, scenarios = 0, dev = 0;
  for (const f of features) for (const r of f.rules) {
    count[r.status]++; scenarios += r.scenarios.length;
    if (r.flagged) flagged++;
    dev += r.dev.length + r.scenarios.reduce((n, x) => n + x.dev.length, 0);
  }
  const ids = new Set(features.map(f => f.id));
  const idx = portIndex(features, flows);
  return {
    features: features.length, rules: features.reduce((n, f) => n + f.rules.length, 0), scenarios, flagged, dev, ...count,
    flows: flows.length, discovered: flows.filter(w => ids.has(w.id)).length,
    leads: flows.reduce((n, w) => n + (w.leads ? w.leads.length : 0), 0),
    stale: features.filter(f => f.stale && f.stale.length).length,
    ports: idx.size, unmatched: unmatchedPorts(idx).length,
  };
}

// What the state reader puts in the hub state: the dashboard's Knowledge view reads it.
// head(repo): the repo's current commit on this machine, or null. A feature whose repo moved
// on since it was inferred is stale: its rules may no longer hold.
export function knowledgeState(dir, { head = () => null } = {}) {
  const { features, errors } = readKnowledge(dir);
  const cat = readFlows(dir);
  for (const f of features) {
    f.stale = [];
    for (const { repo, sha } of f.meta.repos) {
      const now = sha ? head(repo) : null;
      if (now && !now.startsWith(sha) && !sha.startsWith(now)) f.stale.push({ repo, was: sha, now: now.slice(0, Math.max(sha.length, 7)) });
    }
  }
  const byId = new Map(cat.flows.map(w => [w.id, w]));
  for (const f of features) f.flow = byId.get(f.id) || null;
  const flows = cat.flows.map(w => ({ ...w, discovered: features.some(f => f.id === w.id) }));
  return { features, flows, graph: buildGraph(features, flows), summary: summarize(features, flows), errors: [...errors, ...cat.errors] };
}

// ------------------------------------------------------------------ catalog

// knowledge/flows.yaml: the product's flows, as /alper:discover's catalog mode grouped them.
// A flow's id is the id of its feature file once it is discovered: knowledge/<id>.feature.
//
//   flows:
//     - id: checkout-shipping
//       name: Shipping cost at checkout
//       risk: high                       high | medium | low
//       why: decides money; 2 deciding units with no test; 14 commits in 90 days
//       entries:
//         - "api:src/routes/cart.ts:40 [CartController.quote] POST /cart/quote"
//       ports:                           optional: the flow's "in" ports, in the "# port:" format
//         - "in http POST /cart/quote | api:src/routes/cart.ts:40 [CartController.quote]"
//       leads:                           optional: findings that another flow's discovery made here
//         - "api:src/shipping/zones.ts:12 [Zones.of] the end date is midnight, so the last day drops out"
//
// A lead waits for this flow's discovery: it becomes a rule, a suspect, or a dev line, or the
// discovery says why not, and takes it out of the list.
export const FLOWS_FILE = "flows.yaml";
export const RISKS = ["high", "medium", "low"];
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

export function readFlows(dir) {
  const file = path.join(dir, FLOWS_FILE);
  if (!fs.existsSync(file)) return { exists: false, flows: [], errors: [] };
  let doc;
  try { doc = parseYaml(fs.readFileSync(file, "utf8")) || {}; }
  catch (e) { return { exists: true, flows: [], errors: [`${FLOWS_FILE}: ${e.message}`] }; }
  const errors = [], seen = new Set();
  const flows = (Array.isArray(doc.flows) ? doc.flows : []).map((w, i) => {
    const id = String(w?.id ?? "");
    const where = `${FLOWS_FILE}: flow ${id || "#" + (i + 1)}`;
    if (!ID_RE.test(id)) errors.push(`${where}: id must be a-z, 0-9, and -`);
    if (seen.has(id)) errors.push(`${where}: two flows have this id`);
    seen.add(id);
    if (!w?.name) errors.push(`${where}: no name`);
    const risk = RISKS.includes(w?.risk) ? w.risk : null;
    if (!risk) errors.push(`${where}: risk must be high, medium, or low`);
    const entries = (Array.isArray(w?.entries) ? w.entries : []).map(e => parseEvidence(String(e)));
    if (!entries.length) errors.push(`${where}: no entries`);
    if (w?.leads !== undefined && !Array.isArray(w.leads)) errors.push(`${where}: leads must be a list`);
    const leads = (Array.isArray(w?.leads) ? w.leads : []).map(e => parseEvidence(String(e)));
    if (w?.ports !== undefined && !Array.isArray(w.ports)) errors.push(`${where}: ports must be a list`);
    const ports = (Array.isArray(w?.ports) ? w.ports : []).map(e => parsePort(String(e)));
    for (const p of ports) for (const m of p.problems) errors.push(`${where}: ${m}`);
    return { id, name: String(w?.name ?? id), risk: risk || "low", why: w?.why ? String(w.why) : "", entries, ports, leads };
  });
  if (!Array.isArray(doc.flows)) errors.push(`${FLOWS_FILE}: no "flows:" list`);
  return { exists: true, flows, errors };
}

// ------------------------------------------------------------------ check

// The last name in a code unit, the one that its file must hold, in the notation of any
// language: "Credits::X#call?" -> "call?", "billing.Invoice.total" -> "total",
// "(*Invoice).Total" -> "Total", "Billing.total/2" -> "total", "App\Svc->run()" -> "run".
export const unitName = symbol => String(symbol).replace(/\/\d+$/, "").replace(/\(\)$/, "")
  .split(/::|#|\.|->|\\/).map(s => s.replace(/^[(*&\s]+|[)\s]+$/g, "")).filter(Boolean).pop() || "";

// Check the hub's knowledge against the repos on this machine. An error is a fact that
// does not hold (a file, a line, or a unit that is not there); a warning is a repo that
// moved on since the file was inferred. repoDirs: { name: absolute path }. head(dir): the
// repo's current commit, or null.
export function checkKnowledge(dir, { repoDirs, head = () => null, only = null }) {
  const { features, errors: parse } = readKnowledge(dir);
  const errors = [...parse], warnings = [];
  const cache = new Map();
  const lines = file => {
    if (!cache.has(file)) cache.set(file, fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file, "utf8").split(/\r?\n/) : null);
    return cache.get(file);
  };
  function checkEvidence(where, e) {
    if (!e.file) { errors.push(`${where}: evidence "${e.ref}" is not repo:path:line`); return; }
    if (!repoDirs[e.repo]) { errors.push(`${where}: ${e.ref}: no local path for repo "${e.repo}"`); return; }
    const text = lines(path.join(repoDirs[e.repo], e.path));
    if (!text) { errors.push(`${where}: ${e.ref}: the file is not there`); return; }
    const end = Number((e.ref.match(/-(\d+)$/) || [])[1] || e.line || 0);
    if (e.line && (e.line > text.length || end > text.length || end < e.line)) errors.push(`${where}: ${e.ref}: the file has ${text.length} lines`);
    if (e.symbol && !text.join("\n").includes(unitName(e.symbol))) errors.push(`${where}: ${e.ref}: "${unitName(e.symbol)}" (from [${e.symbol}]) is not in the file`);
    if (!e.symbol) warnings.push(`${where}: ${e.ref}: no [code unit]; the graph links it by file`);
  }
  const shown = only ? features.filter(f => f.id === only) : features;
  if (only && !shown.length) errors.push(`${only}: no knowledge/${only}.feature`);
  const ids = new Map();
  for (const f of features) for (const r of f.rules) {
    if (ids.has(r.id)) errors.push(`${r.id}: two rules have this id (${ids.get(r.id)} and ${r.name}); give one an @id: tag`);
    ids.set(r.id, r.name);
  }
  for (const f of shown) {
    for (const { repo, sha } of f.meta.repos) {
      if (!repoDirs[repo]) { errors.push(`${f.id}: # repos names "${repo}", which has no local path in this hub`); continue; }
      const now = head(repoDirs[repo]);
      if (sha && now && !now.startsWith(sha) && !sha.startsWith(now)) warnings.push(`${f.id}: ${repo} moved from ${sha} to ${now.slice(0, sha.length)} since the file was inferred`);
    }
    if (!f.meta.repos.length) errors.push(`${f.id}: no "# repos:" line with the commit of each repo`);
    for (const p of f.ports) {
      for (const m of p.problems) errors.push(`${f.id}: ${m}`);
      if (p.evidence) checkEvidence(`${f.id} port ${p.dir || "?"} ${p.key || p.name}`, p.evidence);
    }
    for (const r of f.rules) {
      const where = `${r.id}`;
      if (!r.scenarios.length) errors.push(`${where}: no scenario`);
      if (r.flagged && !r.suspect.length) errors.push(`${where}: @suspect with no "# suspect:" line that says why`);
      if (r.status === "proposed" && !r.verdicts.length) errors.push(`${where}: @proposed with no "# fit:" line`);
      for (const v of r.verdicts) {
        if (!["breaks", "fits", "new", "ambiguous"].includes(v.kind)) errors.push(`${where}: fit "${v.kind}" is not breaks, fits, new, or ambiguous`);
        if ((v.kind === "breaks" || v.kind === "fits") && !ids.has(v.ref)) errors.push(`${where}: fit names "${v.ref}", which is not a rule id`);
      }
      const evidence = [...r.evidence, ...r.scenarios.flatMap(s => s.evidence)];
      if (r.status !== "proposed" && !evidence.length) errors.push(`${where}: no evidence`);
      for (const e of evidence) checkEvidence(where, e);
    }
  }
  if (!only) {
    const cat = readFlows(dir);
    errors.push(...cat.errors);
    for (const w of cat.flows) {
      for (const e of w.entries) checkEvidence(`flow ${w.id}`, e);
      for (const e of w.leads) checkEvidence(`flow ${w.id} lead`, e);
      for (const p of w.ports) if (p.evidence) checkEvidence(`flow ${w.id} port ${p.dir || "?"} ${p.key || p.name}`, p.evidence);
    }
    if (cat.exists) for (const f of features) if (!cat.flows.some(w => w.id === f.id)) warnings.push(`${f.id}: not in ${FLOWS_FILE}; add it, so the catalog stays complete`);
  }
  const who = o => o.feature || `${o.flow} (catalog)`;
  for (const u of unmatchedPorts(portIndex(features, readFlows(dir).flows)))
    if (!only || u.owners.some(o => o.feature === only))
      warnings.push(`port ${u.dir} ${u.key} (${u.owners.map(who).join(", ")}): no peer in the hub; no flow found is ${u.missing}. Discover that flow, or add @<system> when the peer is outside the hub`);
  return { features: shown.length, rules: shown.reduce((n, f) => n + f.rules.length, 0), errors, warnings };
}

// ------------------------------------------------------------------ set

// Change one rule's status, suspect flag, or notes in its .feature file, in place. The rule
// gets an @id: tag if it has none, so its id stays the same when its name changes later.
export function setRule(dir, ruleId, { status = null, suspect = null, note = null } = {}) {
  const fid = ruleId.split("/")[0];
  const file = path.join(dir, `${fid}.feature`);
  if (!fs.existsSync(file)) throw new KnowledgeError(`no knowledge/${fid}.feature`);
  if (status && !STATUSES.includes(status)) throw new KnowledgeError(`status must be one of ${STATUSES.join(", ")}`);
  const text = fs.readFileSync(file, "utf8");
  const f = parseFeature(text, fid);
  const r = f.rules.find(x => x.id === ruleId);
  if (!r || r.implicit) throw new KnowledgeError(`no rule ${ruleId} in knowledge/${fid}.feature`);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const L = text.split(/\r?\n/);
  const indent = L[r.line].match(/^\s*/)[0];
  let tags = r.tagLines.flatMap(i => L[i].trim().split(/\s+/)).filter(t => t.startsWith("@"));
  if (!tags.some(t => t.startsWith("@id:"))) tags.push(`@id:${ruleId.slice(fid.length + 1)}`);
  if (status) tags = [`@${status}`, ...tags.filter(t => !STATUSES.includes(t.slice(1)))];
  if (suspect === true && !tags.includes("@suspect")) tags.splice(1, 0, "@suspect");
  if (suspect === false) tags = tags.filter(t => t !== "@suspect");
  const tagLine = indent + tags.join(" ");
  // Notes go after the rule's own comments, before its first blank line or scenario.
  let at = r.line + 1;
  while (at < L.length && L[at].trim().startsWith("#")) at++;
  const add = note ? [`${indent}  # note: ${note.replace(/\s*\r?\n\s*/g, " ")}`] : [];
  L.splice(at, 0, ...add);
  const first = r.tagLines.length ? r.tagLines[0] : r.line;
  L.splice(first, r.tagLines.length, tagLine);
  fs.writeFileSync(file, L.join(eol));
  const after = parseFeature(L.join("\n"), fid).rules.find(x => x.id === ruleId);
  return { rule: ruleId, status: after.status, suspect: after.flagged, notes: after.notes.length, file };
}

// ------------------------------------------------------------------ impact

// The changed lines of a diff from `git diff -U0 --no-renames`, for one repo: for each file,
// its hunks on the old side (the lines the evidence names, since the evidence was read before
// the change) and git's function context of each hunk. A new file has no old lines.
export function parseDiff(text, repo) {
  const files = [];
  let cur = null;
  for (const line of String(text).split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) { cur = { repo, path: null, added: false, hunks: [] }; files.push(cur); continue; }
    if (!cur) continue;
    if (line.startsWith("--- ")) { if (line === "--- /dev/null") cur.added = true; else cur.path = line.slice(4).replace(/^a\//, ""); continue; }
    if (line.startsWith("+++ ")) { if (cur.added) cur.path = line.slice(4).replace(/^b\//, ""); continue; }
    const h = line.match(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@ ?(.*)$/);
    if (h) {
      const a = Number(h[1]), b = h[2] === undefined ? 1 : Number(h[2]);
      // b = 0: lines went in after line a, between a and a + 1.
      cur.hunks.push({ from: a, to: b === 0 ? a + 1 : a + b - 1, fn: h[3].trim() });
    }
  }
  return files.filter(f => f.path);
}

// What a change touches in the knowledge. The CLI matches; the reader decides what it means.
// targets: refs in the evidence format ("repo:path", "repo:path:line", "repo:path:a-b",
// "repo:path [Unit]") and port keys ("[in|out] <kind> <name> [@system]"). changes: files from
// parseDiff. A match is "line" (a changed line is an evidence line), "unit" (the change is in
// the evidence's code unit), or "file" (only the file is shared: the reader reads the diff).
const STRENGTH = { line: 3, unit: 2, file: 1 };
const best = (a, b) => (!a || STRENGTH[b] > STRENGTH[a] ? b : a);
const wordIn = (name, text) => !!name && new RegExp(`(^|[^\\w?!])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w?!])`).test(text);

function matchEvidence(e, where) {
  if (!e || !e.repo || !e.path) return null;
  let m = null;
  for (const w of where) {
    if (w.repo !== e.repo || w.path !== e.path) continue;
    if (w.whole) { m = best(m, "file"); continue; }
    if (w.unit && e.symbol && unitName(w.unit) === unitName(e.symbol)) m = best(m, "unit");
    const end = Number((e.ref.match(/-(\d+)$/) || [])[1] || e.line || 0);
    for (const h of w.hunks || []) {
      if (e.line && h.from <= end && e.line <= h.to) m = best(m, "line");
      else if (e.symbol && wordIn(unitName(e.symbol), h.fn)) m = best(m, "unit");
    }
    m = best(m, "file");
  }
  return m;
}

export function knowledgeImpact(dir, { targets = [], changes = [], head = () => null } = {}) {
  const k = knowledgeState(dir, { head });
  const where = [], portQueries = [], bad = [];
  for (const t of targets) {
    const q = parsePortKey(t);
    if (q && !/^[\w.-]+:/.test(String(t).trim())) { portQueries.push(q); continue; }
    const e = parseEvidence(t);
    if (!e.repo || !e.path) { bad.push(t); continue; }
    const end = Number((e.ref.match(/-(\d+)$/) || [])[1] || e.line || 0);
    where.push({ ref: t, repo: e.repo, path: e.path, unit: e.symbol, whole: !e.line && !e.symbol, hunks: e.line ? [{ from: e.line, to: end, fn: "" }] : [] });
  }
  for (const c of changes) where.push({ ref: `${c.repo}:${c.path}`, repo: c.repo, path: c.path, whole: c.added || !c.hunks.length, hunks: c.hunks });
  const hitWhere = new Set();
  const note = (e, m) => { if (m) for (const w of where) if (w.repo === e.repo && w.path === e.path) hitWhere.add(w); };

  const rules = [];
  for (const f of k.features) for (const r of f.rules) {
    let m = null; const refs = [];
    for (const e of [...r.evidence, ...r.scenarios.flatMap(s => s.evidence)]) {
      const x = matchEvidence(e, where);
      if (x) { m = best(m, x); refs.push(`${e.ref}${e.symbol ? " [" + e.symbol + "]" : ""}`); note(e, x); }
    }
    if (m) rules.push({ rule: r.id, name: r.name, feature: f.id, status: r.status, suspect: r.flagged, confidence: r.confidence, match: m, evidence: [...new Set(refs)] });
  }
  const rank = r => STRENGTH[r.match] * 10 + (r.status === "confirmed" ? 3 : r.status === "wrong" ? 2 : r.suspect ? 1 : 0);
  rules.sort((a, b) => rank(b) - rank(a));

  const idx = portIndex(k.features, k.flows);
  const ports = new Map();
  const portOut = (key, why) => {
    const e = idx.get(key);
    if (!ports.has(key)) ports.set(key, { key, in: e ? e.in.map(o => ({ ...o })) : [], out: e ? e.out.map(o => ({ ...o })) : [], hits: [] });
    if (why) ports.get(key).hits.push(why);
  };
  const discovered = new Set(k.features.map(f => f.id));
  const owners = [...k.features.map(f => ({ owner: { feature: f.id }, ports: f.ports })), ...k.flows.filter(w => !discovered.has(w.id)).map(w => ({ owner: { flow: w.id }, ports: w.ports }))];
  for (const { owner, ports: ps } of owners) for (const p of ps || []) {
    if (!p.key || !p.evidence) continue;
    const m = matchEvidence(p.evidence, where);
    if (m) { portOut(p.key, { ...owner, dir: p.dir, match: m }); note(p.evidence, m); }
  }
  for (const q of portQueries) {
    const keys = [...idx.keys()].filter(key => { const e = idx.get(key); return e.kind === q.kind && e.name === q.name && (!q.system || e.system === q.system); });
    if (!keys.length) portOut(q.key, { query: true, dir: q.dir, match: "none" });
    for (const key of keys) portOut(key, { query: true, dir: q.dir, match: "named" });
  }

  const flows = [];
  for (const w of k.flows) {
    if (discovered.has(w.id)) continue;
    let m = null;
    for (const e of w.entries) { const x = matchEvidence(e, where); if (x) { m = best(m, x); note(e, x); } }
    if (m) flows.push({ flow: w.id, name: w.name, risk: w.risk, match: m });
  }

  const hitFeatures = new Set([...rules.map(r => r.feature), ...[...ports.values()].flatMap(p => p.hits.map(h => h.feature)).filter(Boolean)]);
  const stale = k.features.filter(f => hitFeatures.has(f.id) && f.stale.length).map(f => ({ feature: f.id, repos: f.stale }));
  const s = k.summary;
  const coverage = { features: s.features, rules: s.rules, flows: s.flows, discovered: s.discovered, ports: s.ports };
  const uncovered = where.filter(w => !hitWhere.has(w)).map(w => w.ref);
  const next = !s.features && !s.flows
    ? "The hub has no knowledge. Go on without it, and say so; /alper:discover builds it."
    : "Read each rule in `rules` in its knowledge/<feature>.feature before you use it. A `confirmed` rule is the expert's decision: a change to its behavior is a question for the developer. "
      + "A `wrong` or `suspect` rule is a known problem that the change can fix or keep. `match: file` means only the file is shared: read the change to decide whether the rule's code unit changed. "
      + "A port's `in` and `out` lists are the flows on each side: they are the consumers of a contract change. A `stale` feature's rules may no longer hold. "
      + `\`uncovered\` lists the parts that no knowledge covers: no rule there does not mean no rule in the product${s.flows ? ` (${s.discovered} of ${s.flows} flows are discovered)` : ""}.`;
  return { coverage, rules, ports: [...ports.values()], flows, stale, uncovered, ...(bad.length ? { unread: bad } : {}), errors: k.errors, next };
}
