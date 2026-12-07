// Amend an approved spec whose build has started, and keep the work already built.
//
// A milestone is frozen once its phase is past `pending`: its milestone.md and each of its
// tickets stay as they are. Everything else is open. `start` records a fingerprint of each
// frozen file and the highest IDs, and moves the spec back to stage `spec`, so no build runs
// while it changes. `check` refuses a changed or deleted frozen file, a new ticket in a frozen
// milestone, and a new ID at or below the highest one recorded (a dropped ID never gets a new
// meaning). `alper stage <spec> approved` runs `check`, and ends the amend when it passes.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { specPaths } from "./hub.mjs";
import { loadSpec, validateSpec, allTickets } from "./plan.mjs";
import { setSpecStage } from "./ops.mjs";
import { updateDoc } from "./frontmatter.mjs";

export class AmendError extends Error {}

const amendFile = (hub, specId) => path.join(specPaths(hub, specId).dir, "amend.json");
const hash = file => fs.existsSync(file) ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") : null;
const num = id => Number(String(id).slice(1));
const nextId = (prefix, n) => `${prefix}${String(n + 1).padStart(3, "0")}`;

export const amending = (hub, specId) => fs.existsSync(amendFile(hub, specId));

// The frozen and open work, and the next IDs. An amend that stopped partway resumes:
// a second start returns its record with resumed: true, and changes nothing.
const summary = (spec, record, resumed) => ({
  spec: spec.id,
  resumed,
  frozen: record.frozen,
  open: spec.milestones.filter(m => !record.frozen.some(f => f.id === m.id)).map(m => ({ id: m.id, tickets: m.tickets.map(t => t.id) })),
  nextMilestone: nextId("M", record.highest.milestone),
  nextTicket: nextId("T", record.highest.ticket),
});

export function startAmend(hub, specId) {
  const spec = loadSpec(hub, specId);
  if (amending(hub, specId)) return summary(spec, JSON.parse(fs.readFileSync(amendFile(hub, specId), "utf8")), true);
  if (spec.stage !== "approved") throw new AmendError(`${specId} is in stage ${spec.stage}; amend changes an approved spec. Before approval, change the breakdown in /alper:spec`);
  const frozen = spec.milestones.filter(m => m.phase !== "pending");
  const done = spec.milestones.length && spec.milestones.every(m => m.phase === "done");
  if (done) throw new AmendError(`every milestone of ${specId} is done; a change to it is a new spec`);
  const files = {};
  for (const m of frozen) {
    files[path.relative(spec.paths.dir, m.file)] = hash(m.file);
    for (const t of m.tickets) files[path.relative(spec.paths.dir, t.file)] = hash(t.file);
  }
  const tickets = allTickets(spec);
  const record = {
    started: new Date().toISOString(),
    frozen: frozen.map(m => ({ id: m.id, phase: m.phase, tickets: m.tickets.map(t => t.id) })),
    files,
    ids: { milestones: spec.milestones.map(m => m.id), tickets: tickets.map(t => t.id) },
    highest: { milestone: Math.max(0, ...spec.milestones.map(m => num(m.id))), ticket: Math.max(0, ...tickets.map(t => num(t.id))) },
  };
  fs.writeFileSync(amendFile(hub, specId), JSON.stringify(record, null, 2) + "\n");
  setSpecStage(hub, specId, "spec");
  return summary(spec, record, false);
}

export function checkAmend(hub, specId) {
  if (!amending(hub, specId)) throw new AmendError(`${specId} is not being amended; run amend ${specId} start first`);
  const record = JSON.parse(fs.readFileSync(amendFile(hub, specId), "utf8"));
  const spec = loadSpec(hub, specId);
  const errors = [];
  for (const [rel, h] of Object.entries(record.files)) {
    const now = hash(path.join(spec.paths.dir, rel));
    if (now === null) errors.push(`${rel} is frozen (its milestone started) and was deleted`);
    else if (now !== h) errors.push(`${rel} is frozen (its milestone started) and changed; put the change in a new ticket that changes the built code`);
  }
  const frozenMs = new Map(record.frozen.map(m => [m.id, new Set(m.tickets)]));
  for (const m of spec.milestones) {
    if (!frozenMs.has(m.id)) continue;
    for (const t of m.tickets) if (!frozenMs.get(m.id).has(t.id)) errors.push(`${m.id}/${t.id}: ${m.id} is frozen (its build started); put a new ticket in an open milestone or a new one`);
  }
  // A new ID counts up from the highest at start, so a dropped ID never gets a new meaning.
  const existed = { milestone: new Set(record.ids.milestones), ticket: new Set(record.ids.tickets) };
  for (const m of spec.milestones) {
    if (!existed.milestone.has(m.id) && num(m.id) <= record.highest.milestone) errors.push(`${m.id} is new, so its ID must be ${nextId("M", record.highest.milestone)} or above`);
  }
  for (const t of allTickets(spec)) {
    if (!existed.ticket.has(t.id) && num(t.id) <= record.highest.ticket) errors.push(`${t.id} is new, so its ID must be ${nextId("T", record.highest.ticket)} or above`);
  }
  const v = validateSpec(hub, specId);
  return { ok: errors.length === 0 && v.ok, errors: [...errors, ...v.errors], warnings: v.warnings };
}

// Delete an open milestone ("M003") or an open ticket ("M002/T004") during an amend, and
// remove each deleted ticket from every open ticket's blockedBy. A frozen one is refused.
export function dropOpen(hub, specId, ref) {
  if (!amending(hub, specId)) throw new AmendError(`${specId} is not being amended; run amend ${specId} start first`);
  const record = JSON.parse(fs.readFileSync(amendFile(hub, specId), "utf8"));
  const [msId, tId] = String(ref).split("/");
  if (record.frozen.some(m => m.id === msId)) throw new AmendError(`${msId} is frozen (its build started); a change to it goes into a new ticket`);
  const spec = loadSpec(hub, specId);
  const ms = spec.milestones.find(m => m.id === msId);
  if (!ms) throw new AmendError(`no milestone ${msId} in ${specId}`);
  let gone;
  if (tId) {
    const t = ms.tickets.find(x => x.id === tId);
    if (!t) throw new AmendError(`no ticket ${ref} in ${specId}`);
    fs.rmSync(t.file);
    gone = [tId];
  } else {
    gone = ms.tickets.map(t => t.id);
    fs.rmSync(ms.paths.dir, { recursive: true, force: true });
  }
  const unblocked = [];
  for (const m of spec.milestones) {
    if (m.id === msId && !tId) continue;
    if (record.frozen.some(f => f.id === m.id)) continue;
    for (const t of m.tickets) {
      if (!fs.existsSync(t.file) || !t.blockedBy.some(b => gone.includes(b))) continue;
      updateDoc(t.file, { blockedBy: t.blockedBy.filter(b => !gone.includes(b)) });
      unblocked.push(t.id);
    }
  }
  return { dropped: tId ? ref : msId, tickets: gone, unblocked };
}

export function finishAmend(hub, specId) {
  fs.rmSync(amendFile(hub, specId), { force: true });
}
