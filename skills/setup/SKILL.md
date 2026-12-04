---
name: setup
description: Alper setup. Creates the hub for a product (config, commit key rules, repo profiles, glossary, ADR folder), registers each repo with its remote, local path, check commands, architecture, commit prefix, and test mode. A team member who cloned the hub runs it to add only their local repo paths. Use when the developer runs /alper:setup or wants to start using Alper on a product.
argument-hint: "[hub path]"
---

# Setup

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`. Add `--hub <hub>` when the current folder is not inside the hub.

The **hub** is a git repo for one product. It holds the versioned config, one profile for each repo, the glossary, and cross-repo ADRs. Its `.local/` folder is git-ignored and holds the specs and each repo's local path.

Ask decisions in rounds, by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`. Find facts yourself.

## 1. Find or make the hub

1. Look for `alper.yaml` in the argument path, the current folder, or a parent folder.
2. **Hub found:** a team member's clone. Go to step 5 (local paths only). Never change the versioned files unless the developer asks.
3. **No hub:** ask where to put it. Recommend a new folder next to the product repos, named `<product>-hub`. Create the folder and run `git init` in it if it is not a git repo.

## 2. Commit key rules

Ask, as one round:

1. Does the organization require a tracker ID in commit messages? If yes, what is the regex? Offer examples: `^FUNC-\d+$`, `^INC\d{7}$`. Recommend "no key" when the developer has no tracker.
2. Where does the key go? Recommend `{key}: {subject}`. Other common forms: `{key} {subject}`, `[{key}] {subject}`.
3. The ticket ceiling for one milestone. Recommend 6.

Then: `alper hub-init --hub <hub> --product <name> --key-pattern '<regex>' --key-format '<format>' --ceiling <n>`. It writes `alper.yaml`, `repos/`, `docs/adr/`, `GLOSSARY.md`, and adds `.local/` to `.gitignore`. Test the regex on one sample key with `alper key-check <sample>`.

## 3. Register each repo

Ask for the repos of the product: a name (`a-z`, `0-9`, `-`) and the remote URL for each. Then for each repo:

1. Find its local clone: search the hub's parent folder for a folder whose `git remote get-url origin` matches. Ask only when you do not find it.
2. `alper repo-add <name> --remote <url> --path <local path>`. It detects the stack, the check commands, the default branch, commitlint, and theme hints, and writes `repos/<name>.yaml`.
3. Start `explorer` with `task: architecture` for each brownfield repo, in parallel. Get its model with `alper model explorer`, and pass it in the call when the script prints one.
4. Show the profile, with the explorer facts, and ask one round of numbered questions:
   - The check commands: types, lint, tests. Each one must run in the repo. Run `alper checks <name>` to prove it.
   - The architecture, in one to three lines.
   - The commit prefix. With commitlint, recommend `{type}: ` and confirm the type list.
   - For a UI repo: the theme sources (tokens, theme config, component library).
   - **No test runner:** say so plainly. Recommend the default (a test setup ticket in the first milestone that touches the repo). The other option is `testMode: no-tests`: its tickets skip TDD, and its milestones are `unverified`.
5. Write the answers into `repos/<name>.yaml`. The format is in `${CLAUDE_PLUGIN_ROOT}/templates/profile.yaml`.

A greenfield repo (empty, or not created yet) gets a profile with the architecture the developer picks. Recommend the simplest style that fits, and record it as a cross-repo ADR.

## 4. Commit the hub

Show the files. Ask to commit them in the hub repo. When the hub has a `keyPattern`, also ask for the key of this commit, and check it with `alper key-check <value>`. Write the subject and the bullets with the `commit` skill, then:

`alper hub-commit --subject "<subject>" --body "<bullets>" [--key <key>]`

It stages the hub's versioned files, never `.local/`, and applies the hub's key rules. Never push.

## 5. Local paths (every machine)

For each profile in `repos/` with no entry in `.local/repos.yaml`: find the clone as in step 3.1, or ask for the path. Then `alper repo-path <name> <path>`.

## Done

Done when `alper config` shows the key rules, one profile for each repo, and a local path for each repo, and `alper checks <name>` passes or the developer accepted its state. Tell the developer the next step: `/alper:brainstorm`.
