---
name: spec
description: Alper spec. Writes the spec from the brainstorm record, asks only its gaps, has spec-reviewer challenge its assumptions, asks the developer to confirm it, has architect cut it into milestones and single-repo tickets, and asks the developer to approve, change, or reject it. Use when the developer runs /alper:spec after a brainstorm.
argument-hint: "<spec ID> [--amend]"
---

# Spec

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`. Run `alper paths <spec>` once, from the hub folder: it gives every path you need, and the CLI path to pass to agents. After that, put `--hub <hub>` after the command and its arguments in each call, so a call works from any folder.

## 1. Check the brainstorm

Run `alper spec-confirm <spec> --check`. When its `next` names the brainstorm, stop and send the developer back to `/alper:brainstorm <spec>`. Then read `.local/specs/<spec>/brainstorm.md`, and send the developer back when:

- Open questions is not empty, or
- a module has no pattern pick, or a cross-repo flow has no contract.

When the spec's stage is `approved`, or the arguments hold `--amend`, go to **Amend** instead.

When `spec.md` exists, go on at the step that the check's `next` names.

Done when no condition in the list holds.

## 2. Write the spec

Every agent in the build reads `spec.md`. Read `${CLAUDE_PLUGIN_ROOT}/skills/writing-for-agents/SKILL.md` first, then write `spec.md` from `${CLAUDE_PLUGIN_ROOT}/templates/spec.md`. Use only what `brainstorm.md`, the glossary, the ADRs, and the prototype verdicts say. A decision that they do not hold is a **gap**. Never fill a gap with your own choice: list it, and ask the gaps in rounds by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`. Write each answer into `spec.md` and into `brainstorm.md`.

The spec holds:

- Problem Statement, Solution, User Stories (numbered), Implementation Decisions (with the pattern pick and reason for each module, the contracts, and links to ADRs), Testing Decisions (with the test seams and prior art), Out of Scope, Further Notes.
- **Contracts:** pin the new shape of each changed contract by `${CLAUDE_PLUGIN_ROOT}/skills/spec/CONTRACT-CHANGE.md`'s **Pin the shape**.
- **Rules:** when `brainstorm.md`'s Facts name rules or relations of the hub's knowledge, add `### Rules` under Implementation Decisions. List each rule or relation id that the spec changes, with its new behavior, and each `confirmed` rule or relation that the spec must keep. A rule or relation that the developer did not decide to change or keep is a gap.
- **Diagrams**, in mermaid, by `${CLAUDE_PLUGIN_ROOT}/skills/spec/DIAGRAMS.md`, under `## Diagrams`:
  - Required: `### Journey`, the user's path through the feature, or a line `None: <reason>` when the work has no user path.
  - Required: `### Module map`, the modules the spec builds or changes, with one `subgraph` for each touched repo when it spans repos.
  - Required: one **sequence diagram** for each flow that crosses repos.
  - Optional: a **state diagram** for each entity with a lifecycle (it follows the logic prototype, if any), and an **ER diagram** for schema changes.
  - `alper validate` checks the Journey, the Module map and its subgraphs. It cannot check which flows cross repos: that stays with you.
- **Prototypes:** a link to each `verdict.md`, relative to `spec.md`, with its verdict in one line.

Done when each section of the template has content or "none", each story from `brainstorm.md` is in User Stories, and each gap has an answer.

## 3. Bases and key

Ask one round, by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`:

1. **Base branch for each touched repo.** Run `alper detect <repo path>` for each one. Recommend its `defaultBranch`. Mixed `main`, `master`, and `develop` repos are fine.
2. **Commit key** for this spec, when the hub has a `keyPattern`. Check the answer with `alper key-check <value>`. When it fails, show the error and ask again. Never write a key that fails.

Write `key`, `bases` (a map of repo to branch), and `title` into the frontmatter of `spec.md`. Done when `bases` names each touched repo, and `key` passes `alper key-check` or the hub has no `keyPattern`.

## 4. Challenge and confirm the spec

The breakdown costs an architect run, and a spec change after it costs another. A wrong assumption costs a milestone. Challenge the spec, then confirm it, before you cut it.

**Challenge.** When `alper risks <spec>` exits 0, the challenge already ran: go to the show below. Else start `spec-reviewer` with `mode: challenge` (model from `alper model spec-reviewer`). Brief: `mode`, `cli`, `hub`, `spec`, `specFile`, `repos`, `glossary`, `adrs`. The brief holds no pointer to `brainstorm.md`, so the agent judges the spec as it stands.

**Ask the dispositions.** When it returns risks, ask one round by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`, with `alper ask --spec <spec> --title "Spec · Risks"`. One question for each risk, in a `Risks` category: the risk, its evidence, and its warning sign. Options:

- **A** - cover it with a story: name the story, or write a new one;
- **B** - change a decision: name the change;
- **C** - out of scope;
- **D** - follow-up, after this spec;
- **E** - accept it: reply `<n>=<your reason>`.

Recommend the agent's disposition. Never recommend E, so that `ok` accepts no risk: only the developer accepts one.

**Ask the reasons.** An E with no words (`2E`) has no reason. Ask it again in the next round, as a question with no options: "Why do you accept this risk?" Record the reply in words. Done when each E has a reason in the developer's words.

**Write the Risks.** For A and B, change `spec.md` (and `brainstorm.md` for a decision), and run step 2's checks again. Write `## Risks`: one row for each risk, with the picked disposition (`story <n>`, `decision`, `out-of-scope`, `follow-up`, or `accepted: <the developer's reason>`). With no risk, write `None: <the agent's reason>`. Run `alper risks <spec>`, and fix each error it names. The challenge runs once for each spec: a Change below does not start it again.

Show the spec in chat: the Problem Statement and Solution in a few lines, the User Stories, each module with its pattern pick, each changed contract, the Risks with their dispositions, `bases`, and `key`. Run `alper dashboard up`, and give its `url`, where the developer reads the full `spec.md` and its diagrams.

Then ask one question with two options:

- **Confirm:** run `alper spec-confirm <spec>`. It checks the sections, the diagrams, the key, and `bases`, and records the confirmation. When it fails, fix `spec.md`, show the change to the developer, and ask again.
- **Change:** the developer says what to change. Write it into `spec.md` (and into `brainstorm.md` when it changes a decision), run step 2's checks again, and ask again.

Done when `alper risks <spec>` and `alper spec-confirm <spec>` exit 0. `alper new-milestone` refuses a spec with no confirmation.

## 5. Breakdown

1. **Consumer check.** For each cross-repo contract that the spec changes, run the **Consumer check** in `${CLAUDE_PLUGIN_ROOT}/skills/spec/CONTRACT-CHANGE.md`. Write each consumer's results under the contract in Implementation Decisions. A consumer that breaks and is not a touched repo is a question for the developer: add the repo to the spec, or keep the old shape.
2. Start `architect` with `task: breakdown` (model from `alper model architect`). Its brief: `cli` (the CLI path from `alper paths`), `hub`, `spec`, `brainstorm`, `specFile`, `profiles`, `repos`, `consumers` (the results from step 1, or none), `contractChange` (`${CLAUDE_PLUGIN_ROOT}/skills/spec/CONTRACT-CHANGE.md`).
3. When it returns `QUESTIONS`, the spec is missing a decision. Ask the developer in a round by ROUND-FORMAT.md, write the answers into the spec (and `brainstorm.md`), and start `architect` again.
4. Run `alper validate <spec>` and `alper graph <spec>`. When `validate` fails, send `architect` the errors as `feedback`. After 2 failed tries, show the errors to the developer, and ask how to go on. Done when `validate` passes.

## 6. Show the breakdown and ask

Show, for each milestone: its title and goal, the user stories it proves (`stories` in the output of `alper validate`), its acceptance check, its tickets (ID, repo, title, blocked by), and its ticket graph (the mermaid block in `milestone.md`). Run `alper dashboard up`, and give its `url`.

Then ask one question with three options:

- **Approve:** the build may start.
- **Change:** the developer says what to change. Send it to `architect` as `feedback`, word for word, and go back to step 5.3.
- **Reject:** stop here. The spec stays in stage `spec`.

Done when the developer picked Approve or Reject.

## 7. After approval

1. `alper stage <spec> approved`. It validates the breakdown again, and refuses a bad one.
2. `alper branch <spec>`: it creates the spec branch `sdd/<spec>/spec` from the base in each touched repo.
3. For each repo-only ADR in `brainstorm.md`: run `git -C <path> status --porcelain`. When it shows changes, ask the developer to commit or stash them. Tell the developer that the checkout moves, and note the current branch (`git -C <path> branch --show-current`). Check out the spec branch (`git -C <path> checkout sdd/<spec>/spec`), write the ADR file in the repo's `adrDir`, stage it, and commit it with `alper commit --spec <spec> --repo <repo> --skip-checks --subject "<state sentence, for example: Payment API keeps card tokens behind a processor port>"`. `--skip-checks` works only for markdown-only commits. Then switch back to the branch you noted (`git -C <path> switch <branch>`).
4. `alper cost <spec> --json`. It records the planning cost so far in `cost.json`, before the provider deletes old session logs. When `canMeasure` is true, tell the developer the planning cost (`planning.usd`) in one line.
5. `alper estimate <spec>`. When it has `usd`, tell the developer in one line: the build cost estimate (`usd.low` to `usd.high`, median `usd.median`), from how many measured specs, and that planning is not included. When it has no history, say nothing.

Done when `alper status <spec>` shows stage `approved`.

## Amend

A change to an approved spec, also while its build runs. Work already built stays as it is. The CLI decides what is frozen, and refuses a change to it.

1. **Start.** Run `alper amend <spec> start`. It refuses a spec that is not approved, or whose milestones are all done (a change to it is a new spec). It freezes each milestone past `pending` with its tickets, moves the spec to stage `spec` so no build runs, and prints the `frozen` and `open` milestones, `nextMilestone`, and `nextTicket`. Show the frozen and open lists to the developer. When it prints `resumed: true`, an earlier amend stopped partway: tell the developer, and go on at step 3 with the spec as it is. Done when it exits 0.
2. **Ask the change.** When the arguments do not say what changes, ask the developer in one round by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`. Done when you can state the change in one sentence.
3. **Change the spec.** Show the developer each change to `spec.md`, section by section, and the diagrams it changes. Add one bullet to Further Notes: `Amended <YYYY-MM-DD>: <the change in one line>`. Write `spec.md` when the developer confirms. Done when `spec.md` holds each confirmed change.
4. **Cut the open work.** Start `architect` with `task: breakdown`, as in step 5.2, and add to its brief: `amend` (the output of step 1). Its rules:
   - Change, split, or delete the open milestones and tickets. Never touch a frozen file.
   - A change that contradicts frozen work goes into a new ticket that changes the built code.
   - A new ticket goes into an open milestone, or into a new milestone. A new milestone or ticket takes `nextMilestone` or `nextTicket` and counts up from there.
   Then run `alper amend <spec> check`. It runs `validate`, and refuses a frozen file that changed or was deleted, a new ticket in a frozen milestone, and a new ID below `nextMilestone` or `nextTicket`. Send each error to `architect` as `feedback`. Done when `check` exits 0.
5. **Ask.** Show the changes only: each milestone and ticket added, changed, or deleted, and each frozen piece that a new ticket changes. Then ask Approve, Change, or Reject, as in step 6. Reject leaves the spec in stage `spec`: tell the developer that the build cannot run until they approve an amend.
6. **Approve.** Run step 7. `alper stage <spec> approved` runs the amend check again, and ends the amend when it passes. `alper branch <spec>` creates the spec branch in a repo that the amend added.

Done when the spec's stage is `approved` again. Tell the developer the next step: `/alper:build <spec>`.

## Done

Done when the spec's stage is `approved`, each touched repo has its spec branch, and the repo-only ADRs are committed on them. Tell the developer the next step: `/alper:build <spec>`. Nothing has been pushed.
