#!/usr/bin/env node
// Alper CLI. The skills and agents call this for every deterministic step.
// Usage: node scripts/alper.mjs <command> [args] [--hub <path>]
// Exit codes: 0 ok · 1 error or failed check · 2 bad usage · 3 a brake fired.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as H from "./lib/hub.mjs";
import { parseScalar, stringifyYaml } from "./lib/yaml.mjs";
import { checkKey, formatMessage, checkMessage } from "./lib/commit.mjs";
import { modelFor } from "./lib/model.mjs";
import * as P from "./lib/plan.mjs";
import * as O from "./lib/ops.mjs";
import * as G from "./lib/gitops.mjs";
import { readState, statusText } from "./lib/state.mjs";
import * as D from "../server/control.mjs";
import { knowledgeState, checkKnowledge, setElement, proposeConcept, glossaryMarkdown, readKnowledge, knowledgeImpact, parseDiff, elementsOf, KnowledgeError } from "./lib/knowledge.mjs";
import { head as gitHead, git as runGit, isRepo } from "./lib/git.mjs";
import { inventory, hotspots, DEFAULT_BUDGET, DEFAULT_DAYS, DEFAULT_TOP } from "./lib/inventory.mjs";
import * as HT from "./lib/html.mjs";
import { joinVariants } from "./lib/proto.mjs";
import { detectRepo } from "./lib/detect.mjs";
import * as K from "./lib/cost.mjs";
import { reviewConfig, setConfig, setProfile, ConfigError } from "./lib/hubconfig.mjs";
import { scanTracked, describeFindings } from "./lib/secrets.mjs";
import * as HO from "./lib/handoff.mjs";
import * as PR from "./lib/pr.mjs";
import { pruneCandidates, pruneSpec, publicCandidates, PruneError, DEFAULT_IDLE_DAYS } from "./lib/prune.mjs";
import * as W from "./lib/write.mjs";
import * as MC from "./lib/mermaid-check.mjs";
import * as A from "./lib/amend.mjs";
import * as R from "./lib/rounds.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATES = path.join(ROOT, "templates");

// ------------------------------------------------------------------ args

function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) opt[a.slice(2, eq)] = a.slice(eq + 1);
      else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) opt[a.slice(2)] = argv[++i];
      else opt[a.slice(2)] = true;
    } else pos.push(a);
  }
  return { pos, opt };
}

class Usage extends Error {}

// A milestone's story list ("1,3" or "none"), checked against the numbered user stories of spec.md.
function storyList(hub, id, value) {
  let list;
  try { list = P.parseStories(value); } catch (e) { return { ok: false, errors: [e.message] }; }
  const known = new Set(P.specStories(P.loadSpec(hub, id).body));
  const unknown = list.filter(n => !known.has(n));
  if (unknown.length) return { ok: false, errors: [`spec.md's "## User Stories" has no story ${unknown.join(", ")}`] };
  return { ok: true, list };
}
const need = (v, what) => { if (v === undefined || v === null || v === true || v === "") throw new Usage(`missing ${what}`); return v; };
const out = v => process.stdout.write((typeof v === "string" ? v : JSON.stringify(v, null, 2)) + "\n");
const fields = list => Object.fromEntries(list.map(kv => {
  const i = kv.indexOf("=");
  if (i < 1) throw new Usage(`expected field=value, got "${kv}"`);
  return [kv.slice(0, i), parseScalar(kv.slice(i + 1))];
}));
const readStdin = () => { try { return fs.readFileSync(0, "utf8"); } catch { return ""; } };
// The input of a command that takes stdin: --input FILE reads a file instead.
const readInput = opt => (typeof opt.input === "string" ? fs.readFileSync(opt.input, "utf8") : readStdin());

// GLOSSARY.md from the ontology. Not written while a context file has an error: the glossary
// would drop that file's terms with no sign.
function writeGlossary(hub, dir) {
  const k = readKnowledge(dir);
  const file = H.hubPaths(hub).glossary;
  if (k.errors.length) return { written: false, file, reason: `knowledge has ${k.errors.length} error(s); run knowledge check, fix them, then knowledge glossary` };
  const md = glossaryMarkdown(k.contexts);
  const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") : null;
  if (old !== md) fs.writeFileSync(file, md);
  return { written: true, file, terms: k.contexts.reduce((n, c) => n + c.concepts.filter(x => x.status !== "wrong").length, 0), changed: old !== md };
}

function hubOf(opt) {
  return opt.hub ? path.resolve(opt.hub) : H.findHub();
}

// Brake 7: when the milestone or the spec is over its budget, stop the milestone and
// print the brake. Returns the exit code, or null when the build may go on. With no
// budget, or a provider that cannot measure cost, the brake is off.
function brake7(hub, id, ms) {
  const s = K.budgetStatus(hub, id, ms);
  if (!s.on || !s.over) return null;
  O.stopMilestone(hub, id, ms, 7, s.reasons.join("; "));
  out({ milestone: ms, brake: 7, reasons: s.reasons, used: s.used, limits: s.limits, ready: [], result: "BRAKE 7: over budget. Start no new ticket. Let the running builders finish, then stop." });
  return 3;
}

const plusNumber = (v, what) => {
  if (v === undefined) return 0;
  const n = Number(String(v).replace(/^\+/, ""));
  if (v === true || !Number.isFinite(n) || n <= 0) throw new Usage(`${what} takes a positive number, for example +5`);
  return n;
};

// Add ".local/" to the hub's .gitignore. Returns true when it added the line.
function ignoreLocal(hub) {
  const gi = path.join(hub, ".gitignore");
  const cur = fs.existsSync(gi) ? fs.readFileSync(gi, "utf8") : "";
  if (cur.split(/\r?\n/).includes(H.LOCAL_DIR + "/")) return false;
  fs.appendFileSync(gi, (cur && !cur.endsWith("\n") ? "\n" : "") + H.LOCAL_DIR + "/\n");
  return true;
}

// The record of the rounds asked outside a brainstorm, in the hub's git-ignored .local/.
const roundLog = hub => path.join(hub, H.LOCAL_DIR, "rounds.md");

function copyTemplate(name, dest, vars = {}) {
  let t = fs.readFileSync(path.join(TEMPLATES, name), "utf8");
  for (const [k, v] of Object.entries(vars)) t = t.split(`{{${k}}}`).join(v);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, t);
}

// -------------------------------------------------------------- commands

const HELP = `alper <command>

Hub and repos
  hub-init [--product N] [--key-pattern RE] [--key-format F] [--ceiling N]
  repo-add <name> --remote URL [--path LOCAL]     write repos/<name>.yaml from detection
  repo-path <name> <local-path>                   record a local path in .local/repos.yaml
  detect <path>                                   facts a script can find in a repo
  paths [spec]   config   model <agent>
  config-review [--no-budget]                     options alper.yaml lacks, a budget (measures each spec), repo check changes
  config-set <key=value>...                       set alper.yaml keys (budget.milestone.usd=10); null removes a key
  profile-set <repo> <key=value>... [--no-verify]  set checks.types|lint|tests or testMode in repos/<repo>.yaml; runs a new check once first

Spec and breakdown
  spec-id <slug>        next free spec ID          spec-new <slug>   create the spec folder
  key-check <value>     stage <spec> <brainstorm|spec|approved>
  ask [--spec S] [--title T]                       a question round: questions as JSON on stdin, with no numbers; numbers them,
                                                   renders the round, and records it: with --spec in brainstorm.md, else (--title)
                                                   in the hub's .local/rounds.md (no hub yet: renders only)
                                                   ({categories: [{name, questions: [{key?, title, text, options?, recommend,
                                                   reason, tags?: What|Prototype|multi, onlyIf?: {q: key, answer: letter}, prereq?,
                                                   flip?: {option: letter, text}, assume?: true}]}], held?: [{title, waitsOn: [key]}]});
                                                   the keystone (most held questions wait on it) goes first; above
                                                   roundCap (alper.yaml, default 7), the rest returns in deferred;
                                                   in a brainstorm How round, an assume question with options, no What,
                                                   multi, Prototype, or only-if link shows as one line under Assumed,
                                                   after the cap, and takes its recommendation unless the reply names it
  answer [--spec S] <token>...                     record the reply to the last round of brainstorm.md, or of .local/rounds.md
                                                   with no --spec: ok, 2B, 2ACD, "2=<words>", 2? (ask again);
                                                   a question the reply does not name takes its recommendation
  what-confirm <spec>                              record the developer's confirmation of the What summary (needs numbered
                                                   user stories): whatConfirmed true, phase how
  mermaid-check <file>...                          parse each mermaid block (a mermaid fence in markdown, class="mermaid" in HTML)
                                                   with the plugin's mermaid; validate, new-milestone, new-ticket,
                                                   spec-confirm, html build, and pr check run it too
  spec-confirm <spec> [--check]                    record the developer's confirmation of spec.md (checks its sections,
                                                   diagrams, key, bases, and Risks); --check: yes, stale, or no, and the next step
  risks <spec>                                     the "## Risks" rows and their check, and watch: the accepted and
                                                   follow-up risks, whose warning signs the build report shows
  new-milestone <spec> <M> --title T --stories 1,3|none [--stdin]
                                                   body on stdin: ## Goal, ## Shape, ## Acceptance check; refuses an unconfirmed spec;
                                                   --stories: the user stories its acceptance check proves (validate refuses
                                                   a story that no milestone proves; set-ms <spec> <M> stories=... changes it)
  new-ticket <spec> <M> <T> --repo R --title T [--kind test-setup] [--blocked-by T1,T2] [--seam S] [--stdin]
                                                   body on stdin: ## What to build, ## Test seam, ## Acceptance criteria ("- [ ]" lines), ## Context
  validate <spec>   ceiling <spec>   graph <spec> [M]
  amend <spec> start | check | drop <M|M/T>       change an approved spec: start freezes each milestone past pending, check refuses a change
                                                   to it, drop deletes an open milestone or ticket and its blockedBy edges

Build
  branch <spec> [M]     frontier <spec> <M>        phase <spec> <M> <phase>
  start <spec> <M> <T>  block <spec> <M> <T> <brake> <text>   set-ticket <spec> <M> <T> k=v...
  plan <spec> <M> <T>                              Test plan rows as JSON on stdin: [{criterion, clause, seam, test, assertion}]
  acceptance <spec> <M> write kind=e2e|script|unverified [repo=R] [command=C] [reason=T]   body on stdin: ## What it proves, ## How to run
  acceptance <spec> <M> result pass|fail|unverified   evidence on stdin (needed for fail)
  (plan, acceptance, and --stdin also take --input FILE in place of stdin)
  set-ms <spec> <M> k=v...    stop <spec> <M> <brake> <text> [--ticket T]
  round <spec> <M> judge|acceptance [--evidence TEXT]
  checks <repo>
  commit --spec S | --key K --repo R --subject TEXT [--body TEXT] [--type T] [--ticket M/T] [--skip-checks]
  commit-msg --spec S --repo R --subject TEXT [--body TEXT] [--type T]
  hub-commit --subject TEXT [--body TEXT] [--key K | --spec S] [path...]   commit the hub's versioned files
  commit-check --spec S --repo R [--message TEXT | stdin]
  review <spec> <M> add <spec|standards> <text> | add-json <file> | verdict <F> <fix|defer|reject> <reason> | fixed <F> <sha> | list
  squash <spec> <M> <repo> --subject TEXT [--body TEXT] [--type T]
  finish-squash <spec> <M>
  decided <spec> [M] [--json]                      the choices the build made without the developer: verdicts, acceptance checks
  resume <spec>
  unblock <spec> <T|M> --reason TEXT [--force] [--budget +USD] [--minutes +N]
  budget <spec> [M]                                brake 7 status (off with no budget or no cost data)

Status
  status [spec] [--json]
  dashboard                 the url of this hub's page (null when the server does not serve it)
  dashboard up [--port N]   add the hub to the dashboard server, and start the server (default port ${D.DEFAULT_PORT});
                            --port is saved for later starts, and moves a running server
  dashboard down            stop the dashboard server (the list of hubs stays)
  dashboard status          the server and the hubs it serves
  dashboard forget [hub]    take a hub (id or path, default this hub) off the server's list
  cost <spec> [--json]      what the spec cost, from the provider's usage records
  estimate <spec>           the build cost of a spec, from this hub's measured specs

Knowledge (knowledge/<context>.yaml, the ontology)
  knowledge                                        contexts, element counts, and errors
  knowledge inventory [repo...] [--budget LINES] [--days N]
                                                   the repos cut into areas, one catalog explorer each (no LLM)
  knowledge check [context]                        each file's fields and every evidence line against the local repos (exit 1 on an error)
  knowledge set <context>/<element> [--status inferred|confirmed|wrong|proposed] [--suspect on|off] [--note TEXT]
  knowledge propose <context>/<concept> [--context-name N]   a term a brainstorm settled, as a proposed concept:
                                                   a YAML map on stdin (name, kind, definition, synonyms, avoid, distinct, notes)
  knowledge glossary                               write GLOSSARY.md from the concepts (set and propose also write it)
                                                   an element is a concept or a rule, or <concept>.<part>; --suspect is for rules
  knowledge impact [target...] [--repo NAME --diff BASE...HEAD]
                                                   the rules, relations, concepts, ports, and contexts that a change touches; a target is
                                                   "repo:path[:line] [Unit]" or a port "[in|out] <kind> <name>"

Hub sanitization
  hub-scan                                         secret scan of the files the hub already tracks (exit 1 on a hit)
  prune [--days N]                                 list specs that look done or abandoned (default: no write for ${DEFAULT_IDLE_DAYS} days)
  prune <spec>... [--force]                        archive each to .local/archive/; delete only its branches already in the base

Handoff
  handoff write <slug> [--spec S] [--from S] [--phase P] [--focus TEXT]   body on stdin; refuses a missing section or a secret
  handoff list [--spec S] [--all]                  pending handoffs, newest first (--all adds the consumed ones)
  handoff show <name>   handoff consume <name>

Pull request (a hub is optional)
  pr context <head> [--repo NAME|PATH]             where the body goes, and the spec, profile, glossary, and ADRs to read
  pr check <file>                                  the sections, a door, a blast radius, and no secret (exit 1 on a problem)

Improve codebase (a hub is optional)
  hotspots [repo...] [--days N] [--top N] [--budget LINES]
                                                   the whole app cut into areas, hottest first, with the files and folders that
                                                   changed most and the biggest that did not (default ${DEFAULT_DAYS} days, top ${DEFAULT_TOP},
                                                   ${DEFAULT_BUDGET} lines an area); with no hub, the git repo of the current folder

HTML documents (a hub is optional)
  html build <kind> --title T [--open]             body on stdin (or --input FILE); kinds: ${Object.keys(HT.KINDS).join(", ")};
                                                   refuses a script, a network load, a secret, or a missing part, and then writes
                                                   nothing; writes .local/reports/<kind>-<stamp>.html (no hub: the OS temp folder)

Prototype
  join <out.html> <variant.html>... [--question TEXT]
`;

const C = {
  help: () => out(HELP),

  "hub-init": ({ opt }) => {
    const hub = path.resolve(opt.hub || ".");
    const hp = H.hubPaths(hub);
    const made = [];
    if (!fs.existsSync(hp.config)) {
      const cfg = {
        product: opt.product || path.basename(hub),
        keyPattern: opt["key-pattern"] || "",
        keyFormat: opt["key-format"] || "{key}: {subject}",
        ceiling: opt.ceiling ? Number(opt.ceiling) : 6,
        maxParallelTracks: 3,
        roundCap: 7,
        models: {},
        dashboard: { refresh: 10 },
      };
      if (cfg.keyPattern) { try { new RegExp(cfg.keyPattern); } catch (e) { throw new Usage(`--key-pattern is not a valid regex: ${e.message}`); } }
      fs.writeFileSync(hp.config, "# Alper hub config. Versioned. See the Alper README.\n" + stringifyYaml(cfg));
      made.push(H.CONFIG_FILE);
    }
    for (const d of [hp.profiles, hp.adr, hp.specs]) if (!fs.existsSync(d)) { fs.mkdirSync(d, { recursive: true }); made.push(path.relative(hub, d) + "/"); }
    if (!fs.existsSync(hp.glossary)) { copyTemplate("GLOSSARY.md", hp.glossary); made.push(H.GLOSSARY_FILE); }
    if (ignoreLocal(hub)) made.push(".gitignore");
    out({ hub, created: made });
  },

  "repo-add": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const name = need(pos[0], "repo name");
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) throw new Usage("repo names use a-z, 0-9, _ and -");
    const file = path.join(H.hubPaths(hub).profiles, `${name}.yaml`);
    const det = opt.path ? detectRepo(path.resolve(opt.path)) : null;
    if (!fs.existsSync(file)) {
      const prof = {
        name,
        remote: opt.remote || det?.remote || "",
        checks: det ? det.checks : { types: null, lint: null, tests: null },
        testMode: "default",
        architecture: "",
        commitPrefix: det?.commitPrefix || "",
        adrDir: "docs/adr",
      };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `# Repo profile: ${name}. Versioned. Confirm each detected value.\n` + stringifyYaml(prof));
    }
    if (opt.path) H.writeLocalRepos(hub, { ...H.readLocalRepos(hub), [name]: path.resolve(opt.path).replace(/\\/g, "/") });
    out({ profile: file, detected: det });
  },

  "repo-path": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const [name, p] = [need(pos[0], "repo name"), need(pos[1], "local path")];
    const abs = path.resolve(p);
    if (!fs.existsSync(abs)) throw new Usage(`${abs} does not exist`);
    H.writeLocalRepos(hub, { ...H.readLocalRepos(hub), [name]: abs.replace(/\\/g, "/") });
    out({ repo: name, path: abs });
  },

  detect: ({ pos }) => out(detectRepo(path.resolve(need(pos[0], "repo path")))),

  paths: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const r = { hub: H.hubPaths(hub), plugin: ROOT, templates: TEMPLATES, cli: path.join(ROOT, "scripts", "alper.mjs") };
    if (pos[0]) { const id = H.resolveSpecId(hub, pos[0]); r.spec = H.specPaths(hub, id); r.specId = id; }
    out(r);
  },

  config: ({ opt }) => { const hub = hubOf(opt); out({ hub, config: H.readConfig(hub), profiles: H.readProfiles(hub), local: H.readLocalRepos(hub) }); },

  "config-review": ({ opt }) => out(reviewConfig(hubOf(opt), { budget: !opt["no-budget"] })),

  "config-set": ({ pos, opt }) => {
    if (!pos.length) throw new Usage("config-set takes key=value pairs");
    try { out(setConfig(hubOf(opt), pos)); } catch (e) { if (e instanceof ConfigError) throw new Usage(e.message); throw e; }
  },

  "profile-set": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const repo = need(pos[0], "repo name");
    if (pos.length < 2) throw new Usage("profile-set takes <repo> key=value...");
    // A new check command must pass once in the repo before the gate relies on it.
    if (!opt["no-verify"]) {
      for (const pair of pos.slice(1)) {
        const m = pair.match(/^checks\.(types|lint|tests)=(.*)$/);
        const cmd = m && m[2].trim();
        if (!cmd || cmd === "null") continue;
        const r = G.runCheck(hub, repo, cmd);
        if (!r.ok) { out({ ok: false, key: `checks.${m[1]}`, cmd, output: r.output.split("\n").slice(-40).join("\n"), error: "the command failed in the repo; the profile is unchanged" }); return 1; }
      }
    }
    try { out({ ok: true, ...setProfile(hub, repo, pos.slice(1)) }); } catch (e) { if (e instanceof ConfigError) throw new Usage(e.message); throw e; }
  },

  model: ({ pos, opt }) => { const m = modelFor(H.readConfig(hubOf(opt)), need(pos[0], "agent name")); if (m) out(m); },

  "spec-id": ({ pos, opt }) => out(H.nextSpecId(hubOf(opt), need(pos[0], "slug"))),

  "spec-new": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.nextSpecId(hub, need(pos[0], "slug"));
    const sp = H.specPaths(hub, id);
    fs.mkdirSync(sp.dir, { recursive: true });
    copyTemplate("brainstorm.md", sp.brainstorm, { id, date: new Date().toISOString().slice(0, 10) });
    out({ id, dir: sp.dir, brainstorm: sp.brainstorm });
  },

  "key-check": ({ pos, opt }) => {
    const r = checkKey(H.readConfig(hubOf(opt)), pos[0] || "");
    out(r);
    return r.ok ? 0 : 1;
  },

  // A question round. The CLI numbers the questions, so a number always names the question the developer saw.
  ask: ({ opt }) => {
    let input;
    try { input = JSON.parse(readInput(opt) || "null"); } catch (e) { out({ ok: false, errors: [`stdin is not JSON: ${e.message}`] }); return 1; }
    const title = typeof opt.title === "string" ? opt.title : null;
    // Deferred questions go into the next round: say so in next.
    const then = r => `Show text to the developer exactly as it is. Then run alper answer with the reply.${r.deferred.length ? ` Ask the ${r.deferred.length} questions in deferred in the next round.` : ""}`;
    try {
      if (opt.spec !== undefined) {
        const hub = hubOf(opt);
        const sp = H.specPaths(hub, H.resolveSpecId(hub, need(opt.spec, "--spec value")));
        const r = R.askRound(sp.brainstorm, input, { title, cap: H.readConfig(hub).roundCap });
        out({ ok: true, ...r, record: sp.brainstorm, next: then(r) });
      } else {
        const heading = R.headingOf(need(title, "--title (or --spec for a brainstorm round)"));
        let hub = null;
        if (typeof opt.hub === "string") hub = path.resolve(opt.hub);
        else try { hub = H.findHub(); } catch (e) { if (!(e instanceof H.HubError)) throw e; }
        if (hub && fs.existsSync(hub)) {
          const r = R.askRound(roundLog(hub), input, { title: heading, log: true, cap: H.readConfig(hub).roundCap });
          ignoreLocal(hub);
          out({ ok: true, ...r, record: roundLog(hub), next: then(r) });
        } else {
          const r = R.roundResult(heading, R.fitRound(input));
          out({ ok: true, heading, ...r, record: null, next: `No hub yet, so nothing is recorded. ${then(r).replace(" Then run alper answer with the reply.", " Read the reply by ROUND-FORMAT.md.")}` });
        }
      }
    } catch (e) { if (e instanceof R.RoundError) { out({ ok: false, errors: [e.message] }); return 1; } throw e; }
  },

  answer: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const file = opt.spec !== undefined ? H.specPaths(hub, H.resolveSpecId(hub, need(opt.spec, "--spec value"))).brainstorm : roundLog(hub);
    try {
      const r = R.answerRound(file, pos);
      const next = (r.note ? "Show note above the next round. " : "") + (r.again.length ? `Put ${r.again.join(", ")} in the next round. ` : "") + "Then build the next frontier.";
      out({ ok: true, ...r, next });
    } catch (e) { if (e instanceof R.RoundError) { out({ ok: false, errors: [e.message] }); return 1; } throw e; }
  },

  // Amend an approved spec: start freezes the milestones that started; check refuses a change to them.
  amend: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const sub = need(pos[1], "amend subcommand (start or check)");
    try {
      if (sub === "start") { const r = A.startAmend(hub, id); out(r); return 0; }
      if (sub === "check") { const r = A.checkAmend(hub, id); out(r); return r.ok ? 0 : 1; }
      if (sub === "drop") { const r = A.dropOpen(hub, id, need(pos[2], "M003 or M002/T004")); out(r); return 0; }
    } catch (e) { if (e instanceof A.AmendError) { out({ ok: false, errors: [e.message] }); return 1; } throw e; }
    throw new Usage("amend takes start, check, or drop");
  },

  // The developer's confirmation of the brainstorm's What summary: whatConfirmed true, phase how.
  "what-confirm": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const r = O.confirmWhat(hub, id);
    if (!r.ok) { out({ ok: false, errors: r.errors, next: "Fix the What summary in brainstorm.md, show it to the developer, and run what-confirm again after they confirm." }); return 1; }
    out({ ok: true, spec: id, whatConfirmed: true, phase: "how", next: "Start the How (brainstorm skill step 4)." });
    return 0;
  },

  // The developer's confirmation of spec.md, before the breakdown. --check reads it and names the next step.
  "spec-confirm": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    if (opt.check) {
      const spec = P.loadSpec(hub, id);
      const confirmed = O.specConfirmState(hub, id);
      const bp = H.specPaths(hub, id).brainstorm;
      const whatConfirmed = fs.existsSync(bp) && O.readDoc(bp).data.whatConfirmed === true;
      const next = !whatConfirmed && spec.stage !== "approved" ? "The developer has not confirmed the What: go back to /alper:brainstorm."
        : !spec.exists ? "Write spec.md (spec skill step 2)."
        : A.amending(hub, id) ? "An amend is open: go on with the spec skill's Amend."
        : spec.stage === "approved" ? "The spec is approved: a change goes through the spec skill's Amend."
        : spec.milestones.length ? "The breakdown exists: run validate, then show it and ask (spec skill steps 5.4 and 6)."
        : confirmed === "yes" ? "Start the breakdown (spec skill step 5)."
        : confirmed === "stale" ? "spec.md changed after the developer confirmed it: show it and ask again (spec skill step 4)."
        : "Check spec.md by step 2, ask bases and key (step 3), then ask the developer to confirm it (step 4).";
      out({ spec: id, stage: spec.stage, whatConfirmed, confirmed, milestones: spec.milestones.length, next });
      return 0;
    }
    const r = O.confirmSpec(hub, id);
    if (!r.ok) { out({ ok: false, errors: r.errors, next: "Fix spec.md, show the change to the developer, and run spec-confirm again after they confirm." }); return 1; }
    out({ ok: true, spec: id, confirmed: r.confirmed, next: "Start the breakdown (spec skill step 5)." });
    return 0;
  },

  stage: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const stage = need(pos[1], "stage");
    const amend = A.amending(hub, id);
    if (stage === "approved") {
      // During an amend, approval also checks that no frozen file changed.
      const v = amend ? A.checkAmend(hub, id) : P.validateSpec(hub, id);
      if (!v.ok) { out({ ok: false, errors: v.errors }); return 1; }
    }
    O.setSpecStage(hub, id, stage);
    if (amend && stage === "approved") A.finishAmend(hub, id);
    out({ ok: true, spec: id, stage });
  },

  "new-milestone": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const ms = need(pos[1], "milestone ID");
    if (!P.MS_ID_RE.test(ms)) throw new Usage("milestone IDs look like M001");
    // The breakdown starts only after the developer confirmed spec.md. An amend has its own confirmation.
    if (!A.amending(hub, id) && O.specConfirmState(hub, id) === "no") {
      out({ ok: false, errors: [`${id}: the developer has not confirmed spec.md`], next: "Stop the breakdown. The main thread asks the developer to confirm spec.md and runs alper spec-confirm (spec skill step 4)." });
      return 1;
    }
    const mp = H.milestonePaths(hub, id, ms);
    if (fs.existsSync(mp.milestone)) throw new Usage(`${mp.milestone} exists`);
    const title = need(opt.title, "--title");
    // --stories: the user stories that this milestone's acceptance check proves (the story trace).
    const stories = storyList(hub, id, need(opt.stories, "--stories (the story numbers this milestone proves, like 1,3, or none)"));
    if (!stories.ok) { out({ ok: false, errors: stories.errors }); return 1; }
    // --stdin: the body (Goal, Acceptance check) comes as markdown on stdin, checked before any write.
    const body = opt.stdin || opt.input ? W.milestoneBody(readInput(opt)) : fs.readFileSync(path.join(TEMPLATES, "milestone.md"), "utf8");
    fs.mkdirSync(mp.tickets, { recursive: true });
    O.writeDoc(mp.milestone, { id: ms, title, stories: stories.list, phase: "pending", judgeRounds: 0, acceptanceFixRounds: 0, verified: null, squash: {}, stopReason: null }, body);
    out({ milestone: mp.milestone });
  },

  "new-ticket": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const [ms, t] = [need(pos[1], "milestone ID"), need(pos[2], "ticket ID")];
    if (!P.T_ID_RE.test(t)) throw new Usage("ticket IDs look like T001");
    const file = H.ticketPath(hub, id, ms, t);
    if (fs.existsSync(file)) throw new Usage(`${file} exists`);
    const blockedBy = typeof opt["blocked-by"] === "string" ? opt["blocked-by"].split(",").map(x => x.trim()).filter(Boolean) : [];
    const data = { id: t, title: need(opt.title, "--title"), repo: need(opt.repo, "--repo"), kind: opt.kind || "feature", blockedBy,
      seam: typeof opt.seam === "string" ? opt.seam : "", status: "todo", attempts: 0, commit: null, stash: null, stopReason: null };
    // --stdin: the body (What to build, Test seam, Acceptance criteria, Context) comes as markdown on stdin.
    const needsSeam = data.kind !== "test-setup" && H.readProfiles(hub)[data.repo]?.testMode !== "no-tests";
    const body = opt.stdin || opt.input ? W.ticketBody(readInput(opt), { needsSeam }) : fs.readFileSync(path.join(TEMPLATES, "ticket.md"), "utf8");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    O.writeDoc(file, data, body);
    out({ ticket: file });
  },

  // The builder's Test plan: a JSON array of rows on stdin. Checks each row and the coverage
  // of each criterion, then replaces the table. Run it again to change rows.
  plan: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    let rows;
    try { rows = JSON.parse(readInput(opt) || "null"); } catch (e) { out({ ok: false, errors: [`stdin is not JSON: ${e.message}`] }); return 1; }
    const r = O.writeTestPlan(hub, id, need(pos[1], "milestone ID"), need(pos[2], "ticket ID"), rows);
    out(r);
    return r.ok ? 0 : 1;
  },

  // The tester's acceptance check: write (fields, and prose on stdin) and result (evidence on stdin).
  acceptance: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const ms = need(pos[1], "milestone ID");
    const dir = H.milestonePaths(hub, id, ms).acceptance;
    if (!fs.existsSync(H.milestonePaths(hub, id, ms).milestone)) throw new Usage(`no milestone ${ms}`);
    const sub = need(pos[2], "write or result");
    let r;
    if (sub === "write") r = W.writeCheck(hub, dir, fields(pos.slice(3)), readInput(opt));
    else if (sub === "result") r = W.writeResult(dir, need(pos[3], "pass, fail, or unverified"), readInput(opt));
    else throw new Usage("acceptance takes write or result");
    out({ ok: true, ...r });
  },

  // The spec challenge's risks: each row of "## Risks", its check, and the risks the build cannot prove.
  risks: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const body = P.loadSpec(hub, id).body;
    const { none, rows } = P.readRisks(body);
    const errors = P.riskErrors(body);
    const watch = P.watchedRisks(body).map(r => ({ id: r.id, sign: r.sign, disposition: r.disposition }));
    out({ ok: errors.length === 0, spec: id, none, risks: rows, errors, watch,
      next: errors.length ? "Fix \"## Risks\" in spec.md (spec skill step 4)."
        : watch.length ? "Show each warning sign in watch to the developer: no test proves these risks." : "No risk needs watching." });
    return errors.length ? 1 : 0;
  },

  validate: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const r = P.validateSpec(hub, H.resolveSpecId(hub, pos[0]));
    out(r);
    return r.ok ? 0 : 1;
  },

  ceiling: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const r = P.checkCeiling(hub, H.resolveSpecId(hub, pos[0]));
    out(r);
    return r.ok ? 0 : 1;
  },

  graph: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const spec = P.loadSpec(hub, id);
    const ids = pos[1] ? [pos[1]] : spec.milestones.map(m => m.id);
    const r = {};
    for (const m of ids) r[m] = P.writeTicketGraph(hub, id, m);
    out(pos[1] ? r[pos[1]] : r);
  },

  frontier: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const ms = need(pos[1], "milestone ID");
    const b = brake7(hub, id, ms);
    if (b !== null) return b;
    out(P.frontier(P.loadSpec(hub, id), ms, { cap: H.readConfig(hub).maxParallelTracks }));
  },

  branch: ({ pos, opt }) => {
    const hub = hubOf(opt);
    out(G.ensureBranches(hub, H.resolveSpecId(hub, pos[0]), pos[1]));
  },

  phase: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const ms = need(pos[1], "milestone ID");
    const b = brake7(hub, id, ms);
    if (b !== null) return b;
    O.setPhase(hub, id, ms, need(pos[2], "phase"));
    out({ ok: true, milestone: ms, phase: pos[2] });
  },

  start: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const t = P.loadMilestone(hub, id, need(pos[1], "milestone ID")).tickets.find(x => x.id === need(pos[2], "ticket ID"));
    if (!t) throw new Usage(`no ticket ${pos[2]}`);
    if (t.status !== "todo") throw new Usage(`${t.id} is ${t.status}, not todo`);
    const prof = H.readProfiles(hub)[t.repo];
    if (prof && G.lacksTestCommand(prof, t)) { out({ ok: false, ticket: t.id, error: G.testCommandError(t.repo) }); return 1; }
    O.setTicket(hub, id, pos[1], pos[2], { status: "in-progress" });
    out({ ok: true, ticket: pos[2], status: "in-progress" });
  },

  block: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    O.blockTicket(hub, id, need(pos[1], "milestone ID"), need(pos[2], "ticket ID"), need(pos[3], "brake number"), need(pos.slice(4).join(" "), "reason"));
    out({ ok: true, ticket: pos[2], status: "blocked" });
  },

  "set-ticket": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    out(O.setTicket(hub, id, need(pos[1], "milestone ID"), need(pos[2], "ticket ID"), fields(pos.slice(3))));
  },

  "set-ms": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const f = fields(pos.slice(2));
    if ("phase" in f) throw new Usage("use the phase command to change the phase");
    if ("stories" in f) {
      const s = storyList(hub, id, f.stories);
      if (!s.ok) { out({ ok: false, errors: s.errors }); return 1; }
      f.stories = s.list;
    }
    out(O.setMilestone(hub, id, need(pos[1], "milestone ID"), f));
  },

  stop: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const r = O.stopMilestone(hub, id, need(pos[1], "milestone ID"), need(pos[2], "brake number"), need(pos.slice(3).join(" "), "reason"), opt.ticket);
    out({ ok: true, ...r });
    return 3;
  },

  round: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const ms = need(pos[1], "milestone ID");
    const kind = need(pos[2], "judge or acceptance");
    const r = kind === "judge" ? O.judgeRound(hub, id, ms) : kind === "acceptance" ? O.acceptanceRound(hub, id, ms, opt.evidence) : null;
    if (!r) throw new Usage("round takes judge or acceptance");
    out(r.brake ? { ...r, result: `BRAKE ${kind === "judge" ? 3 : 6}: the build stops` } : { ...r, result: "run the fix round" });
    return r.brake ? 3 : 0;
  },

  checks: ({ pos, opt }) => {
    const r = G.runChecks(hubOf(opt), need(pos[0], "repo"));
    out({ ok: r.ok, results: r.results.map(x => ({ name: x.name, cmd: x.cmd, ok: x.ok, output: x.ok ? undefined : x.output.split("\n").slice(-40).join("\n") })) });
    return r.ok ? 0 : 1;
  },

  commit: ({ opt }) => {
    const hub = hubOf(opt);
    if (typeof opt.spec !== "string" && typeof opt.key !== "string") throw new Usage("commit needs --spec <spec>, or --key <key> for a commit outside a spec");
    const spec = typeof opt.spec === "string" ? H.resolveSpecId(hub, opt.spec) : null;
    const r = G.commit(hub, { spec, key: typeof opt.key === "string" ? opt.key : null, repo: need(opt.repo, "--repo"), subject: need(opt.subject, "--subject"), body: opt.body === true ? "" : opt.body, type: opt.type, ticket: opt.ticket, skipChecks: !!opt["skip-checks"] });
    if (r.brake) { out({ ...r, result: `BRAKE ${r.brake}: ${opt.ticket} failed the gate (checks or secret scan) ${r.attempts}/${r.limit} times. Return blocked.` }); return 3; }
    out(r);
    return r.ok ? 0 : 1;
  },

  "hub-commit": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const specId = typeof opt.spec === "string" ? H.resolveSpecId(hub, opt.spec) : null;
    const r = G.hubCommit(hub, { subject: need(opt.subject, "--subject"), body: opt.body === true ? "" : opt.body, key: typeof opt.key === "string" ? opt.key : null, specId, paths: pos });
    out(r);
    return r.ok ? 0 : 1;
  },

  "commit-msg": ({ opt }) => {
    const hub = hubOf(opt);
    const spec = P.loadSpec(hub, H.resolveSpecId(hub, need(opt.spec, "--spec")));
    const profile = H.readProfiles(hub)[need(opt.repo, "--repo")];
    if (!profile) throw new Usage(`no profile for ${opt.repo}`);
    const r = formatMessage({ config: H.readConfig(hub), profile, key: spec.key, subject: need(opt.subject, "--subject"), body: opt.body === true ? "" : opt.body, type: opt.type });
    out(r.ok ? r.message : r);
    return r.ok ? 0 : 1;
  },

  "commit-check": ({ opt }) => {
    const hub = hubOf(opt);
    const spec = P.loadSpec(hub, H.resolveSpecId(hub, need(opt.spec, "--spec")));
    const profile = H.readProfiles(hub)[need(opt.repo, "--repo")];
    const message = typeof opt.message === "string" ? opt.message : readStdin();
    const r = checkMessage(message, { config: H.readConfig(hub), profile, key: spec.key });
    out(r);
    return r.ok ? 0 : 1;
  },

  review: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const ms = need(pos[1], "milestone ID");
    const sub = need(pos[2], "review subcommand");
    let r;
    if (sub === "add") r = { added: O.addFindings(hub, id, ms, [{ axis: need(pos[3], "axis"), text: need(pos.slice(4).join(" "), "finding text") }]) };
    else if (sub === "add-json") {
      const list = JSON.parse(fs.readFileSync(need(pos[3], "JSON file"), "utf8"));
      r = { added: O.addFindings(hub, id, ms, list) };
    } else if (sub === "verdict") r = O.setVerdict(hub, id, ms, need(pos[3], "finding ID"), need(pos[4], "verdict"), need(pos.slice(5).join(" "), "reason"));
    else if (sub === "fixed") r = O.setFix(hub, id, ms, need(pos[3], "finding ID"), need(pos[4], "fix SHA"));
    else if (sub === "list") r = O.readReview(H.milestonePaths(hub, id, ms).review);
    else throw new Usage("review takes add, add-json, verdict, fixed, or list");
    out(r);
  },

  squash: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const r = G.squash(hub, { spec: id, ms: need(pos[1], "milestone ID"), repo: need(pos[2], "repo"), subject: opt.subject, body: opt.body === true ? "" : opt.body, type: opt.type });
    out(r);
    return r.ok ? 0 : 1;
  },

  "finish-squash": ({ pos, opt }) => {
    const hub = hubOf(opt);
    const r = G.finishSquash(hub, H.resolveSpecId(hub, pos[0]), need(pos[1], "milestone ID"));
    out(r);
    return r.ok ? 0 : 1;
  },

  // The choices the build made without the developer: judge verdicts and acceptance checks.
  decided: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const ids = pos[1] ? [pos[1]] : P.loadSpec(hub, id).milestones.map(m => m.id);
    const items = O.decided(hub, id, ids);
    out(opt.json ? items : O.decidedText(items));
  },

  resume: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const r = G.resume(hub, H.resolveSpecId(hub, pos[0]));
    out(r);
  },

  unblock: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const target = need(pos[1], "ticket or milestone ID");
    const reason = need(opt.reason, "--reason");
    const budget = { usd: plusNumber(opt.budget, "--budget"), minutes: plusNumber(opt.minutes, "--minutes") };
    const spec = P.loadSpec(hub, id);
    let r;
    if (P.MS_ID_RE.test(target)) {
      const ms = spec.milestones.find(m => m.id === target);
      if (!ms) throw new Usage(`no milestone ${target}`);
      if (ms.stopReason?.brake === 7) {
        const s = K.budgetStatus(hub, id, target, { extra: budget });
        if (s.on && s.over) { throw new O.OpError(`still over budget: ${s.reasons.join("; ")}. Raise it with --budget +USD or --minutes +N, or raise budget in alper.yaml.`); }
      }
      r = O.unblockMilestone(hub, id, target, { reason, force: !!opt.force, budget });
    } else if (P.T_ID_RE.test(target)) {
      const ms = spec.milestones.find(m => m.tickets.some(t => t.id === target));
      if (!ms) throw new Usage(`no ticket ${target}`);
      r = O.unblockTicket(hub, id, ms.id, target, { reason, force: !!opt.force });
    } else throw new Usage("unblock takes a ticket ID (T001) or a milestone ID (M001)");
    out({ ok: true, ...r, next: `/alper:build ${id}` });
  },

  budget: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const id = H.resolveSpecId(hub, pos[0]);
    const ms = pos[1] || (P.loadSpec(hub, id).milestones.find(m => m.phase !== "done") || {}).id;
    if (!ms) { out({ on: false, reason: "every milestone is done" }); return 0; }
    out({ milestone: ms, ...K.budgetStatus(hub, id, ms) });
  },

  cost: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const c = K.measure(hub, H.resolveSpecId(hub, pos[0]));
    out(opt.json ? c : K.costText(c));
  },

  estimate: ({ pos, opt }) => {
    const hub = hubOf(opt);
    out(K.estimate(hub, H.resolveSpecId(hub, pos[0])));
  },

  status: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const state = readState(hub);
    const id = pos[0] ? H.resolveSpecId(hub, pos[0]) : null;
    out(opt.json ? state : statusText(state, id));
  },

  // The dashboard server (server/): one local process that serves the page of many hubs.
  // Nothing is written to a hub: the server reads each hub fresh on each request.
  dashboard: ({ pos, opt }) => {
    const sub = pos[0] || "url";
    const home = D.homeDir();
    if (sub === "url") {
      const hub = hubOf(opt), info = D.serverInfo(home), e = D.findHubEntry(home, hub);
      const url = info && e ? D.hubUrl(info, e.id) : null;
      out({ url, running: !!info, served: !!e, next: url ? "Give the developer the url." : "Run `dashboard up` to serve this hub, then give the developer its url." });
      return;
    }
    if (sub === "up") {
      const port = opt.port === undefined ? undefined : Number(opt.port);
      if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535)) throw new Usage("--port takes a number from 0 to 65535");
      let hub = null;
      try { hub = hubOf(opt); } catch (e) { if (!(e instanceof H.HubError)) throw e; }
      const entry = hub ? D.addHub(home, hub).entry : null;
      // Older versions wrote the page into the hub. The server replaces it: remove the old copy.
      const old = hub ? path.join(hub, H.OLD_DASHBOARD_DIR) : null;
      const removedOld = !!old && fs.existsSync(old);
      if (removedOld) fs.rmSync(old, { recursive: true, force: true });
      const s = D.up(home, { port });
      out({
        url: entry ? D.hubUrl(s, entry.id) : `${s.url}/`,
        hub: entry, hubs: D.readHubs(home).length, removedOld,
        server: { pid: s.pid, port: s.port, savedPort: D.savedPort(home), started: s.started, restarted: s.restarted, moved: s.moved, home },
        next: entry ? "Give the developer the url. The page refreshes itself while the server runs."
          : "No hub here: the server serves only the hubs on its list. Run `dashboard up` inside a hub, or with --hub <path>, to add one.",
      });
      return;
    }
    if (sub === "down") {
      const r = D.down(home);
      out({ ...r, hubs: D.readHubs(home).length, next: r.stopped ? "The server stopped. Open pages stop updating." : "No server was running." });
      return;
    }
    if (sub === "status") {
      const info = D.serverInfo(home);
      out({
        running: !!info, url: info ? `${info.url}/` : null, pid: info?.pid ?? null, port: info?.port ?? null, savedPort: D.savedPort(home), version: info?.version ?? null, home,
        hubs: D.readHubs(home).map(h => ({ ...h, found: fs.existsSync(path.join(h.path, H.CONFIG_FILE)), url: info ? D.hubUrl(info, h.id) : null })),
        next: info ? "Give the developer the url of the hub they asked for." : "The server is down. `dashboard up` starts it.",
      });
      return;
    }
    if (sub === "forget") {
      const ref = pos[1] || hubOf(opt);
      const removed = D.forgetHub(home, ref);
      out({ removed, hubs: D.readHubs(home).length, next: removed ? "The server no longer serves this hub." : `The server's list has no hub "${ref}". Run \`dashboard status\` for the list.` });
      return removed ? 0 : 1;
    }
    throw new Usage("dashboard [url | up [--port N] | down | status | forget [hub]]");
  },

  // The hub's knowledge (knowledge/<context>.yaml): a summary, a check against the repos on
  // this machine, or a change to one element.
  knowledge: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const dir = H.hubPaths(hub).knowledge;
    const sub = pos[0] || "summary";
    if (sub === "summary") {
      const k = knowledgeState(dir);
      out({ dir, summary: k.summary, contexts: k.contexts.map(c => ({ id: c.id, name: c.name, concepts: c.concepts.length, rules: c.rules.length, elements: elementsOf(c).length, repos: c.meta.repos })), errors: k.errors });
      return k.errors.length ? 1 : 0;
    }
    if (sub === "check") {
      const local = H.readLocalRepos(hub);
      const repoDirs = Object.fromEntries(Object.entries(local).map(([n, p]) => [n, path.resolve(hub, p)]));
      const r = checkKnowledge(dir, { repoDirs, only: pos[1] || null, head: d => { try { return gitHead(d); } catch { return null; } } });
      out(r);
      return r.errors.length ? 1 : 0;
    }
    if (sub === "inventory") {
      const local = H.readLocalRepos(hub);
      const names = pos.length > 1 ? pos.slice(1) : Object.keys(local);
      for (const n of names) if (!local[n]) throw new Usage(`no local path for repo "${n}"; known: ${Object.keys(local).join(", ") || "none"}`);
      const num = (v, d) => {
        if (v === undefined) return d;
        const x = Number(v);
        if (!Number.isInteger(x) || x < 1) throw new Usage(`not a positive whole number: ${v}`);
        return x;
      };
      const dirs = Object.fromEntries(names.map(n => [n, path.resolve(hub, local[n])]));
      out(inventory(dirs, { budget: num(opt.budget, DEFAULT_BUDGET), days: num(opt.days, DEFAULT_DAYS) }));
      return 0;
    }
    if (sub === "set") {
      const element = need(pos[1], "element id (<context>/<element>, or <context>/<concept>.<part>)");
      const status = typeof opt.status === "string" ? opt.status : null;
      const suspect = opt.suspect === undefined ? null : opt.suspect === "off" || opt.suspect === "false" ? false : true;
      const note = typeof opt.note === "string" ? opt.note : null;
      if (!status && suspect === null && !note) throw new Usage("knowledge set needs --status, --suspect on|off, or --note");
      try { out({ ...setElement(dir, element, { status, suspect, note }), glossary: writeGlossary(hub, dir) }); }
      catch (e) { if (e instanceof KnowledgeError) { out({ error: e.message }); return 1; } throw e; }
      return 0;
    }
    if (sub === "propose") {
      const element = need(pos[1], "concept id (<context>/<concept>)");
      const name = typeof opt["context-name"] === "string" ? opt["context-name"] : null;
      try { out({ ...proposeConcept(dir, element, readInput(opt), { contextName: name }), glossary: writeGlossary(hub, dir) }); }
      catch (e) { if (e instanceof KnowledgeError) { out({ error: e.message }); return 1; } throw e; }
      return 0;
    }
    if (sub === "glossary") {
      const g = writeGlossary(hub, dir);
      out(g);
      return g.written ? 0 : 1;
    }
    if (sub === "impact") {
      const local = H.readLocalRepos(hub);
      const changes = [];
      if (opt.diff !== undefined || opt.repo !== undefined) {
        const repo = need(opt.repo, "--repo NAME (the hub's name of the repo)");
        const range = need(opt.diff, "--diff BASE...HEAD");
        if (!local[repo]) throw new Usage(`no local path for repo "${repo}"; known: ${Object.keys(local).join(", ") || "none"}`);
        const r = runGit(path.resolve(hub, local[repo]), ["diff", "-U0", "--no-renames", "--no-color", range], { allowFail: true });
        if (!r.ok) { out({ error: `git diff ${range} failed in ${repo}: ${(r.err || "").trim()}` }); return 1; }
        changes.push(...parseDiff(r.out, repo));
      }
      const targets = pos.slice(1);
      if (!targets.length && !changes.length && opt.diff === undefined) throw new Usage("knowledge impact needs a target (repo:path, repo:path:line [Unit], or a port) or --repo NAME --diff BASE...HEAD");
      const repoDirs = Object.fromEntries(Object.entries(local).map(([n, p]) => [n, path.resolve(hub, p)]));
      out(knowledgeImpact(dir, { targets, changes, head: n => { try { return repoDirs[n] ? gitHead(repoDirs[n]) : null; } catch { return null; } } }));
      return 0;
    }
    throw new Usage(`unknown knowledge command "${sub}"; use summary, inventory, check, set, propose, glossary, or impact`);
  },

  "hub-scan": ({ opt }) => {
    const hub = hubOf(opt);
    const r = scanTracked(hub, H.readConfig(hub));
    out({ ...r, report: describeFindings(r.findings), ...(r.repo ? {} : { note: "the hub is not a git repo; nothing is committed, so nothing to scan" }) });
    return r.findings.length ? 1 : 0;
  },

  prune: ({ pos, opt }) => {
    const hub = hubOf(opt);
    if (!pos.length) {
      const days = opt.days === undefined ? DEFAULT_IDLE_DAYS : Number(opt.days);
      if (!Number.isInteger(days) || days < 0) throw new Usage("--days takes a whole number of days");
      out(publicCandidates(pruneCandidates(hub, { days })));
      return 0;
    }
    const done = [], errors = [];
    for (const ref of pos) {
      try { done.push(pruneSpec(hub, H.resolveSpecId(hub, ref), { force: !!opt.force })); }
      catch (e) { if (e instanceof PruneError || e instanceof H.HubError) errors.push(`${ref}: ${e.message}`); else throw e; }
    }
    out({ archived: done, errors });
    return errors.length ? 1 : 0;
  },

  handoff: ({ pos, opt }) => {
    const hub = hubOf(opt);
    const sub = need(pos[0], "handoff write|list|show|consume");
    const spec = typeof opt.spec === "string" ? H.resolveSpecId(hub, opt.spec) : null;
    const str = k => (typeof opt[k] === "string" ? opt[k] : null);
    try {
      if (sub === "write") {
        const from = str("from") ? H.resolveSpecId(hub, opt.from) : null;
        out(HO.writeHandoff(hub, { slug: need(pos[1], "slug"), body: readStdin(), spec, from, phase: str("phase"), focus: str("focus") }));
      } else if (sub === "list") out(HO.listHandoffs(hub, { spec, all: !!opt.all }));
      else if (sub === "show") out(HO.readHandoff(hub, need(pos[1], "handoff name")).text);
      else if (sub === "consume") out(HO.consumeHandoff(hub, need(pos[1], "handoff name")));
      else throw new Usage(`unknown handoff command "${sub}"; use write, list, show, or consume`);
    } catch (e) {
      if (!(e instanceof HO.HandoffError)) throw e;
      out({ error: e.message, ...(e.findings ? { findings: e.findings } : {}) });
      return 1;
    }
  },

  pr: ({ pos, opt }) => {
    const sub = need(pos[0], "pr context|check");
    let hub = null;
    try { hub = hubOf(opt); } catch (e) { if (!(e instanceof H.HubError)) throw e; }
    try {
      if (sub === "context") out(PR.prContext({ hub, repo: typeof opt.repo === "string" ? opt.repo : null, head: need(pos[1], "head branch") }));
      else if (sub === "check") {
        const r = PR.checkFile(need(pos[1], "body file"), { hub });
        out(r);
        return r.ok ? 0 : 1;
      } else throw new Usage(`unknown pr command "${sub}"; use context or check`);
    } catch (e) {
      if (!(e instanceof PR.PrError)) throw e;
      out({ error: e.message });
      return 1;
    }
  },

  hotspots: ({ pos, opt }) => {
    let hub = null;
    try { hub = hubOf(opt); } catch (e) { if (!(e instanceof H.HubError)) throw e; }
    const num = (k, d) => {
      if (opt[k] === undefined) return d;
      const n = Number(opt[k]);
      if (!Number.isInteger(n) || n < 1) throw new Usage(`--${k} takes a whole number above 0`);
      return n;
    };
    let dirs;
    if (hub) {
      const local = H.readLocalRepos(hub);
      const names = pos.length ? pos : Object.keys(local);
      for (const n of names) if (!local[n]) throw new Usage(`no local path for repo "${n}"; known: ${Object.keys(local).join(", ") || "none"}`);
      dirs = Object.fromEntries(names.map(n => [n, path.resolve(hub, local[n])]));
    } else {
      const dir = path.resolve(pos[0] || ".");
      if (!isRepo(dir)) throw new Usage(`${dir} is not a git repo, and no hub was found`);
      const top = runGit(dir, ["rev-parse", "--show-toplevel"]).out;
      dirs = { [path.basename(top)]: path.resolve(top) };
    }
    out({ hub, ...hotspots(dirs, { days: num("days", DEFAULT_DAYS), top: num("top", DEFAULT_TOP), budget: num("budget", DEFAULT_BUDGET) }) });
  },

  // Mermaid syntax of any file: each ```mermaid block of a markdown file, or each
  // class="mermaid" block of an HTML file, parsed by the plugin's own mermaid.
  "mermaid-check": ({ pos }) => {
    if (!pos.length) throw new Usage("mermaid-check takes one or more files");
    const items = [];
    for (const f of pos) {
      if (!fs.existsSync(f)) throw new Usage(`${f} does not exist`);
      const text = fs.readFileSync(f, "utf8");
      items.push(...(/\.html?$/i.test(f) ? MC.htmlItems(text, f) : MC.markdownItems(text, f)));
    }
    const errors = MC.checkMermaid(items);
    out(errors.length
      ? { ok: false, blocks: items.length, errors, next: "Fix each block at the line named, then run mermaid-check again." }
      : { ok: true, blocks: items.length });
    return errors.length ? 1 : 0;
  },

  html: ({ pos, opt }) => {
    const sub = need(pos[0], "html build");
    if (sub !== "build") throw new Usage(`unknown html command "${sub}"; use build`);
    let hub = null;
    try { hub = hubOf(opt); } catch (e) { if (!(e instanceof H.HubError)) throw e; }
    try {
      const r = HT.buildHtml({ hub, kind: need(pos[1], "kind"), title: typeof opt.title === "string" ? opt.title : "", body: readInput(opt) });
      if (r.ok && opt.open) r.opened = HT.openFile(r.file);
      out(r);
      return r.ok ? 0 : 1;
    } catch (e) {
      if (!(e instanceof HT.HtmlError)) throw e;
      out({ ok: false, errors: [e.message] });
      return 1;
    }
  },

  join: ({ pos, opt }) => {
    const dest = need(pos[0], "output file");
    const files = pos.slice(1);
    fs.writeFileSync(dest, joinVariants(files, { question: typeof opt.question === "string" ? opt.question : undefined }));
    out({ file: path.resolve(dest), variants: files.length });
  },
};

export const COMMANDS = Object.keys(C);

// ------------------------------------------------------------------ main

// Agents often write "--hub <path>" before the command. Take it out first, so the command is
// argv's first word in both orders. Only --hub moves: a value after another option is ambiguous.
function hoistHub(argv) {
  const a = [...argv];
  if (a[0] === "--hub" && a.length > 1) return [...a.slice(2), "--hub", a[1]];
  if (a[0]?.startsWith("--hub=")) return [...a.slice(1), a[0]];
  return a;
}

export function main(argv) {
  const [cmd, ...rest] = hoistHub(argv);
  const fn = C[cmd || "help"];
  if (!fn) { process.stderr.write(`unknown command "${cmd}". Run: alper help\n`); return 2; }
  try {
    const code = fn(parseArgs(rest));
    return typeof code === "number" ? code : 0;
  } catch (e) {
    if (e instanceof Usage) { process.stderr.write(`usage: ${e.message}\n`); return 2; }
    // An input that failed its shape check: the agent fixes it and runs the command again. Nothing was written.
    if (e instanceof W.WriteError) { out({ ok: false, errors: [e.message] }); return 1; }
    process.stderr.write(`error: ${e.message}\n`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
