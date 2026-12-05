---
name: spec
description: Alper spec. Writes the spec from the brainstorm record with no new questions, confirms each repo's base branch and the spec's commit key, has architect cut it into milestones (tracer bullets) and single-repo tickets, validates the breakdown, and asks the developer to approve, change, or reject it. Use when the developer runs /alper:spec after a brainstorm.
argument-hint: "<spec ID>"
---

# Spec

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`. Run `alper paths <spec>` once, from the hub folder: it gives every path you need, and the CLI path to pass to agents. After that, put `--hub <hub>` after the command and its arguments in each call, so a call works from any folder.

## 1. Check the brainstorm

Read `.local/specs/<spec>/brainstorm.md`. Stop and send the developer back to `/alper:brainstorm <spec>` when:

- `whatConfirmed` is not `true`, or
- Open questions is not empty, or
- a module has no pattern pick, or a cross-repo flow has no contract.

When the spec's stage is `approved` and a milestone has started (`alper status <spec>`), only the milestones in phase `pending` may change. Say so before you go on.

## 2. Write the spec

Every agent in the build reads `spec.md`. Read `${CLAUDE_PLUGIN_ROOT}/skills/writing-for-agents/SKILL.md` first, then write `spec.md` from `${CLAUDE_PLUGIN_ROOT}/templates/spec.md`. Use only what `brainstorm.md`, the glossary, the ADRs, and the prototype verdicts say. **Ask no new questions.** A gap you find here is a brainstorm gap: list it, and send the developer back to brainstorm.

The spec holds:

- Problem Statement, Solution, User Stories (numbered), Implementation Decisions (with the pattern pick and reason for each module, the contracts, and links to ADRs), Testing Decisions (with the test seams and prior art), Out of Scope, Further Notes.
- **Contracts:** pin the new shape of each changed contract by `${CLAUDE_PLUGIN_ROOT}/skills/spec/CONTRACT-CHANGE.md`'s **Pin the shape**.
- **Diagrams**, in mermaid:
  - Required: one **repo map** (`flowchart`): the repos, what each one does in this spec, and the calls between them.
  - Required: one **sequence diagram** for each flow that crosses repos.
  - Optional: a **state diagram** for each entity with a lifecycle (it follows the logic prototype, if any), and an **ER diagram** for schema changes.
- **Prototypes:** a link to each `verdict.md`, relative to `spec.md`, with its verdict in one line.

## 3. Bases and key

Ask one round, by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`:

1. **Base branch for each touched repo.** Run `alper detect <repo path>` for each one. Recommend its `defaultBranch`. Mixed `main`, `master`, and `develop` repos are fine.
2. **Commit key** for this spec, when the hub has a `keyPattern`. Check the answer with `alper key-check <value>`. When it fails, show the error and ask again. Never write a key that fails.

Write `key`, `bases` (a map of repo to branch), and `title` into the frontmatter of `spec.md`.

## 4. Breakdown

1. **Consumer check.** For each cross-repo contract that the spec changes, run the **Consumer check** in `${CLAUDE_PLUGIN_ROOT}/skills/spec/CONTRACT-CHANGE.md`. Write each consumer's verdicts under the contract in Implementation Decisions. A consumer that breaks and is not a touched repo is a question for the developer: add the repo to the spec, or keep the old shape.
2. Start `architect` with `task: breakdown` (model from `alper model architect`). Its brief: `cli` (the CLI path from `alper paths`), `hub`, `spec`, `brainstorm`, `specFile`, `profiles`, `repos`, `consumers` (the verdicts from step 1, or none), `contractChange` (`${CLAUDE_PLUGIN_ROOT}/skills/spec/CONTRACT-CHANGE.md`).
3. When it returns `QUESTIONS`, the spec is missing a decision. Ask the developer in a round by ROUND-FORMAT.md, write the answers into the spec (and `brainstorm.md`), and start `architect` again.
4. Run `alper validate <spec>` and `alper graph <spec>`. When `validate` fails, send `architect` the errors as `feedback`.

## 5. Show the breakdown and ask

Show, for each milestone: its title and goal, its acceptance check, its tickets (ID, repo, title, blocked by), and its ticket graph (the mermaid block in `milestone.md`). Give the dashboard path: `alper dashboard`.

Then ask one question with three options:

- **Approve:** the build may start.
- **Change:** the developer says what to change. Send it to `architect` as `feedback`, word for word, and go back to step 4.3.
- **Reject:** stop here. The spec stays in stage `spec`.

## 6. After approval

1. `alper stage <spec> approved`. It validates the breakdown again, and refuses a bad one.
2. `alper branch <spec>`: it creates the spec branch `sdd/<spec>/spec` from the base in each touched repo.
3. For each repo-only ADR in `brainstorm.md`: check out the spec branch in that repo (`git -C <path> checkout sdd/<spec>/spec`), write the ADR file in the repo's `adrDir`, stage it, and commit it with `alper commit --spec <spec> --repo <repo> --skip-checks --subject "<state sentence, for example: Payment API keeps card tokens behind a processor port>"`. `--skip-checks` works only for markdown-only commits.
4. `alper cost <spec> --json`. It records the planning cost so far in `cost.json`, before the provider deletes old session logs. When `canMeasure` is true, tell the developer the planning cost (`planning.usd`) in one line.
5. `alper estimate <spec>`. When it has `usd`, tell the developer in one line: the build cost estimate (`usd.low` to `usd.high`, median `usd.median`), from how many measured specs, and that planning is not included. When it has no history, say nothing.

## Done

Done when the spec's stage is `approved`, each touched repo has its spec branch, and the repo-only ADRs are committed on them. Tell the developer the next step: `/alper:build <spec>`. Nothing has been pushed.
