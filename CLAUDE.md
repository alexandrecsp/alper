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

The model decides, and the CLI records, checks, and refuses. The model sends prose on stdin, and the CLI checks its sections before it writes (SPEC.md, **Agents send prose, the CLI writes state**).

Limits:

- Only the CLI writes a state field. A skill or agent that edits one by hand is a bug.
- Do not put judgment in the CLI as a keyword or regex guess, such as "is this a contract change". A wrong guess that exits 0 is worse than a question to the model.
- Each CLI output names the next action in `next`, and each question for the developer in `ask` (SPEC.md, **The CLI's output contract**). A skill runs each `next` and asks each `ask`. When a skill must branch on another field of the output, move that branch into the CLI.
- Each new CLI command gets a test in `tests/` that runs without a model, and an entry in `OPTIONS` in `scripts/alper.mjs`.
- Each file has one writer (SPEC.md, **State**).
