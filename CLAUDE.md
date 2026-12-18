# Alper: rules for changing this plugin

## Code decides, the model writes prose

When a step has one correct result that a script can get from the files and git, the CLI (`scripts/alper.mjs`) does it. The model does only the work that needs judgment or language.

Give a step to the CLI when one of these is true:

1. Two correct runs must give the same result.
2. A script can check the result without a model.
3. The result is a status, a counter, an ID, a path, a branch name, a date, or a fixed format.

The CLI owns:

- state fields, counters, and brakes;
- IDs, paths, and branch names;
- the frontier, the ticket graph, and the parallel cap;
- file structure: frontmatter, required sections, tables, and marks;
- the commit message format and the secret scan;
- everything it renders: graphs, status, and the dashboard.

The model owns:

- questions to the developer, options, and recommendations;
- the text of the spec, milestones, tickets, and reviews;
- code;
- findings, verdicts, and their reasons.

The model decides, and the CLI records, checks, and refuses. The model sends prose on stdin, and the CLI checks its sections before it writes (**Agents send prose, the CLI writes state**, below).

Limits:

- Only the CLI writes a state field. A skill or agent that edits one by hand is a bug.
- Do not put judgment in the CLI as a keyword or regex guess, such as "is this a contract change". A wrong guess that exits 0 is worse than a question to the model.
- Each CLI output names the next action in `next`, and each question for the developer in `ask` (**The CLI's output contract**, below). A skill runs each `next` and asks each `ask`. When a skill must branch on another field of the output, move that branch into the CLI.
- Each new CLI command gets a test in `tests/` that runs without a model, and an entry in `OPTIONS` in `scripts/alper.mjs`.
- Each file has one writer (**State and its writers**, below).

## Agents send prose, the CLI writes state

Each part of a hub file that carries state goes through the CLI: frontmatter fields, the Test plan table, the `[x]` marks, the acceptance check's fields and Last run, and a mockup's decision and check tables. An agent sends prose as markdown on stdin (`new-milestone --stdin`, `new-ticket --stdin`, `acceptance write`, `mockup round`). The CLI checks its sections, and that the dashboard can render it, before it writes. Prose stays free text: a script cannot check it, so it gains nothing from fields.

## The CLI's output contract

Each JSON object that a command prints has two lists. `next` holds the caller's steps, in order: a command to run, or an instruction. `ask` holds the questions for the developer. The caller asks each one, does what the answer says, and runs the command again. A command with an `ask` exits 1. A skill says "ask each `ask`, run each `next`", and does not branch on another field of the output. A `<placeholder>` in a `next` command is prose that the caller writes, such as a commit subject.

The CLI refuses an option it does not know. Each command has a fixed list of options (`OPTIONS` in `scripts/alper.mjs`), and `--hub` works with every command. Any other option exits 2, names the options that the command takes, and runs nothing.

## State and its writers

All state lives in files in the hub's `.local/` folder, and in git. There is no database and no separate state file. The files are the index. Git is the proof.

**Each file has one writer.** Parallel agents never write the same file. Subagents return results to the orchestrator, and the orchestrator writes the shared files.

| File | Fields | Written by |
|---|---|---|
| Ticket file | `status`, `attempts` (failed check runs, for brake 2), `commit`, `stash`, `stopReason`, `stopSpec` (a fingerprint of `spec.md` at a brake 4 or 5 stop), `unblocks`; in the body, the Test plan table and the criteria marks | That ticket's `builder` only, through the CLI (`start`, `plan`, `commit`, `block`). The orchestrator writes `stash` and the status reset during resume, when no builder runs, and runs `alper unblock` on the developer's pick. |
| Milestone file | `stories` and `check`, `checkReason` (architect, through the CLI), `phase`, `phases`, `judgeRounds` (brake 3), `acceptanceFixRounds` (brake 6), `verified`, `unverifiedReason`, `squash`, `stopReason`, `unblocks` | Orchestrator only, through the CLI |
| `cost.json` | The spec's last measured cost | `alper cost`, `alper budget` |
| `review.md` | Each finding: ID, axis, text, verdict, reason, fix commit | Orchestrator only, from the reviewer and judge reports |
| Acceptance folder | `check.md` (through `alper acceptance`) and the check's scripts | `tester` only |
| `follow-ups.md` | Deferred findings | Orchestrator only |
| Mockup record: `mockup.md`, `rounds.md`, `mockup.html` | Status, source, extract, snapshot, rounds; the decision, check, and harvest tables; the round log; the built page, with the notes tool at its end | The CLI only (`alper mockup`) |
| Mockup sources: `template.html` or `src/`, `data.json`, the extract, `fixtures/<C>.json` | The page, its data, and the golden check data | The main thread only (the `mockup` and `brainstorm` skills). No agent writes them. |
| A spec's `fixtures/`, and the `## Mockups` section of its `brainstorm.md` | The copied fixtures and `checks.md`; the harvested rule and check IDs | The CLI only (`alper mockup harvest`) |

Counters never reset on resume, and a stop stays until the developer clears it. `alper unblock` resets only the counter of the brake that fired, appends the developer's reason to `unblocks`, and runs only on the developer's pick.
