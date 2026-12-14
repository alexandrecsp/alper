// Knowledge: the product's ontology, inferred from the code and the schema files, for the
// expert to read: the person who knows how the product must behave (a PO, an analyst, a domain
// specialist). The hub keeps one YAML file for each domain context in knowledge/<context>.yaml
// (versioned), and the catalog in knowledge/contexts.yaml. This module reads, checks, and
// changes those files; the state reader puts them in the hub state, and the dashboard's
// Knowledge view draws them. Alper changes the files in a Claude Code session, never from the page.
//
// The format of a context file (mockups/knowledge/checkout.yaml is a whole example):
//
//   context: checkout                       optional; when present, the file's name
//   name: Checkout
//   language: pt                            the language of the names, rules, and examples
//   repos: [api@3f2a91c, web@8b04d11]       the commit of each repo when the file was inferred
//   inferred: 2026-12-04
//   description: |
//     Free text.
//   ports:                                  "<in|out> <kind> <name> [@system] | <evidence>"
//     - in http POST /api/cart/quote | api:src/shipping/quote.ts:18 [quoteShipping]
//   concepts:
//     - id: carrinho                        a-z, 0-9, -
//       name: Carrinho
//       kind: entity                        entity | value | event | role (on the parsed object: type)
//       synonyms: [cart]                    each repo's own word for it
//       avoid: [pedido]                     the words not to use for it
//       distinct: [Pedido]                  the terms it is not to be confused with
//       definition: Os itens que o cliente ainda não pagou.
//       status: inferred                    inferred (the default) | confirmed | wrong | proposed
//       confidence: high                    high | medium | low
//       lives:                              where it lives in the code and the schema (evidence)
//         - api:db/migrate/20240110_create_carts.rb:3 [CreateCarts] tabela carts
//       attributes:   [{ id, name, meaning, status, confidence, evidence }]
//       relations:    [{ id, name, to, cardinality, status, confidence, evidence }]
//       states:       [{ id, name }]
//       transitions:  [{ id, from, to, trigger, status, confidence, evidence }]
//   rules:
//     - id: frete-gratis-sp
//       about: frete                        a concept, or "<concept>.<attribute or transition>"
//       statement: Frete grátis para SP quando o subtotal passa de R$300.
//       status: inferred
//       suspect: true                       the code looks like a bug in a business rule
//       confidence: high
//       evidence: [...]                     the product code that does it
//       tests: [...]                        the test cases that check it; confidence high needs one
//       suspects: [...]                     why it is suspect: the harm, in the expert's words
//       fits: ["breaks promocoes/cupom-vip | reason"]   proposed rules only: breaks | fits | new | ambiguous
//       examples:
//         - case: Pedido de R$320 com cupom de R$50 para SP
//           given:                          the inputs, a block map of concrete values
//             subtotal: R$320
//           then:                           the outcome, a block map of concrete values
//             frete: R$0,00
//
// Every element except a state and a port has evidence: "repo:path:line [Unit] note". The unit
// is the method or the function that holds the line. The graph links elements by that unit, not
// by the file: two rules meet only when they depend on the same logic. A proposed element may
// have no evidence: a brainstorm can name a concept before the code exists.
//
// Element ids: a concept or a rule is "<context>/<id>"; an attribute, relation, state, or
// transition is "<context>/<concept>.<id>". A relation's "to" names a concept of the same
// context ("item") or of another one ("promocoes/cupom").
//
// Every element can hold "notes" and "dev" lines. The file has two readers. "notes" are for the
// expert: a question, or the expert's own words. "dev" lines are for the developer: code to fix
// that leaves the rule as it is (a guard only the client applies, a screen that offers what the
// server refuses). The expert cannot decide them.
//
// A port is a place where the context meets the world outside its code: a route it serves, an
// event it publishes or consumes, a call it makes. The kind is one of PORT_KINDS. "@system"
// names a peer outside the hub's repos (a payment provider). Two contexts with the same kind
// and name meet at one port node, even when they share no code: a publisher in one repo and
// its consumer in another. So write the name as the peer sees it: the full path a client calls
// (with the mount prefix), the topic as it goes on the wire.
//
// Quote a list item that holds ": " ("PO: dias úteis"): unquoted, YAML reads it as a map.

import fs from "node:fs";
import path from "node:path";
import { parseYaml, scalarToYaml } from "./yaml.mjs";

export const STATUSES = ["inferred", "confirmed", "wrong", "proposed"];
export const CONFIDENCE = ["high", "medium", "low"];
// What a concept is: a thing with an identity that lasts (entity), a measure or a description
// with no identity of its own (value), a thing that happens at a moment (event), or a part that
// a person or a system plays (role). The ontologist decides; the CLI checks the word.
export const CONCEPT_KINDS = ["entity", "value", "event", "role"];
export const RISKS = ["high", "medium", "low"];
export const FIT_KINDS = ["breaks", "fits", "new", "ambiguous"];
export const CONTEXT_EXT = ".yaml";
export const CONTEXTS_FILE = "contexts.yaml";
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const REF_RE = /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)?$/;
const CARD_RE = /^(\d+|n|\*)(\.\.(\d+|n|\*))?$/;

export class KnowledgeError extends Error {}

// One evidence line: "repo:path:line [unit] note". `code` is the graph key: the file and the
// unit, with no line, so two rules that use one method meet at one node.
export function parseEvidence(s) {
  const m = String(s).trim().match(/^([\w.-]+):([^\s:]+)(?::(\d+)(?:-(\d+))?)?\s*(?:\[([^\]]+)\])?\s*([^]*)$/);
  if (!m) return { ref: String(s).trim(), repo: null, path: null, line: null, symbol: null, file: null, code: null, note: "" };
  const file = `${m[1]}:${m[2]}`, symbol = m[5] ? m[5].trim() : null;
  return { ref: `${file}${m[3] ? ":" + m[3] + (m[4] ? "-" + m[4] : "") : ""}`, repo: m[1], path: m[2], line: m[3] ? Number(m[3]) : null, symbol, file, code: symbol ? `${file}#${symbol}` : file, note: m[6].trim() };
}

// "breaks <context>/<rule> | reason", "fits <ref> | reason", "new | reason", "ambiguous | reason"
export function parseFit(s) {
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
// stands for both sides (a query: "which contexts touch this event?"). Returns null when the
// text does not start with a direction or a kind.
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

// One port line: "<in|out> <kind> <name> [@system] | <evidence>". `problems` holds what the
// check refuses; the parse never throws, so one bad port does not hide a file.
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

// ------------------------------------------------------------------ context files

// The fields each element may have. A field that is not here is an error: a typo would
// otherwise drop a value with no sign.
const FIELDS = {
  context: ["context", "name", "language", "repos", "inferred", "description", "ports", "concepts", "rules"],
  concept: ["id", "name", "kind", "synonyms", "avoid", "distinct", "definition", "status", "confidence", "lives", "attributes", "relations", "states", "transitions", "notes", "dev"],
  attribute: ["id", "name", "meaning", "status", "confidence", "evidence", "notes", "dev"],
  relation: ["id", "name", "to", "cardinality", "status", "confidence", "evidence", "notes", "dev"],
  state: ["id", "name", "notes"],
  transition: ["id", "from", "to", "trigger", "status", "confidence", "evidence", "notes", "dev"],
  rule: ["id", "about", "statement", "status", "suspect", "confidence", "evidence", "tests", "suspects", "notes", "dev", "fits", "examples"],
  example: ["case", "given", "then"],
};
const SUBS = { attributes: "attribute", relations: "relation", states: "state", transitions: "transition" };
const isMap = v => v !== null && typeof v === "object" && !Array.isArray(v);
const text = v => (v === undefined || v === null ? "" : String(v).trim());

// Parse one context file. id: the file's name without .yaml. Throws a KnowledgeError when the
// YAML does not parse; every other problem goes into `problems`, so the check reports them all.
export function parseContext(src, id = "context") {
  let doc;
  try { doc = parseYaml(String(src).replace(/^﻿/, "")); }
  catch (e) { throw new KnowledgeError(`${id}${CONTEXT_EXT}: ${e.message}`); }
  if (!isMap(doc)) throw new KnowledgeError(`${id}${CONTEXT_EXT}: not a map of fields`);
  const P = [];
  const fields = (o, kind, where) => { for (const k of Object.keys(o)) if (!FIELDS[kind].includes(k)) P.push(`${where}: unknown field "${k}"; a ${kind} has ${FIELDS[kind].join(", ")}`); };
  const list = (v, where, field) => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) { P.push(`${where}: ${field} must be a list`); return []; }
    return v;
  };
  const lines = (v, where, field) => list(v, where, field).flatMap(x => {
    if (isMap(x) || Array.isArray(x)) { P.push(`${where}: each ${field} line is text; quote a line that holds ": "`); return []; }
    return [String(x)];
  });
  const evidence = (v, where, field = "evidence") => lines(v, where, field).map(parseEvidence);

  fields(doc, "context", id);
  if (doc.context !== undefined && text(doc.context) !== id) P.push(`${id}: context "${text(doc.context)}" is not the file's name; the file is ${id}${CONTEXT_EXT}`);
  if (!ID_RE.test(id)) P.push(`${id}: the file's name is the context id: a-z, 0-9, and -`);
  const repos = lines(doc.repos, id, "repos").map(x => { const [repo, sha] = x.split("@"); return { repo: repo.trim(), sha: sha ? sha.trim() : null }; });
  for (const r of repos) if (!r.sha) P.push(`${id}: repos "${r.repo}" has no commit; write repo@sha`);
  const ctx = {
    id, file: null, name: text(doc.name) || id, lang: text(doc.language) || null, description: text(doc.description),
    meta: { repos, inferred: text(doc.inferred) || null },
    ports: lines(doc.ports, id, "ports").map(parsePort), concepts: [], rules: [], problems: P,
  };
  for (const p of ctx.ports) for (const m of p.problems) P.push(`${id}: ${m}`);

  const seen = new Map(); // full id -> kind, for one context
  const element = (o, kind, where, fullId) => {
    fields(o, kind, where);
    if (!ID_RE.test(text(o.id))) P.push(`${where}: id must be a-z, 0-9, and -`);
    if (seen.has(fullId)) P.push(`${fullId}: two elements have this id`);
    seen.set(fullId, kind);
    const status = o.status === undefined || o.status === null ? "inferred" : text(o.status);
    if (!STATUSES.includes(status)) P.push(`${fullId}: status "${status}" is not one of ${STATUSES.join(", ")}`);
    const confidence = o.confidence === undefined || o.confidence === null ? null : text(o.confidence);
    if (confidence !== null && !CONFIDENCE.includes(confidence)) P.push(`${fullId}: confidence "${confidence}" is not one of ${CONFIDENCE.join(", ")}`);
    return { id: fullId, key: text(o.id), kind, context: id, status, confidence, notes: lines(o.notes, fullId, "notes"), dev: lines(o.dev, fullId, "dev") };
  };
  const needEvidence = (el, ev, field = "evidence") => { if (el.status !== "proposed" && !ev.length) P.push(`${el.id}: no ${field}`); };

  for (const [i, c] of list(doc.concepts, id, "concepts").entries()) {
    if (!isMap(c)) { P.push(`${id}: concept #${i + 1} is not a map`); continue; }
    const cid = `${id}/${text(c.id)}`;
    const el = element(c, "concept", `${id}: concept ${text(c.id) || "#" + (i + 1)}`, cid);
    Object.assign(el, {
      name: text(c.name) || text(c.id), type: text(c.kind), definition: text(c.definition),
      synonyms: lines(c.synonyms, cid, "synonyms"), avoid: lines(c.avoid, cid, "avoid"), distinct: lines(c.distinct, cid, "distinct"),
      lives: evidence(c.lives, cid, "lives"), attributes: [], relations: [], states: [], transitions: [],
    });
    if (!el.definition) P.push(`${cid}: no definition`);
    // The YAML field is "kind"; on the element, "kind" is already "concept", so it reads as "type".
    if (!CONCEPT_KINDS.includes(el.type)) P.push(`${cid}: kind "${el.type}" is not one of ${CONCEPT_KINDS.join(", ")}`);
    needEvidence(el, el.lives, "lives: where it lives in the code");
    for (const [field, kind] of Object.entries(SUBS)) {
      for (const [j, s] of list(c[field], cid, field).entries()) {
        if (!isMap(s)) { P.push(`${cid}: ${kind} #${j + 1} is not a map`); continue; }
        const sid = `${cid}.${text(s.id)}`;
        const sub = element(s, kind, `${cid}: ${kind} ${text(s.id) || "#" + (j + 1)}`, sid);
        sub.concept = cid;
        sub.name = text(s.name) || text(s.id);
        if (kind !== "state") sub.evidence = evidence(s.evidence, sid);
        else sub.evidence = [];
        if (kind === "attribute") { sub.meaning = text(s.meaning); if (!sub.meaning) P.push(`${sid}: no meaning`); }
        if (kind === "relation") {
          const to = text(s.to);
          if (!REF_RE.test(to)) P.push(`${sid}: to "${to}" is not a concept id, or <context>/<concept>`);
          sub.to = to.includes("/") ? to : `${id}/${to}`;
          sub.cardinality = text(s.cardinality) || null;
          if (sub.cardinality && !CARD_RE.test(sub.cardinality)) P.push(`${sid}: cardinality "${sub.cardinality}" is not 1, 0..1, 1..n, or 0..n`);
        }
        if (kind === "transition") { sub.from = text(s.from); sub.to = text(s.to); sub.trigger = text(s.trigger); }
        if (kind !== "state") needEvidence(sub, sub.evidence);
        el[field].push(sub);
      }
    }
    const states = new Set(el.states.map(s => s.key));
    for (const t of el.transitions) for (const end of ["from", "to"])
      if (!states.has(t[end])) P.push(`${t.id}: ${end} "${t[end]}" is not a state of ${cid}`);
    ctx.concepts.push(el);
  }

  for (const [i, r] of list(doc.rules, id, "rules").entries()) {
    if (!isMap(r)) { P.push(`${id}: rule #${i + 1} is not a map`); continue; }
    const rid = `${id}/${text(r.id)}`;
    const el = element(r, "rule", `${id}: rule ${text(r.id) || "#" + (i + 1)}`, rid);
    if (r.suspect !== undefined && r.suspect !== null && typeof r.suspect !== "boolean") P.push(`${rid}: suspect is true or false`);
    Object.assign(el, {
      statement: text(r.statement), about: text(r.about) ? `${id}/${text(r.about)}` : null, suspect: r.suspect === true,
      evidence: evidence(r.evidence, rid), tests: evidence(r.tests, rid, "tests"), suspects: lines(r.suspects, rid, "suspects"), fits: lines(r.fits, rid, "fits").map(parseFit), examples: [],
    });
    if (!el.statement) P.push(`${rid}: no statement`);
    if (!el.about) P.push(`${rid}: no about: the concept, attribute, or transition the rule is about`);
    if (el.suspect && !el.suspects.length) P.push(`${rid}: suspect with no suspects line that says why`);
    // A rule's confidence is high only when a test checks it: the model's own sense of certainty
    // was high for nearly every rule, so the word carried nothing for the expert.
    if (el.confidence === "high" && !el.tests.length) P.push(`${rid}: confidence high needs a tests line: a test case that checks the rule; with none, the confidence is medium or low`);
    if (el.status === "proposed" && !el.fits.length) P.push(`${rid}: proposed with no fits line`);
    for (const f of el.fits) if (!FIT_KINDS.includes(f.kind)) P.push(`${rid}: fit "${f.kind}" is not ${FIT_KINDS.join(", ")}`);
    needEvidence(el, el.evidence);
    for (const [j, x] of list(r.examples, rid, "examples").entries()) {
      const where = `${rid}: example #${j + 1}`;
      if (!isMap(x)) { P.push(`${where} is not a map`); continue; }
      fields(x, "example", where);
      const values = (v, k) => {
        if (!isMap(v) || !Object.keys(v).length) { P.push(`${where}: ${k} must be a block map of concrete values`); return {}; }
        return Object.fromEntries(Object.entries(v).map(([a, b]) => [a, isMap(b) || Array.isArray(b) ? JSON.stringify(b) : text(b)]));
      };
      const ex = { case: text(x.case), given: values(x.given, "given"), then: values(x.then, "then") };
      if (!ex.case) P.push(`${where}: no case`);
      el.examples.push(ex);
    }
    if (!el.examples.length) P.push(`${rid}: no example with concrete values`);
    ctx.rules.push(el);
  }

  // A rule is about something of this context: a concept, or one of its attributes or transitions.
  const ids = new Map(elementsOf(ctx).map(e => [e.id, e.kind]));
  for (const r of ctx.rules) if (r.about) {
    const k = ids.get(r.about);
    if (!["concept", "attribute", "transition"].includes(k)) P.push(`${r.id}: about "${r.about.slice(id.length + 1)}" is not a concept, an attribute, or a transition of ${id}`);
  }
  for (const c of ctx.concepts) for (const rel of c.relations)
    if (rel.to.startsWith(id + "/") && ids.get(rel.to) !== "concept") P.push(`${rel.id}: to "${rel.to.slice(id.length + 1)}" is not a concept of ${id}`);
  return ctx;
}

// Every element of a context, flat: concepts, their parts, and rules.
export function elementsOf(ctx) {
  const out = [];
  for (const c of ctx.concepts) { out.push(c); for (const f of Object.keys(SUBS)) out.push(...c[f]); }
  out.push(...ctx.rules);
  return out;
}

// The evidence of an element: where a concept lives, or the element's own evidence lines.
export const evidenceOf = el => (el.kind === "concept" ? el.lives : el.evidence || []);
// The concept an element belongs to: itself, its concept, or the concept a rule is about.
const conceptOf = (el, ids) => el.kind === "concept" ? el.id : el.concept || (el.about ? (ids.get(el.about)?.concept || el.about) : null);

// Read every knowledge/<context>.yaml file. Returns { contexts, errors }: one bad file does not
// hide the others, and a file's problems are errors.
export function readKnowledge(dir) {
  const contexts = [], errors = [];
  if (!fs.existsSync(dir)) return { contexts, errors };
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith(CONTEXT_EXT) && n !== CONTEXTS_FILE).sort()) {
    try {
      const c = parseContext(fs.readFileSync(path.join(dir, name), "utf8"), name.slice(0, -CONTEXT_EXT.length));
      c.file = name;
      contexts.push(c);
      errors.push(...c.problems);
    } catch (e) { errors.push(e instanceof KnowledgeError ? e.message : `${name}: ${e.message}`); }
  }
  return { contexts, errors };
}

// ------------------------------------------------------------------ catalog

// knowledge/contexts.yaml: the product's contexts, as /alper:knowledge's catalog mode cut them.
// A context's id is the name of its file once it is discovered: knowledge/<id>.yaml.
//
//   contexts:
//     - id: checkout
//       name: Checkout
//       risk: high                       high | medium | low
//       why: decides money; 2 deciding units with no test; 14 commits in 90 days
//       entries:
//         - "api:src/routes/cart.ts:40 [CartController.quote] POST /cart/quote"
//       concepts: [Carrinho, Frete]      optional: the candidate concepts the explorers found
//       ports:                           optional: the context's "in" ports, in the port format
//         - "in http POST /cart/quote | api:src/routes/cart.ts:40 [CartController.quote]"
//       leads:                           optional: findings that another context's discovery made here
//         - "api:src/shipping/zones.ts:12 [Zones.of] the end date is midnight, so the last day drops out"
//
// A lead waits for this context's discovery: it becomes an element, a suspect, or a dev line,
// or the discovery says why not, and takes it out of the list.
export function readCatalog(dir) {
  const file = path.join(dir, CONTEXTS_FILE);
  if (!fs.existsSync(file)) return { exists: false, contexts: [], errors: [] };
  let doc;
  try { doc = parseYaml(fs.readFileSync(file, "utf8")) || {}; }
  catch (e) { return { exists: true, contexts: [], errors: [`${CONTEXTS_FILE}: ${e.message}`] }; }
  const errors = [], seen = new Set();
  const contexts = (Array.isArray(doc.contexts) ? doc.contexts : []).map((w, i) => {
    const id = String(w?.id ?? "");
    const where = `${CONTEXTS_FILE}: context ${id || "#" + (i + 1)}`;
    if (!ID_RE.test(id)) errors.push(`${where}: id must be a-z, 0-9, and -`);
    if (seen.has(id)) errors.push(`${where}: two contexts have this id`);
    seen.add(id);
    if (!w?.name) errors.push(`${where}: no name`);
    const risk = RISKS.includes(w?.risk) ? w.risk : null;
    if (!risk) errors.push(`${where}: risk must be high, medium, or low`);
    const entries = (Array.isArray(w?.entries) ? w.entries : []).map(e => parseEvidence(String(e)));
    if (!entries.length) errors.push(`${where}: no entries`);
    for (const k of ["leads", "ports", "concepts"]) if (w?.[k] !== undefined && w[k] !== null && !Array.isArray(w[k])) errors.push(`${where}: ${k} must be a list`);
    const leads = (Array.isArray(w?.leads) ? w.leads : []).map(e => parseEvidence(String(e)));
    const ports = (Array.isArray(w?.ports) ? w.ports : []).map(e => parsePort(String(e)));
    for (const p of ports) for (const m of p.problems) errors.push(`${where}: ${m}`);
    const concepts = (Array.isArray(w?.concepts) ? w.concepts : []).map(String);
    return { id, name: String(w?.name ?? id), risk: risk || "low", why: w?.why ? String(w.why) : "", entries, ports, leads, concepts };
  });
  if (!Array.isArray(doc.contexts)) errors.push(`${CONTEXTS_FILE}: no "contexts:" list`);
  return { exists: true, contexts, errors };
}

// ------------------------------------------------------------------ graph and state

const codeNode = e => ({ id: `c:${e.code}`, kind: "code", label: e.symbol || e.path.split("/").pop(), ref: e.code, repo: e.repo, path: e.path, symbol: e.symbol });

// The graph: contexts, concepts, rules, code units, and ports are nodes. A context holds its
// concepts; a rule hangs on the concept it is about; a relation is an edge between two concepts,
// also across contexts. Each element points at the code units of its evidence, through its
// concept or its rule: two elements that use one unit meet at that unit, where one rule can
// break another. A proposed rule's fit that names another rule is an edge of its own. A port
// links to each context that serves or calls it, in the direction the data goes. A context of
// the catalog that nobody discovered yet is a grey node on the code units of its entry points.
export function buildGraph(contexts, catalog = []) {
  const nodes = [], links = [], byId = new Map();
  const add = n => { if (!byId.has(n.id)) { byId.set(n.id, n); nodes.push(n); } return byId.get(n.id); };
  const linked = new Set();
  const uses = (from, ev, kind = "uses") => {
    for (const e of ev) {
      if (!e.code || linked.has(`${from} ${e.code}`)) continue;
      linked.add(`${from} ${e.code}`); add(codeNode(e)); links.push({ source: from, target: `c:${e.code}`, kind });
    }
  };
  const portLinks = (owner, ports) => {
    const seen = new Set();
    for (const p of ports || []) {
      if (!p.key || !p.dir || seen.has(p.dir + " " + p.key)) continue;
      seen.add(p.dir + " " + p.key);
      add({ id: `p:${p.key}`, kind: "port", label: p.name, ref: p.key, portKind: p.kind, system: p.system });
      links.push(p.dir === "out" ? { source: owner, target: `p:${p.key}`, kind: "out" } : { source: `p:${p.key}`, target: owner, kind: "in" });
    }
  };
  const all = new Map(contexts.flatMap(c => elementsOf(c)).map(e => [e.id, e]));
  for (const c of contexts) {
    add({ id: `x:${c.id}`, kind: "context", label: c.name, ref: c.id });
    portLinks(`x:${c.id}`, c.ports);
    for (const k of c.concepts) {
      add({ id: `k:${k.id}`, kind: "concept", label: k.name, ref: k.id, status: k.status, type: k.type });
      links.push({ source: `x:${c.id}`, target: `k:${k.id}`, kind: "holds" });
      uses(`k:${k.id}`, [...k.lives, ...k.attributes.flatMap(a => a.evidence), ...k.transitions.flatMap(t => t.evidence)]);
    }
  }
  for (const c of contexts) {
    for (const k of c.concepts) for (const rel of k.relations) {
      if (all.get(rel.to)?.kind !== "concept") continue;
      links.push({ source: `k:${k.id}`, target: `k:${rel.to}`, kind: "relation", label: rel.name, ref: rel.id, status: rel.status });
      uses(`k:${k.id}`, rel.evidence);
    }
    for (const r of c.rules) {
      add({ id: `r:${r.id}`, kind: "rule", label: r.statement, ref: r.id, status: r.status, suspect: r.suspect });
      const on = conceptOf(r, all);
      links.push(on && all.has(on) ? { source: `k:${on}`, target: `r:${r.id}`, kind: "about" } : { source: `x:${c.id}`, target: `r:${r.id}`, kind: "holds" });
      uses(`r:${r.id}`, r.evidence);
      for (const f of r.fits) if (f.ref && all.get(f.ref)?.kind === "rule" && (f.kind === "breaks" || f.kind === "fits"))
        links.push({ source: `r:${r.id}`, target: `r:${f.ref}`, kind: f.kind });
    }
  }
  const discovered = new Set(contexts.map(c => c.id));
  for (const w of catalog) {
    if (discovered.has(w.id)) continue;
    add({ id: `w:${w.id}`, kind: "catalog", label: w.name, ref: w.id, risk: w.risk });
    uses(`w:${w.id}`, w.entries, "touches");
    portLinks(`w:${w.id}`, w.ports);
  }
  return { nodes, links };
}

// Each port key, with every context on each side: { key: { in: [owner], out: [owner] } }. An
// owner is { context } for a discovered context, or { context, catalog: true } for a context of
// the catalog only. A discovered context's file wins over its catalog entry, as in the graph.
export function portIndex(contexts, catalog = []) {
  const idx = new Map();
  const put = (owner, p) => {
    if (!p.key || !p.dir) return;
    if (!idx.has(p.key)) idx.set(p.key, { kind: p.kind, name: p.name, system: p.system, in: [], out: [] });
    const side = idx.get(p.key)[p.dir];
    if (!side.some(o => o.context === owner.context)) side.push({ ...owner, evidence: p.evidence ? p.evidence.ref : null });
  };
  const discovered = new Set(contexts.map(c => c.id));
  for (const c of contexts) for (const p of c.ports || []) put({ context: c.id }, p);
  for (const w of catalog) if (!discovered.has(w.id)) for (const p of w.ports || []) put({ context: w.id, catalog: true }, p);
  return idx;
}

// The ports with no peer in the hub: an event that nobody here publishes, or an "out" port
// that nothing here serves or consumes. An "in" route, operation, webhook, or job needs no peer
// (a client outside the hub calls it), and a port to an @system lives outside the hub.
// Until most contexts are discovered, most ports have no known peer: a warning, not an error.
export function unmatchedPorts(idx) {
  const list = [];
  for (const [key, e] of idx) {
    if (e.system) continue;
    if (e.in.length && !e.out.length && !OPEN_IN.has(e.kind)) list.push({ key, dir: "in", owners: e.in, missing: "a context that publishes or calls it" });
    if (e.out.length && !e.in.length) list.push({ key, dir: "out", owners: e.out, missing: "a context that serves or consumes it" });
  }
  return list;
}

// The relations whose target is in no context of the hub: the other context is not discovered,
// or it has no such concept. A warning, as a port with no peer is.
export function danglingRelations(contexts) {
  const concepts = new Set(contexts.flatMap(c => c.concepts.map(k => k.id)));
  return contexts.flatMap(c => c.concepts.flatMap(k => k.relations)).filter(r => !concepts.has(r.to));
}

export function summarize(contexts, catalog = []) {
  const status = () => Object.fromEntries(STATUSES.map(s => [s, 0]));
  const s = { contexts: contexts.length, concepts: 0, attributes: 0, relations: 0, states: 0, transitions: 0, rules: 0, examples: 0, suspects: 0, tested: 0, dev: 0, rulesBy: status(), relationsBy: status(), conceptsBy: Object.fromEntries(CONCEPT_KINDS.map(k => [k, 0])) };
  for (const c of contexts) for (const e of elementsOf(c)) {
    s[e.kind + "s"]++;
    s.dev += e.dev.length;
    if (e.kind === "rule") { s.rulesBy[e.status]++; s.examples += e.examples.length; if (e.suspect) s.suspects++; if (e.tests.length) s.tested++; }
    if (e.kind === "relation") s.relationsBy[e.status]++;
    if (e.kind === "concept" && e.type in s.conceptsBy) s.conceptsBy[e.type]++;
  }
  const ids = new Set(contexts.map(c => c.id));
  const idx = portIndex(contexts, catalog);
  return {
    ...s, catalog: catalog.length, discovered: catalog.filter(w => ids.has(w.id)).length,
    leads: catalog.reduce((n, w) => n + w.leads.length, 0),
    stale: contexts.filter(c => c.stale && c.stale.length).length,
    ports: idx.size, unmatched: unmatchedPorts(idx).length,
  };
}

// What the state reader puts in the hub state: the dashboard's Knowledge view reads it.
// head(repo): the repo's current commit on this machine, or null. A context whose repo moved
// on since it was inferred is stale: its elements may no longer hold.
export function knowledgeState(dir, { head = () => null } = {}) {
  const { contexts, errors } = readKnowledge(dir);
  const cat = readCatalog(dir);
  for (const c of contexts) {
    c.stale = [];
    for (const { repo, sha } of c.meta.repos) {
      const now = sha ? head(repo) : null;
      if (now && !now.startsWith(sha) && !sha.startsWith(now)) c.stale.push({ repo, was: sha, now: now.slice(0, Math.max(sha.length, 7)) });
    }
  }
  const byId = new Map(cat.contexts.map(w => [w.id, w]));
  for (const c of contexts) c.entry = byId.get(c.id) || null;
  const catalog = cat.contexts.map(w => ({ ...w, discovered: contexts.some(c => c.id === w.id) }));
  return { contexts, catalog, graph: buildGraph(contexts, catalog), summary: summarize(contexts, catalog), errors: [...errors, ...cat.errors] };
}

// ------------------------------------------------------------------ check

// The last name in a code unit, the one that its file must hold, in the notation of any
// language: "Credits::X#call?" -> "call?", "billing.Invoice.total" -> "total",
// "(*Invoice).Total" -> "Total", "Billing.total/2" -> "total", "App\Svc->run()" -> "run".
export const unitName = symbol => String(symbol).replace(/\/\d+$/, "").replace(/\(\)$/, "")
  .split(/::|#|\.|->|\\/).map(s => s.replace(/^[(*&\s]+|[)\s]+$/g, "")).filter(Boolean).pop() || "";

// Check the hub's knowledge against the repos on this machine. An error is a fact that does
// not hold (a field, an id, a file, a line, or a unit that is not there); a warning is a repo
// that moved on, a relation or a port with no peer in the hub. repoDirs: { name: absolute
// path }. head(dir): the repo's current commit, or null. only: one context id.
export function checkKnowledge(dir, { repoDirs, head = () => null, only = null }) {
  const { contexts, errors: parse } = readKnowledge(dir);
  const errors = only ? parse.filter(e => e.startsWith(only + "/") || e.startsWith(only + ":") || e.startsWith(only + CONTEXT_EXT)) : [...parse];
  const warnings = [];
  const cache = new Map();
  const fileLines = file => {
    if (!cache.has(file)) cache.set(file, fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file, "utf8").split(/\r?\n/) : null);
    return cache.get(file);
  };
  function checkEvidence(where, e) {
    if (!e.file) { errors.push(`${where}: evidence "${e.ref}" is not repo:path:line`); return; }
    if (!repoDirs[e.repo]) { errors.push(`${where}: ${e.ref}: no local path for repo "${e.repo}"`); return; }
    const t = fileLines(path.join(repoDirs[e.repo], e.path));
    if (!t) { errors.push(`${where}: ${e.ref}: the file is not there`); return; }
    const end = Number((e.ref.match(/-(\d+)$/) || [])[1] || e.line || 0);
    if (e.line && (e.line > t.length || end > t.length || end < e.line)) errors.push(`${where}: ${e.ref}: the file has ${t.length} lines`);
    if (e.symbol && !t.join("\n").includes(unitName(e.symbol))) errors.push(`${where}: ${e.ref}: "${unitName(e.symbol)}" (from [${e.symbol}]) is not in the file`);
    if (!e.symbol) warnings.push(`${where}: ${e.ref}: no [code unit]; the graph links it by file`);
  }
  const shown = only ? contexts.filter(c => c.id === only) : contexts;
  if (only && !shown.length && !errors.length) errors.push(`${only}: no knowledge/${only}${CONTEXT_EXT}`);
  const rules = new Set(contexts.flatMap(c => c.rules.map(r => r.id)));
  for (const c of shown) {
    for (const { repo, sha } of c.meta.repos) {
      if (!repoDirs[repo]) { errors.push(`${c.id}: repos names "${repo}", which has no local path in this hub`); continue; }
      const now = head(repoDirs[repo]);
      if (sha && now && !now.startsWith(sha) && !sha.startsWith(now)) warnings.push(`${c.id}: ${repo} moved from ${sha} to ${now.slice(0, sha.length)} since the file was inferred`);
    }
    // A context of proposed concepts only (a brainstorm's terms, before the code) read no repo.
    const inferred = elementsOf(c).some(e => e.kind !== "state" && e.status !== "proposed");
    if (!c.meta.repos.length && inferred) errors.push(`${c.id}: no repos line with the commit of each repo`);
    for (const p of c.ports) if (p.evidence) checkEvidence(`${c.id} port ${p.dir || "?"} ${p.key || p.name}`, p.evidence);
    for (const e of elementsOf(c)) {
      for (const ev of evidenceOf(e)) checkEvidence(e.id, ev);
      for (const ev of e.tests || []) checkEvidence(`${e.id} test`, ev);
      if (e.kind === "rule") for (const f of e.fits)
        if ((f.kind === "breaks" || f.kind === "fits") && !rules.has(f.ref)) errors.push(`${e.id}: fit names "${f.ref}", which is not a rule id`);
    }
  }
  for (const r of danglingRelations(contexts))
    if (!only || r.context === only) warnings.push(`${r.id}: to ${r.to}: no such concept in the hub yet. Discover that context, or fix the id`);
  const cat = readCatalog(dir);
  if (!only) {
    errors.push(...cat.errors);
    for (const w of cat.contexts) {
      for (const e of w.entries) checkEvidence(`context ${w.id}`, e);
      for (const e of w.leads) checkEvidence(`context ${w.id} lead`, e);
      for (const p of w.ports) if (p.evidence) checkEvidence(`context ${w.id} port ${p.dir || "?"} ${p.key || p.name}`, p.evidence);
    }
    if (cat.exists) for (const c of contexts) if (!cat.contexts.some(w => w.id === c.id)) warnings.push(`${c.id}: not in ${CONTEXTS_FILE}; add it, so the catalog stays complete`);
  }
  const who = o => (o.catalog ? `${o.context} (catalog)` : o.context);
  for (const u of unmatchedPorts(portIndex(contexts, cat.contexts)))
    if (!only || u.owners.some(o => o.context === only))
      warnings.push(`port ${u.dir} ${u.key} (${u.owners.map(who).join(", ")}): no peer in the hub; no context found is ${u.missing}. Discover that context, or add @<system> when the peer is outside the hub`);
  const counted = shown.flatMap(elementsOf);
  return { contexts: shown.length, elements: counted.length, rules: counted.filter(e => e.kind === "rule").length, errors, warnings };
}

// ------------------------------------------------------------------ set

const indentOf = s => s.match(/^ */)[0].length;
const blankLine = s => /^\s*(#.*)?$/.test(s);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The field "key:" among the fields at indent fi in lines [from, to): { at, end, inline }. The
// first field of a list item sits on its "- " line, at fi - 2.
function findField(L, from, to, fi, key) {
  const re = new RegExp(`^${esc(key)}:(?:\\s+(.*))?$`);
  for (let i = from; i < to; i++) {
    if (blankLine(L[i])) continue;
    const ind = indentOf(L[i]);
    let t = null;
    if (ind === fi) t = L[i].slice(fi);
    else if (i === from && ind === fi - 2 && L[i].slice(ind).startsWith("- ")) t = L[i].slice(fi);
    if (t === null) continue;
    const m = t.match(re);
    if (!m) continue;
    let j = i + 1;
    while (j < to && (blankLine(L[j]) || indentOf(L[j]) > fi || (indentOf(L[j]) === fi && L[j].slice(fi).startsWith("- ")))) j++;
    while (j > i + 1 && blankLine(L[j - 1])) j--;
    return { at: i, end: j, inline: (m[1] || "").replace(/\s+#.*$/, "").trim() };
  }
  return null;
}

// The list item with this id under a field that holds a list: { start, end, fi }.
function findItem(L, f, id) {
  let ind = null;
  const starts = [];
  for (let i = f.at + 1; i < f.end; i++) {
    if (blankLine(L[i])) continue;
    const n = indentOf(L[i]);
    if (ind === null && L[i].slice(n).startsWith("- ")) ind = n;
    if (n === ind && L[i].slice(n).startsWith("- ")) starts.push(i);
  }
  const idRe = new RegExp(`^id:\\s*["']?${esc(id)}["']?\\s*(#.*)?$`);
  for (let k = 0; k < starts.length; k++) {
    let end = k + 1 < starts.length ? starts[k + 1] : f.end;
    while (end > starts[k] + 1 && blankLine(L[end - 1])) end--;
    const fi = ind + 2;
    const own = findField(L, starts[k], end, fi, "id");
    if (own && idRe.test(L[own.at].slice(fi))) return { start: starts[k], end, fi };
  }
  return null;
}

// Change one element's status, suspect flag (rules only), or notes, in place: the other lines
// of the file stay as they are. id: "<context>/<concept or rule>" or "<context>/<concept>.<part>".
export function setElement(dir, id, { status = null, suspect = null, note = null } = {}) {
  const m = String(id).match(/^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)(?:\.([a-z0-9][a-z0-9-]*))?$/);
  if (!m) throw new KnowledgeError(`"${id}" is not <context>/<element> or <context>/<concept>.<part>`);
  const [, cid, top, part] = m;
  const file = path.join(dir, `${cid}${CONTEXT_EXT}`);
  if (!fs.existsSync(file)) throw new KnowledgeError(`no knowledge/${cid}${CONTEXT_EXT}`);
  if (status && !STATUSES.includes(status)) throw new KnowledgeError(`status must be one of ${STATUSES.join(", ")}`);
  const src = fs.readFileSync(file, "utf8");
  const before = parseContext(src, cid);
  const el = elementsOf(before).find(e => e.id === id);
  if (!el) throw new KnowledgeError(`no element ${id} in knowledge/${cid}${CONTEXT_EXT}`);
  if (suspect !== null && el.kind !== "rule") throw new KnowledgeError(`${id} is a ${el.kind}; only a rule has the suspect flag`);
  if (status && el.kind === "state") throw new KnowledgeError(`${id} is a state; a state has no status`);

  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  const L = src.split(/\r?\n/);
  const section = el.kind === "rule" ? "rules" : "concepts";
  const top0 = findField(L, 0, L.length, 0, section);
  let item = top0 && findItem(L, top0, top);
  if (item && part) {
    const field = Object.keys(SUBS).find(f => SUBS[f] === el.kind);
    const sub = findField(L, item.start, item.end, item.fi, field);
    item = sub && findItem(L, sub, part);
  }
  if (!item) throw new KnowledgeError(`${id}: its lines are not in a form the CLI can change; write each element as "- id: ..." in a block list`);
  const pad = " ".repeat(item.fi);
  const idLine = findField(L, item.start, item.end, item.fi, "id").at;
  // Each change shifts the lines after it, so apply them from the bottom up.
  const edits = [];
  const setScalar = (key, value) => {
    const f = findField(L, item.start, item.end, item.fi, key);
    if (f) edits.push({ at: f.at, del: f.end - f.at, add: [L[f.at].slice(0, item.fi) + `${key}: ${value}`] });
    else edits.push({ at: idLine + 1, del: 0, add: [`${pad}${key}: ${value}`] });
  };
  if (status) setScalar("status", status);
  if (suspect !== null) setScalar("suspect", suspect ? "true" : "false");
  if (note) {
    const line = scalarToYaml(note.replace(/\s*\r?\n\s*/g, " ").trim());
    const f = findField(L, item.start, item.end, item.fi, "notes");
    if (!f) edits.push({ at: item.end, del: 0, add: [`${pad}notes:`, `${pad}  - ${line}`] });
    else if (f.inline) edits.push({ at: f.at, del: f.end - f.at, add: [L[f.at].slice(0, item.fi) + "notes:", ...el.notes.map(n => `${pad}  - ${scalarToYaml(n)}`), `${pad}  - ${line}`] });
    else edits.push({ at: f.end, del: 0, add: [`${pad}  - ${line}`] });
  }
  edits.sort((a, b) => b.at - a.at);
  for (const e of edits) L.splice(e.at, e.del, ...e.add);
  const out = L.join(eol);
  const after = elementsOf(parseContext(out, cid)).find(e => e.id === id);
  const want = (status || el.status) === after?.status && (suspect === null || after.suspect === suspect) && after.notes.length === el.notes.length + (note ? 1 : 0);
  if (!want) throw new KnowledgeError(`${id}: the change did not read back as written; the file is unchanged`);
  fs.writeFileSync(file, out);
  return { element: id, kind: after.kind, status: after.status, ...(after.kind === "rule" ? { suspect: after.suspect } : {}), notes: after.notes.length, file };
}

// ------------------------------------------------------------------ glossary

// GLOSSARY.md is generated from the ontology: one row for each concept that is not wrong, sorted
// by its name. The status column tells the reader which terms the expert confirmed.
const cell = s => String(s).replace(/\s*\r?\n\s*/g, " ").replace(/\|/g, "\\|").trim();
export function glossaryMarkdown(contexts) {
  const terms = contexts.flatMap(c => c.concepts.filter(k => k.status !== "wrong").map(k => ({ ...k, ctx: c.name })))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const rows = terms.map(k => `| ${[k.name, k.type, k.definition, k.avoid.join(", "), k.synonyms.join(", "), k.distinct.join(", "), k.ctx, k.status].map(cell).join(" | ")} |`);
  return [
    "# Product glossary",
    "",
    "The product's own words: one row for each concept of the ontology in `knowledge/`. The CLI writes this file (`alper knowledge glossary`), so a change goes through a concept: `/alper:knowledge` infers it from the code, and `/alper:brainstorm` proposes it. Prototypes, specs, tickets, and code use these words.",
    "",
    "| Term | Kind | Meaning | Words to avoid | In the repos | Not to be confused with | Context | Status |",
    "|---|---|---|---|---|---|---|---|",
    ...rows,
    "",
  ].join("\n");
}

// ------------------------------------------------------------------ propose

const PROPOSE_FIELDS = ["name", "kind", "definition", "synonyms", "avoid", "distinct", "notes"];

// Record a term that a brainstorm settled as a proposed concept of a context: src is a YAML map
// of the fields in PROPOSE_FIELDS. A new context gets its file. A concept that is already
// proposed is replaced; one that the code holds (any other status) is refused, because the
// term then exists, and the brainstorm uses it.
export function proposeConcept(dir, id, src, { contextName = null } = {}) {
  const m = String(id).match(/^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/);
  if (!m) throw new KnowledgeError(`"${id}" is not <context>/<concept>`);
  const [, cid, key] = m;
  let doc;
  try { doc = parseYaml(String(src).replace(/^﻿/, "")); }
  catch (e) { throw new KnowledgeError(`the concept on stdin: ${e.message}`); }
  if (!isMap(doc)) throw new KnowledgeError(`the concept on stdin is not a map of fields: ${PROPOSE_FIELDS.join(", ")}`);
  for (const k of Object.keys(doc)) if (!PROPOSE_FIELDS.includes(k)) throw new KnowledgeError(`unknown field "${k}"; a proposed concept has ${PROPOSE_FIELDS.join(", ")}`);
  if (!text(doc.name)) throw new KnowledgeError("no name: the term as the product writes it");
  if (!text(doc.definition)) throw new KnowledgeError("no definition: the term's meaning in one sentence");
  if (!CONCEPT_KINDS.includes(text(doc.kind))) throw new KnowledgeError(`kind "${text(doc.kind)}" is not one of ${CONCEPT_KINDS.join(", ")}`);
  const listOf = k => {
    const v = doc[k];
    if (v === undefined || v === null) return [];
    const a = Array.isArray(v) ? v : [v];
    if (a.some(x => isMap(x) || Array.isArray(x))) throw new KnowledgeError(`each ${k} line is text`);
    return a.map(x => String(x).replace(/\s*\r?\n\s*/g, " ").trim()).filter(Boolean);
  };
  const one = v => String(v).replace(/\s*\r?\n\s*/g, " ").trim();

  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${cid}${CONTEXT_EXT}`);
  const created = !fs.existsSync(file);
  const src0 = created ? `context: ${cid}\nname: ${scalarToYaml(one(contextName || cid))}\n` : fs.readFileSync(file, "utf8");
  const before = parseContext(src0, cid);
  const old = before.concepts.find(c => c.id === id);
  if (old && old.status !== "proposed") throw new KnowledgeError(`${id} is already a concept (${old.status}); use its name, or add a note with knowledge set`);

  const eol = src0.includes("\r\n") ? "\r\n" : "\n";
  const L = src0.split(/\r?\n/);
  if (L.length && L[L.length - 1] === "") L.pop();
  const f = findField(L, 0, L.length, 0, "concepts");
  let ind = 2;
  if (f && !f.inline) for (let i = f.at + 1; i < f.end; i++) if (!blankLine(L[i])) { ind = indentOf(L[i]); break; }
  const pad = " ".repeat(ind + 2);
  const block = [`${" ".repeat(ind)}- id: ${key}`, `${pad}name: ${scalarToYaml(one(doc.name))}`, `${pad}kind: ${text(doc.kind)}`];
  for (const k of ["synonyms", "avoid", "distinct"]) {
    const v = listOf(k);
    if (v.length) block.push(`${pad}${k}:`, ...v.map(x => `${pad}  - ${scalarToYaml(x)}`));
  }
  block.push(`${pad}definition: ${scalarToYaml(one(doc.definition))}`, `${pad}status: proposed`);
  const notes = listOf("notes");
  if (notes.length) block.push(`${pad}notes:`, ...notes.map(x => `${pad}  - ${scalarToYaml(x)}`));

  if (old) {
    const item = f && !f.inline && findItem(L, f, key);
    if (!item) throw new KnowledgeError(`${id}: its lines are not in a form the CLI can change; write each concept as "- id: ..." in a block list`);
    L.splice(item.start, item.end - item.start, ...block);
  } else if (f && f.inline) {
    if (f.inline !== "[]") throw new KnowledgeError(`${cid}${CONTEXT_EXT}: concepts is not a block list`);
    L.splice(f.at, 1, "concepts:", ...block);
  } else if (f) {
    L.splice(f.end, 0, ...block);
  } else {
    const rules = findField(L, 0, L.length, 0, "rules");
    if (rules) L.splice(rules.at, 0, "concepts:", ...block, "");
    else L.push(...(L.length && !blankLine(L[L.length - 1]) ? [""] : []), "concepts:", ...block);
  }
  const out = L.join(eol) + eol;
  const after = parseContext(out, cid);
  const got = after.concepts.find(c => c.id === id);
  const mine = after.problems.filter(p => p.startsWith(id + ":") || p.startsWith(`${id}.`) || p.includes(`concept ${key}:`));
  if (!got || got.status !== "proposed" || mine.length || after.problems.length > before.problems.length)
    throw new KnowledgeError(`${id}: the concept did not read back as written (${[...mine, ...after.problems].slice(0, 3).join("; ") || "missing"}); the file is unchanged`);
  fs.writeFileSync(file, out);
  return { element: id, status: "proposed", replaced: !!old, created, file };
}

// ------------------------------------------------------------------ impact

// The changed lines of a diff from `git diff -U0 --no-renames`, for one repo: for each file,
// its hunks on the old side (the lines the evidence names, since the evidence was read before
// the change) and git's function context of each hunk. A new file has no old lines.
export function parseDiff(src, repo) {
  const files = [];
  let cur = null;
  for (const line of String(src).split(/\r?\n/)) {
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
const wordIn = (name, src) => !!name && new RegExp(`(^|[^\\w?!])${esc(name)}($|[^\\w?!])`).test(src);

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
  const hit = ev => {
    let m = null; const refs = [];
    for (const e of ev) {
      const x = matchEvidence(e, where);
      if (x) { m = best(m, x); refs.push(`${e.ref}${e.symbol ? " [" + e.symbol + "]" : ""}`); note(e, x); }
    }
    return m ? { match: m, evidence: [...new Set(refs)] } : null;
  };
  const rank = r => STRENGTH[r.match] * 10 + (r.status === "confirmed" ? 3 : r.status === "wrong" ? 2 : r.suspect ? 1 : 0);

  const rules = [], relations = [], concepts = [];
  for (const c of k.contexts) {
    for (const r of c.rules) {
      const h = hit(r.evidence);
      if (h) rules.push({ rule: r.id, statement: r.statement, context: c.id, about: r.about, status: r.status, suspect: r.suspect, confidence: r.confidence, ...h });
    }
    for (const kc of c.concepts) {
      for (const rel of kc.relations) {
        const h = hit(rel.evidence);
        if (h) relations.push({ relation: rel.id, name: rel.name, from: kc.id, to: rel.to, context: c.id, status: rel.status, confidence: rel.confidence, ...h });
      }
      // A concept is touched where it lives, or where one of its attributes or transitions is.
      const parts = [{ id: kc.id, ev: kc.lives }, ...kc.attributes.map(a => ({ id: a.id, ev: a.evidence })), ...kc.transitions.map(t => ({ id: t.id, ev: t.evidence }))];
      let m = null; const via = [], refs = [];
      for (const p of parts) { const h = hit(p.ev); if (h) { m = best(m, h.match); via.push(p.id); refs.push(...h.evidence); } }
      if (m) concepts.push({ concept: kc.id, name: kc.name, context: c.id, status: kc.status, match: m, via, evidence: [...new Set(refs)] });
    }
  }
  for (const l of [rules, relations, concepts]) l.sort((a, b) => rank(b) - rank(a));

  const idx = portIndex(k.contexts, k.catalog);
  const ports = new Map();
  const portOut = (key, why) => {
    const e = idx.get(key);
    if (!ports.has(key)) ports.set(key, { key, in: e ? e.in.map(o => ({ ...o })) : [], out: e ? e.out.map(o => ({ ...o })) : [], hits: [] });
    if (why) ports.get(key).hits.push(why);
  };
  const discovered = new Set(k.contexts.map(c => c.id));
  const owners = [...k.contexts.map(c => ({ owner: { context: c.id }, ports: c.ports })), ...k.catalog.filter(w => !discovered.has(w.id)).map(w => ({ owner: { context: w.id, catalog: true }, ports: w.ports }))];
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

  const undiscovered = [];
  for (const w of k.catalog) {
    if (discovered.has(w.id)) continue;
    let m = null;
    for (const e of w.entries) { const x = matchEvidence(e, where); if (x) { m = best(m, x); note(e, x); } }
    if (m) undiscovered.push({ context: w.id, name: w.name, risk: w.risk, match: m });
  }

  const hitContexts = new Set([...rules, ...relations, ...concepts].map(x => x.context));
  for (const p of ports.values()) for (const h of p.hits) if (h.context && !h.catalog) hitContexts.add(h.context);
  const stale = k.contexts.filter(c => hitContexts.has(c.id) && c.stale.length).map(c => ({ context: c.id, repos: c.stale }));
  const s = k.summary;
  const coverage = { contexts: s.contexts, concepts: s.concepts, relations: s.relations, rules: s.rules, catalog: s.catalog, discovered: s.discovered, ports: s.ports };
  const uncovered = where.filter(w => !hitWhere.has(w)).map(w => w.ref);
  const next = !s.contexts && !s.catalog
    ? "The hub has no knowledge. Go on without it, and say so; /alper:knowledge builds it."
    : "Read each element in `rules`, `relations`, and `concepts` in its knowledge/<context>.yaml before you use it. A `confirmed` rule or relation is the expert's decision: a change to it is a question for the developer. "
      + "A `wrong` or `suspect` rule is a known problem that the change can fix or keep. `match: file` means only the file is shared: read the change to decide whether the element's code unit changed. "
      + "A port's `in` and `out` lists are the contexts on each side: they are the consumers of a contract change. A `stale` context's elements may no longer hold. "
      + `\`uncovered\` lists the parts that no knowledge covers: nothing there does not mean no rule in the product${s.catalog ? ` (${s.discovered} of ${s.catalog} contexts are discovered)` : ""}.`;
  return { coverage, rules, relations, concepts, ports: [...ports.values()], undiscovered, stale, uncovered, ...(bad.length ? { unread: bad } : {}), errors: k.errors, next };
}
