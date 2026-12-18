// Prune: archive the specs that the developer no longer works on. It never decides alone.
// pruneCandidates lists the specs that look abandoned or finished; the developer picks;
// pruneSpec archives one. Archive moves the spec folder to .local/archive/, and deletes
// a spec's branch only when its work is already in the base branch. Work that is not in
// the base stays: unmerged branches, prototype branches from older Alper versions (they never merge), and stashes.

import fs from "node:fs";
import path from "node:path";
import { listSpecIds, specPaths, readLocalRepos, ARCHIVE_DIR } from "./hub.mjs";
import { loadSpec } from "./plan.mjs";
import { specState } from "./state.mjs";
import { git, isRepo, currentBranch, defaultBranch } from "./git.mjs";

export class PruneError extends Error {}

const DAY = 24 * 60 * 60 * 1000;
export const DEFAULT_IDLE_DAYS = 30;

// The newest write in the spec folder. cost.json is left out: a cost measure is not work.
function lastWrite(dir) {
  let best = 0;
  if (!fs.existsSync(dir)) return best;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "cost.json") continue;
    const p = path.join(dir, e.name);
    best = Math.max(best, e.isDirectory() ? lastWrite(p) : fs.statSync(p).mtimeMs);
  }
  return best;
}

function repoDirs(hub) {
  const out = {};
  for (const [name, p] of Object.entries(readLocalRepos(hub))) {
    const dir = path.resolve(hub, String(p));
    if (fs.existsSync(dir) && isRepo(dir)) out[name] = dir;
  }
  return out;
}

const refExists = (dir, ref) => git(dir, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { allowFail: true }).ok;

// The branch's work is in the base: the base (local or origin) holds the branch's commits,
// or merging the branch into the base changes nothing (a squash merge on the remote).
export function isMerged(dir, branch, base) {
  for (const target of [base, `origin/${base}`].filter(t => t && refExists(dir, t))) {
    if (git(dir, ["merge-base", "--is-ancestor", branch, target], { allowFail: true }).ok) return true;
    const mt = git(dir, ["merge-tree", "--write-tree", target, branch], { allowFail: true });
    if (mt.ok && mt.out.split("\n")[0] === git(dir, ["rev-parse", `${target}^{tree}`]).out) return true;
  }
  return false;
}

// The spec's branches in one repo: sdd/<spec>/* and prototype/<spec>-*.
function specBranches(dir, specId, base) {
  const refs = git(dir, ["for-each-ref", "--format=%(refname:short)", `refs/heads/sdd/${specId}/`, `refs/heads/prototype/${specId}-*`]).out.split("\n").filter(Boolean);
  return refs.map(branch => {
    const prototype = branch.startsWith("prototype/");
    return { branch, prototype, merged: !prototype && isMerged(dir, branch, base) };
  });
}

function stashesOf(dir, specId) {
  return git(dir, ["stash", "list", "--format=%gd %s"], { allowFail: true }).out.split("\n").filter(l => l.includes(`alper/${specId}/`));
}

// One spec, with what prune would do in each repo.
function inspect(hub, specId, dirs, now) {
  const spec = loadSpec(hub, specId);
  const last = lastWrite(spec.paths.dir);
  const repos = [];
  for (const [repo, dir] of Object.entries(dirs)) {
    const base = spec.bases[repo] || defaultBranch(dir);
    const branches = specBranches(dir, specId, base);
    const stashes = stashesOf(dir, specId);
    if (branches.length || stashes.length) repos.push({ repo, path: dir, base, branches, stashes });
  }
  const sdd = repos.flatMap(r => r.branches.filter(b => !b.prototype));
  return {
    id: specId,
    title: spec.title,
    state: specState(spec),
    lastWrite: last ? new Date(last).toISOString() : null,
    idleDays: last ? Math.floor((now - last) / DAY) : null,
    allMerged: sdd.every(b => b.merged),
    repos,
  };
}

// The specs that look finished or abandoned. A done spec whose branches are all in the
// base is finished. Any other spec with no write for `days` days is abandoned.
export function pruneCandidates(hub, { days = DEFAULT_IDLE_DAYS, now = Date.now() } = {}) {
  const dirs = repoDirs(hub);
  const candidates = [], kept = [];
  for (const id of listSpecIds(hub)) {
    const s = inspect(hub, id, dirs, now);
    const reason = s.state === "done" && s.allMerged ? "done, and its spec branches are in the base"
      : s.idleDays !== null && s.idleDays >= days ? `no write for ${s.idleDays} days (state: ${s.state})`
      : null;
    if (reason) candidates.push({ ...s, reason, plan: plan(s) });
    else kept.push({ id: s.id, state: s.state, idleDays: s.idleDays });
  }
  return { days, candidates, kept };
}

// What archiving the spec does in each repo.
function plan(s) {
  const del = [], keep = [];
  for (const r of s.repos) {
    for (const b of r.branches) {
      const where = `${r.repo}:${b.branch}`;
      if (b.prototype) keep.push({ branch: where, why: "a prototype branch never merges; delete it by hand when its evidence is no longer needed" });
      else if (!b.merged) keep.push({ branch: where, why: `not in ${r.base}; it holds work that would be lost` });
      else if (currentBranch(r.path) === b.branch) keep.push({ branch: where, why: "checked out; switch the repo to another branch first" });
      else del.push({ repo: r.repo, path: r.path, branch: b.branch });
    }
    for (const st of r.stashes) keep.push({ branch: `${r.repo}: stash ${st}`, why: "a stash holds uncommitted work" });
  }
  return { archiveTo: path.join(ARCHIVE_DIR, s.id), deleteBranches: del.map(d => `${d.repo}:${d.branch}`), keep, _del: del };
}

// Archive one spec. A spec that ran in the last day may have a live build: --force only.
export function pruneSpec(hub, specId, { force = false, now = Date.now() } = {}) {
  const s = inspect(hub, specId, repoDirs(hub), now);
  if (s.state === "running" && (s.idleDays ?? 0) < 1 && !force) {
    throw new PruneError(`${specId} is running and had a write in the last day; a build may be live. Stop it first, or pass --force.`);
  }
  const target = path.join(hub, ARCHIVE_DIR, specId);
  if (fs.existsSync(target)) throw new PruneError(`${path.join(ARCHIVE_DIR, specId)} already exists; move it away first`);
  const p = plan(s);
  const deleted = [];
  for (const d of p._del) {
    git(d.path, ["branch", "-D", d.branch]);
    deleted.push(`${d.repo}:${d.branch}`);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.renameSync(specPaths(hub, specId).dir, target);
  return { id: specId, archivedTo: target, deleted, kept: p.keep };
}

// The candidate list without internal fields, for output.
export const publicCandidates = r => ({ ...r, candidates: r.candidates.map(c => ({ ...c, plan: { archiveTo: c.plan.archiveTo, deleteBranches: c.plan.deleteBranches, keep: c.plan.keep } })) });
