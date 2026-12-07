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
  const feature = { id, name: null, description: [], tags: [], lang, meta, rules: [], background: null, file: null };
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

// The graph: features, rules, and code units are nodes. A feature holds its rules; a rule
// points at the code units of its evidence (its own and its scenarios'). Two rules that use
// one unit meet at that unit: that is where one rule can break another. A proposed rule's
// verdict that names another rule ("breaks" or "fits") is an edge of its own.
export function buildGraph(features, flows = []) {
  const nodes = [], links = [], byId = new Map();
  const add = n => { if (!byId.has(n.id)) { byId.set(n.id, n); nodes.push(n); } return byId.get(n.id); };
  const ruleIds = new Set(features.flatMap(f => f.rules.map(r => r.id)));
  for (const f of features) {
    add({ id: `f:${f.id}`, kind: "feature", label: f.name, ref: f.id });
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
  }
  return { nodes, links };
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
  return {
    features: features.length, rules: features.reduce((n, f) => n + f.rules.length, 0), scenarios, flagged, dev, ...count,
    flows: flows.length, discovered: flows.filter(w => ids.has(w.id)).length,
    leads: flows.reduce((n, w) => n + (w.leads ? w.leads.length : 0), 0),
    stale: features.filter(f => f.stale && f.stale.length).length,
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
    return { id, name: String(w?.name ?? id), risk: risk || "low", why: w?.why ? String(w.why) : "", entries, leads };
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
    }
    if (cat.exists) for (const f of features) if (!cat.flows.some(w => w.id === f.id)) warnings.push(`${f.id}: not in ${FLOWS_FILE}; add it, so the catalog stays complete`);
  }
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
