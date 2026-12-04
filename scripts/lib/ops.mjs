// State writes: ticket and milestone fields, brake counters, stops, review, follow-ups.
// Each function names its writer in a comment. The CLI is the only caller.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readDoc, updateDoc, writeDoc } from "./frontmatter.mjs";
import { milestonePaths, ticketPath, specPaths } from "./hub.mjs";
import { PHASES, TICKET_STATUS, LIMITS, loadMilestone } from "./plan.mjs";

export class OpError extends Error {}

const need = (file, what) => { if (!fs.existsSync(file)) throw new OpError(`${what} not found: ${file}`); };

// A short fingerprint of spec.md. A stop for brake 4 or 5 records it, so unblock can
// see whether the developer changed the spec since. (.local/ is not in git.)
export function specHash(hub, specId) {
  const f = specPaths(hub, specId).spec;
  return fs.existsSync(f) ? crypto.createHash("sha256").update(fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n")).digest("hex").slice(0, 12) : null;
}

// "Brake 4 · ..." -> 4
export const brakeOf = text => { const m = String(text || "").match(/^Brake (\d+)/); return m ? Number(m[1]) : null; };
const firstLine = s => String(s || "").split("\n")[0];

// ---------------------------------------------------------------- tickets (builder; orchestrator on resume)

export function setTicket(hub, specId, msId, tId, patch) {
  const file = ticketPath(hub, specId, msId, tId);
  need(file, "ticket");
  if (patch.status && !TICKET_STATUS.includes(patch.status)) throw new OpError(`status must be one of ${TICKET_STATUS.join(", ")}`);
  return updateDoc(file, patch);
}

// Brake 2: count one failed check run. Returns { attempts, brake }.
export function countAttempt(hub, specId, msId, tId, evidence) {
  const file = ticketPath(hub, specId, msId, tId);
  need(file, "ticket");
  let out;
  updateDoc(file, d => {
    const attempts = Number(d.attempts || 0) + 1;
    out = { attempts, brake: attempts >= LIMITS.attempts };
    const next = { ...d, attempts };
    if (out.brake) {
      next.status = "blocked";
      next.stopReason = `Brake 2 · checks failed ${attempts}/${LIMITS.attempts}` + (evidence ? "\n" + evidence.trim() : "");
    }
    return next;
  });
  return out;
}

// Brakes 4 and 5 (and any ticket-level stop): the builder blocks its ticket.
export function blockTicket(hub, specId, msId, tId, brake, text) {
  return setTicket(hub, specId, msId, tId, { status: "blocked", stopReason: `Brake ${brake} · ${text}`, stopSpec: specHash(hub, specId) });
}

// --------------------------------------------------------------- milestones (orchestrator)

// A phase change also appends { phase, at } to `phases`. The cost reader uses these
// times to split a build's cost by milestone and by phase.
export function setMilestone(hub, specId, msId, patch) {
  const file = milestonePaths(hub, specId, msId).milestone;
  need(file, "milestone");
  return updateDoc(file, d => {
    const next = { ...d, ...patch };
    if (patch.phase && patch.phase !== d.phase) next.phases = [...(Array.isArray(d.phases) ? d.phases : []), { phase: patch.phase, at: new Date().toISOString() }];
    return next;
  });
}

export function setPhase(hub, specId, msId, phase) {
  if (!PHASES.includes(phase)) throw new OpError(`phase must be one of ${PHASES.join(", ")}`);
  const ms = loadMilestone(hub, specId, msId);
  const from = PHASES.indexOf(ms.phase), to = PHASES.indexOf(phase);
  const back = ms.phase === "fixing" && ["reviewing", "judging"].includes(phase); // a new judge round
  if (to < from && !back) throw new OpError(`phase cannot go back from ${ms.phase} to ${phase}`);
  if (ms.stopReason) throw new OpError(`${msId} is stopped (brake ${ms.stopReason.brake}). Resolve the cause, then run alper unblock.`);
  return setMilestone(hub, specId, msId, { phase });
}

// Record a brake on the milestone. The milestone keeps the first brake.
export function stopMilestone(hub, specId, msId, brake, text, ticket) {
  const file = milestonePaths(hub, specId, msId).milestone;
  need(file, "milestone");
  let first = false;
  updateDoc(file, d => {
    if (d.stopReason) return d;
    first = true;
    return { ...d, stopReason: { brake: Number(brake), ticket: ticket || null, text, spec: specHash(hub, specId) } };
  });
  return { first };
}

// ------------------------------------------------------------- unblock (developer)
// The developer resolves the cause of a stop, then runs unblock. It resets only the
// counter of the brake that fired, and records the reason, so the next builder knows
// what failed and what changed. Counters never reset in any other way.

const SPEC_BRAKES = { 4: "decision", 5: "contract" };

function refuseUnchangedSpec(hub, specId, brake, recorded, who, force) {
  if (force || !SPEC_BRAKES[brake] || !recorded) return;
  if (recorded === specHash(hub, specId)) {
    throw new OpError(`brake ${brake}: spec.md has not changed since ${who} stopped. Add the missing ${SPEC_BRAKES[brake]} to the spec first, or pass --force.`);
  }
}

const entry = (brake, was, reason) => ({ at: new Date().toISOString(), brake, was: firstLine(was), reason: firstLine(reason) });

export function unblockTicket(hub, specId, msId, tId, { reason, force = false } = {}) {
  if (!reason || !String(reason).trim()) throw new OpError("unblock needs --reason: what you changed to resolve the cause");
  const ms = loadMilestone(hub, specId, msId);
  const t = ms.tickets.find(x => x.id === tId);
  if (!t) throw new OpError(`no ticket ${tId} in ${msId}`);
  if (t.status !== "blocked") throw new OpError(`${tId} is ${t.status}, not blocked`);
  const brake = brakeOf(t.stopReason) ?? (t.attempts >= LIMITS.attempts ? 2 : null);
  refuseUnchangedSpec(hub, specId, brake, t.data.stopSpec, tId, force);
  const reset = brake === 2 ? ["attempts"] : [];
  updateDoc(t.file, d => {
    const { stopSpec, ...rest } = d;
    return { ...rest, status: "todo", stopReason: null, attempts: brake === 2 ? 0 : d.attempts, unblocks: [...(Array.isArray(d.unblocks) ? d.unblocks : []), entry(brake, t.stopReason, reason)] };
  });
  // The milestone stop that names this ticket ends with it.
  const clearedStop = !!(ms.stopReason && ms.stopReason.ticket === tId);
  if (clearedStop) setMilestone(hub, specId, msId, { stopReason: null });
  return { target: tId, milestone: msId, brake, reset, status: "todo", clearedStop };
}

export function unblockMilestone(hub, specId, msId, { reason, force = false, budget = {} } = {}) {
  if (!reason || !String(reason).trim()) throw new OpError("unblock needs --reason: what you changed to resolve the cause");
  const ms = loadMilestone(hub, specId, msId);
  if (!ms.stopReason) throw new OpError(`${msId} is not stopped`);
  const { brake, ticket, text } = ms.stopReason;
  const t = ticket && ms.tickets.find(x => x.id === ticket);
  if (t && t.status === "blocked") return unblockTicket(hub, specId, msId, ticket, { reason, force });
  refuseUnchangedSpec(hub, specId, brake, ms.stopReason.spec, msId, force);
  const patch = { stopReason: null }, reset = [];
  if (brake === 3) { patch.judgeRounds = 0; reset.push("judgeRounds"); }
  if (brake === 6) { patch.acceptanceFixRounds = 0; reset.push("acceptanceFixRounds"); }
  if (brake === 7 && (budget.usd || budget.minutes)) {
    const cur = ms.data.budgetExtra || {};
    patch.budgetExtra = { usd: (cur.usd || 0) + (budget.usd || 0), minutes: (cur.minutes || 0) + (budget.minutes || 0) };
    reset.push("budgetExtra");
  }
  updateDoc(ms.file, d => ({ ...d, ...patch, unblocks: [...(Array.isArray(d.unblocks) ? d.unblocks : []), entry(brake, text, reason)] }));
  return { target: msId, milestone: msId, brake, reset, budgetExtra: patch.budgetExtra };
}

// Brake 3: called when the judge returns findings to fix.
export function judgeRound(hub, specId, msId) {
  const ms = loadMilestone(hub, specId, msId);
  if (ms.judgeRounds >= LIMITS.judgeRounds) {
    stopMilestone(hub, specId, msId, 3, `judge still returns fix findings after ${ms.judgeRounds}/${LIMITS.judgeRounds} rounds`);
    return { brake: true, judgeRounds: ms.judgeRounds };
  }
  setMilestone(hub, specId, msId, { judgeRounds: ms.judgeRounds + 1, phase: "fixing" });
  return { brake: false, judgeRounds: ms.judgeRounds + 1 };
}

// Brake 6: called when the acceptance check fails.
export function acceptanceRound(hub, specId, msId, evidence) {
  const ms = loadMilestone(hub, specId, msId);
  if (ms.acceptanceFixRounds >= LIMITS.acceptanceFixRounds) {
    stopMilestone(hub, specId, msId, 6, "acceptance check failed after its fix round" + (evidence ? `: ${evidence.split("\n")[0]}` : ""));
    return { brake: true, acceptanceFixRounds: ms.acceptanceFixRounds };
  }
  setMilestone(hub, specId, msId, { acceptanceFixRounds: ms.acceptanceFixRounds + 1 });
  return { brake: false, acceptanceFixRounds: ms.acceptanceFixRounds + 1 };
}

// ------------------------------------------------------------------- review.md (orchestrator)

const cell = s => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
const uncell = s => s.replace(/\\\|/g, "|").trim();

export function readReview(file) {
  if (!fs.existsSync(file)) return [];
  const rows = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!/^\|\s*F\d+\s*\|/.test(line)) continue;
    const cells = line.slice(1, line.endsWith("|") ? -1 : undefined).split(/(?<!\\)\|/).map(uncell);
    const [id, axis, text, verdict, reason, fix] = cells;
    rows.push({ id, axis, text, verdict: verdict || null, reason: reason || "", fix: fix && fix !== "—" ? fix : null });
  }
  return rows;
}

export function writeReview(file, msId, rows) {
  const lines = [
    `# Review · ${msId}`,
    "",
    "| ID | Axis | Finding | Verdict | Reason | Fix |",
    "|---|---|---|---|---|---|",
    ...rows.map(r => `| ${r.id} | ${cell(r.axis)} | ${cell(r.text)} | ${cell(r.verdict || "")} | ${cell(r.reason)} | ${cell(r.fix || "—")} |`),
    "",
  ];
  fs.writeFileSync(file, lines.join("\n"));
}

export function addFindings(hub, specId, msId, findings) {
  const file = milestonePaths(hub, specId, msId).review;
  const rows = readReview(file);
  let n = rows.reduce((a, r) => Math.max(a, Number(r.id.slice(1))), 0);
  const added = [];
  for (const f of findings) {
    if (!["spec", "standards"].includes(f.axis)) throw new OpError(`axis must be spec or standards (got ${f.axis})`);
    const row = { id: `F${++n}`, axis: f.axis, text: f.text, verdict: null, reason: "", fix: null };
    rows.push(row); added.push(row.id);
  }
  writeReview(file, msId, rows);
  return added;
}

export function setVerdict(hub, specId, msId, fId, verdict, reason) {
  if (!["fix", "defer", "reject"].includes(verdict)) throw new OpError("verdict must be fix, defer, or reject");
  if (!reason || !reason.trim()) throw new OpError("a verdict needs a one-line reason");
  const file = milestonePaths(hub, specId, msId).review;
  const rows = readReview(file);
  const r = rows.find(x => x.id === fId);
  if (!r) throw new OpError(`no finding ${fId} in ${file}`);
  const wasDefer = r.verdict === "defer";
  r.verdict = verdict; r.reason = reason.trim().split("\n")[0];
  writeReview(file, msId, rows);
  if (verdict === "defer" && !wasDefer) addFollowUp(hub, specId, `${r.text} (${msId} · ${fId}: ${r.reason})`);
  return r;
}

export function setFix(hub, specId, msId, fId, sha) {
  const file = milestonePaths(hub, specId, msId).review;
  const rows = readReview(file);
  const r = rows.find(x => x.id === fId);
  if (!r) throw new OpError(`no finding ${fId}`);
  if (r.verdict !== "fix") throw new OpError(`${fId} has verdict ${r.verdict || "none"}, not fix`);
  r.fix = sha;
  writeReview(file, msId, rows);
  return r;
}

// ---------------------------------------------------------------- follow-ups.md (orchestrator)

export function readFollowUps(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(l => /^- /.test(l)).map(l => l.slice(2).trim());
}

export function addFollowUp(hub, specId, text) {
  const file = specPaths(hub, specId).followUps;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, `# Follow-ups · ${specId}\n\nFindings that the judge deferred. The judge never makes tickets from them.\n\n`);
  fs.appendFileSync(file, `- ${text.replace(/\n/g, " ")}\n`);
}

// Spec stage (main thread): brainstorm -> spec -> approved.
export function setSpecStage(hub, specId, stage) {
  if (!["brainstorm", "spec", "approved"].includes(stage)) throw new OpError("stage must be brainstorm, spec, or approved");
  const file = specPaths(hub, specId).spec;
  need(file, "spec");
  return updateDoc(file, { stage });
}

export { readDoc, writeDoc };
