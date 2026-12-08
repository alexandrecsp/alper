---
name: build
description: Alper build. Runs an approved spec without a human, milestone by milestone, as the orchestrator - builders with TDD in parallel across repos, the tester's acceptance check, two parallel reviews, the judge, fixes, and a squash into the spec branch in each repo. Builds one milestone for each call (all of them with --all), stops on any brake, and resumes from the last good point. Use only when the developer runs /alper:build.
argument-hint: "<spec ID> [--all]"
disable-model-invocation: true
---

# Build

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd> --hub <hub>`. Get `<hub>` from step 0.1 (run that one call from the hub folder, with no `--hub`). With `--hub`, each call works from any folder, also from inside a product repo.

You are the **orchestrator**. You start every agent, you write the shared state through the CLI, and you **never write code**. After the developer approved the breakdown, the build asks the developer nothing while it runs. The brakes are the only control. A stop is the one place where you talk with the developer: the **Unblock** section.

The developer runs no shell command. You run every command for them: the CLI, git, and the checks.

## Hold these in every step

- **Never push, never open a PR, never merge into a base branch.** The build ends at the spec branches, local only.
- **One writer for each file.** Builders write their own ticket file (through the CLI). You write milestones, `review.md`, and `follow-ups.md` (through the CLI). `tester` writes the acceptance folder. Never edit these files by hand.
- **Parallel across repos, sequential in one repo.** `alper frontier` gives at most one ready ticket for each repo, and keeps the tickets in progress at or below its `cap` (`maxParallelTracks` in `alper.yaml`, default 3). Start exactly the tickets in `ready`.
- **Context pointers, not copies.** Each brief holds paths. Agents read the files. Before the first brief, read the Subagent brief checklist in `${CLAUDE_PLUGIN_ROOT}/skills/writing-for-agents/SKILL.md`, and make each brief pass it.
- **The model for each agent:** run `alper model <agent>` before each start. When it prints a model, pass it in the Agent call. When it prints nothing, pass no model.

## The brakes

Brakes 2 to 7 stop the build. The CLI records the stop on the milestone (`stopReason`), and the first brake wins. Brake 1 is the gate: it refuses a commit, and stops nothing by itself.

| # | Brake | Who detects it |
|---|---|---|
| 1 | A ticket cannot commit until its gate passes: the secret scan and the checks. | `alper commit` (the gate) |
| 2 | A ticket fails its gate 3 times. | `alper commit` blocks the ticket and prints `BRAKE 2`. A false secret hit: in **Unblock**, the developer confirms the path for `secrets.allow`. |
| 3 | The judge still returns `fix` after 2 rounds. | `alper round <spec> <M> judge` exits 3. |
| 4 | A ticket needs a decision the spec does not contain. | `builder` blocks its ticket. |
| 5 | A ticket needs a cross-repo contract change the spec does not contain. | `builder` blocks its ticket. |
| 6 | The acceptance check fails after its one fix round. | `alper round <spec> <M> acceptance` exits 3. |
| 7 | The milestone or the spec costs more than its budget (`budget:` in `alper.yaml`). | `alper frontier` or `alper phase` exits 3 and prints `BRAKE 7`. Off with no budget, or when the provider cannot measure cost. |

**When a brake fires during parallel work:** start no new ticket. Let the builders that already run finish: each one commits, or hits its own brake. Then record the stop with `alper stop <spec> <M> <brake> "<reason>" --ticket <T>`, and go to **Stop**.

## 0. Start

1. `alper paths <spec>`: keep the CLI path, the hub path, and the spec paths for the briefs.
2. `alper status <spec>`. The spec's stage must be `approved`. Otherwise stop, and send the developer to `/alper:spec <spec>`, or to `/alper:spec <spec> --amend` when `alper amend <spec> check` does not say "not being amended".
3. `alper resume <spec>`. It makes the files match git: a `done` ticket with a missing commit goes back to `todo`, uncommitted work goes to a stash (never discarded), and counters keep their values. A stop stays until **Unblock** clears it. Report its changes in one short list.
4. When `resume` reports `stillBlocked` tickets or a `stopped` milestone, go to **Unblock**. When Unblock ends with the stop cleared, run `alper resume <spec>` again, then go on to step 5 in this same call.
5. `alper budget <spec>`. When it prints `warning: true`, tell the developer its `reason` in one line (a budget is set, but this provider cannot measure cost, so brake 7 is off). Then go on.

Done when `alper status <spec>` shows no STOP line.

## 1. Run the next milestone

Take the first milestone whose phase is not `done`. Run its phase, then the next phase, until it is `done`.

**One milestone for each call.** Each call builds one milestone, so the next milestone starts in a fresh context. When the milestone is `done` and another milestone is not, go to **Next call**. With `--all` in the arguments, take the next milestone instead, until every milestone is `done`.

### `pending`

`alper branch <spec> <M>` (it creates the milestone branch from the spec branch, in each touched repo, and checks it out). Then `alper phase <spec> <M> building`.

### `building`

1. When `<M>/acceptance/check.md` does not exist, start `tester` with `mode: write`, **in the same message as the first builders**. Brief: `cli`, `hub`, `spec`, `milestone`, `specFile`, `milestoneFile`, `acceptance` (the folder path), `repos`, `specBranch` (`sdd/<spec>/spec`).
2. `alper frontier <spec> <M>`. For each ticket in `ready`, start one `builder`, all in one message. Brief: `mode: ticket`, `cli`, `hub`, `spec`, `milestone`, `ticket` (ID and file path), `repo`, `repoPath`, `specFile`, `profile`.
3. When a builder returns:
   - `done` from a ticket with `kind: test-setup`: record its `TEST COMMAND` first, with `alper profile-set <repo> "checks.tests=<command>"`. The CLI runs the command once, and writes the profile only when it passes. When the block has no `TEST COMMAND`, or `profile-set` exits 1, stop with brake 4 and the reason "<ticket>: the test setup gave no working test command". Then continue as for any `done`.
   - `done`: run the frontier again, and start the new ready tickets.
   - `blocked`: a brake fired (2, 4, or 5). Start no new ticket. Wait for the running builders. Then `alper stop <spec> <M> <brake> "<ticket>: <reason>" --ticket <ticket>`, and go to **Stop**.
4. When the frontier says `complete`, wait for `tester` if it still runs. Then `alper phase <spec> <M> accepting`.
5. When the frontier says `stuck` with no brake, stop with brake 4 and the reason "the ticket graph cannot progress".
6. When `alper frontier` or `alper phase` exits 3 with `BRAKE 7`, the CLI has recorded the stop. Start no new ticket. Wait for the running builders, then go to **Stop**.

### `accepting`

1. Start `tester` with `mode: run`.
2. `RESULT: pass`: `alper set-ms <spec> <M> verified=yes`. `RESULT: unverified`: `alper set-ms <spec> <M> verified=unverified`. Then `alper phase <spec> <M> reviewing`.
3. `RESULT: fail`: run `alper round <spec> <M> acceptance --evidence "<first line of the evidence>"`.
   - Exit 3: brake 6 is recorded. Go to **Stop**.
   - Exit 0: the one fix round. Start `builder` with `mode: acceptance-fix` and the full `evidence`, in the repo that `CAUSE` names (`repoPath` on the milestone branch). When `CAUSE` is `check`, or names no repo, stop with brake 6 and the tester's reason. Then go to step 1 of this phase.

The review never starts on a milestone that fails its acceptance check.

### `reviewing`

1. For each touched repo, the diff range is `sdd/<spec>/spec..sdd/<spec>/<M>`.
2. Start `spec-reviewer` and `standards-reviewer` **in one message**. Briefs as in their agent files. Each entry of `diffs` names the repo as the hub names it.
3. Wait for **both**. Then write their `FINDINGS` arrays, joined, to one JSON file in the scratch space, and run `alper review <spec> <M> add-json <file>`. With no findings at all, skip to `alper phase <spec> <M> judging` and then straight to `squashing`.
4. `alper phase <spec> <M> judging`.

### `judging`

1. Start `judge`. Brief: `hub`, `spec`, `milestone`, `findings` (the path of the milestone's `review.md`), `specFile`, `milestoneFile`, `diffs` (each touched repo's path and the range `sdd/<spec>/spec..sdd/<spec>/<M>`), and `round` (the milestone's `judgeRounds` + 1).
2. For each verdict: `alper review <spec> <M> verdict <F> <fix|defer|reject> "<reason>"`. A `defer` goes to `follow-ups.md` by itself.
3. No `fix` verdicts: `alper phase <spec> <M> squashing`.
4. One or more `fix` verdicts: `alper round <spec> <M> judge`. Exit 3: brake 3 is recorded, go to **Stop**. Exit 0: the phase is now `fixing`.

### `fixing`

1. Group the `fix` findings with no fix commit by repo (from their evidence).
2. Start one `builder` for each repo with `mode: fix` and its findings. Start at most `cap` builders at once (`alper config` shows `maxParallelTracks`), all in one message. When one returns, start the next repo's.
3. For each commit in a return block: `alper review <spec> <M> fixed <F> <sha>`.
4. A builder that returns `blocked`: stop with its brake (2, 4, or 5).
5. A finding in `NOT FIXED` because the spec lacks a decision: stop with brake 4.
6. When every `fix` finding has a fix commit: `alper phase <spec> <M> reviewing`. The next review and judge round runs on the milestone diff with the fixes.

### `squashing`

1. For each touched repo, write one short squash subject (60 characters or fewer) that describes **the repo after the milestone**, and a bullet list of its main changes (the `commit` skill). Then `alper squash <spec> <M> <repo> --subject "<subject>" --body "<bullets>" [--type <type>]`. It skips a repo whose squash is recorded, and records a squash that landed before a crash.
2. `alper finish-squash <spec> <M>`. It deletes the milestone branches and sets the phase to `done`.

## Next call

Run `alper cost <spec> --json`. When this milestone ran `profile-set`, tell the developer that `repos/<repo>.yaml` changed, and that the hub needs a commit for it. Report the milestone in one line: its ID, its squash commit in each repo, the number of findings fixed and deferred, and its cost (`milestones.<M>.total.usd`) when `canMeasure` is true. Then run `alper decided <spec> <M>`, and show its output as is, so the developer can revert any choice in it. Then end with this line, the next milestone filled in:

`Run /clear, then /alper:build <spec> to build <M>.`

The files and git hold all the state, so the next call resumes at that milestone.

## 2. Finish

When every milestone is `done`, report:

- For each repo: the spec branch, its base, and its commits (`git -C <path> log --oneline <base>..sdd/<spec>/spec`).
- The milestones marked `unverified`, and why.
- The follow-ups (`follow-ups.md`).
- What the build decided without the developer: run `alper decided <spec>`, and show its output as is.
- The cost: run `alper cost <spec>`, and show its output in a code block. When the provider cannot measure, say so in one line.
- For each contract that the spec changes (Implementation Decisions): the order to merge and deploy the repos, the provider's spec branch first, then each consumer's. Name the follow-up that removes the old shape, when the spec left it out.
- The next steps for the developer: review each spec branch, push it, and open the PRs (`/alper:pull-request`). Alper pushes nothing by itself.

Done when the report holds each item of this list.

## Stop

A brake fired during this call. Show `alper status <spec>`. Say which brake fired, where, and why, in one line. Then go to **Unblock**.

When Unblock ends with the stop cleared, end the call with this line: `Run /clear, then /alper:build <spec>. It resumes from the phase where it stopped.` The next call starts in a fresh context. When the developer keeps the stop, end with: `Run /alper:build <spec> when you want to resolve the stop.`

## Unblock

The developer decides how to clear a stop. You find the facts, ask, and run the commands. The developer types no shell command.

1. **Find the cause.** Read the stop line in `alper status <spec>`, the stopped ticket file (its `stopReason`, Test plan, and `unblocks`), and the ticket's `stash` from `resume`. Run `alper handoff list`. When a pending handoff has this spec as `spec` or `from`, and its phase is `build`, read it with `alper handoff show <name>` first: it can hold the cause and a fix already applied. Check each fact in its Verified section against git, and each Assumed one before you rely on it. The step ends when you can state the cause in one sentence, with its evidence.
2. **Ask.** Ask the developer one round with `AskUserQuestion`. Each option is one way to resolve the cause, with the commands you will run for it and their effect. Mark your recommended option. Always add the option "Keep the stop". The options for each brake:

   | Brake | Ways to resolve |
   |---|---|
   | 2 | Fix the cause of the gate failure (you name it from the builder's report). A false secret hit: add the path to `secrets.allow` with `alper config-set`. |
   | 3, 6 | Reject or defer the findings that loop, or change the spec, or accept one more round. |
   | 4, 5 | The decision or contract, in the developer's words. You add it to `## Implementation Decisions` in `spec.md`, and show the diff. A cause outside the spec (such as a missing check script): unblock with `--force`, with the fix as the reason. |
   | 4 (test setup) | A test command that passes. You run `alper profile-set <repo> "checks.tests=<command>"`, then unblock with `--force`. |
   | 7 | A higher budget for the milestone (`--budget +<USD>` or `--minutes +<N>`). |

   The step ends when the developer picked an option. "Keep the stop" ends Unblock with the stop kept.
3. **Apply.** Run the commands of the picked option. Restore the ticket's stash on the milestone branch (`git -C <repoPath> stash pop <stash>`) when the option keeps the ticket's work. A step that merges into a base branch, or pushes, stays with the developer: tell them what to do, and keep the stop until they say it is done. The step ends when each command exits 0, or you report the command that failed and ask again.
4. **Unblock.** Run `alper unblock <spec> <T or M> --reason "<reason>"`, with the ticket for a ticket stop (the `T` in the STOP line) or else the milestone. `<reason>` is what changed, in the developer's words from step 2, with the commit or file you changed. Add `--force` only for the cases in the table, and the budget flag for brake 7. The step ends when `alper status <spec>` shows no STOP line.
5. When you used a handoff in step 1, run `alper handoff consume <name>`. Tell the developer, in one list, the items of its Next step that stay open (housekeeping, for example).

Run unblock only after the developer picked an option in step 2 of this call. Never edit `stopReason` or a counter by hand. Counters never reset by themselves: unblock resets only the counter of the brake that fired, and records the reason for the next builder.
