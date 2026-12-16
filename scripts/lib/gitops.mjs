// Git work in the product repos: branches, the check gate, commits, squash, resume.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { git, branchExists, commitExists, currentBranch, head, isDirty, stagedFiles, isRepo } from "./git.mjs";
import path from "node:path";
import os from "node:os";
import { readConfig, readProfiles, repoPath, hubPaths, specPaths } from "./hub.mjs";
import { loadSpec, loadMilestone, msRepos, LIMITS, needsTestPlan, testPlanErrors } from "./plan.mjs";
import { formatMessage } from "./commit.mjs";
import { setTicket, countAttempt, setMilestone, markProven } from "./ops.mjs";
import { updateDoc } from "./frontmatter.mjs";
import { scanStaged, scanLines, allowList, describeFindings } from "./secrets.mjs";

export class GitOpError extends Error {}

export const specBranch = specId => `sdd/${specId}/spec`;
export const msBranch = (specId, msId) => `sdd/${specId}/${msId}`;

const repoDir = (hub, repo) => {
  const dir = repoPath(hub, repo);
  if (!fs.existsSync(dir) || !isRepo(dir)) throw new GitOpError(`repo "${repo}" at ${dir} is not a git repo`);
  return dir;
};

// -------------------------------------------------------------- branches

// The hub holds a repo's architecture doc as a draft (repos/<repo>.architecture.md) until
// the doc is on the repo's base branch. Setup writes the draft; the first spec that touches
// the repo commits it on its spec branch. Returns null when the hub has no draft, else:
//   deleted    the doc is on the base: the draft is gone from the hub, which needs a commit
//   committed  the spec branch already has the doc: nothing to do
//   to-commit  the spec branch needs the draft at `to`
//   no-path    the profile names no architectureDoc, so the draft has no place in the repo
export function architectureDraft(hub, specId, repo, dir, base) {
  const sb = specBranch(specId);
  const draft = path.join(hubPaths(hub).profiles, `${repo}.architecture.md`);
  if (!fs.existsSync(draft)) return null;
  const rel = path.relative(hub, draft).replace(/\\/g, "/");
  const doc = (readProfiles(hub)[repo]?.architectureDoc || "").replace(/\\/g, "/");
  if (!doc) return { status: "no-path", draft: rel };
  const has = ref => git(dir, ["cat-file", "-e", `${ref}:${doc}`], { allowFail: true }).ok;
  if (has(base)) {
    fs.rmSync(draft);
    return { status: "deleted", draft: rel, to: doc };
  }
  if (has(sb)) return { status: "committed", draft: rel, to: doc };
  return { status: "to-commit", draft: rel, from: draft, to: doc };
}

// The spec's docs for one repo that its spec branch lacks: each repo-only ADR in the spec's
// adrs/<repo>/ folder (to the profile's adrDir), and the architecture draft when its status
// is to-commit. A file whose content is already on the spec branch is not pending.
function pendingDocs(hub, specId, repo, dir, draft) {
  const sb = specBranch(specId);
  const adrDir = (readProfiles(hub)[repo]?.adrDir || "docs/adr").replace(/\\/g, "/").replace(/\/+$/, "");
  const src = path.join(specPaths(hub, specId).adrs, repo);
  const docs = fs.existsSync(src)
    ? fs.readdirSync(src).filter(f => /\.md$/i.test(f)).sort().map(f => ({ from: path.join(src, f), to: `${adrDir}/${f}` }))
    : [];
  if (draft?.status === "to-commit") docs.push({ from: draft.from, to: draft.to });
  // Compare blob IDs, not bytes: hash-object applies the repo's filters (autocrlf) as a commit does.
  return docs.filter(d => {
    const on = git(dir, ["rev-parse", "--verify", "--quiet", `${sb}:${d.to}`], { allowFail: true });
    return !on.ok || on.out !== git(dir, ["hash-object", "--path", d.to, "--", path.resolve(d.from)]).out;
  });
}

// The output contract's next and ask for one repo's draft and docs. A placeholder in <> is
// prose that the caller writes, by the commit skill.
function docActions(specId, repo, draft, docs) {
  const next = [], ask = [];
  if (draft?.status === "no-path") {
    ask.push(`The hub has an architecture draft for ${repo} (${draft.draft}), but its profile names no architectureDoc. Where does the doc go in the repo (recommended: docs/ARCHITECTURE.md), or do we delete the draft? Then run alper profile-set ${repo} "architectureDoc=<path>", or delete ${draft.draft}, and run the command again.`);
  }
  if (draft?.status === "deleted") next.push(`alper hub-commit --spec ${specId} --subject "<state sentence>" ${draft.draft}`);
  if (docs.length) next.push(`alper repo-docs ${specId} ${repo} --subject "<state sentence>"`);
  return { next, ask };
}

// Commit the spec's pending docs for one repo (pendingDocs) on its spec branch, with no
// checkout: a temporary index, commit-tree, and update-ref. The working tree, the index,
// and the current branch of the repo stay as they are, so nothing needs a stash. The repo's
// hooks do not run; the message rules and the secret scan of a commit apply.
export function repoDocs(hub, { spec: specId, repo, subject, body, type }) {
  const config = readConfig(hub);
  const profile = readProfiles(hub)[repo];
  if (!profile) throw new GitOpError(`no profile for repo ${repo}`);
  const spec = loadSpec(hub, specId);
  const base = spec.bases[repo];
  if (!base) throw new GitOpError(`spec.md has no base branch for ${repo}`);
  const dir = repoDir(hub, repo);
  const sb = specBranch(specId);
  if (!branchExists(dir, sb)) throw new GitOpError(`${repo} has no ${sb}; run alper branch ${specId} first`);
  const draft = architectureDraft(hub, specId, repo, dir, base);
  if (draft?.status === "no-path") return { ok: false, stage: "draft", architectureDraft: draft, ...docActions(specId, repo, draft, []) };
  const docs = pendingDocs(hub, specId, repo, dir, draft);
  // After this call the draft is no longer pending, so only its hub commit can remain.
  const after = docActions(specId, repo, draft, []);
  if (!docs.length) return { ok: true, committed: false, files: [], ...(draft ? { architectureDraft: draft } : {}), ...after };
  if (currentBranch(dir) === sb) return { ok: false, stage: "branch", errors: [`${repo} has ${sb} checked out; switch to another branch, then run repo-docs again`] };

  const fm = formatMessage({ config, profile, key: spec.key, subject, body, type });
  if (!fm.ok) return { ok: false, stage: "message", errors: fm.errors };
  const files = docs.map(d => d.to);
  const lines = docs.flatMap(d => fs.readFileSync(d.from, "utf8").split(/\r?\n/).map((text, i) => ({ file: d.to, line: i + 1, text })));
  const leaks = scanLines(lines, files, allowList(config));
  if (leaks.length) return { ok: false, stage: "secrets", findings: leaks, evidence: describeFindings(leaks).join("\n") };

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "alper-docs-"));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, "index") };
  const run = (args, input) => {
    const r = spawnSync("git", args, { cwd: dir, env, input, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) throw new GitOpError(`git ${args.join(" ")} (in ${dir}) failed:\n${(r.stderr || r.stdout).trim()}`);
    return r.stdout.trim();
  };
  try {
    const parent = run(["rev-parse", `refs/heads/${sb}`]);
    run(["read-tree", parent]);
    for (const d of docs) {
      const blob = run(["hash-object", "-w", "--path", d.to, "--", path.resolve(d.from)]);
      run(["update-index", "--add", "--cacheinfo", `100644,${blob},${d.to}`]);
    }
    const tree = run(["write-tree"]);
    const sha = run(["commit-tree", tree, "-p", parent, "-F", "-"], fm.message + "\n");
    run(["update-ref", `refs/heads/${sb}`, sha, parent]);
    return { ok: true, committed: true, sha, branch: sb, files, message: fm.message, ...(draft ? { architectureDraft: draft } : {}), ...after };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// Create the spec branch in each repo (from its base), and, with a milestone,
// the milestone branch (from the spec branch). Checks out the milestone branch.
// Without a milestone, also report each repo's architecture draft (architectureDraft) and
// the docs its spec branch lacks (docs), and return the contract's next and ask for them.
// Returns { repos, next, ask }.
export function ensureBranches(hub, specId, msId) {
  const spec = loadSpec(hub, specId);
  const repos = msId ? msRepos(spec.milestones.find(m => m.id === msId) || { tickets: [] }) : Object.keys(spec.bases);
  if (msId && !spec.milestones.some(m => m.id === msId)) throw new GitOpError(`no milestone ${msId}`);
  const out = [], next = [], ask = [];
  for (const repo of repos) {
    const dir = repoDir(hub, repo);
    const base = spec.bases[repo];
    if (!base) throw new GitOpError(`spec.md has no base branch for ${repo}`);
    const sb = specBranch(specId);
    const actions = [];
    if (!branchExists(dir, sb)) {
      if (!branchExists(dir, base)) throw new GitOpError(`${repo}: base branch ${base} does not exist`);
      git(dir, ["branch", sb, base]); actions.push(`created ${sb} from ${base}`);
    }
    if (msId) {
      const mb = msBranch(specId, msId);
      if (!branchExists(dir, mb)) { git(dir, ["branch", mb, sb]); actions.push(`created ${mb} from ${sb}`); }
      if (currentBranch(dir) !== mb) {
        if (isDirty(dir)) throw new GitOpError(`${repo} has uncommitted changes; run resume to stash them`);
        git(dir, ["checkout", "--quiet", mb]); actions.push(`checked out ${mb}`);
      }
    }
    const entry = { repo, path: dir, actions };
    if (!msId) {
      const d = architectureDraft(hub, specId, repo, dir, base);
      if (d) entry.architectureDraft = d;
      const docs = d?.status === "no-path" ? [] : pendingDocs(hub, specId, repo, dir, d);
      if (docs.length) entry.docs = docs.map(x => x.to);
      const a = docActions(specId, repo, d, docs);
      next.push(...a.next); ask.push(...a.ask);
    }
    out.push(entry);
  }
  return { repos: out, next, ask };
}

// ------------------------------------------------------------- check gate

// Run one check command in the repo. Returns { ok, output }.
export function runCheck(hub, repo, cmd) {
  const r = spawnSync(cmd, { cwd: repoDir(hub, repo), shell: true, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, output: ((r.stdout || "") + (r.stderr || "")).trim() };
}

// A repo that is not "no-tests" needs a test command before any ticket but its test-setup
// ticket may start or commit. Without it the gate runs no tests, and nothing says so.
export function lacksTestCommand(profile, ticket) {
  return profile.testMode !== "no-tests" && !profile.checks.tests && ticket?.kind !== "test-setup";
}

export const testCommandError = repo =>
  `repo "${repo}" has no test command in its profile, so the gate would run no tests. ` +
  `After its test-setup ticket, the orchestrator records the command: alper profile-set ${repo} "checks.tests=<command>"`;

export function runChecks(hub, repo) {
  const prof = readProfiles(hub)[repo];
  if (!prof) throw new GitOpError(`no profile for repo ${repo}`);
  repoDir(hub, repo);
  const results = [];
  for (const name of ["types", "lint", "tests"]) {
    const cmd = prof.checks[name];
    if (!cmd || (name === "tests" && prof.testMode === "no-tests")) continue;
    const r = runCheck(hub, repo, cmd);
    results.push({ name, cmd, ...r });
    if (!r.ok) break;
  }
  const failed = results.find(r => !r.ok);
  return { ok: !failed, results, failed };
}

const tail = (s, n = 30) => s.split("\n").slice(-n).join("\n");

// ---------------------------------------------------------------- commit

// Commit the staged changes in one repo, after the check gate (brake 1).
// With a ticket, a failed gate counts one attempt (brake 2), and a commit marks the ticket done.
// With no spec (a fix from diagnose), the key comes from `key`, and no ticket applies.
export function commit(hub, { spec: specId, key = null, repo, subject, body, type, ticket }) {
  const config = readConfig(hub);
  const profile = readProfiles(hub)[repo];
  if (!profile) throw new GitOpError(`no profile for repo ${repo}`);
  if (!specId && ticket) throw new GitOpError("--ticket needs --spec");
  if (!specId && config.keyPattern && !key) return { ok: false, stage: "key", errors: [`the hub's keyPattern is ${config.keyPattern}: pass --key <key>, or --spec <spec>`] };
  const fm = formatMessage({ config, profile, key: specId ? loadSpec(hub, specId).key : key, subject, body, type });
  if (!fm.ok) return { ok: false, stage: "message", errors: fm.errors };
  const dir = repoDir(hub, repo);
  const staged = stagedFiles(dir);
  if (!staged.length) return { ok: false, stage: "stage", errors: ["nothing is staged; stage the change with git add first"] };

  let t = null, msId = null;
  if (ticket) {
    [msId] = ticket.split("/");
    const tId = ticket.split("/")[1];
    const ms = loadMilestone(hub, specId, msId);
    t = ms.tickets.find(x => x.id === tId);
    if (!t) throw new GitOpError(`no ticket ${ticket}`);
    if (t.repo !== repo) throw new GitOpError(`${tId} belongs to ${t.repo}, not ${repo}`);
    if (t.status === "done") throw new GitOpError(`${tId} is done; one ticket makes one commit`);
    if (t.status === "blocked") throw new GitOpError(`${tId} is blocked: ${t.stopReason}`);
    if (lacksTestCommand(profile, t)) return { ok: false, stage: "profile", errors: [testCommandError(repo)] };
    // Brake 1 needs a plan to check against: rows from alper plan that cover every criterion, before the gate runs.
    if (needsTestPlan(profile, t)) {
      const errors = testPlanErrors(t);
      if (errors.length) return { ok: false, stage: "test-plan", errors };
    }
    const want = msBranch(specId, msId);
    if (currentBranch(dir) !== want) throw new GitOpError(`${repo} is on ${currentBranch(dir)}, not ${want}`);
  }

  // A fix commit (no ticket) must also run tests: the test-setup ticket may be the repo's only one.
  if (!ticket && lacksTestCommand(profile, null)) return { ok: false, stage: "profile", errors: [testCommandError(repo)] };

  // The secret scan is part of the gate: a hit counts one attempt, so a false positive
  // ends in brake 2, and the developer allows the path with secrets.allow in alper.yaml.
  const leaks = scanStaged(dir, config);
  if (leaks.length) {
    const evidence = `secret scan found ${leaks.length}:\n${describeFindings(leaks).join("\n")}\nMove each value out of the code (an env var the repo reads), and unstage the file. A false positive: the developer adds the path to secrets.allow in alper.yaml.`;
    if (t) {
      const a = countAttempt(hub, specId, msId, t.id, evidence);
      return { ok: false, stage: "secrets", findings: leaks, brake: a.brake ? 2 : null, attempts: a.attempts, limit: LIMITS.attempts, evidence };
    }
    return { ok: false, stage: "secrets", findings: leaks, evidence };
  }

  const gate = runChecks(hub, repo);
  if (!gate.ok) {
    const evidence = `$ ${gate.failed.cmd}\n${tail(gate.failed.output)}`;
    if (t) {
      const a = countAttempt(hub, specId, msId, t.id, evidence);
      return { ok: false, stage: "checks", brake: a.brake ? 2 : null, attempts: a.attempts, limit: LIMITS.attempts, evidence };
    }
    return { ok: false, stage: "checks", evidence };
  }
  // A plain commit, so the repo's own hooks (for example commitlint) apply.
  const before = git(dir, ["rev-parse", "--verify", "--quiet", "HEAD"], { allowFail: true }).out;
  const res = git(dir, ["commit", "--quiet", "-F", "-"], { input: fm.message + "\n", allowFail: true });
  if (!res.ok || git(dir, ["rev-parse", "HEAD"], { allowFail: true }).out === before) {
    return { ok: false, stage: "commit", errors: [res.err || res.out || "git made no commit"] };
  }
  const sha = head(dir);
  if (t) {
    setTicket(hub, specId, msId, t.id, { status: "done", commit: sha, stopReason: null });
    // Only now, with a commit that passed the gate, do the criteria count as proven.
    markProven(t.file, needsTestPlan(profile, t) ? t.testPlan.map(r => r.criterion) : null);
  }
  return { ok: true, sha, message: fm.message };
}

// ------------------------------------------------------------- hub commit

// Commit the hub's versioned files (config, profiles, glossary, ADRs) with the same
// message rules as a repo commit: the hub's key rules, the short subject, the bullet body.
// The key comes from --key, or from the spec's key with --spec. The hub has no prefix.
export function hubCommit(hub, { subject, body, key, specId, paths = [] }) {
  const config = readConfig(hub);
  if (!isRepo(hub)) throw new GitOpError(`the hub at ${hub} is not a git repo; run git init there first`);
  let k = key || null;
  if (!k && specId) k = loadSpec(hub, specId).key;
  if (config.keyPattern && !k) {
    return { ok: false, stage: "key", errors: [`the hub's keyPattern is ${config.keyPattern}: pass --key <key>, or --spec <spec> for a spec that has a key`] };
  }
  const fm = formatMessage({ config, profile: null, key: config.keyPattern ? k : null, subject, body });
  if (!fm.ok) return { ok: false, stage: "message", errors: fm.errors };
  git(hub, ["add", "-A", "--", ...(paths.length ? paths : ["."])]);
  const staged = stagedFiles(hub);
  if (!staged.length) return { ok: false, stage: "stage", errors: ["nothing to commit in the hub"] };
  const local = staged.filter(f => f === ".local" || f.startsWith(".local/") || f.includes("/.local/"));
  if (local.length) {
    git(hub, ["reset", "--quiet", "--", ...local], { allowFail: true });
    return { ok: false, stage: "stage", errors: [`.local/ is never versioned (staged: ${local.join(", ")}); add .local/ to the hub's .gitignore`] };
  }
  const leaks = scanStaged(hub, config);
  if (leaks.length) {
    git(hub, ["reset", "--quiet", "--", ...new Set(leaks.map(f => f.file))], { allowFail: true });
    return { ok: false, stage: "secrets", findings: leaks, errors: [`secret scan found ${leaks.length}; nothing was committed and those files are unstaged`, ...describeFindings(leaks), "Remove each value, or add a false positive's path to secrets.allow in alper.yaml"] };
  }
  const before = git(hub, ["rev-parse", "--verify", "--quiet", "HEAD"], { allowFail: true }).out;
  const res = git(hub, ["commit", "--quiet", "-F", "-"], { input: fm.message + "\n", allowFail: true });
  if (!res.ok || git(hub, ["rev-parse", "HEAD"], { allowFail: true }).out === before) {
    return { ok: false, stage: "commit", errors: [res.err || res.out || "git made no commit"] };
  }
  return { ok: true, sha: head(hub), message: fm.message, files: staged };
}

// ----------------------------------------------------------------- squash

// Squash one repo's milestone branch into the spec branch. Safe to run again.
export function squash(hub, { spec: specId, ms: msId, repo, subject, body, type }) {
  const config = readConfig(hub);
  const profile = readProfiles(hub)[repo];
  const spec = loadSpec(hub, specId);
  const ms = spec.milestones.find(m => m.id === msId);
  if (!ms) throw new GitOpError(`no milestone ${msId}`);
  if (ms.squash && ms.squash[repo]) return { ok: true, skipped: true, sha: ms.squash[repo] };
  const dir = repoDir(hub, repo);
  const sb = specBranch(specId), mb = msBranch(specId, msId);
  const record = sha => { setMilestone(hub, specId, msId, { squash: { ...(loadMilestone(hub, specId, msId).squash || {}), [repo]: sha } }); return sha; };
  if (isDirty(dir)) throw new GitOpError(`${repo} has uncommitted changes; run resume to stash them`);
  const landed = !branchExists(dir, mb) || git(dir, ["diff", "--quiet", sb, mb], { allowFail: true }).ok;
  if (landed) return { ok: true, landed: true, sha: record(head(dir, sb)) };
  const fm = formatMessage({ config, profile, key: spec.key, subject, body, type });
  if (!fm.ok) return { ok: false, errors: fm.errors };
  git(dir, ["checkout", "--quiet", sb]);
  git(dir, ["merge", "--squash", mb]);
  const res = git(dir, ["commit", "--quiet", "-F", "-"], { input: fm.message + "\n", allowFail: true });
  if (!res.ok) { git(dir, ["reset", "--quiet", "--merge"], { allowFail: true }); return { ok: false, errors: [res.err || res.out] }; }
  return { ok: true, sha: record(head(dir)), message: fm.message };
}

// After every touched repo has a squash SHA: delete the milestone branches and set phase done.
export function finishSquash(hub, specId, msId) {
  const ms = loadMilestone(hub, specId, msId);
  const repos = msRepos(ms);
  const missing = repos.filter(r => !ms.squash[r]);
  if (missing.length) return { ok: false, errors: [`no squash SHA for: ${missing.join(", ")}`] };
  const deleted = [];
  for (const repo of repos) {
    const dir = repoDir(hub, repo);
    const mb = msBranch(specId, msId);
    if (currentBranch(dir) === mb) git(dir, ["checkout", "--quiet", specBranch(specId)]);
    if (branchExists(dir, mb)) { git(dir, ["branch", "-D", mb]); deleted.push(`${repo}:${mb}`); }
  }
  setMilestone(hub, specId, msId, { phase: "done" });
  return { ok: true, deleted };
}

// ----------------------------------------------------------------- resume

const RESUME_ACTION = {
  pending: "Create the milestone branches (branch), set phase building, and start the frontier.",
  building: "Continue the frontier.",
  accepting: "Run the acceptance check again. acceptanceFixRounds keeps its value.",
  reviewing: "Run both reviews again. Write review.md only when both return.",
  judging: "Run the judge on the findings in review.md with no verdict.",
  fixing: "Send builder the fix findings with no fix commit. judgeRounds keeps its value.",
  squashing: "Run squash for each repo (it skips or records landed squashes), then finish-squash.",
  done: "Nothing.",
};

const stashMessage = (specId, scope) => `alper/${specId}/${scope} ${new Date().toISOString()}`;

function stash(dir, message) {
  git(dir, ["stash", "push", "--include-untracked", "-m", message]);
  return git(dir, ["stash", "list", "-1", "--format=%gd %s"]).out;
}

// Reconcile the files with git. Never deletes work: uncommitted changes go to a stash.
export function resume(hub, specId) {
  const spec = loadSpec(hub, specId);
  const report = { spec: specId, milestones: [] };
  const local = {};
  const dirOf = repo => (local[repo] ??= (() => { try { return repoDir(hub, repo); } catch { return null; } })());

  for (const m of spec.milestones) {
    if (m.phase === "done") continue;
    const r = { id: m.id, phase: m.phase, changes: [], action: RESUME_ACTION[m.phase] };
    const blocked = new Set();
    for (const t of m.tickets) {
      const dir = dirOf(t.repo);
      if (t.status === "done") {
        if (!t.commit || !dir || !commitExists(dir, t.commit)) {
          setTicket(hub, specId, m.id, t.id, { status: "todo", commit: null });
          r.changes.push(`${t.id}: done, but commit ${t.commit || "(none)"} is missing in ${t.repo} -> todo`);
        }
      } else if (t.status === "in-progress") {
        const patch = { status: "todo" };
        if (dir && isDirty(dir)) {
          patch.stash = stash(dir, stashMessage(specId, `${m.id}/${t.id}`));
          r.changes.push(`${t.id}: uncommitted work in ${t.repo} stashed as "${patch.stash}" -> todo`);
        } else r.changes.push(`${t.id}: in progress with no uncommitted work -> todo`);
        setTicket(hub, specId, m.id, t.id, patch);
      } else if (t.status === "blocked") {
        if (!t.stopReason && t.attempts < LIMITS.attempts) {
          setTicket(hub, specId, m.id, t.id, { status: "todo" });
          r.changes.push(`${t.id}: blocked, cause cleared -> todo`);
        } else {
          r.changes.push(`${t.id}: still blocked (${t.attempts}/${LIMITS.attempts} attempts${t.stopReason ? "; stopReason is set" : ""}). Resolve the cause, then run: alper unblock ${specId} ${t.id} --reason "<what you changed>"`);
          r.stillBlocked = (r.stillBlocked || []).concat(t.id);
          blocked.add(t.id);
        }
      }
    }
    if (m.stopReason) {
      // A stop ends only by unblock. The one exception: a ticket stop whose ticket the
      // developer already cleared (by unblock, or by hand in an older hub).
      const tId = m.stopReason.ticket && m.tickets.some(x => x.id === m.stopReason.ticket) ? m.stopReason.ticket : null;
      const what = `brake ${m.stopReason.brake}: ${String(m.stopReason.text).split("\n")[0]}`;
      if (tId && !blocked.has(tId)) {
        setMilestone(hub, specId, m.id, { stopReason: null });
        r.changes.push(`cleared stop (${what}); ${tId} is no longer blocked`);
      } else {
        r.stopped = { ...m.stopReason, unblock: `alper unblock ${specId} ${tId || m.id} --reason "<what you changed>"` };
        r.changes.push(`still stopped (${what}). Resolve the cause, then run: ${r.stopped.unblock}`);
      }
    }
    if (m.phase !== "pending") {
      for (const repo of msRepos(m)) {
        const dir = dirOf(repo);
        if (dir && isDirty(dir)) {
          const name = stash(dir, stashMessage(specId, `${m.id}/${m.phase}`));
          updateDoc(m.file, d => ({ ...d, stash: [...(Array.isArray(d.stash) ? d.stash : d.stash ? [d.stash] : []), `${repo}: ${name}`] }));
          r.changes.push(`${repo}: uncommitted work stashed as "${name}"`);
        }
      }
    }
    report.milestones.push(r);
    break; // milestones run in order; later ones have not started
  }
  // The output contract: a stop goes to Unblock; otherwise the milestone's phase says what runs.
  const m = report.milestones[0];
  report.next = !m ? ["Every milestone is done."]
    : [...(m.changes.length ? ["Report the changes in one short list."] : []),
       ...(m.stopped || m.stillBlocked ? ["Go to Unblock (build skill)."] : [`${m.id} (${m.phase}): ${m.action}`])];
  return report;
}
