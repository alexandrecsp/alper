---
name: build
description: Alper build. Runs an approved spec without a human, milestone by milestone, as the orchestrator - builders with TDD in parallel across repos, the tester's acceptance check, two parallel reviews, the judge, fixes, and a squash into the spec branch in each repo. Builds one milestone for each call (all of them with --all), stops on any brake, and resumes from the last good point. Use only when the developer runs /alper:build.
argument-hint: "<spec ID> [--all]"
disable-model-invocation: true
---

# Build

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd> --hub <hub>`. Get `<hub>` from step 0.1 (run that one call from the hub folder, with no `--hub`). With `--hub`, each call works from any folder, also from inside a product repo.

You are the **orchestrator**. You start every agent, you write the shared state through the CLI, and you **never write code**. After the developer approved the breakdown, nothing in this skill asks the developer anything. The brakes are the only control.

## Hold these in every step

- **Never push, never open a PR, never merge into a base branch.** The build ends at the spec branches, local only.
- **One writer for each file.** Builders write their own ticket file (through the CLI). You write milestones, `review.md`, and `follow-ups.md` (through the CLI). `tester` writes the acceptance folder. Never edit these files by hand.
- **Parallel across repos, sequential in one repo.** `alper frontier` gives at most one ready ticket for each repo.
- **Context pointers, not copies.** Each brief holds paths. Agents read the files. Before the first brief, read the Subagent brief checklist in `${CLAUDE_PLUGIN_ROOT}/skills/writing-for-agents/SKILL.md`, and make each brief pass it.
- **The model for each agent:** run `alper model <agent>` before each start. When it prints a model, pass it in the Agent call. When it prints nothing, pass no model.
- The CLI redraws the dashboard after each state write.

## The brakes

Each brake stops the build. The CLI records it on the milestone (`stopReason`), and the first brake wins.

| # | Brake | Who detects it |
|---|---|---|
| 1 | A ticket cannot commit until its gate passes: the secret scan and the checks. | `alper commit` (the gate). Not a stop by itself. |
| 2 | A ticket fails its gate 3 times. | `alper commit` blocks the ticket and prints `BRAKE 2`. A false secret hit: the developer adds the path to `secrets.allow` in `alper.yaml`, then runs `alper unblock`. |
| 3 | The judge still returns `fix` after 2 rounds. | `alper round <spec> <M> judge` exits 3. |
| 4 | A ticket needs a decision the spec does not contain. | `builder` blocks its ticket. |
| 5 | A ticket needs a cross-repo contract change the spec does not contain. | `builder` blocks its ticket. |
| 6 | The acceptance check fails after its one fix round. | `alper round <spec> <M> acceptance` exits 3. |
| 7 | The milestone or the spec costs more than its budget (`budget:` in `alper.yaml`). | `alper frontier` or `alper phase` exits 3 and prints `BRAKE 7`. Off with no budget, or when the provider cannot measure cost. |

**When a brake fires during parallel work:** start no new ticket. Let the builders that already run finish: each one commits, or hits its own brake. Then record the stop with `alper stop <spec> <M> <brake> "<reason>" --ticket <T>`, and go to **Stop**.

## 0. Start

1. `alper paths <spec>`: keep the CLI path, the hub path, and the spec paths for the briefs.
2. `alper status <spec>`. The spec's stage must be `approved`. Otherwise stop, and send the developer to `/alper:spec`.
3. `alper resume <spec>`. It makes the files match git: a `done` ticket with a missing commit goes back to `todo`, uncommitted work goes to a stash (never discarded), and counters keep their values. A stop stays until the developer runs `alper unblock`. Report its changes in one short list.
4. When `resume` reports `stillBlocked` tickets or a `stopped` milestone, the cause is not resolved. Go to **Stop**.
5. `alper budget <spec>`. When it prints `warning: true`, tell the developer its `reason` in one line (a budget is set, but this provider cannot measure cost, so brake 7 is off). Then go on.

## 1. Run the next milestone

Take the first milestone whose phase is not `done`. Run its phase, then the next phase, until it is `done`.

**One milestone for each call.** Each call builds one milestone, so the next milestone starts in a fresh context. When the milestone is `done` and another milestone is not, go to **Next call**. With `--all` in the arguments, take the next milestone instead, until every milestone is `done`.

### `pending`

`alper branch <spec> <M>` (it creates the milestone branch from the spec branch, in each touched repo, and checks it out). Then `alper phase <spec> <M> building`.

### `building`

1. When `<M>/acceptance/check.md` does not exist, start `tester` with `mode: write`, **in the same message as the first builders**. Brief: `hub`, `spec`, `milestone`, `specFile`, `milestoneFile`, `acceptance` (the folder path), `repos`, `template` (`${CLAUDE_PLUGIN_ROOT}/templates/check.md`).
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
2. Start `spec-reviewer` and `standards-reviewer` **in one message**. Briefs as in their agent files.
3. Wait for **both**. Then write their `FINDINGS` arrays, joined, to one JSON file in the scratch space, and run `alper review <spec> <M> add-json <file>`. With no findings at all, skip to `alper phase <spec> <M> judging` and then straight to `squashing`.
4. `alper phase <spec> <M> judging`.

### `judging`

1. Start `judge` with the findings that have no verdict (`alper review <spec> <M> list`), and `round` set to the milestone's `judgeRounds` + 1.
2. For each verdict: `alper review <spec> <M> verdict <F> <fix|defer|reject> "<reason>"`. A `defer` goes to `follow-ups.md` by itself.
3. No `fix` verdicts: `alper phase <spec> <M> squashing`.
4. One or more `fix` verdicts: `alper round <spec> <M> judge`. Exit 3: brake 3 is recorded, go to **Stop**. Exit 0: the phase is now `fixing`.

### `fixing`

1. Group the `fix` findings with no fix commit by repo (from their evidence).
2. Start one `builder` for each repo with `mode: fix` and its findings, all in one message.
3. For each commit in a return block: `alper review <spec> <M> fixed <F> <sha>`.
4. A builder that returns `blocked`: stop with its brake (2, 4, or 5).
5. A finding in `NOT FIXED` because the spec lacks a decision: stop with brake 4.
6. When every `fix` finding has a fix commit: `alper phase <spec> <M> reviewing`. The next review and judge round runs on the milestone diff with the fixes.

### `squashing`

1. For each touched repo, write one short squash subject (60 characters or fewer) that describes **the repo after the milestone**, and a bullet list of its main changes (the `commit` skill). Then `alper squash <spec> <M> <repo> --subject "<subject>" --body "<bullets>" [--type <type>]`. It skips a repo whose squash is recorded, and records a squash that landed before a crash.
2. `alper finish-squash <spec> <M>`. It deletes the milestone branches and sets the phase to `done`.

## Next call

Run `alper cost <spec> --json`. When this milestone ran `profile-set`, tell the developer that `repos/<repo>.yaml` changed, and that the hub needs a commit for it. Report the milestone in one line: its ID, its squash commit in each repo, the number of findings fixed and deferred, and its cost (`milestones.<M>.total.usd`) when `canMeasure` is true. Then end with this line, the next milestone filled in:

`Run /clear, then /alper:build <spec> to build <M>.`

The files and git hold all the state, so the next call resumes at that milestone.

## 2. Finish

When every milestone is `done`, report:

- For each repo: the spec branch, its base, and its commits (`git -C <path> log --oneline <base>..sdd/<spec>/spec`).
- The milestones marked `unverified`, and why.
- The follow-ups (`follow-ups.md`).
- The cost: run `alper cost <spec>`, and show its output in a code block. When the provider cannot measure, say so in one line.
- For each contract that the spec changes (Implementation Decisions): the order to merge and deploy the repos, the provider's spec branch first, then each consumer's. Name the follow-up that removes the old shape, when the spec left it out.
- The next steps for the developer: review each spec branch, push it, and open the PRs. Alper does none of these.

## Stop

Show `alper status <spec>`. Say which brake fired, where, and why, in one line. Tell the developer how to resume:

1. Resolve the cause. For brakes 4 and 5: add the decision or contract to the spec. For a test setup with no working test command: make the command pass, run `alper profile-set <repo> "checks.tests=<command>"`, and unblock with `--force` (the spec did not change). For brake 7: decide if the milestone may cost more.
2. Run the unblock command, with the ticket for a ticket stop (the `T` in the STOP line) or else the milestone:
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" unblock <spec> <T or M> --reason "<what you changed>"`
   For brake 7, add `--budget +<USD>` or `--minutes +<N>`. Unblock resets only the counter of the brake that fired, and records the reason for the next builder. For brakes 4 and 5, it refuses until `spec.md` changes (`--force` skips this check).
3. Run `/clear`, then `/alper:build <spec>`. It resumes from the phase where it stopped.

Never edit `stopReason` or a counter yourself, and never run unblock yourself. Counters never reset by themselves. Only the developer resets them.
