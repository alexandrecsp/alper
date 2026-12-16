---
name: setup
description: Alper setup. Creates a product's hub and registers its repos, adds local repo paths to a cloned hub, or reviews a hub. Use when the developer wants to start using Alper on a product.
argument-hint: "[hub path]"
---

# Setup

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`. Add `--hub <hub>` when the current folder is not inside the hub.

The **hub** is a git repo for one product. It holds the versioned config, one profile for each repo, the glossary, and cross-repo ADRs. Its `.local/` folder is git-ignored and holds the specs and each repo's local path.

Ask decisions in rounds, by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`. Find facts yourself.

## 1. Find or make the hub

1. Look for `alper.yaml` in the argument path, the current folder, or a parent folder.
2. **Hub found:** run `alper config-review`, then ask one question with two options:
   - **Local paths only** (recommended for a team member who cloned the hub): go to step 5. The versioned files do not change.
   - **Review the hub:** go to **Review mode**. Name the options that `missing` lists, so the developer sees what is new.
3. **No hub:** ask where to put it. Recommend a new folder next to the product repos, named `<product>-hub`. Create the folder and run `git init` in it if it is not a git repo.

## 2. Commit key rules

Ask one question: does the organization require a tracker ID in commit messages? Ask for one sample subject, not a regex. Give each option as a full subject: no key, `FUNC-123: Login works`, `FUNC-123 Login works`, `[FUNC-123] Login works`. Recommend "no key" when the developer has no tracker. Do not ask a separate question about where the key goes.

With a key, run `alper key-derive "<sample>"`. Add `--fixed-width` only when the developer says the tracker IDs always have the same number of digits. Show its `keyPattern` and `keyFormat` in one line. When it fails, show the error and ask for the sample again. Then: `alper hub-init --hub <hub> --product <name> --key-pattern '<keyPattern>' --key-format '<keyFormat>'`. It writes `alper.yaml`, `repos/`, `docs/adr/`, and `GLOSSARY.md`, and adds `.local/` to `.gitignore`.

Then the budget. It is information only: the build shows the cost against it and never stops for it. Run `alper config-review`:

- With a `suggestedBudget` (in a new hub, the default: $10 for each milestone, $50 for each spec), ask one question: set it (recommended), set other values, or no budget. Say that it is a starting point, not a measure of this product, and that Review mode adjusts it from measured cost later. Apply with `alper config-set budget.milestone.usd=<n> budget.spec.usd=<n>`.
- With no `suggestedBudget`, skip the question, and say its `budgetNote` in one line.

Done when `alper config` shows the key rules, and a budget or the developer's "no budget".

## 3. Register each repo

Ask for the repos of the product: a name (`a-z`, `0-9`, `-`) and the remote URL for each. Then for each repo:

1. Find its local clone: search the hub's parent folder for a folder whose `git remote get-url origin` matches. Ask only when you do not find it.
2. `alper repo-add <name> --remote <url> --path <local path>`. It detects the stack, the check commands, the default branch, and commitlint, and writes `repos/<name>.yaml`.
3. Start `explorer` with `task: architecture` for each brownfield repo, in parallel. Get its model with `alper model explorer`, and pass it in the call when the script prints one.
4. Show the profile, with the explorer facts, and ask one round of numbered questions:
   - The check commands: types, lint, tests. Each one must run in the repo. Run `alper checks <name>` to prove it.
   - The architecture, in one to three lines.
   - The architecture doc: the doc that the explorer found, or, without one, a draft from a template (step 3.6). Recommend a draft for a hexagonal repo.
   - The commit prefix. With commitlint, recommend `{type}: ` and confirm the type list.
   - **No test runner:** say so plainly. Recommend the default (a test setup ticket in the first milestone that touches the repo). The other option is `testMode: no-tests`: its tickets skip TDD, and its milestones are `unverified`.
5. Write the answers into `repos/<name>.yaml`. The format is in `${CLAUDE_PLUGIN_ROOT}/templates/profile.yaml`.
6. Set `architectureDoc`:
   - **The repo has a doc:** its path from the repo root.
   - **A draft:** `docs/ARCHITECTURE.md`. Copy `${CLAUDE_PLUGIN_ROOT}/templates/architecture-hexagonal.md` to `repos/<name>.architecture.md` in the hub, and show it. Change it only where the developer asks. Write no file in the product repo: `/alper:spec` commits the draft on the spec branch.
   - **No doc:** empty.

A greenfield repo (empty, or not created yet) gets a profile with the architecture the developer picks. Recommend the simplest style that fits, and record it as a cross-repo ADR.

Done when each repo has a profile, `alper checks <name>` passes for each one or the developer accepted its state, and each `architectureDoc` names a doc in the repo, a draft in the hub, or is empty.

## 4. Commit the hub

Show the files. Ask to commit them in the hub repo. When the hub has a `keyPattern`, also ask for the key of this commit, and check it with `alper key-check <value>`. Write the subject and the bullets with the `commit` skill, then:

`alper hub-commit --subject "<subject>" --body "<bullets>" [--key <key>]`

It stages the hub's versioned files, never `.local/`, and applies the hub's key rules. Never push. Done when the command prints the commit, or the developer said no.

## Review mode (a hub that exists)

Use the output of `alper config-review`. Ask one round, with the current value and a recommendation in each question. Skip a question whose answer cannot change anything.

1. **Commit key rules:** one question. Show the current rules as one sample subject. Options: keep it, or give a new sample subject. For a new sample, run `alper key-derive "<sample>"` and apply its output with `alper config-set`.
2. **Budget (information only):** `config-review` measures each spec first, so the suggestion uses the newest cost. Show the current budget (or "none") and the `suggestedBudget`, with how many specs it comes from (`from`) and its `basis`. Recommend the suggestion when it differs from the current budget; otherwise recommend keeping it. With `from: 0`, say it is the default, not a measure of this product. With no `suggestedBudget`, skip this question, and say its `budgetNote` in one line.
3. **Each `ask` of `config-review`:** one question each, with the recommendation and the command that it names.
4. **Repos:** add a repo, or keep the list.

Then apply only the answers that change something:

- `alper config-set <key=value>...`, for example `alper config-set budget.milestone.usd=10 budget.spec.usd=50`. A value of `null` removes a key, also a stale key (`alper config-set ceiling=null`). It keeps the comment lines at the top of `alper.yaml`.
- An answer to an `ask`: the command that the `ask` names. `profile-set` runs a new check command once in the repo, and writes `repos/<name>.yaml` only when it passes.
- A new repo: step 3 for that repo.

Show what changed, and go to step 4 to commit the hub. Then go to step 5.

## 5. Local paths (every machine)

For each profile in `repos/` with no entry in `.local/repos.yaml`: find the clone as in step 3.1, or ask for the path. Then `alper repo-path <name> <path>`. Done when each profile in `repos/` has a local path in `alper config`.

## Done

Done when `alper config` shows the key rules, one profile for each repo, and a local path for each repo, and `alper checks <name>` passes or the developer accepted its state. Tell the developer the next step: `/alper:brainstorm`.
