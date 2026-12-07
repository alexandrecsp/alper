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

// The default branch: origin/HEAD if known, else the first of main/master/develop that exists, else HEAD.
export function defaultBranch(cwd) {
  const o = git(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { allowFail: true });
  if (o.ok && o.out) return o.out.replace(/^origin\//, "");
  for (const b of ["main", "master", "develop"]) if (branchExists(cwd, b)) return b;
  return currentBranch(cwd) || null;
}
