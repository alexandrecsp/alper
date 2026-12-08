import { spawnSync } from "node:child_process";

export class GitError extends Error {}

export function git(cwd, args, { allowFail = false, input } = {}) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", input, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new GitError(`git ${args.join(" ")}: ${r.error.message}`);
  if (r.status !== 0 && !allowFail) throw new GitError(`git ${args.join(" ")} (in ${cwd}) failed:\n${(r.stderr || r.stdout).trim()}`);
  return { ok: r.status === 0, out: (r.stdout || "").trim(), err: (r.stderr || "").trim(), status: r.status };
}

export const isRepo = cwd => git(cwd, ["rev-parse", "--git-dir"], { allowFail: true }).ok;
export const commitExists = (cwd, sha) => !!sha && git(cwd, ["cat-file", "-e", `${sha}^{commit}`], { allowFail: true }).ok;
export const branchExists = (cwd, b) => git(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${b}`], { allowFail: true }).ok;
export const currentBranch = cwd => git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"], { allowFail: true }).out;
export const head = (cwd, ref = "HEAD") => git(cwd, ["rev-parse", ref]).out;
export const isDirty = cwd => git(cwd, ["status", "--porcelain"]).out !== "";
export const stagedFiles = cwd => git(cwd, ["diff", "--cached", "--name-only"]).out.split("\n").filter(Boolean);
export const commitMessage = (cwd, sha) => {
  const r = git(cwd, ["log", "-1", "--format=%B", sha], { allowFail: true });
  return r.ok ? r.out : null;
};
// The paths that one commit touched, each with its changed lines (added + deleted).
// A binary file counts as 1 line. An empty object when git cannot read the commit.
export const commitChurn = (cwd, sha) => {
  const r = git(cwd, ["show", "--numstat", "--format=", "--no-renames", sha], { allowFail: true });
  const out = {};
  if (!r.ok) return out;
  for (const line of r.out.split("\n")) {
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (m) out[m[3]] = m[1] === "-" ? 1 : Number(m[1]) + Number(m[2]);
  }
  return out;
};

// The message and the churn of many commits in one repo, with two git processes in all:
// cat-file finds the commits that exist, and one log reads them. Returns a Map from each
// asked sha (as given) to { message, churn }. A sha that git cannot find has no entry.
// A commit never changes, so a found commit stays in a cache for the life of the process
// (the dashboard server asks again on each refresh). A missing sha is not cached: a fetch
// can bring it later.
const factsCache = new Map();
export function commitFacts(cwd, shas) {
  const out = new Map();
  const ask = [...new Set(shas.filter(Boolean))].filter(sha => {
    const hit = factsCache.get(`${cwd}\0${sha}`);
    if (hit) out.set(sha, hit);
    return !hit;
  });
  if (!ask.length) return out;
  const check = git(cwd, ["cat-file", "--batch-check"], { allowFail: true, input: ask.map(s => `${s}^{commit}`).join("\n") + "\n" });
  if (!check.ok) return out;
  // One line for each input line, in order: "<full sha> commit <size>", or "<input> missing".
  const full = new Map();   // full sha -> the shas that asked for it
  check.out.split("\n").forEach((line, i) => {
    const m = line.match(/^([0-9a-f]{40,64}) commit \d+$/);
    if (m && i < ask.length) full.set(m[1], [...(full.get(m[1]) || []), ask[i]]);
  });
  if (!full.size) return out;
  const r = git(cwd, ["log", "--no-walk=unsorted", "--no-renames", "--numstat", "--format=%x00%x00%H%x00%B%x00", ...full.keys()], { allowFail: true });
  if (!r.ok) return out;
  for (const rec of r.out.split("\0\0").slice(1)) {
    const [sha, body = "", stat = ""] = rec.split("\0");
    const churn = {};
    for (const line of stat.split("\n")) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (m) churn[m[3]] = m[1] === "-" ? 1 : Number(m[1]) + Number(m[2]);
    }
    const facts = { message: body.trim(), churn };
    for (const given of full.get(sha) || []) {
      factsCache.set(`${cwd}\0${given}`, facts);
      out.set(given, facts);
    }
  }
  return out;
}

// The default branch: origin/HEAD if known, else the first of main/master/develop that exists, else HEAD.
export function defaultBranch(cwd) {
  const o = git(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { allowFail: true });
  if (o.ok && o.out) return o.out.replace(/^origin\//, "");
  for (const b of ["main", "master", "develop"]) if (branchExists(cwd, b)) return b;
  return currentBranch(cwd) || null;
}
