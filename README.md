# Alper

Alper is a Claude Code plugin that works as a software workshop. It takes a product from idea to spec to built code, across many repos, through one pipeline:

1. **Brainstorm** (interactive): a grill in rounds. "What" first, then "How". Prototypes answer the questions that talk cannot settle. In a new product, a clickable sketch shows the product before code exists.
2. **Spec** (interactive): Alper writes the spec, cuts it into milestones (tracer bullets across repos), and cuts each milestone into single-repo tickets. You approve the breakdown.
3. **Build** (autonomous): Alper builds each milestone with TDD, checks each one with an acceptance check, reviews it on two axes, judges the findings, and squashes it into a spec branch in each repo. It stops on any brake. It never pushes. Each call builds one milestone, so each milestone starts in a fresh context: run `/clear`, then `/alper:build` again. `--all` builds every milestone in one call.

The full design is in [SPEC.md](SPEC.md).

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
/alper:brainstorm saved-card # grill: What, then How
/alper:spec 001-saved-card   # write the spec, approve the breakdown
/alper:build 001-saved-card  # build the next milestone without you
/alper:status                # where is it?
/alper:dashboard             # watch it in a local page
```

`/alper:prototype` settles one UI or logic question at any time, for one spec.

## The hub

The **hub** is a git repo for one product. Run Alper from it.

| Path | Versioned | Holds |
|---|---|---|
| `alper.yaml` | yes | The commit key rules (`keyPattern`, `keyFormat`), the milestone ceiling, model overrides, dashboard refresh |
| `repos/<name>.yaml` | yes | One profile for each repo: remote, check commands, architecture, commit prefix, test mode, theme sources |
| `GLOSSARY.md` | yes | The product's words |
| `docs/adr/` | yes | Cross-repo ADRs |
| `.local/repos.yaml` | no | The local path of each repo on this machine |
| `.local/specs/<id>/` | no | The spec, brainstorm record, prototypes, sketch, theme, milestones, tickets, acceptance checks, reviews, follow-ups |
| `.local/dashboard/` | no | The generated dashboard page |

Examples of `alper.yaml` and a repo profile are in [templates/](templates/). A team member clones the hub and runs `/alper:setup` to add only their local paths.

## Branches and commits

- In each touched repo: a spec branch `sdd/<spec>/spec` from the base branch you confirm, and a milestone branch `sdd/<spec>/<M>` from it.
- Each ticket makes one commit on the milestone branch. After review, the milestone squashes into the spec branch as one commit, and its branches are deleted.
- Each commit subject states the new state of the software: `FUNC-1234: Payment API rejects amounts above the credit limit`, never `Add validation`. The hub's `keyFormat` places the key. A repo's `commitPrefix` (for example `{type}: ` for commitlint) goes in front, only when its profile asks for it.
- Alper never pushes, never opens PRs, and never merges into a base branch. You review the spec branches and push them.

## The brakes

The build runs without you after you approve the breakdown. These rules stop it:

1. A ticket cannot commit until its checks pass.
2. A ticket that fails its checks 3 times stops the build.
3. The judge and fix loop runs 2 rounds or fewer.
4. A ticket that needs a decision the spec does not contain stops the build.
5. A cross-repo contract change that the spec does not contain stops the build.
6. A failed acceptance check gets one fix round. A second failure stops the build.

Counters live in the ticket and milestone files, so a resume never resets a brake. To resume: resolve the cause, clear `stopReason` (and reset the counter) in the file, and run `/alper:build` again. Resume stashes uncommitted work; it never discards it.

## Agents

| Agent | Job | Default model |
|---|---|---|
| `explorer` | Finds facts in repos. Extracts a UI theme into the hub. | haiku |
| `architect` | Drafts "How" options, pattern picks, and the breakdown | opus |
| `builder` | Builds one ticket in one repo with TDD. Applies fixes. | sonnet |
| `tester` | Writes the milestone acceptance check from the spec, and runs it | sonnet |
| `spec-reviewer` | Diff against the spec: missing, extra, wrong behavior | sonnet |
| `standards-reviewer` | Diff against the repo profile, pattern picks, and a smell baseline | sonnet |
| `judge` | Gives each finding a verdict: fix, defer, or reject | opus |
| `designer` | Draws one prototype file (wireframe, hi-fi page, sketch, state demo) | sonnet |

Override a model in `alper.yaml`: `models: { designer: opus, judge: opus }`.

## The CLI

The skills call one script for every deterministic step: key and commit message rules, the milestone ceiling, the frontier, the ticket graph, the check gate, squash, resume, the model lookup, the state reader, the dashboard, and the prototype scripts (variant joiner, story trace, gap count).

```
node scripts/alper.mjs help
```

## Tests

```
npm test
```

The tests run without a model. They build a fixture product (a hub and two git repos) and run setup, spec, build, every brake, resume, status, and the dashboard against it.

## Credits

Alper is inspired by [Matt Pocock's skills](https://github.com/mattpocock/skills): the idea → spec → build model, the grill rounds, prototypes (the variant switcher and the logic demo), tracer-bullet tickets, the two-axis review, the module design words in the `patterns` skill (deep modules, seams, the deletion test, and the dependency categories), and the rules for writing documents that agents read (the `writing-for-agents` skill) come from his work. Alper rebuilds these ideas from zero and does not copy his files.

The dashboard ships a copy of [mermaid](https://github.com/mermaid-js/mermaid) (MIT) in [vendor/mermaid/](vendor/mermaid/), so the page works offline.
