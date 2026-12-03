import fs from "node:fs";
import path from "node:path";
import { readDoc, section, replaceBlock, writeDoc } from "./frontmatter.mjs";
import { specPaths, milestonePaths, readConfig, readProfiles } from "./hub.mjs";
import { checkKey } from "./commit.mjs";

export const TICKET_STATUS = ["todo", "in-progress", "done", "blocked"];
export const PHASES = ["pending", "building", "accepting", "reviewing", "judging", "fixing", "squashing", "done"];
export const MS_ID_RE = /^M\d{3}$/;
export const T_ID_RE = /^T\d{3}$/;
export const LIMITS = { attempts: 3, judgeRounds: 2, acceptanceFixRounds: 1 };

const asList = v => (Array.isArray(v) ? v : v ? [v] : []).map(String);

export function loadTicket(file) {
  const { data, body } = readDoc(file);
  const id = data.id || path.basename(file, ".md");
  const crit = [];
  for (const line of section(body, "Acceptance criteria").split("\n")) {
    const m = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/);
    if (m && m[2].trim()) crit.push([m[2].trim(), m[1] !== " " ? 1 : 0]);
  }
  // Test plan rows: | Clause | Seam | Test | Assertion |, header and separator skipped.
  const plan = [];
  for (const line of section(body, "Test plan").split("\n")) {
    if (!/^\s*\|/.test(line) || /^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
    if (cells[0].toLowerCase() === "clause" || !cells.some(Boolean)) continue;
    plan.push({ clause: cells[0] || "", seam: cells[1] || "", test: cells[2] || "", assertion: cells[3] || "" });
  }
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
    squash: data.squash || {},
    stopReason: data.stopReason || null,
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
export function validateSpec(hub, specId) {
  const config = readConfig(hub);
  const profiles = readProfiles(hub);
  const spec = loadSpec(hub, specId);
  const errors = [], warnings = [];
  if (!spec.exists) return { ok: false, errors: [`${spec.paths.spec} does not exist`], warnings };
  if (!spec.title) errors.push("spec.md has no title");
  const k = checkKey(config, spec.key);
  if (!k.ok) errors.push(...k.errors.map(e => `spec key: ${e}`));
  for (const s of ["Problem Statement", "Solution", "User Stories", "Implementation Decisions", "Testing Decisions", "Out of Scope"]) {
    if (!section(spec.body, s)) errors.push(`spec.md has no "## ${s}" section`);
  }
  if (!/```mermaid[\s\S]*?(flowchart|graph)\b/.test(spec.body)) errors.push("spec.md has no repo map (a mermaid flowchart)");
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
    if (m.tickets.length > config.ceiling) errors.push(`${m.id} has ${m.tickets.length} tickets; the ceiling is ${config.ceiling}`);
    if (!m.tickets.length) errors.push(`${m.id} has no tickets`);
    for (const t of m.tickets) {
      if (!T_ID_RE.test(t.id)) errors.push(`${m.id}/${t.id}: ticket IDs look like T001`);
      if (!t.title) errors.push(`${t.id} has no title`);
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
  const cycle = findCycle(tickets);
  if (cycle) errors.push(`blocking edges form a cycle: ${cycle.join(" -> ")}`);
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
  return { ok: errors.length === 0, errors, warnings };
}

export function checkCeiling(hub, specId) {
  const config = readConfig(hub);
  const spec = loadSpec(hub, specId);
  const over = spec.milestones.filter(m => m.tickets.length > config.ceiling).map(m => ({ id: m.id, tickets: m.tickets.length }));
  return { ceiling: config.ceiling, ok: over.length === 0, over };
}

// -------------------------------------------------------------- frontier

// The tickets that can start now: status todo, every blocker done, and no
// other ticket of the same repo in progress. At most one for each repo.
export function frontier(spec, msId) {
  const ms = spec.milestones.find(m => m.id === msId);
  if (!ms) throw new Error(`no milestone ${msId} in ${spec.id}`);
  const status = Object.fromEntries(allTickets(spec).map(t => [t.id, t.status]));
  const busy = new Set(ms.tickets.filter(t => t.status === "in-progress").map(t => t.repo));
  const ready = [], waiting = [];
  for (const t of ms.tickets.filter(x => x.status === "todo")) {
    const open = t.blockedBy.filter(b => status[b] !== "done");
    if (open.length) { waiting.push({ id: t.id, repo: t.repo, waitingOn: open }); continue; }
    if (busy.has(t.repo)) { waiting.push({ id: t.id, repo: t.repo, waitingOn: [`repo ${t.repo} busy`] }); continue; }
    busy.add(t.repo);
    ready.push({ id: t.id, repo: t.repo, title: t.title });
  }
  const running = ms.tickets.filter(t => t.status === "in-progress").map(t => t.id);
  const blocked = ms.tickets.filter(t => t.status === "blocked").map(t => t.id);
  const done = ms.tickets.filter(t => t.status === "done").map(t => t.id);
  const complete = done.length === ms.tickets.length && ms.tickets.length > 0;
  const stuck = !complete && !ready.length && !running.length;
  return { milestone: msId, ready, running, blocked, waiting, done, complete, stuck };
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
