# Alper

Alper is a Claude Code plugin that works as a software workshop. It takes a product from idea to spec to built code, across many repos, through one pipeline:

0. **Mockup** (interactive, optional): one offline page on real or fake data that you change in rounds until the rules show in it. It can stay parked as a tool. A harvest later takes one part of it into a spec.
1. **Brainstorm** (interactive): a grill in rounds. "What" first, then "How". With a mockup, it starts from the harvested rules and asks only the gaps.
2. **Spec** (interactive): Alper writes the spec, cuts it into milestones (tracer bullets across repos), and cuts each milestone into single-repo tickets. You approve the breakdown.
3. **Build** (autonomous): Alper builds each milestone with TDD, checks it with a live acceptance check when it has a runtime risk, reviews it on two axes, judges the findings, and squashes it into a spec branch in each repo. It stops on any brake. It never pushes. Each call builds one milestone, so each milestone starts in a fresh context: run `/clear`, then `/alper:build` again. `--all` builds every milestone in one call.

The rules for changing the plugin are in [CLAUDE.md](CLAUDE.md).

## Requirements

- Claude Code.
- Node.js 20 or later (the plugin's scripts have no dependencies).
- Git. Each product repo is a local clone.

## Install

From a clone of this repo:

```
/plugin marketplace add <path to this repo>
/plugin install alper@alper-local
```

## Quick start

```
/alper:setup                 # make the hub, register the repos
/alper:mockup report         # build an idea as a page, change it in rounds
/alper:brainstorm saved-card --mockup report  # take one part of the mockup into a spec
/alper:brainstorm saved-card # grill: What, then How
/alper:spec 001-saved-card   # write the spec, approve the breakdown
/alper:spec 001-saved-card --amend  # change an approved spec; built work stays as it is
/alper:build 001-saved-card  # build the next milestone without you
/alper:status                # where is it?
/alper:dashboard             # watch it in a local page (one local server, many hubs)
/alper:dashboard down        # stop the dashboard server
/alper:hub-sanitization      # secrets in the hub, old specs, stale config
/alper:handoff <focus>       # park a side task for a fresh session
/alper:pull-request feature/x develop  # PR body from any branch to any branch, then gh if you say yes
/alper:improve-codebase      # deepening candidates as an offline HTML review; the one you pick becomes a spec
```

`/alper:handoff` writes a side task that came up mid-phase into one file, so a fresh session picks it up with `/alper:handoff pickup` while this one goes on. `/alper:status` lists the pending ones.

`/alper:pull-request` writes a PR body from any branch to any other branch into one markdown file: a visual Summary (a diagram, a call tree, or a shaped diff), Evidence as a before and an after, and the Merge Danger (a one-way or two-way door, and the blast radius). `alper pr check` refuses a body with a missing section, no door, or a secret. Then it asks whether to open the PR on GitHub with `gh`; once the PR is open, the file is deleted. A hub is optional: with one, the body uses the spec, the glossary, and the ADRs.

`/alper:improve-codebase` maps the whole app and surveys the code that changes most first, or the area you name, or every area with `all`, for shallow modules that could become one deep module. One `architect` reads each focus area. The candidates come as one HTML page that opens offline: a card for each, with a before and an after diagram, a strength, a top recommendation, and the areas that it did not read. It changes no code and asks no design question until you pick. The candidate you pick becomes a new spec with a handoff, so `/alper:brainstorm` designs the deeper interface. A candidate you reject for a lasting reason becomes an ADR. A hub is optional for the review.

`/alper:diagnose` finds the root cause of a hard bug or a slowdown. It builds one command that goes red on the bug, ranks 3 to 5 hypotheses that a test can prove false, changes one variable at a time, and fixes the bug with a regression test at a correct seam. When the failing path crosses repos, an `explorer` reads each other repo. The fix commits through `alper commit`, so the secret scan and the checks run; outside a spec, `--key` gives the commit key.

`/alper:mockup` builds an idea, a screen, a report, or a calculation as one offline page, on real data (a read-only extract, with its snapshot date on the page) or fake data. You react to the page, and the main session changes it and checks it in the browser. Each round records its **decisions** (rules, `D1`, `D2`, ...) and its **checks** (examples verified by hand, `C1`, ...), and a later round can replace or drop them. The page keeps your inputs in `localStorage`. Its **Notes** button lets you draw a rectangle over a part of the page and write a note; the main session reads the notes in the browser (or you copy them into the chat) and takes them into the next round. A small page is one `template.html`; a larger one is pieces in `src/` (`@include`), with every calculation in `src/rules.js`, where `alper mockup check` runs each check's fixture with no browser. For a whole app, one shell mockup holds the layout and shared rules, and each area mockup (`--base <shell>`) takes them with `@include base:<file>`. When you want to build a part, `/alper:brainstorm --mockup <name>` harvests it: you pick the decisions, each check gets a small fixture, and the spec gets them as golden checks for the acceptance check. The builder never copies the mockup's code.

## The hub

The **hub** is a git repo for one product. Run Alper from it.

| Path | Versioned | Holds |
|---|---|---|
| `alper.yaml` | yes | The commit key rules (`keyPattern`, `keyFormat`), the parallel cap (`maxParallelTracks`, default 3), model overrides, dashboard refresh, and optionally the provider, the budget (information only), prices, and `secrets.allow` |
| `repos/<name>.yaml` | yes | One profile for each repo: remote, check commands, architecture, architecture doc path, commit prefix, test mode |
| `repos/<name>.architecture.md` | yes | The draft of a repo's architecture doc, until the doc is on the repo's base branch |
| `GLOSSARY.md` | yes | The product's words |
| `docs/adr/` | yes | Cross-repo ADRs |
| `.local/repos.yaml` | no | The local path of each repo on this machine |
| `.local/mockups/<name>/` | no | A mockup: its record, round log, template, data, page, and fixtures. Outside any spec, so one mockup can feed many specs. |
| `.local/specs/<id>/` | no | The spec, brainstorm record, the harvested fixtures (`fixtures/`), milestones, tickets, acceptance checks, reviews, follow-ups, and the last measured cost (`cost.json`) |
| `.local/archive/<id>/` | no | Specs that `/alper:hub-sanitization` archived |
| `.local/reports/` | no | HTML pages that `alper html build` wrote, such as the architecture review. Without a hub, they go to the OS temp folder. |
| `.local/prs/` | no | PR bodies that `/alper:pull-request` wrote, until the PR is open on GitHub. Without a hub, the body goes to the repo root as `.alper-pr-<branch>.md`, and git ignores it there through `.git/info/exclude`. |
| `.local/handoffs/` | no | Handoffs about work outside a spec (for example a plugin fix found in a build). A spec's own handoffs go in `.local/specs/<id>/handoffs/`. |

Examples of `alper.yaml` and a repo profile are in [templates/](templates/). A team member clones the hub and runs `/alper:setup` to add only their local paths. Run `/alper:setup` on a hub that exists, and pick "Review the hub", to see the options your `alper.yaml` lacks and the keys Alper no longer reads, set a budget (setup measures each spec and suggests one; with no measured spec, it suggests $10 for each milestone and $50 for each spec), add a repo, or fix a check command whose script is gone.

## Branches and commits

- In each touched repo: a spec branch `sdd/<spec>/spec` from the base branch you confirm, and a milestone branch `sdd/<spec>/<M>` from it.
- Each ticket makes one commit on the milestone branch. After review, the milestone squashes into the spec branch as one commit, and its branches are deleted.
- Each commit subject states the new state of the software: `FUNC-1234: Payment API rejects amounts above the credit limit`, never `Add validation`. The hub's `keyFormat` places the key. A repo's `commitPrefix` (for example `{type}: ` for commitlint) goes in front, only when its profile asks for it.
- Alper never pushes, never opens PRs, and never merges into a base branch. You review the spec branches and push them.

## The brakes

The build runs without you after you approve the breakdown. These rules stop it:

1. A ticket cannot commit until its gate passes: a secret scan of the staged lines, then its checks.
2. A ticket that fails its gate 3 times stops the build.
3. The judge and fix loop runs 2 rounds or fewer.
4. A ticket that needs a decision the spec does not contain stops the build.
5. A cross-repo contract change that the spec does not contain stops the build.
6. A failed acceptance check gets one fix round. A second failure stops the build. When the cause is a bug in the check itself, the milestone is marked `unverified` with the reason, and the build goes on.

A `budget:` in `alper.yaml` is information only. `alper budget`, the frontier, and the dashboard show the cost against it, and the build tells you when a milestone or the spec passes it. It never stops the build. It shows nothing when the provider cannot measure cost.

At the end of each milestone and of the spec, `alper decided` lists what the build decided without you: each judge verdict with its reason, each acceptance check the tester picked, and each milestone that a broken check left unverified. A builder decides nothing that the spec lacks (brake 4), so the list is complete. Revert any item you disagree with.

Counters live in the ticket and milestone files, so a resume never resets a brake, and a stop stays until you clear it. To resume:

1. Run `/alper:build <spec>`. It finds the cause of the stop (also from a pending handoff), and asks you one round of options.
2. Pick an option. For brakes 4 and 5, the option holds the decision or the contract, and the build adds it to the spec.
3. The build runs the commands of your option and `alper unblock` with your reason, then goes on. You type no shell command.

Unblock runs only after you pick an option. It resets only the counter of the brake that fired. It records your reason in the file, and the next builder reads it. For brakes 4 and 5 it refuses until `spec.md` changes. Resume stashes uncommitted work; it never discards it.

## Secrets and old specs

- `alper commit` and `alper hub-commit` refuse a staged key, token, private key, or `.env` file. The output masks the value. For a false positive, such as test data, add the path to `alper.yaml`: `node scripts/alper.mjs config-set "secrets.allow=[test/fixtures/**]"`. Only you edit this list; the builder never writes in the hub.
- The standards review checks each trust boundary in the milestone diff against a security checklist (validation, injection, output encoding, access control, secrets, sensitive data, unsafe defaults).
- `/alper:hub-sanitization` checks the hub in one pass:
  - **Secrets** in the files the hub already committed (`alper hub-scan`). A committed secret is leaked: rotate it at its provider, then remove it.
  - **Specs** that are done and merged, or idle for 30 days (`--days N`). You pick which to archive. Archive moves the spec to `.local/archive/` and deletes only the branches whose work is already in the base. Unmerged branches, prototype branches from older versions, and stashes stay, and it tells you why.
  - **Stale config**: repos with no local path, check commands whose script is gone, and options `alper.yaml` lacks. It sends you to `/alper:setup` review mode to fix them.

## Cost

`node scripts/alper.mjs cost <spec>` shows what a spec cost: planning and build, each milestone and phase, each model, and each agent. It reads the provider's own usage records. In Claude Code, these are the session logs in `~/.claude/projects/`. With a provider that cannot read its usage, it says so.

- The prices are API list prices. On a subscription plan, the number is what the API would charge, not what you pay. Override a price with `prices:` in `alper.yaml`.
- `alper estimate <spec>` gives a build estimate from the cost of each ticket in this hub's measured specs. `/alper:spec` shows it after approval.
- Active time leaves out gaps longer than 5 minutes, so time away from the keyboard does not count.
- The Claude Code log format has no documentation. One module reads it ([scripts/lib/providers/claude-code.mjs](scripts/lib/providers/claude-code.mjs)), and a test protects it.

## Agents

| Agent | Job | Default model |
|---|---|---|
| `explorer` | Finds facts in repos | sonnet |
| `architect` | Drafts "How" options, pattern picks, and the breakdown | opus |
| `builder` | Builds one ticket in one repo with TDD. Applies fixes. | sonnet |
| `tester` | Writes the milestone acceptance check from the spec, and runs it | sonnet |
| `spec-reviewer` | Diff against the spec: missing, extra, wrong behavior | sonnet |
| `standards-reviewer` | Diff against the repo profile, pattern picks, a security checklist, and a smell baseline | sonnet |
| `judge` | Gives each finding a verdict: fix, defer, or reject | opus |

Override a model in `alper.yaml`: `models: { architect: opus, judge: opus }`.

## The CLI

The skills call one script for every deterministic step: key and commit message rules, the frontier, the ticket graph, the check gate and the secret scan, squash, resume, unblock, prune, cost and the budget report, the model lookup, the state reader, the dashboard, and the mockup record, build, and harvest.

```
node scripts/alper.mjs help
```

## Tests

```
npm test
```

The tests run without a model. They build a fixture product (a hub and two git repos) and run setup, spec, build, every brake, resume, unblock, status, and the dashboard against it. The cost tests use fake session logs with known token counts.

## Credits

Alper is inspired by [Matt Pocock's skills](https://github.com/mattpocock/skills): the idea → spec → build model, the grill rounds, prototypes (now the mockup), tracer-bullet tickets, the two-axis review, the module design words in the `patterns` skill (deep modules, seams, the deletion test, and the dependency categories), the architecture review of `/alper:improve-codebase` (from his `improve-codebase-architecture`), and the rules for writing documents that agents read (the `writing-for-agents` skill) come from his work. The menu of visuals in `/alper:pull-request` comes from Dex Horthy's `show-me` skill (humanlayer). Alper rebuilds these ideas from zero and does not copy their files.

The dashboard ships a copy of [mermaid](https://github.com/mermaid-js/mermaid) (MIT) in [vendor/mermaid/](vendor/mermaid/), and the dashboard server serves it, so the page works offline.
