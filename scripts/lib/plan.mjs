import fs from "node:fs";
import path from "node:path";
import { readDoc, section, sections, replaceBlock, writeDoc } from "./frontmatter.mjs";
import { specPaths, milestonePaths, readConfig, readProfiles, DEFAULTS } from "./hub.mjs";
import { checkKey } from "./commit.mjs";
import { slotErrors, specDiagramErrors } from "./diagrams.mjs";
import { checkMermaid, markdownItems } from "./mermaid-check.mjs";

export const TICKET_STATUS = ["todo", "in-progress", "done", "blocked"];
export const PHASES = ["pending", "building", "accepting", "reviewing", "judging", "fixing", "squashing", "done"];
export const MS_ID_RE = /^M\d{3}$/;
export const T_ID_RE = /^T\d{3}$/;
export const LIMITS = { attempts: 3, judgeRounds: 2, acceptanceFixRounds: 1 };
// A milestone's check: live (the tester runs a check against the real system) or review
// (no tester; the spec reviewer proves its Acceptance check clauses). No field means live.
export const MS_CHECKS = ["live", "review"];

const asList = v => (Array.isArray(v) ? v : v ? [v] : []).map(String);

// The numbers of the spec's user stories: each "1. As a ..." line under "## User Stories".
export const specStories = body => [...section(body, "User Stories").matchAll(/^\s*(\d+)\.\s+\S/gm)].map(m => Number(m[1]));

// A milestone's stories from the command line: "1,3" or "none" (a milestone that proves no story).
export function parseStories(v) {
  const s = String(v ?? "").trim();
  if (s === "none") return [];
  if (!/^\d+(\s*,\s*\d+)*$/.test(s)) throw new Error(`stories must be story numbers like 1,3, or none; got "${s}"`);
  return [...new Set(s.split(",").map(Number))].sort((a, b) => a - b);
}

// The story trace: each user story names a milestone whose acceptance check proves it.
// A milestone with no stories field and past pending was cut before the trace: the orphan check is off then.
export function storyErrors(spec) {
  const errors = [], warnings = [];
  const known = specStories(spec.body);
  const proved = Object.fromEntries(known.map(n => [n, []]));
  const live = Object.fromEntries(known.map(n => [n, false]));
  let traced = true;
  for (const m of spec.milestones) {
    if (!Array.isArray(m.stories)) {
      if (m.phase === "pending") errors.push(`${m.id} names no user stories: run alper set-ms ${spec.id} ${m.id} stories=<n,n> (or stories=none)`);
      else warnings.push(`the story trace is off: ${m.id} was cut before milestones named their stories`);
      traced = false;
      continue;
    }
    for (const n of m.stories) {
      if (!(n in proved)) errors.push(`${m.id} names story ${n}, which "## User Stories" in spec.md does not have`);
      else { proved[n].push(m.id); if (m.check !== "review") live[n] = true; }
    }
  }
  if (traced) for (const n of known) if (!proved[n].length) errors.push(`story ${n} has no milestone that proves it: add it to a milestone's stories, or move it to Out of Scope`);
  // The stories that only a review proves: no live check observes them. The build's report lists them.
  const reviewOnly = known.filter(n => proved[n].length && !live[n]);
  return { errors, warnings, stories: proved, reviewOnly };
}

// One markdown table row to its cells. A cell may hold an escaped pipe (\|).
export const splitCells = line => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, "|"));
// One value to one table cell: one line, pipes escaped.
export const cell = v => String(v ?? "").replace(/\s*\n\s*/g, " ").trim().replace(/\|/g, "\\|");

// Does the ticket need a Test plan? Not in a no-tests repo, and not for a test-setup ticket.
export const needsTestPlan = (profile, t) => (profile?.testMode || "default") !== "no-tests" && t.kind !== "test-setup";

// The problems of a Test plan, as a list of errors. Empty when the plan can go to the gate.
// rows: the rows to check (from the file, or about to be written).
export function testPlanErrors(t, rows = t.testPlan, format = t.planFormat) {
  const n = t.criteria.length;
  if (!n) return [`${t.id} has no acceptance criteria`];
  if (!rows.length) return [`${t.id} has no test plan rows; write them with alper plan (one row for each clause of each acceptance criterion) before you commit`];
  if (format === "legacy") return [`${t.id}: the Test plan has no Criterion column; write it again with alper plan`];
  const errors = [];
  rows.forEach((r, i) => {
    const where = `row ${i + 1}${r.clause ? ` ("${String(r.clause).slice(0, 60)}")` : ""}`;
    if (!Number.isInteger(r.criterion) || r.criterion < 1 || r.criterion > n) errors.push(`${where}: criterion must be a number from 1 to ${n}`);
    for (const k of ["clause", "test", "assertion"]) if (!String(r[k] ?? "").trim()) errors.push(`${where}: ${k} is empty`);
  });
  const covered = new Set(rows.map(r => r.criterion));
  const missing = t.criteria.map((_, i) => i + 1).filter(i => !covered.has(i));
  if (missing.length) errors.push(`no row proves criterion ${missing.join(", ")} (${missing.map(i => `"${t.criteria[i - 1][0].slice(0, 60)}"`).join("; ")})`);
  return errors;
}

export function loadTicket(file) {
  const { data, body } = readDoc(file);
  const id = data.id || path.basename(file, ".md");
  const crit = [];
  for (const line of section(body, "Acceptance criteria").split("\n")) {
    const m = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/);
    if (m && m[2].trim()) crit.push([m[2].trim(), m[1] !== " " ? 1 : 0]);
  }
  // Test plan rows: | Criterion | Clause | Seam | Test | Assertion | (alper plan writes them).
  // An older ticket has no Criterion column: its rows have criterion null, and planFormat "legacy".
  const plan = [];
  let planFormat = null;
  for (const line of section(body, "Test plan").split("\n")) {
    if (!/^\s*\|/.test(line) || /^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
    const cells = splitCells(line);
    const first = cells[0].toLowerCase();
    if (first === "criterion" || first === "clause") { planFormat = first === "criterion" ? "criterion" : "legacy"; continue; }
    if (!cells.some(Boolean)) continue;
    if ((planFormat || (cells.length >= 5 ? "criterion" : "legacy")) === "criterion") {
      const [c, clause = "", seam = "", test = "", assertion = ""] = cells;
      plan.push({ criterion: /^\d+$/.test(c) ? Number(c) : null, clause, seam, test, assertion });
    } else {
      const [clause = "", seam = "", test = "", assertion = ""] = cells;
      plan.push({ criterion: null, clause, seam, test, assertion });
    }
  }
  if (plan.length && !planFormat) planFormat = plan[0].criterion === null ? "legacy" : "criterion";
  return {
    id,
    file,
    title: data.title || "",
    repo: data.repo || "",
    kind: data.kind || "feature",
    status: data.status || "todo",
    attempts: Number(data.attempts || 0),
    commit: data.commit || null,
    stash: data.stash || null,
    stopReason: data.stopReason || null,
    blockedBy: asList(data.blockedBy),
    seam: data.seam || section(body, "Test seam") || "",
    criteria: crit,
    testPlan: plan,
    planFormat,
    body,
    data,
  };
}

export function loadMilestone(hub, specId, msId) {
  const p = milestonePaths(hub, specId, msId);
  const { data, body } = fs.existsSync(p.milestone) ? readDoc(p.milestone) : { data: {}, body: "" };
  const tickets = fs.existsSync(p.tickets)
    ? fs.readdirSync(p.tickets).filter(f => /^T\d{3}\.md$/.test(f)).sort().map(f => loadTicket(path.join(p.tickets, f)))
    : [];
  return {
    id: msId,
    file: p.milestone,
    paths: p,
    title: data.title || "",
    phase: data.phase || "pending",
    judgeRounds: Number(data.judgeRounds || 0),
    acceptanceFixRounds: Number(data.acceptanceFixRounds || 0),
    verified: data.verified || null,
    check: MS_CHECKS.includes(data.check) ? data.check : "live",
    checkReason: data.checkReason || null,
    unverifiedReason: data.unverifiedReason || null,
    squash: data.squash || {},
    stopReason: data.stopReason || null,
    stories: Array.isArray(data.stories) ? data.stories.map(Number) : null,
    goal: section(body, "Goal"),
    body,
    data,
    tickets,
  };
}

export function loadSpec(hub, specId) {
  const p = specPaths(hub, specId);
  const { data, body } = fs.existsSync(p.spec) ? readDoc(p.spec) : { data: {}, body: "" };
  const milestones = fs.existsSync(p.milestones)
    ? fs.readdirSync(p.milestones).filter(d => MS_ID_RE.test(d)).sort().map(m => loadMilestone(hub, specId, m))
    : [];
  return {
    id: specId,
    paths: p,
    exists: fs.existsSync(p.spec),
    title: data.title || "",
    key: data.key || null,
    bases: data.bases || {},
    stage: data.stage || (fs.existsSync(p.spec) ? "spec" : "brainstorm"),
    body,
    data,
    milestones,
  };
}

export const allTickets = spec => spec.milestones.flatMap(m => m.tickets.map(t => ({ ...t, milestone: m.id })));
export const msRepos = ms => [...new Set(ms.tickets.map(t => t.repo).filter(Boolean))];

// ------------------------------------------------------------- validation

export function findCycle(tickets) {
  const byId = Object.fromEntries(tickets.map(t => [t.id, t]));
  const state = {};
  const stack = [];
  const visit = id => {
    if (state[id] === 2) return null;
    if (state[id] === 1) return stack.slice(stack.indexOf(id)).concat(id);
    state[id] = 1; stack.push(id);
    for (const b of byId[id]?.blockedBy || []) {
      if (!byId[b]) continue;
      const c = visit(b);
      if (c) return c;
    }
    stack.pop(); state[id] = 2;
    return null;
  };
  for (const t of tickets) { const c = visit(t.id); if (c) return c; }
  return null;
}

// Check the breakdown of a spec. Returns { ok, errors, warnings }.
const SPEC_SECTIONS = ["Problem Statement", "Solution", "User Stories", "Implementation Decisions", "Testing Decisions", "Out of Scope"];

// The title, the key, and the required sections of spec.md: what the spec needs with or without a breakdown.
function specHeadErrors(config, spec) {
  const errors = [];
  if (!spec.title) errors.push("spec.md has no title");
  const k = checkKey(config, spec.key);
  if (!k.ok) errors.push(...k.errors.map(e => `spec key: ${e}`));
  for (const s of SPEC_SECTIONS) if (!section(spec.body, s)) errors.push(`spec.md has no "## ${s}" section`);
  return errors;
}

// The "## Risks" table of spec.md: the spec challenge's risks, each with the developer's disposition.
// | ID | Risk | Evidence | Warning sign | Disposition |, or one line "None: <reason>".
// A disposition: story <n> (a story covers it, and the story trace proves that story), decision
// (an Implementation Decision changed), out-of-scope, follow-up, or accepted: <reason>.
export const RISK_DISPOSITIONS = ["story <n>", "decision", "out-of-scope", "follow-up", "accepted: <reason>"];
const DISPOSITION_RE = /^(story \d+|decision|out-of-scope|follow-up|accepted:\s*\S.*)$/;

export function readRisks(body) {
  const has = sections(body).some(s => s.title.toLowerCase() === "risks");
  const text = section(body, "Risks").replace(/<!--[\s\S]*?-->/g, "").trim();
  const rows = [];
  for (const line of text.split("\n")) {
    if (!/^\s*\|/.test(line) || /^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
    const c = splitCells(line);
    if (c[0].toLowerCase() === "id") continue;
    const [id = "", risk = "", evidence = "", sign = "", disposition = ""] = c;
    rows.push({ id, risk, evidence, sign, disposition });
  }
  const none = rows.length ? null : (text.match(/^None:\s*(\S.*)$/m) || [])[1] || null;
  return { has, none, rows };
}

export function riskErrors(body) {
  const { has, none, rows } = readRisks(body);
  if (!has) return ['spec.md has no "## Risks" section: run the spec challenge (spec skill step 4)'];
  if (!rows.length && !none) return ['"## Risks" needs a table (| ID | Risk | Evidence | Warning sign | Disposition |) or one line "None: <reason>"'];
  const errors = [], seen = new Set(), stories = new Set(specStories(body));
  for (const r of rows) {
    const at = `Risks ${r.id || "(no ID)"}`;
    if (!/^R\d+$/.test(r.id)) errors.push(`${at}: IDs look like R1`);
    else if (seen.has(r.id)) errors.push(`${at}: the ID appears twice`);
    seen.add(r.id);
    for (const k of ["risk", "evidence", "sign"]) if (!r[k]) errors.push(`${at}: ${k === "sign" ? "warning sign" : k} is empty`);
    if (!DISPOSITION_RE.test(r.disposition)) errors.push(`${at}: the disposition must be one of ${RISK_DISPOSITIONS.join(", ")}; got "${r.disposition}"`);
    const st = r.disposition.match(/^story (\d+)$/);
    if (st && !stories.has(Number(st[1]))) errors.push(`${at}: "## User Stories" has no story ${st[1]}`);
  }
  return errors;
}

// The risks the build cannot prove: accepted and follow-up. Their warning signs go in the build report.
export const watchedRisks = body => readRisks(body).rows.filter(r => /^(accepted|follow-up)/.test(r.disposition));

// spec.md alone, before the breakdown: no milestones yet, so the touched repos are the keys of `bases`.
export function checkSpecDoc(hub, specId) {
  const spec = loadSpec(hub, specId);
  if (!spec.exists) return { ok: false, errors: [`${spec.paths.spec} does not exist`] };
  const repos = Object.keys(spec.bases);
  const errors = [...specHeadErrors(readConfig(hub), spec), ...specDiagramErrors(section(spec.body, "Diagrams"), repos), ...riskErrors(spec.body)];
  if (!repos.length) errors.push("spec.md has no bases: name the base branch of each touched repo");
  errors.push(...checkMermaid(markdownItems(spec.body, "spec.md")));
  const profiles = readProfiles(hub);
  for (const r of repos) if (!profiles[r]) errors.push(`bases: repo "${r}" has no profile in repos/`);
  return { ok: errors.length === 0, errors };
}

export function validateSpec(hub, specId) {
  const config = readConfig(hub);
  const profiles = readProfiles(hub);
  const spec = loadSpec(hub, specId);
  const errors = [], warnings = [];
  if (!spec.exists) return { ok: false, errors: [`${spec.paths.spec} does not exist`], warnings };
  errors.push(...specHeadErrors(config, spec));
  if (!spec.milestones.length) errors.push("the spec has no milestones");

  const tickets = allTickets(spec);
  const seen = new Map();
  for (const t of tickets) {
    if (seen.has(t.id)) errors.push(`${t.id} exists in ${seen.get(t.id)} and ${t.milestone}`);
    seen.set(t.id, t.milestone);
  }
  const msIndex = Object.fromEntries(spec.milestones.map((m, i) => [m.id, i]));
  const touched = new Set();
  const firstMs = {};
  spec.milestones.forEach((m, i) => {
    if (!m.title) errors.push(`${m.id} has no title`);
    if (!m.goal) errors.push(`${m.id} has no "## Goal" section`);
    if (!section(m.body, "Acceptance check")) errors.push(`${m.id} has no "## Acceptance check" section`);
    // A milestone past pending is built or building: its files no longer change (amend freezes them).
    const open = m.phase === "pending";
    if (open) errors.push(...slotErrors(section(m.body, "Shape"), { what: `${m.id} "## Shape"` }));
    if (!m.tickets.length) errors.push(`${m.id} has no tickets`);
    for (const t of m.tickets) {
      if (!T_ID_RE.test(t.id)) errors.push(`${m.id}/${t.id}: ticket IDs look like T001`);
      if (!t.title) errors.push(`${t.id} has no title`);
      if (!t.criteria.length) errors.push(`${t.id} has no acceptance criteria (a "- [ ] ..." line under "## Acceptance criteria")`);
      else if (t.status === "todo" && t.criteria.some(c => c[1])) errors.push(`${t.id} has a criterion marked [x]; only alper commit marks a criterion`);
      if (open) errors.push(...slotErrors(section(t.body || "", "Tracer bullet"), { what: `${t.id} "## Tracer bullet"`, marks: t.kind === "test-setup" || profiles[t.repo]?.testMode === "no-tests" ? [] : ["seam"] }));
      if (!t.repo) errors.push(`${t.id} has no repo`);
      else if (!profiles[t.repo]) errors.push(`${t.id}: repo "${t.repo}" has no profile in repos/`);
      else {
        touched.add(t.repo);
        if (firstMs[t.repo] === undefined) firstMs[t.repo] = i;
      }
      if (!TICKET_STATUS.includes(t.status)) errors.push(`${t.id}: status "${t.status}" is not one of ${TICKET_STATUS.join(", ")}`);
      for (const b of t.blockedBy) {
        if (!seen.has(b)) errors.push(`${t.id} is blocked by ${b}, which does not exist`);
        else if (msIndex[seen.get(b)] > i) errors.push(`${t.id} (${m.id}) is blocked by ${b} in a later milestone (${seen.get(b)})`);
      }
      if (profiles[t.repo]?.testMode !== "no-tests" && t.kind !== "test-setup" && !t.seam) warnings.push(`${t.id} has no test seam`);
    }
  });
  errors.push(...specDiagramErrors(section(spec.body, "Diagrams"), [...touched]));
  // Mermaid syntax, in one parse for all blocks: spec.md, and each open milestone and ticket.
  const items = markdownItems(spec.body, "spec.md");
  for (const m of spec.milestones.filter(x => x.phase === "pending")) {
    items.push(...markdownItems(m.body, m.id));
    for (const t of m.tickets) items.push(...markdownItems(t.body || "", `${m.id}/${t.id}`));
  }
  errors.push(...checkMermaid(items));
  const cycle = findCycle(tickets);
  if (cycle) errors.push(`blocking edges form a cycle: ${cycle.join(" -> ")}`);
  const trace = storyErrors(spec);
  errors.push(...trace.errors);
  warnings.push(...trace.warnings);
  for (const r of touched) {
    if (!spec.bases[r]) errors.push(`spec.md has no base branch for repo "${r}"`);
    const prof = profiles[r];
    if (prof.testMode !== "no-tests" && !prof.checks.tests) {
      const first = spec.milestones[firstMs[r]];
      if (!first.tickets.some(t => t.repo === r && t.kind === "test-setup")) {
        errors.push(`repo "${r}" has no test command and is not "no-tests": ${first.id} needs a ticket with kind: test-setup in ${r}`);
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings, stories: trace.stories, reviewOnly: trace.reviewOnly };
}

// -------------------------------------------------------------- frontier

// The tickets that can start now: status todo, every blocker done, and no
// other ticket of the same repo in progress. At most one for each repo, and at
// most `cap` tickets in progress at once (alper.yaml maxParallelTracks).
export function frontier(spec, msId, { cap = DEFAULTS.maxParallelTracks } = {}) {
  const ms = spec.milestones.find(m => m.id === msId);
  if (!ms) throw new Error(`no milestone ${msId} in ${spec.id}`);
  if (!(Number.isInteger(cap) && cap > 0)) throw new Error(`maxParallelTracks must be a whole number above 0, got ${JSON.stringify(cap)}; fix it with alper config-set`);
  const status = Object.fromEntries(allTickets(spec).map(t => [t.id, t.status]));
  const busy = new Set(ms.tickets.filter(t => t.status === "in-progress").map(t => t.repo));
  const ready = [], waiting = [];
  for (const t of ms.tickets.filter(x => x.status === "todo")) {
    const open = t.blockedBy.filter(b => status[b] !== "done");
    if (open.length) { waiting.push({ id: t.id, repo: t.repo, waitingOn: open }); continue; }
    if (busy.has(t.repo)) { waiting.push({ id: t.id, repo: t.repo, waitingOn: [`repo ${t.repo} busy`] }); continue; }
    if (busy.size >= cap) { waiting.push({ id: t.id, repo: t.repo, waitingOn: [`cap ${cap} reached`] }); continue; }
    busy.add(t.repo);
    ready.push({ id: t.id, repo: t.repo, title: t.title });
  }
  const running = ms.tickets.filter(t => t.status === "in-progress").map(t => t.id);
  const blocked = ms.tickets.filter(t => t.status === "blocked").map(t => t.id);
  const done = ms.tickets.filter(t => t.status === "done").map(t => t.id);
  const complete = done.length === ms.tickets.length && ms.tickets.length > 0;
  const stuck = !complete && !ready.length && !running.length;
  return { milestone: msId, cap, ready, running, blocked, waiting, done, complete, stuck };
}

// --------------------------------------------------------------- graph

const mmId = id => id.replace(/[^A-Za-z0-9_]/g, "_");

export function ticketGraph(spec, msId) {
  const ms = spec.milestones.find(m => m.id === msId);
  const ids = new Set(ms.tickets.map(t => t.id));
  const outside = new Map();
  for (const t of ms.tickets) for (const b of t.blockedBy) if (!ids.has(b)) {
    const ext = allTickets(spec).find(x => x.id === b);
    outside.set(b, ext);
  }
  const lines = ["flowchart LR"];
  for (const repo of msRepos(ms)) {
    lines.push(`  subgraph ${mmId("repo_" + repo)}["${repo}"]`);
    for (const t of ms.tickets.filter(x => x.repo === repo)) lines.push(`    ${mmId(t.id)}["${t.id} · ${t.title.replace(/"/g, "'")}"]`);
    lines.push("  end");
  }
  for (const [b, t] of outside) lines.push(`  ${mmId(b)}(["${b}${t ? " · " + t.milestone : ""} (earlier)"])`);
  for (const t of ms.tickets) for (const b of t.blockedBy) lines.push(`  ${mmId(b)} --> ${mmId(t.id)}`);
  return lines.join("\n");
}

export function writeTicketGraph(hub, specId, msId) {
  const spec = loadSpec(hub, specId);
  const code = ticketGraph(spec, msId);
  const file = milestonePaths(hub, specId, msId).milestone;
  const { data, body } = readDoc(file);
  writeDoc(file, data, replaceBlock(body, "graph", "```mermaid\n" + code + "\n```"));
  return code;
}
