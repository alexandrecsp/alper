---
name: pull-request
description: Alper pull request. Writes the body of a PR from any branch to any other branch into one markdown file - a visual Summary (a diagram, a call tree, a file tree, or a shaped diff), Evidence as a before and an after, and the Merge Danger (one-way or two-way door, and the blast radius) - checks it, and then offers to open the PR on GitHub with gh, which deletes the file. Works with or without an Alper hub. Use when the developer runs /alper:pull-request, asks to write a PR body or a PR description, or asks to open, create, or make a PR from one branch to another, in any language (for example "open a PR from x to y", "abra PR de x para y", "abre um pull request da x pra main", "cria PR de x em y"). Use it instead of a direct gh pr create.
argument-hint: "[head branch] [base branch] [--repo NAME|PATH] [--draft]"
---

# Pull request

This skill writes one file and changes nothing else until the developer says yes. The push and `gh` are outward acts: they wait for the answer in step 8.

The CLI is `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs"`. Below, `alper <command>` means that CLI. A hub is optional: the CLI finds one from the current folder upward, from `ALPER_HUB`, or from `--hub <path>`.

## 1. Find the two branches

1. Find the repo folder. `--repo` names it by its hub name (its path is in `alper config`, under `local`) or by its path. With no `--repo`, use the current folder. When the current folder is the hub, ask which repo. Run each git command below with `git -C <repo folder>`.
2. Take the head (the branch with the work) and the base (the branch it merges into) from the argument or the developer's words, for example "sdd/S3/spec para develop".
   - No head: use the current branch.
   - No base: use the remote's default branch, `git symbolic-ref --short refs/remotes/origin/HEAD`, without `origin/`.
3. Run `git fetch origin`.
4. Pick the ref for each branch: the local branch when it exists, else `origin/<branch>`. For the base, use `origin/<base>` when it exists, so the diff is against what GitHub merges into. A branch that is in neither place: stop and say which one.
5. Run `git rev-list --count <base ref>..<head ref>`. Zero: stop, and say that the head has no commit that the base lacks.
6. Run `gh pr list --head <head> --base <base> --state open --json number,url`. A hit means a PR is open: step 8 offers to update its body. When `gh` is missing or not logged in, go on, and say it in step 8.

Done when you said the head, the base, and the commit count in one line.

## 2. Get the context

Run `alper pr context <head> --repo <repo folder>`. It prints `file` (where the body goes) and the paths to read. A path that is null does not exist: skip it.

- `spec`: the head is a spec branch. Read `spec.md` before step 5: its Problem Statement, Solution, and Implementation Decisions. A contract step (expand, migrate, contract) there decides the door.
- `glossary`: read it before step 6. Write the body in its words.
- `profile`: the repo's check commands, for step 4.
- `adr` and `repoAdr`: list the file names. Read an ADR when its title names a part that the diff touches.
- `knowledge`: the hub has a knowledge folder, and the repo has a hub name. Step 5 reads it.

Without a hub, the file goes to the repo root, and the CLI adds its pattern to `.git/info/exclude`, so it never reaches a commit.

Done when you read each pointer that applies.

## 3. Read the change

1. Run `git log --oneline <base ref>..<head ref>` and `git diff --stat <base ref>...<head ref>`. Use three dots for the diff: it compares with the merge base, as GitHub does.
2. Read the diff, file by file: `git diff <base ref>...<head ref> -- <file>`. Skip generated files and lock files.

Done when each file in the stat was read, or skipped with a reason (generated, lock file, binary).

## 4. Collect the evidence

Find a before and an after. Use the best evidence that is available, in this order:

1. **A screenshot**, only when the change is visual and the developer gives an image URL. `gh` does not upload images.
2. **A test that the diff adds or changes.** Name it and its assertion, as pseudocode. Before: the test did not exist, or it expected the old behavior. After: what it expects now.
3. **A check run.** When the head is the branch checked out in the repo and `git status --porcelain` is empty, run `alper checks <repo>` (with a hub) or the repo's own test command. Put the command and the last lines of its output in After.
4. **Console output** of a command that shows the new behavior.

A fact that you did not see goes in no line. When nothing in this list applies, write "No evidence: <why>" under Evidence. The reviewer then knows to check it.

Done when Evidence has a before and an after, or the "No evidence" line.

## 5. Decide the door and the blast radius

**Door.** A two-way door is cheap to revert: a revert commit puts the system back. A one-way door is not. The change is one-way when it does one of these:

- It deletes or rewrites data, or runs a migration that drops or changes a column.
- It writes data in a new format that the old code cannot read.
- It removes or changes a public API, a contract between repos, or an event shape (the spec's contract step "contract").
- It sends something out: email, webhooks, payments, messages, a published package.
- It changes infrastructure, permissions, or secrets.

A spec decision or an ADR that calls a change one-way wins over this list. When you are not sure, write one-way and say why. The agent that wrote the change tends to grade it two-way, so a wrong one-way costs less than a wrong two-way.

**Blast radius.** One word for what can break, for example `checkout`, `consumers`, `layout`. Under it, name each consumer: other repos of the hub that call the changed contract, screens, jobs, and clients.

**Knowledge.** When `knowledge` is not null, run `alper knowledge impact --repo <repo name> --diff <base ref>...<head ref>`, and follow its `next` line:

- For each rule with `match: line` or `match: unit`, and each rule with `match: file` whose unit the diff changes, read the rule. A `confirmed` rule whose behavior changes goes under the blast radius with its id. When the spec's `### Rules` lists it as a change, say so.
- For each port in `ports`, add the flows on the other side to the blast radius. A changed shape of a port with flows on its other side is a one-way door.
- When `uncovered` is not empty, add one line under the blast radius: the knowledge does not cover those files.

Done when you have the door with its reason, and the blast radius with its consumers. With knowledge, each rule and port that `impact` returned is in the blast radius, or you read it and found that the diff leaves it as it is.

## 6. Write the body

Write the file at `file` from step 2, with this template:

```markdown
## Summary

<one sentence>

<the visual>

## Evidence

- **Before:** <...>
  **After:** <...>

## Merge Danger

**Door:** <one-way or two-way>

<the reason, in one or two sentences>

**Blast Radius:** <one word>

<the consumers that can break>
```

Rules:

- Start at `## Summary`. Write no preamble, and keep prose short.
- Pick the visual by [The visuals](#the-visuals).
- Write in the language of the repo's recent commits.
- Point to a spec, a ticket, or an ADR by its path or ID. Copy no part of it.

Also write the PR title: a sentence that states the new state of the software, as the `commit` skill's subject rules say, 72 characters or fewer. For a spec branch, start from the spec's title.

Done when the file exists.

## 7. Check the body

Run `alper pr check <file>`. On exit 1, fix each line in `problems` and `findings`, then run it again. A finding is a secret: remove it from the body. Never mask it with a partial value.

Done when it exits 0.

## 8. Report and ask

Show the file's full path, the title, the door, and the blast radius. Then find what the PR needs:

- Run `git rev-parse <head>` and `git rev-parse origin/<head>`. The remote branch is missing, or behind the local one: a push is needed. The remote is ahead or the two diverged: stop. Tell the developer to sync the branch. Never force-push.
- `gh` is missing or not logged in: say `gh auth login`, keep the file, and end here.

Ask one question with these options, the first one recommended:

- **Open the PR**: "Push `<head>` and open `<head>` → `<base>`?" Leave out the push when none is needed. Mark it draft when the argument had `--draft`.
- **Open as a draft.**
- **Update PR #N**, only when step 1 found an open PR. It replaces the body of that PR.
- **Keep only the file.**

Done when the developer answered.

## 9. Open the PR and delete the file

- **Keep only the file:** say its path, and end.
- **Open:** run `git push -u origin <head>` when a push is needed. Then run `gh pr create --base <base> --head <head> --title "<title>" --body-file <file>`, with `--draft` for a draft.
- **Update:** run `gh pr edit <N> --body-file <file>`.

When `gh` exits 0, delete the file, and show the PR's URL. When it fails, keep the file, and show the error and the path.

Done when the PR's URL is shown, or the file's path is.

## The visuals

Pick the smallest view that makes the main change clear. Use one, sometimes two, rarely more. Put each visual under the short text it supports, and keep only the calls, files, props, states, and boundaries that the reviewer needs.

- **Pseudocode**, for logic or an algorithm:

```text
on(save)
  if content is unchanged
    return cached result
  write new content
```

- **A call tree**, for the control flow at run time:

```text
submitForm
  createSession
    persistPrompt
  navigateToSession
```

- **A component tree**, for UI structure, with the state and the module boundaries that matter:

```text
<SessionPage> (apps/web/src/routes/session.tsx)
  useSessionEvents()
  <SessionToolbar>
    <RunButton> (packages/ui)
```

- **A file tree**, for what each folder owns, or a wide refactor:

```text
src/
├── commands/   # parses user actions
└── sessions/   # owns session state
```

- **Mermaid**, for how parts talk, or how data flows between repos:

```mermaid
sequenceDiagram
    participant Web
    participant API
    Web->>API: POST /payments
    API-->>Web: 201
```

- **A shaped diff**, when the structure exists and the point is what changed in it. Give the diff the shape of one of the views above:

```diff
 submitForm
   createSession
     persistPrompt
+    expandSkillMention
-  navigateToSession
+  navigateToSession
+    subscribeToEvents
```

- **The whole block**, when most of it is new, or when a cut would hide the order or the owner.

The menu of visuals comes from Dex Horthy's `show-me` skill (humanlayer), through Matt Pocock's `pr` skill.
