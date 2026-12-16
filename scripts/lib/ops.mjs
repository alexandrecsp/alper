// State writes: ticket and milestone fields, brake counters, stops, review, follow-ups.
// Each function names its writer in a comment. The CLI is the only caller.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readDoc, updateDoc, writeDoc, updateBody, setChecks, setSection, section } from "./frontmatter.mjs";
import { milestonePaths, ticketPath, specPaths } from "./hub.mjs";
import { PHASES, TICKET_STATUS, LIMITS, loadMilestone, testPlanErrors, checkSpecDoc, cell as planCell } from "./plan.mjs";
import { dryRunGap } from "./acceptance.mjs";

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
  const next = updateDoc(file, patch);
  if (patch.status === "todo") uncheckCriteria(file);
  return next;
}

// A [x] means: a commit that passed the gate proves this criterion. A ticket that goes
// back to todo has no such commit, so each mark goes back to [ ].
export function uncheckCriteria(file) {
  updateBody(file, b => setChecks(b, "Acceptance criteria", () => false));
}

// After the gate passed and the commit exists: mark each criterion that a Test plan row
// proves, or each criterion when the ticket needs no Test plan.
export function markProven(file, numbers = null) {
  const set = numbers && new Set(numbers);
  updateBody(file, b => setChecks(b, "Acceptance criteria", (i, was) => (set ? set.has(i + 1) : true) || was));
}

const PLAN_HEAD = "| Criterion | Clause | Seam | Test | Assertion |\n|---|---|---|---|---|";
export const PLAN_NOTE = "<!-- Written by alper plan: one row for each clause of each acceptance criterion. Do not edit by hand. -->";

// The builder's Test plan, as rows: [{ criterion, clause, seam, test, assertion }].
// Checks every row and the coverage of every criterion before it writes. Replaces the whole table.
export function writeTestPlan(hub, specId, msId, tId, rows) {
  const ms = loadMilestone(hub, specId, msId);
  const t = ms.tickets.find(x => x.id === tId);
  if (!t) throw new OpError(`no ticket ${tId} in ${msId}`);
  if (t.status === "done") throw new OpError(`${tId} is done; its Test plan is final`);
  if (!Array.isArray(rows)) throw new OpError("the Test plan must be a JSON array of rows: [{ criterion, clause, seam, test, assertion }]");
  const clean = rows.map(r => ({
    criterion: typeof r?.criterion === "string" && /^\d+$/.test(r.criterion.trim()) ? Number(r.criterion) : r?.criterion,
    clause: String(r?.clause ?? "").trim(), seam: String(r?.seam ?? "").trim(), test: String(r?.test ?? "").trim(), assertion: String(r?.assertion ?? "").trim(),
  }));
  const errors = testPlanErrors(t, clean, "criterion");
  if (errors.length) return { ok: false, ticket: tId, errors };
  const table = clean.map(r => `| ${r.criterion} | ${planCell(r.clause)} | ${planCell(r.seam)} | ${planCell(r.test)} | ${planCell(r.assertion)} |`).join("\n");
  updateBody(t.file, b => setSection(b, "Test plan", `${PLAN_NOTE}\n\n${PLAN_HEAD}\n${table}`, "Context"));
  return { ok: true, ticket: tId, rows: clean.length, criteria: t.criteria.length };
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
  if (phase === "accepting" && ms.phase !== "accepting") {
    // A review milestone has no live check: the spec reviewer proves its Acceptance check clauses.
    if (ms.check === "review") {
      setMilestone(hub, specId, msId, { phase: "reviewing", verified: "review" });
      return { phase: "reviewing", skipped: "accepting", verified: "review",
        next: [`${msId} has no live check (check: review), so it is in reviewing now. Go to reviewing (build skill): the spec reviewer checks each clause of its Acceptance check against the diff.`] };
    }
    // A refusal the build loop can fix: the tester writes the check again and runs its dry run.
    const gap = dryRunGap(ms.paths.acceptance);
    if (gap) return { ok: false, phase: ms.phase, refused: `${msId} cannot enter accepting: ${gap}`,
      next: [`Start tester with mode: write. It fixes the check until its dry run (alper acceptance ${specId} ${msId} dry) passes, or fails only on a cause the check cannot fix.`, `alper phase ${specId} ${msId} accepting`] };
  }
  setMilestone(hub, specId, msId, { phase });
  return { phase };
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
  uncheckCriteria(t.file);
  // The milestone stop that names this ticket ends with it.
  const clearedStop = !!(ms.stopReason && ms.stopReason.ticket === tId);
  if (clearedStop) setMilestone(hub, specId, msId, { stopReason: null });
  return { target: tId, milestone: msId, brake, reset, status: "todo", clearedStop };
}

export function unblockMilestone(hub, specId, msId, { reason, force = false } = {}) {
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
  updateDoc(ms.file, d => ({ ...d, ...patch, unblocks: [...(Array.isArray(d.unblocks) ? d.unblocks : []), entry(brake, text, reason)] }));
  return { target: msId, milestone: msId, brake, reset };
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

// The tester found that the check itself is wrong (CAUSE: check). The check cannot prove the
// milestone, and no builder can fix it, so no brake fires: the milestone is unverified with the
// reason, and the review starts. The tester never changes the check to make it pass.
export function brokenCheck(hub, specId, msId, evidence) {
  const ms = loadMilestone(hub, specId, msId);
  if (ms.phase !== "accepting") throw new OpError(`${msId} is in ${ms.phase}, not accepting`);
  if (ms.stopReason) throw new OpError(`${msId} is stopped (brake ${ms.stopReason.brake}). Resolve the cause, then run alper unblock.`);
  const line = firstLine(evidence).trim();
  if (!line) throw new OpError("a broken check needs --evidence: the tester's evidence, first line");
  const reason = `the check is broken: ${line}`;
  setMilestone(hub, specId, msId, { phase: "reviewing", verified: "unverified", unverifiedReason: reason });
  return { brake: false, cause: "check", verified: "unverified", unverifiedReason: reason, phase: "reviewing" };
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

// ------------------------------------------------- decided for you (read only)

// The choices the build made without the developer, from the files that hold them: each
// judge verdict with its reason (review.md), and each acceptance check the tester picked
// (check.md). The developer reads this list to revert any of them. A builder decides
// nothing that the spec lacks (brake 4), so it adds no entry.
const VERDICT_ORDER = { reject: 0, defer: 1, fix: 2 };
export function decided(hub, specId, msIds) {
  const items = [];
  for (const m of msIds) {
    const p = milestonePaths(hub, specId, m);
    const rows = readReview(p.review).filter(r => r.verdict).sort((a, b) => VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict]);
    for (const r of rows) items.push({ milestone: m, kind: r.verdict, ref: r.id, text: r.text, reason: r.reason, fix: r.fix });
    const check = path.join(p.acceptance, "check.md");
    if (fs.existsSync(check)) {
      const c = readDoc(check).data;
      items.push({ milestone: m, kind: "acceptance", ref: c.kind, text: c.kind === "e2e" ? `${c.repo}: ${c.command}` : c.kind === "script" ? c.command : "no automatic check", reason: c.reason || "" });
    }
    const ms = loadMilestone(hub, specId, m);
    if (ms.unverifiedReason) items.push({ milestone: m, kind: "broken", ref: "unverified", text: ms.unverifiedReason, reason: "" });
  }
  return items;
}

const DECIDED_LINE = {
  reject: i => `${i.ref} rejected: ${i.text} — ${i.reason}`,
  defer: i => `${i.ref} deferred to follow-ups.md: ${i.text} — ${i.reason}`,
  fix: i => `${i.ref} fixed${i.fix ? ` in ${i.fix.slice(0, 7)}` : ""}: ${i.text} — ${i.reason}`,
  broken: i => `the milestone is unverified, and the build went on: ${i.text}`,
  acceptance: i => i.ref === "unverified" ? `acceptance check: none, the milestone is unverified — ${i.reason}` : `acceptance check: ${i.ref}, ${i.text}`,
};

export function decidedText(items) {
  if (!items.length) return "Decided for you: nothing.";
  const lines = ["Decided for you:"];
  let cur = null;
  for (const i of items) {
    if (i.milestone !== cur) { cur = i.milestone; lines.push(`${cur}:`); }
    lines.push(`- ${DECIDED_LINE[i.kind](i)}`);
  }
  return lines.join("\n");
}

// The developer's confirmation of the brainstorm's What summary (main thread, on the developer's pick).
// It needs a What summary with numbered user stories, and moves the record to phase how.
export function confirmWhat(hub, specId) {
  const file = specPaths(hub, specId).brainstorm;
  if (!fs.existsSync(file)) return { ok: false, errors: [`brainstorm.md not found: ${file}`] };
  const { body } = readDoc(file);
  const summary = (section(body, "What summary") || "").replace(/<!--[\s\S]*?-->/g, "").trim();
  const errors = [];
  if (!summary) errors.push('brainstorm.md has no "## What summary", or it is empty');
  else if (!/^\s*\d+\.\s+\S/m.test(summary)) errors.push('the What summary has no numbered user stories ("1. As a <actor>, I want ...")');
  if (errors.length) return { ok: false, errors };
  updateDoc(file, { whatConfirmed: true, phase: "how" });
  return { ok: true };
}

// The developer's confirmation of spec.md before the breakdown (main thread, on the developer's pick).
// `confirmedHash` fingerprints the body only, so a later frontmatter write does not make it stale.
const bodyHash = file => crypto.createHash("sha256").update(readDoc(file).body.replace(/\r\n/g, "\n").trim()).digest("hex").slice(0, 12);

export function confirmSpec(hub, specId) {
  const file = specPaths(hub, specId).spec;
  need(file, "spec");
  const v = checkSpecDoc(hub, specId);
  if (!v.ok) return v;
  const { data } = readDoc(file);
  if ((data.stage || "spec") !== "spec") return { ok: false, errors: [`the spec is in stage ${data.stage}; only a spec in stage spec takes a confirmation`] };
  const confirmed = new Date().toISOString().slice(0, 10);
  updateDoc(file, { confirmed, confirmedHash: bodyHash(file) });
  return { ok: true, confirmed };
}

// "yes": confirmed, and the body has not changed since. "stale": confirmed, then changed. "no": never confirmed.
export function specConfirmState(hub, specId) {
  const file = specPaths(hub, specId).spec;
  if (!fs.existsSync(file)) return "no";
  const { data } = readDoc(file);
  if (!data.confirmed) return "no";
  return data.confirmedHash === bodyHash(file) ? "yes" : "stale";
}

// Spec stage (main thread): brainstorm -> spec -> approved.
export function setSpecStage(hub, specId, stage) {
  if (!["brainstorm", "spec", "approved"].includes(stage)) throw new OpError("stage must be brainstorm, spec, or approved");
  const file = specPaths(hub, specId).spec;
  need(file, "spec");
  return updateDoc(file, { stage });
}

export { readDoc, writeDoc };
