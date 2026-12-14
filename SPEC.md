# SPEC: Alper

Alper is a Claude Code plugin that works as a software workshop. It takes a product from idea to spec to built code, across many repos, through one pipeline.

Alper is inspired by Matt Pocock's skills (grill, prototype, to-spec, to-tickets, implement, tdd, code-review, improve-codebase-architecture). It does not call or copy them. It is rebuilt from zero, and the README credits him.

## Glossary

| Term | Meaning |
|---|---|
| **Product** | One system split across repos that change together (for example `web`, `api`, `infra`). |
| **Hub** | A git repo that holds the product's Alper config, repo profiles, glossary, and cross-repo ADRs. Specs live in its ignored `.local/` folder. |
| **Repo profile** | The versioned facts about one repo: remote, check commands, architecture, commit prefix, test mode. |
| **Spec** | One unit of product work, from brainstorm to built code. ID: `<NNN>-<slug>`, for example `001-saved-card`. |
| **Milestone** | A tracer bullet: the smallest slice of the spec that works end to end across repos. ID: `M001`. |
| **Ticket** | One piece of a milestone in exactly one repo. One ticket makes one commit. ID: `T001`. |
| **Frontier** | The tickets (or questions) whose blockers are all done (or settled). |
| **Brake** | A rule that stops the autonomous build. |
| **Acceptance check** | The check that proves a milestone works across repos. `tester` writes it from the spec and runs it. |
| **Commit key** | A tracker ID that the organization requires in commit messages (for example `FUNC-1234`, `INC1243548`). The hub defines its pattern. Each spec has one key value. |
| **Pattern pick** | The design pattern or architecture choice for one module, or "none". |
| **Trust boundary** | A place where code takes data from outside the process: a request, a form, a file, a queue message, an env var, a third-party response. The security checklist checks each one in a milestone diff. |
| **Prototype** | Throwaway code that answers one design question that talk left open. A UI prototype is a set of variants on the app's real page, on a prototype branch. A logic prototype is a state demo: a standalone HTML file in the hub. |
| **Variant** | One structure for the screen in a UI prototype. The variants differ in layout, hierarchy, and primary action, and a switcher flips between them. |
| **Prototype branch** | `prototype/<spec ID>-<name>` in a product repo. It holds a UI prototype's variants as evidence for the verdict, and never merges. |
| **Verdict** | The one-line answer that a prototype gives to its question. |
| **Ontology** | The product's domain as the hub's knowledge records it: concepts, their attributes, relations, states, transitions, rules, and ports, inferred from the code and confirmed by the expert. |
| **Context** | One part of the domain, with its own file in the hub's `knowledge/` folder: `knowledge/<context>.yaml`. One `ontologist` discovers one context. |
| **Concept** | A thing the business names (an order, a cart), with its synonyms and the places it lives in the code. The glossary's terms are the concepts. |

## Problem Statement

A developer works on a product split across several repos. AI coding tools work well in one repo and one session. They do not:

- Keep one plan across repos, with clear order between the repos.
- Separate "what to build" from "how to build it" before code starts.
- Show a new product before any code exists, so that a vague idea becomes concrete.
- Build in small, verified slices without a human watching each step.
- Stop by themselves when they are unsure, instead of guessing.
- Leave a git history that says what the software does, in the repo's own commit rules.
- Resume after a crash without lost or duplicated work.

## Solution

Alper gives the developer a three-stage pipeline, run from the hub:

1. **Brainstorm**: an interactive grill in rounds. "What" first, then "How". Prototypes answer the questions that talk left open.
2. **Spec**: Alper writes the spec, and the developer confirms it. Then Alper cuts it into milestones, and cuts each milestone into single-repo tickets. The developer approves the breakdown.
3. **Build**: Alper builds all milestones without a human. It uses TDD, it reviews and judges each milestone, and it squashes each milestone into a spec branch in each repo. It stops at the spec branch. The developer reviews, pushes, and opens PRs.

```mermaid
flowchart LR
    setup["/alper:setup<br/>hub + repo profiles"] --> brainstorm
    subgraph interactive["Interactive (main thread + developer)"]
        brainstorm["/alper:brainstorm<br/>What → confirm → How<br/>prototypes on demand"] --> spec["/alper:spec<br/>spec → confirm → milestones → tickets"]
        spec --> approve{"Developer approves<br/>breakdown"}
        approve -- no --> spec
    end
    subgraph autonomous["Autonomous"]
        build["/alper:build<br/>milestone by milestone"]
    end
    approve -- yes --> build
    build --> done["Spec branch in each repo<br/>(local, not pushed)"]
    build -. brake .-> stop["Stopped: report"]
    status["/alper:status"] -.-> build
```

### Hub and repos

```mermaid
flowchart TB
    subgraph hub["Hub repo"]
        cfg["Config<br/>(versioned)"]
        prof["Repo profiles<br/>(versioned)"]
        gloss["Product glossary<br/>+ cross-repo ADRs<br/>(versioned)"]
        local[".local/ (ignored)<br/>specs, prototypes, milestones,<br/>tickets, follow-ups, local repo paths"]
    end
    subgraph repos["Product repos (local clones)"]
        api["api<br/>repo-only ADRs"]
        web["web<br/>repo-only ADRs"]
        infra["infra<br/>repo-only ADRs"]
    end
    local -- "paths" --> api & web & infra
    prof -. "describes" .-> api & web & infra
```

## User Stories

### Setup

1. As a developer, I want to create a hub for my product, so that all repos share one plan and one config.
2. As a developer, I want to register each repo with its name and remote URL, so that the hub knows which repos belong to the product.
3. As a developer, I want Alper to find or ask for each repo's local path and keep it in `.local/`, so that the versioned hub works on every machine.
4. As a developer, I want Alper to detect each repo's check commands (types, lint, tests) and let me confirm them, so that the build can gate each commit.
5. As a developer, I want Alper to detect each brownfield repo's architecture and let me confirm it, so that new code follows the existing style.
6. As a developer, I want to set one commit key regex and one key format for the hub, so that all repos follow my organization's tracker rules.
7. As a developer, I want to record a repo's required commit prefix (for example commitlint), so that commits pass the repo's hooks.
8. As a developer, I want Alper to tell me when a repo has no test runner, so that I choose between a test setup ticket and the `no-tests` mark.
9. As a team member, I want to clone the hub and run setup to add only my local paths, so that I share the team's config without editing it. As a developer, I want to run setup again on my hub and review it (the options it lacks, a budget from measured cost or a default of $10 for each milestone and $50 for each spec, new repos, check commands whose script is gone), so that a hub made by an older Alper gets the new options without hand edits. `alper config-review` finds these; `alper config-set` writes `alper.yaml`.

### Brainstorm

10. As a developer, I want Alper to grill me in rounds of questions grouped by category, each with options and a recommended answer, so that I answer fast with letters and can accept every recommendation with "ok".
11. As a developer, I want each round to ask only questions whose prerequisites are settled, so that I never answer a question that a later answer makes useless.
12. As a developer, I want Alper to find facts in the repos by itself, so that it asks me only for decisions.
13. As a developer, I want the "What" phase to end with a summary that I confirm, so that "How" never builds on a wrong "What".
14. As a developer, I want the "How" phase to pick a pattern or "none" for each module, with a reason, so that design choices are explicit and reviewable.
15. As a developer, I want "none" to be the default pattern, and each pattern to need a real variation that exists now, so that the code is not over-designed.
16. As a developer, I want the brainstorm to update the product glossary and cross-repo ADRs in the hub, so that the product's language and decisions persist.
17. As a developer, I want repo-only ADRs to go into that repo on the spec branch, so that each decision lives next to the code it controls.
18. As a developer, I want a change to a brownfield repo's architecture to need an ADR, so that no spec changes the architecture silently.

### Prototype

18a. As a developer, I want a prototype only for a question that talk left open, and only when I pick it, so that Alper never builds a prototype for a question that a plain answer settles.
18b. As a developer, I want a UI question to start with 3 variants that differ in structure, so that I compare real options and not 3 versions of one layout.
18c. As a developer, I want the variants on the app's real page, with its real header, navigation, data, and components, so that I judge them in context and not on an empty page.
18d. As a developer, I want to switch between variants with a floating bar, the arrow keys, and a `?variant=` URL param, so that I compare them fast and can point to one.
18e. As a developer, I want a logic question to become a state demo with free play and guided scenarios, so that I test the model with real cases before it has code.
18f. As a developer, I want later rounds to combine my picks into one new variant, so that the loop narrows to one answer.
18g. As a developer, I want a UI prototype on a `prototype/` branch that never merges, and my checkout back on its branch at the end, so that the evidence stays and main stays clean.
18h. As a developer, I want each decision from a prototype written into the stories, the glossary, or an ADR, so that `builder` sees it as text.
18i. As a developer, I want a prototype loop to stop and ask me every 3 rounds, so that a question that does not converge never becomes a second build.
18j. As a developer of a new product with no app code, I want UI variants as standalone HTML pages in the hub, so that I can still compare structures before code exists.
18k. As a developer, I want to run `/alper:prototype` at any time for one spec, so that I can settle a UI or logic question after the brainstorm too.

### Spec and breakdown

19. As a developer, I want Alper to write the spec from the brainstorm without new questions, so that the spec matches what I decided.
20. As a developer, I want the spec to include the user journey, a module map, and a sequence diagram for each cross-repo flow, so that I see the multi-repo impact at a glance. Each milestone draws its shape, and each ticket its tracer bullet.
21. As a developer, I want Alper to detect each touched repo's default branch and let me confirm the base branch for this spec, so that mixed `main`/`master`/`develop` repos work.
22. As a developer, I want Alper to ask for one commit key value for the spec, and refuse a value that does not match the hub's key pattern, so that bad keys never reach a commit.
23. As a developer, I want the spec cut into milestones that each work end to end across repos, so that integration is proven early and often.
24. As a developer, I want Alper to refuse a milestone with more tickets than the configured ceiling (default 6), so that milestones stay small and reviews stay focused.
25. As a developer, I want each ticket to belong to exactly one repo and fit one fresh context window, so that one builder can finish it in one commit.
26. As a developer, I want tickets to declare blocking edges, also across repos, with provider tickets before consumer tickets, so that no consumer builds against a contract that does not exist.
27. As a developer, I want each milestone to define an acceptance check (an existing e2e test, or a defined script, or else the `unverified` mark), so that I know which milestones are proven.
27a. As a developer, I want a separate `tester` agent to write the acceptance check from the spec before the builders finish, so that the check is not fitted to the code it tests.
28. As a developer, I want Alper to generate a ticket graph diagram for each milestone, so that I can check the blocking edges before I approve.
29. As a developer, I want a repo without tests to get a test setup ticket in its first milestone by default, so that TDD applies everywhere.
30. As a developer, I want to approve, change, or reject the breakdown before the build starts, so that the autonomous part starts from a plan I trust.

### Build

31. As a developer, I want the build to run without me after I approve the breakdown, so that I do other work while it runs.
32. As a developer, I want tickets in different repos to run in parallel and tickets in the same repo to run in sequence, so that the build is fast with no merge conflicts.
33. As a developer, I want each ticket built with TDD at the seams the spec defines, so that each behavior has a test.
34. As a developer, I want each ticket's checks to pass before it commits, so that no milestone branch has a red commit.
35. As a developer, I want the build to stop when a ticket fails its checks 3 times, so that it does not loop.
36. As a developer, I want the build to stop when a ticket needs a decision that the spec does not contain, so that the builder never guesses.
37. As a developer, I want the build to stop when a ticket needs a cross-repo contract change that the spec does not contain, so that repos do not drift apart.
38. As a developer, I want the acceptance check to run after the last ticket of a milestone and before the review, so that the review starts from working code.
38a. As a developer, I want a failed acceptance check to get one fix round and then stop the build if it fails again, so that a broken milestone never reaches review or squash.
39. As a developer, I want a spec review and a standards review to run in parallel on the milestone diff, so that one axis does not hide the other.
40. As a developer, I want the standards review to check the code against the repo profile, the pattern picks, a security checklist, and a code smell baseline, so that design choices are enforced and each trust boundary is checked.
40a. As a developer, I want `alper commit` and `alper hub-commit` to refuse a staged key, token, private key, or env file, so that a secret never reaches a commit. I want a list of allowed paths in `alper.yaml` that only I edit, so that test data does not stop the build and an agent cannot allow its own leak.
41. As a developer, I want a judge to give each finding one verdict (fix, defer, or reject), so that only findings that matter cost build time.
42. As a developer, I want deferred findings written to the spec's follow-ups file, and the judge never creating new tickets or milestones, so that the build cannot grow by itself.
43. As a developer, I want rejected findings recorded with a one-line reason, so that I can audit the judge.
44. As a developer, I want the judge and fix loop limited to 2 rounds before the build stops, so that review cannot loop.
45. As a developer, I want each milestone squashed into the spec branch in each touched repo, and its milestone branches deleted, so that the spec branch has one clean commit for each milestone.
46. As a developer, I want the build to end at the spec branches, local only, so that nothing leaves my machine without my review.

### Commits

47. As a developer, I want each commit subject to state the new state of the software, with the software as the grammatical subject, so that the history reads as a list of capabilities.
48. As a developer, I want the commit key placed by the hub's key format, so that every commit has the shape my organization's tracker expects.
49. As a developer, I want a repo's required prefix added only when the repo profile asks for it, so that repos without commit rules get plain state sentences.
50. As a developer, I want fix commits and squash commits to follow the same rules, so that the whole history is consistent.

### Status and resume

51. As a developer, I want `/alper:status` to show each milestone and ticket state, and the reason for any stop, so that I see where the build is without reading files.
52. As a developer, I want to resume a stopped build, so that work continues from the last good point.
53. As a developer, I want resume to stash uncommitted work instead of discarding it, so that a crash never deletes code.
54. As a developer, I want resume to treat a `done` ticket with a missing commit as `todo`, so that the state on disk always matches git.
55. As a developer, I want brake counters (ticket attempts, judge rounds, acceptance fix rounds) stored in files, so that a resume never resets a brake to zero.
56. As a developer, I want resume to continue from the milestone phase where the build stopped, so that a crash during review does not rebuild or review again.
57. As a developer, I want tickets that already run in other repos to finish when a brake fires, and no new ticket to start, so that a stop never cuts off work in the middle of a change.

### Dashboard

58. As a developer, I want `/alper:dashboard` to open a local HTML page of the pipeline, so that I can follow a build without reading files.
58a. As a developer with many hubs, I want one local dashboard server that serves each hub at its own URL, so that I switch hubs in one browser tab and start or stop one process.
59. As a developer, I want the page to update itself while the build runs, without losing my selection or my scroll position, so that I can watch one ticket.
60. As a developer, I want a stop shown at the top of the page with its brake number and reason, so that I see at once why the build stopped.
61. As a developer, I want to read the spec, each milestone, and each ticket on the page, with their diagrams, so that I do not open markdown files to see the plan.
62. As a developer, I want the ticket graph drawn with one lane for each repo, so that I see cross-repo blocking edges at a glance.
63. As a developer, I want `/alper:status` and the dashboard to show the same data, so that the two never disagree.
64. As a developer, I want the dashboard to work offline and stay on my machine, so that spec content never leaves it.

### Hub sanitization

64a. As a developer, I want `/alper:hub-sanitization` to check the hub in one pass for secrets in committed files, specs that are done or abandoned, and stale config, so that I clean the hub with one command.
64b. As a developer, I want a secret found in a committed hub file reported with the advice to rotate it, so that I do not think that deleting the line is enough.
65. As a developer, I want the skill to list the specs that are done and merged, or idle for a number of days, and let me pick which to archive, so that old specs leave status and the dashboard without a hand clean-up.
66. As a developer, I want prune to delete only the branches whose work is in the base branch, and to keep unmerged branches, prototype branches, and stashes, so that a clean-up never deletes work.
67. As a developer, I want archived specs to keep their IDs, so that a new spec never reuses the number of an old one.

### Handoff

67a. As a developer, I want `/alper:handoff` to write a side task that came up in the middle of a phase (for example a plugin fix found during a build) into one file in the hub's `.local/`, so that a fresh session picks it up later and this session goes on.
67b. As a developer, I want each handoff to keep verified facts apart from assumptions, and the next session to check the assumptions first, so that a belief does not become a false premise.
67c. As a developer, I want `/alper:status` to list pending handoffs until a session consumes them, so that a side task is not lost.

### Knowledge

67d. As an expert, I want the product's domain inferred from the code and the schema files as an ontology (concepts, their attributes, relations, states, and transitions), so that I can read how the product is built, in its own words, without reading code.
67d1. As an expert, I want each business rule inferred as a yes-or-no statement about a concept or a transition, with examples of concrete values, so that I can check each rule by hand.
67e. As an expert, I want each element to show the code it comes from, and rules that look like a bug flagged with the harm they cause, so that I find wrong rules before a customer does.
67f. As an expert, I want to confirm a rule or a relation, mark it wrong with my reason, or add a note, and see it on the page, so that the team keeps one record of what the product must do.
67g. As an expert, I want a new rule checked against the other rules, the concepts, and the code, so that I know before a spec whether it breaks a rule and whether the code already does it.
67h. As a developer, I want the knowledge in the same dashboard as the pipeline, behind a switch, so that I do not open a second page.
67i. As a developer who does not know the product, I want `/alper:knowledge` with no target to list its domain contexts as a catalog ranked by risk, so that I know where to start without reading the whole codebase.
67j. As an expert, I want the contexts that nobody discovered yet shown in grey next to the discovered ones, and a discovered context marked stale when its code moved on, so that I see how much of the product the knowledge covers and how much I can trust.
67j1. As a developer, I want each context's ports (the routes it serves and calls, the events it publishes and consumes, the jobs and webhooks) in the knowledge, so that I see which contexts meet at a contract even when they share no code.
67j2. As a developer, I want brainstorm, spec, and pull request to read the concepts, relations, rules, and ports that a change touches, so that a change to a confirmed rule, a confirmed relation, or a contract with consumers is a question before the build, and a line in the PR's blast radius.
67j3. As a developer, I want the glossary generated from the ontology, and each term that a brainstorm settles recorded as a proposed concept, so that the product's words have one record, also before the code exists.

### Improve codebase

67m. As a developer, I want `/alper:improve-codebase` to show me where shallow modules could become deep ones, in the code that changes most or in the area I name, so that I fix the structure where it pays back.
67n. As a developer, I want each candidate as a card with a before and an after diagram, in a page that opens offline, so that I pick one in minutes, with no design questions before I pick.
67o. As a developer, I want the candidate I pick to become a spec with a handoff for the brainstorm, and a candidate I reject for a lasting reason to become an ADR, so that the refactor goes through the normal pipeline and the next survey does not suggest it again.

### Pull request

67k. As a developer, I want `/alper:pull-request` to write the body of a PR from any branch to any other branch, with or without a hub, so that every PR I open has the same shape.
67l. As a reviewer, I want the body to show the change as a visual, the evidence as a before and an after, and the merge danger as a door and a blast radius, so that I know where to spend my review before I open the diff.
67m. As a developer, I want the body in a file first, and the push and `gh` only after my yes, so that nothing leaves my machine without my choice.

## Implementation Decisions

### Platform and scope

- Claude Code only. Alper uses Claude Code plugins, skills, and subagents.
- Plain git only. Alper never pushes, never opens PRs, and never merges into a base branch. Because of this, v1 does not need GitHub.
- Supports greenfield and brownfield repos.
- A shared plugin: all paths and defaults come from the hub config, never from fixed values in the skills.

### Hub

- The hub is a git repo for one product.
- **Versioned:** the hub config, one repo profile for each repo, the product glossary, cross-repo ADRs, and the knowledge (`knowledge/<context>.yaml` and `knowledge/contexts.yaml`, see Knowledge). `GLOSSARY.md` is generated from the knowledge.
- **Ignored (`.local/`):** specs, milestones, tickets, acceptance checks, follow-ups, archived specs, and the local path of each repo.
- The hub config and the repo profiles are YAML.
- The hub config holds the commit key rules for all repos:
  - `keyPattern`: a regex, for example `^FUNC-\d+$` or `^INC\d{7}$`. Empty means no key.
  - `keyFormat`: a template that places the key, for example `{key} {subject}` or `{key}: {subject}`.
- The hub config can override the model of each agent, in a `models` map, for example `models: { designer: opus, judge: opus }`. See Agents.
- The hub layout is defined in one place, so that moving specs out of `.local/` later changes one path.
- Proposed `.local/` layout, with the spec ID as the folder name:
  - `specs/001-saved-card/spec.md`
  - `specs/001-saved-card/follow-ups.md`
  - `specs/001-saved-card/prototypes/<name>/verdict.md` (the question, where the prototype lives, the round count, the host facts, and the verdict)
  - `specs/001-saved-card/prototypes/<name>/r1.html`, `r2.html`, … (state demos; hub UI variants also have `r1-a.html`, `r1-b.html`, `r1-c.html`, and `data.md`)
  - `specs/001-saved-card/milestones/M001/milestone.md`
  - `specs/001-saved-card/milestones/M001/acceptance/` (the check that `tester` writes)
  - `specs/001-saved-card/milestones/M001/review.md` (findings and judge verdicts)
  - `specs/001-saved-card/milestones/M001/tickets/T001.md`
  - `archive/001-saved-card/` (a spec that prune archived; see Prune)
  - `prs/<repo>--<branch>.md` (a PR body that `/alper:pull-request` wrote; deleted once the PR is open; see Pull request)
  - `reports/<kind>-<stamp>.html`, with `reports/mermaid.min.js` when a page draws mermaid (a page that `alper html build` wrote; see HTML documents)
  - `specs/001-saved-card/handoffs/<date>-<slug>.md` (a handoff about this spec) and `handoffs/<date>-<slug>.md` (a handoff about other work, with `from` naming its origin spec; see Handoff)

### Repo profile

Each repo profile holds:

- The repo name and remote URL.
- The check commands: types, lint, tests.
- The detected (brownfield) or chosen (greenfield) architecture style.
- The required commit prefix, if any (for example a Conventional Commits prefix enforced by commitlint).
- Test mode: default (a repo with no test runner gets a test setup ticket), or `no-tests` (its tickets skip TDD and its milestones are `unverified`).

### Brainstorm

- It runs in the main thread, because subagents cannot talk to the developer.
- It takes the spec ID when it starts, so that prototypes have a folder before the spec exists.
- It works in rounds. Each round asks every question on the frontier, grouped under categories, each with its options and a recommended answer, in the layout of the brainstorm skill's `ROUND-FORMAT.md`. The developer answers with letters (`1B 3A`), or with "ok" to accept every recommendation. Setup and spec ask their questions in the same layout.
- The model never writes a question number. It sends the questions to `alper ask` with no numbers. The CLI numbers them, renders the round, and records it: a round about a spec in its `brainstorm.md`, any other round in the hub's `.local/rounds.md` (the last 20 rounds). `alper answer` reads the letter codes of the reply, gives each question that the reply does not name its recommendation, and skips an only-if question whose condition failed. The model also sends `held`, the open questions that wait on this round, by the keys they wait on. The CLI puts the **keystone** (the question that the most held questions wait on) first, unless that would put an only-if question before the question it names, and keeps at most `roundCap` questions (`alper.yaml`, default 7); the rest return in `deferred` for the next round. The record keeps each held question and the numbers it waits on. In a brainstorm How round, the model may mark a question `assume` when a wrong answer is cheap to undo. The CLI refuses it on a question the developer must always read (no options, the tag What, multi, or Prototype, an only-if link, or a held question that waits on it), shows each assumed question as one line under Assumed after the cap, and gives it its recommendation unless the reply names it. A How question may carry a `flip`: the option that would win, and the fact that would make it win. The ADR that the question decides copies it under Revisit when.
- During "What", a "How" question is parked, and it opens the first "How" round. During "How", a gap in "What" goes back into a round with the `(What)` tag.
- `explorer` finds facts. The developer makes decisions.
- A **domain lens** runs in every round: each domain word in the latest answers is checked against the glossary. A word the glossary avoids, a vague word, an edge between two concepts, or a claim that the code contradicts becomes a question. Each settled term becomes a `proposed` concept with its words to avoid and each repo's own word for it, and the CLI writes its glossary row (see Knowledge).
- "What" runs first. When its frontier is empty, Alper shows a summary and waits for confirmation. Then "How" starts.
- "How" picks a pattern or "none" for each module and each cross-repo contract, from the `patterns` skill.
- Every question goes to the developer in words first. A question that comes back unsettled, about how a screen looks or how a state model behaves, can return with "build a prototype" as one option. That option is never the recommendation, so "ok" never starts a prototype. The `prototype` skill runs only when the developer picks it.
- **Design it twice:** before "How" asks about a module's interface or a cross-repo contract whose shape is open, several `architect` agents each design it under a different constraint (small, flexible, common caller, ports, additive). Their designs become the question's options. The `patterns` skill's `DESIGN-TWICE.md` holds the steps.
- Output: the proposed concepts (and so the glossary) and cross-repo ADRs in the hub, and the prototype records in the spec folder. Repo-only ADRs go in that repo on the spec branch.

### Prototype (`prototype` skill)

- A prototype is throwaway code that answers one question that talk left open. The question decides the shape. It has no tests, no error handling beyond what makes it run, no abstractions, and no persistence.
- It runs when the developer picks the prototype option in a brainstorm round, or runs `/alper:prototype`. The main thread runs the loop and talks to the developer. `designer` writes the code.
- [agents/designer.md](agents/designer.md) is the single source of truth for the `designer` contracts: the brief fields, the switcher, the meta tags for hub variants, and the return block. A change to a contract changes that file first.
- The text is the source of truth. The main thread writes each decision from a prototype into a user story, the glossary, or an ADR. A decision that is only in the prototype never reaches `builder`.
- Checkpoint: every 3 rounds, the loop stops, and the developer picks Settle (the current version is the verdict), Split (cut the question smaller), or Continue (3 more rounds).

| Question | Branch | Where | Output |
|---|---|---|---|
| "What should this screen look like?" | UI | The app's real page, on a prototype branch. Greenfield with no app code: standalone HTML pages in the hub. | The winning variant |
| "Does this logic or state model hold?" | Logic | A standalone HTML file in the hub | The validated pure logic module |

**UI branch**

- `explorer` finds the page that holds the screen, the routing convention, the styling system, the dev command, and the default branch. A new section, card, or step of an existing page goes on that page. A new route, with `prototype` in its path, is the last resort.
- The main thread asks the developer for a clean checkout, records its branch, and creates `prototype/<spec ID>-<name>` from the default branch.
- Round 1 spreads out: 3 `designer` calls run in parallel. Each writes one variant from a different structure brief (layout, hierarchy, primary action), with the repo's own components and the page's real data. Then 1 `designer` call writes the switcher and mounts the variants on the route behind `?variant=`. The switcher is a floating bar with arrows and the arrow keys. It renders only outside production builds.
- The main thread runs the repo's types check, then gives the developer the dev command and the URL.
- The developer reacts, for example "header from B, list from C". Round 2 and later: 1 `designer` call adds a variant that combines the picks.
- Capture: the main thread commits the prototype on its branch, and switches the checkout back. It pushes the branch only when the developer says yes. The branch never merges.
- Greenfield with no app code: 3 `designer` calls write standalone HTML variants in the hub, each a complete page with realistic sample data. A script joins them into one page with a switcher (arrow keys, `?v=`).

**Logic branch**

- 1 `designer` call writes a state demo: one HTML file, opened by double-click, written for a person who does not read code.
  - A pure logic module, with no DOM code, that `builder` can move into the real code later.
  - A state panel with labelled fields that renders again after each click and marks what changed.
  - Free-play buttons, one for each action.
  - One tab for each guided scenario: the happy path, a hard edge case, and an action that must fail.
- The developer's "that must not be possible" moments become rules. The next round puts them into the model.

**`/alper:prototype` command**

- It runs at any time, for one spec. The developer names the spec, or the command takes a new spec ID.
- It never changes an approved spec by itself. If a verdict changes a decision in a spec whose breakdown is approved, the developer runs `/alper:spec` again and approves the new breakdown.

### Pattern catalog (`patterns` skill)

- A plugin skill that guides the spec and the build. It is not stored in the hub or in the repos.
- It covers architecture styles (for example hexagonal, MVC, layered), design patterns (for example strategy, facade, value object), and patterns that sit on a cross-repo contract (for example outbox, idempotent consumer, tolerant reader).
- Each entry has "use when", "skip when", and "how to test it".
- Its `MODULES.md` holds the module design words (module, interface, depth, seam, port, adapter, contract), the deletion test, and the dependency categories that decide what a test fakes.
- When a repo already solves the same problem with a pattern, the pick is that pattern. A repo's own architecture places its parts without a pick.
- It is language-neutral.
- "None" is the default. A pattern needs a reason that names a real variation that exists now.
- In brownfield repos, the current architecture wins. A change to it needs an ADR in that repo.

### Spec

The spec uses this structure: Problem Statement, Solution, User Stories, Implementation Decisions (with the pattern pick and reason for each module), Testing Decisions (with the test seams), Out of Scope, Further Notes.

Each spec also holds:

- An ID: `<NNN>-<slug>`. Brainstorm takes it when it starts. `NNN` is the next free 3-digit number in the hub. `slug` is lowercase `a-z`, `0-9`, and `-`, 12 characters or fewer, with no `-` at the start or end.
- One commit key value for the full spec, validated against the hub's `keyPattern`.
- For each touched repo: the base branch (detected, then confirmed).
- Required diagrams (`skills/spec/DIAGRAMS.md`): the user's journey (or `None: <reason>`), one module map with a subgraph for each touched repo, and one sequence diagram for each flow that crosses repos. Each milestone has a Shape, and each ticket a Tracer bullet with its seam marked. The CLI checks each slot's diagram type, the subgraphs, and the seam mark; the model draws them. The CLI also parses every mermaid block with the plugin's own mermaid (`vendor/mermaid`, the copy the dashboard draws with), in `validate`, `spec-confirm`, `new-milestone`, `new-ticket`, `html build`, and `pr check`, and in `alper mermaid-check <file>...`. A block that does not parse is an error with its line and the fix, and the model draws it again. The parse runs in one child process for each command, because mermaid's parse is async; a block that parsed once is cached by hash, so a check of the same blocks starts no process.
- Optional diagrams: a state diagram for an entity with a lifecycle, and an ER diagram for schema changes.
- A link to each prototype's `verdict.md`.

**The story trace.** The architect cuts the breakdown back from the user stories: each story's end state, then the first milestone whose acceptance check can observe it. Each milestone records the stories it proves (`new-milestone --stories 1,3`, or `none`; `set-ms <spec> <M> stories=...` changes it). `alper validate` refuses a story number that the spec does not have, an open milestone with no `stories`, and a story that no milestone proves. A story that no milestone can prove goes to Out of Scope. A milestone built before the trace has no `stories`: the orphan check is off for that spec, with a warning.

**The spec challenge.** Before the confirm, `spec-reviewer` in mode `challenge` attacks `spec.md` with a fresh context, and with no pointer to `brainstorm.md`, so it does not defend the picks it would find there. It returns the 3 weakest assumptions and the 3 most likely failures, each with its evidence, its mechanism, a warning sign, and a fix. The developer picks one disposition for each in one round: a story covers it, a decision changes, out of scope, a follow-up, or accepted with a reason. The agent never recommends accepted, so `ok` accepts no risk, and an accept with no words goes back as a question until the developer gives the reason. The main thread writes the `## Risks` table; `alper risks <spec>` and `spec-confirm` refuse a row with no evidence, no warning sign, an unknown disposition, or a story that the spec lacks. A risk that a story covers is proved by the milestone that proves the story (the story trace). The build's final report lists the warning signs of the accepted and follow-up risks, because no test proves them.

**Confirm before the breakdown.** The developer reads `spec.md` in chat and on the dashboard before architect cuts it. On Confirm, the main thread runs `alper spec-confirm <spec>`: it checks the title, the key, the required sections, the Journey and the Module map (with a subgraph for each repo in `bases`), `bases`, and the Risks table, then writes `confirmed` (the date) and `confirmedHash` (a fingerprint of the body) into the frontmatter of `spec.md`. `alper new-milestone` refuses a spec with no confirmation, except during an amend, which has its own confirmation. `alper spec-confirm <spec> --check` prints `yes`, `stale` (the body changed after the confirmation), or `no`, and the next step, so a stopped `/alper:spec` goes on from where it stopped. It also sends the developer back to `/alper:brainstorm` when the What is not confirmed. The brainstorm has the same kind of record: when the developer confirms the What summary, `alper what-confirm <spec>` checks that it has numbered user stories, and writes `whatConfirmed: true` and `phase: how` into `brainstorm.md`.

**Amend.** `/alper:spec <spec> --amend` changes an approved spec, also while it builds. `alper amend <spec> start` freezes each milestone past `pending` with its tickets (a fingerprint of each file in `amend.json`), moves the spec back to stage `spec` so no build runs, and prints the next free IDs. `alper amend <spec> drop` deletes an open milestone or ticket and its `blockedBy` edges. `alper amend <spec> check` runs `validate`, and refuses a changed or deleted frozen file, a new ticket in a frozen milestone, and a new ID below the next free one. `alper stage <spec> approved` runs the check again and ends the amend. A change that contradicts frozen work goes into a new ticket that changes the built code.

### Milestones and tickets

- A milestone is a tracer bullet across repos. It has a hard ceiling of tickets, set in the hub config (default 6). There is no minimum.
- A ticket belongs to exactly one repo, fits one fresh context window, and makes exactly one commit.
- Tickets declare blocking edges. Edges can cross repos. Provider tickets (the repo that exposes a contract) block consumer tickets.
- Each ticket has a Test plan table: one row for each clause of each acceptance criterion (criterion number, clause, seam, test, assertion). `builder` writes it before the first test with `alper plan`, as JSON on stdin. The CLI refuses an empty clause, test, or assertion, and a criterion with no row, and then writes nothing. It escapes pipes in cells. `alper commit` checks the plan again; a refusal counts no attempt. `no-tests` repos and `test-setup` tickets skip it. `spec-reviewer` checks that each row's assertion proves its clause.
- A criterion's `[x]` means that a commit which passed the gate proves it. Only `alper commit` sets it, after the gate passes: for each criterion that a Test plan row covers, or for each criterion when the ticket skips the plan. Each move of a ticket back to `todo` (resume, unblock) clears every mark, because that ticket has no such commit.
- **Agents send prose, the CLI writes state.** Each part of a hub file that carries state goes through the CLI: frontmatter fields, the Test plan table, the `[x]` marks, the acceptance check's fields and Last run. An agent sends prose as markdown on stdin (`new-milestone --stdin`, `new-ticket --stdin`, `acceptance write`). The CLI checks its sections, and that the dashboard can render it, before it writes. Prose stays free text: a script cannot check it, so it gains nothing from fields.
- A **contract change** goes expand, migrate, contract (the spec skill's `CONTRACT-CHANGE.md`), because each repo merges and deploys on its own schedule. Before the breakdown, a consumer check reads each consumer repo's call sites on its base branch, and gives each one a result: works, breaks, or unknown. The spec pins the new shape. The expand ticket in the provider blocks one migrate ticket for each consumer that breaks. The step that removes the old shape goes to a follow-up by default, because the provider's spec branch would ship it together with the expand. The final report gives the merge and deploy order.
- Each milestone defines an acceptance check. `tester` picks the first option that works:
  1. An existing e2e test in a repo.
  2. A script that `tester` writes (HTTP calls, CLI calls, a smoke run).
  3. No automatic check is possible: the milestone is marked `unverified`, and the final report shows it.
- `tester` writes `check.md` with `alper acceptance write` (the fields `kind`, `repo`, `command`, `reason`, and the sections What it proves and How to run on stdin), and each result with `alper acceptance result` (the evidence on stdin, kept as is in a code block).
- `tester` writes the check from the spec and the milestone, not from the code. It starts at the milestone start, in parallel with the first builders. While it writes, it reads a product repo only at the spec branch, through git (`ls-tree`, `grep`, `show`): the repo folders hold the builders' new code. It never reads them in write mode.
- The acceptance script spans repos, so it lives in the hub (`.local/`), not in a code repo. This keeps the rule "one ticket, one repo, one commit" true.
- A ticket that builds a prototyped screen or state model links to the prototype's `verdict.md` as a context pointer. `builder` reads the winning variant and builds it again with TDD and the repo's real components. It never merges the prototype branch or copies its code.
- Alper generates a mermaid ticket graph for each milestone from the ticket files.
- Ticket status: `todo`, `in-progress`, `done`, `blocked`.

### State

All state lives in files in the hub's `.local/` folder, and in git. There is no database and no separate state file. The files are the index. Git is the proof.

| File | Fields | Written by |
|---|---|---|
| Ticket file | `status`, `attempts` (failed check runs, for brake 2), `commit` (SHA), `stash` (name, if resume stashed work), `stopReason`, `stopSpec` (a fingerprint of `spec.md` at a brake 4 or 5 stop), `unblocks` (date, brake, old reason, developer's reason); in the body, the Test plan table and the criteria marks | That ticket's `builder` only, through the CLI (`start`, `plan`, `commit`, `block`). The orchestrator writes `stash` and the status reset during resume, when no builder runs. The developer decides `unblocks` and the reset; the orchestrator runs `alper unblock` for them, after they pick an option. |
| Milestone file | `stories` (the user stories its acceptance check proves; architect, through the CLI), `phase`, `phases` (each phase change and its time, for cost), `judgeRounds` (for brake 3), `acceptanceFixRounds` (for brake 6), `verified` (`yes` or `unverified`), `squash` (SHA for each repo), `stopReason` (brake number, text, spec fingerprint), `budgetExtra` and `unblocks` (through `alper unblock`) | Orchestrator only, `alper unblock` only on the developer's pick |
| `cost.json` | The spec's last measured cost | `alper cost`, `alper budget` |
| Review file (`review.md`) | Each finding: ID, axis, text, verdict (`fix`, `defer`, `reject`), reason, fix commit (SHA, for `fix` verdicts) | Orchestrator only, from the reviewer and judge reports |
| Acceptance folder | `check.md` (through `alper acceptance`) and the check's scripts | `tester` only |
| `follow-ups.md` | Deferred findings | Orchestrator only |
| Prototype files (`prototypes/*/*.html`, and the variant files on a prototype branch) | Hub UI variants, state demos, repo UI variants and the switcher | `designer` only. The joiner script writes the joined hub variant page. |
| `verdict.md`, `data.md` | The question, where the prototype lives, the round count, and the verdict; sample data facts for hub variants. The formats are in [skills/prototype/](skills/prototype/). | Main thread only |

Milestone `phase` values, in order: `pending`, `building`, `accepting`, `reviewing`, `judging`, `fixing`, `squashing`, `done`. A new milestone starts as `pending`. A stopped milestone keeps its phase and sets `stopReason`.

**Write rule:** each file has one writer. Parallel agents never write the same file. Subagents return results to the orchestrator, and the orchestrator writes the shared files.

**Counters never reset on resume, and a stop stays until the developer clears it.** At a stop, `/alper:build` finds the cause, asks the developer one round of options, runs the picked option's commands, and then runs `alper unblock <spec> <T|M> --reason "<what changed>"` with the developer's reason. The developer types no shell command, and unblock never runs without their pick. It resets only the counter of the brake that fired (`attempts` for 2, `judgeRounds` for 3, `acceptanceFixRounds` for 6; for 7, `--budget` or `--minutes` raises that milestone's budget), and appends the reason to `unblocks`. The next builder reads `unblocks`. For brakes 4 and 5 it refuses while `spec.md` has its fingerprint from the stop (`--force` skips this check). Status shows how many times each ticket and milestone was unblocked.

### Branches

- In each touched repo, a spec branch starts from that repo's base branch for this spec.
- In each repo that a milestone touches, a milestone branch starts from the spec branch.
- After the review and fixes, the milestone branch is squashed into the spec branch, and then deleted.
- Branch names: `sdd/<spec-id>/spec` for the spec branch and `sdd/<spec-id>/<milestone>` for a milestone branch. Example: `sdd/001-saved-card/spec` and `sdd/001-saved-card/M001`.
- The two names are siblings under `sdd/<spec-id>/`, so git refs do not conflict.

In the diagram below, `spec` is `sdd/001-saved-card/spec`, and `M001` is `sdd/001-saved-card/M001`.

```mermaid
gitGraph
    commit id: "base"
    branch spec
    checkout spec
    branch M001
    checkout M001
    commit id: "T001"
    commit id: "T003"
    commit id: "judge fix"
    checkout spec
    commit id: "squash M001" type: HIGHLIGHT
    branch M002
    checkout M002
    commit id: "T004"
    commit id: "T005"
    checkout spec
    commit id: "squash M002" type: HIGHLIGHT
```

### Build

- `/alper:build` runs without a human after the breakdown is approved.
- Each call builds one milestone, then ends with the next step: `/clear`, then `/alper:build <spec>` again. The next milestone starts in a fresh context, and the files and git hold all the state. `--all` builds every milestone in one call, for a short spec.
- The main thread is the orchestrator. It starts all agents. It never writes code.
- Parallel across repos, sequential in one repo. No worktrees and no merge agent. `maxParallelTracks` in `alper.yaml` (default 3) caps the builders that run at once; `alper frontier` applies it.
- Each ticket: `builder` builds with TDD at the spec's seams, runs the repo's check commands, and commits through the `commit` skill.
- The deterministic logic is in scripts that the skills call: key validation, commit message format check, milestone ceiling, frontier calculation, ticket graph generation, resume reconciliation, the model lookup, the state reader, and the dashboard page builder.

**Brakes.** Each brake stops the build and writes its number and reason to `stopReason` (see State):

1. A ticket cannot commit until its gate passes: a secret scan of the staged lines, then its checks.
2. A ticket that fails its gate 3 times stops the build.
3. The judge and fix loop runs 2 rounds or fewer.
4. A ticket that needs a decision the spec does not contain stops the build.
5. A cross-repo contract change that the spec does not contain stops the build.
6. A failed acceptance check gets one fix round: `builder` gets the failure evidence, then `tester` runs the check again. A second failure stops the build. The review never starts on a milestone that fails its acceptance check.
7. A milestone or a spec that costs more than its budget (`budget:` in `alper.yaml`: `milestone.usd`, `milestone.activeMinutes`, `spec.usd`) stops the build. `alper frontier` and `alper phase` check it, so the check does not depend on the orchestrator. Running builders finish, so the cost can pass the budget by the work that already runs. The brake is off with no budget, and off when the provider cannot measure cost (see Cost).

**Cost.** The provider is the AI tool that runs Alper (`provider:` in `alper.yaml`, else Claude Code when the CLI runs inside it). A provider adapter in `scripts/lib/providers/` reads the provider's own usage records. Only the Claude Code adapter exists: it reads the session logs, splits them by Alper command (planning: brainstorm, prototype, spec; build), and splits the build by milestone and phase with the phase times the CLI records. `alper cost <spec>` writes the result to `cost.json` in the spec folder; status and the dashboard show it, with the time it was measured. It runs after approval in `/alper:spec` (the planning cost), at each milestone end and at the build's end, and in setup's review; with a budget, also at each `frontier` and `phase`. With no records for the spec (old logs deleted), the last `cost.json` stays. `cost.json` is local to each machine, like the logs. `alper estimate <spec>` multiplies the ticket count by the build cost of each ticket in the hub's other measured specs. Raw tokens are not a budget unit: cache reads are most of the tokens and cost little.

**When a brake fires during parallel work:**

- No new ticket starts.
- Tickets that already run in other repos finish: each one passes its checks and commits, or hits its own brake.
- Then the build stops.
- The milestone's `stopReason` keeps the first brake. A brake that fires while other tickets finish goes to that ticket's own `stopReason`.

This loses no work, and brake 1 stays true: no ticket is cut off with a half-done change.

**Milestone end:**

```mermaid
sequenceDiagram
    participant O as Orchestrator (main thread)
    participant T as tester
    participant B as builder
    participant SR as spec-reviewer
    participant ST as standards-reviewer
    participant J as judge
    par Acceptance check and tickets
        O->>T: Write acceptance check from spec + milestone
        T-->>O: Check ready, or "unverified" + reason
    and
        loop Frontier tickets (parallel across repos)
            O->>B: Build ticket Tn (one repo)
            B-->>O: Commit SHA, or blocked + reason
        end
    end
    O->>T: Run acceptance check
    T-->>O: Pass, or fail + evidence
    opt Check failed (brake 6)
        O->>B: Fix, with failure evidence (one round)
        B-->>O: Fix commits
        O->>T: Run acceptance check again
        T-->>O: Pass, or fail: stop the build
    end
    par Two review axes
        O->>SR: Milestone diff + spec
        O->>ST: Milestone diff + repo profile + pattern picks + security checklist + smell baseline
    end
    SR-->>O: Spec findings
    ST-->>O: Standards findings
    O->>J: All findings
    J-->>O: fix / defer / reject per finding
    O->>O: Write defers to follow-ups.md, rejects with reasons
    opt Findings to fix (2 rounds or fewer)
        O->>B: Fix findings
        B-->>O: Fix commits
    end
    O->>O: Squash milestone into spec branch in each repo, delete milestone branches
```

**Decided for you.** `alper decided <spec> [M]` reads `review.md` and `check.md`, and lists each choice the build made without the developer: each verdict with its reason, and each acceptance check (its kind, its command, or the reason it is unverified). The build shows it at each milestone end and in the final report. It only reads; the files stay the record.

**Judge verdicts:**

- **fix**: `builder` fixes it in this milestone.
- **defer**: written to `follow-ups.md` in the spec. The judge never creates tickets or milestones.
- **reject**: dropped, with a one-line reason recorded.

### Resume

```mermaid
stateDiagram-v2
    [*] --> todo
    todo --> in_progress: builder starts
    in_progress --> done: checks pass, commit, SHA recorded
    in_progress --> blocked: brake
    blocked --> todo: developer resolves, alper unblock
    in_progress --> todo: resume finds uncommitted work (stashed)
    done --> todo: resume finds SHA missing in repo
    done --> [*]
```

- The ticket files are the index. Git is the proof.
- `done` with a SHA that exists in the repo: complete.
- `done` with no SHA, or a missing SHA: back to `todo`.
- `in-progress` with uncommitted changes: stash, record the stash name in the ticket, back to `todo`.

**Milestone resume, by `phase`:**

| Phase at stop | Resume action |
|---|---|
| `pending` | Create the milestone branches, set `building`, and start the frontier. |
| `building` | Reconcile the tickets (rules above), then continue the frontier. |
| `accepting` | Run the acceptance check again. `acceptanceFixRounds` keeps its value. |
| `reviewing` | Run both reviews again. A review result is written to `review.md` only when both reviews return. |
| `judging` | Run the judge on the findings in `review.md` that have no verdict. |
| `fixing` | Stash uncommitted changes. Send `builder` the `fix` findings with no fix commit. `judgeRounds` keeps its value. |
| `squashing` | For each repo: if the squash SHA is recorded, skip it. If the milestone branch has no diff against the spec branch, the squash landed: record the spec branch head. Otherwise, squash. Delete the milestone branches last. |

### Commits (`commit` skill)

- The subject is a present-tense sentence that states the new state of the software. Its grammatical subject is a part of the software, never the developer.
- A subject that starts with "Add", "Fix", "Update", "Refactor", "Change", or "Handle" is wrong.
- The final message is `keyFormat` applied to the key and the subject, plus the repo's required prefix if the profile has one. No trailers.
- The subject is short and plain: 60 characters or fewer, so the first line with a key stays within git's usual 72. It names the main change only.
- The body is optional: a bullet list of the details (what else changed, why, constraints), 6 bullets or fewer, 100 characters or fewer each.
- Ticket commits, fix commits, squash commits, and hub commits all follow these rules. A squash commit describes the repo after the milestone.
- Hub commits (config, profiles, glossary, ADRs) go through `alper hub-commit`, with the hub's key rules: the key comes from `--key`, or from a spec's key with `--spec`. The hub has no prefix, and `.local/` is never committed.

| Bad | Good |
|---|---|
| Add validation to payment endpoint | Payment API rejects amounts above the credit limit |
| Fix login bug | Login form shows an error for a wrong password |
| Refactor user service | User lookup goes through one repository |
| Address review findings | Payment API returns 422, not 500, for amounts above the limit |

Example with key and format `{key}: {subject}`: `FUNC-1234: Payment API rejects amounts above the credit limit`

### Agents

The main thread is the orchestrator. Every subagent starts with a fresh context and gets context pointers (spec, tickets, profiles), not copies.

| Agent | Job | Writes code | Default model tier |
|---|---|---|---|
| `explorer` | Finds facts in repos, the page that will host a UI prototype, and the entry points of one inventory area for the catalog. Never changes a file. | No | Strong general |
| `architect` | Drafts "How" options, pattern picks, and the milestone and ticket breakdown | No | Strongest |
| `builder` | Builds one ticket in one repo with TDD, runs checks, commits. Also applies judge fixes. | Yes | Strong general |
| `tester` | Writes the milestone acceptance check from the spec, and runs it at milestone end. Never edits product code. | Only acceptance checks in the hub | Strong general |
| `spec-reviewer` | Compares the milestone diff with the spec: missing, extra, and wrong behavior | No | Strong general |
| `standards-reviewer` | Compares the milestone diff with the repo profile, pattern picks, security checklist, and smell baseline | No | Strong general |
| `judge` | Gives each finding a verdict: fix, defer, or reject | No | Strongest |
| `designer` | Writes one piece of a prototype from a brief: a UI variant, the variant switcher, or a state demo. Returns the files it wrote. Never talks to the developer. | Only prototype code: on a prototype branch, or in the hub | Strong general |
| `ontologist` | Infers the ontology of one domain context from the code and the schema files: concepts, relations, states, rules with examples, and ports, with suspects and findings for the developer. One for each context, in parallel. | No: only its context file in the hub's `knowledge/` | Strongest |

- Each agent's default model is the `model` field of its file in the plugin's `agents/` folder. That field is fixed when the plugin installs.
- The hub config's `models` map overrides the default. Each time the main thread starts an agent, a script gives it the model: the map entry, or nothing if the agent has no entry. The main thread passes that model in the call. With nothing, the agent uses its default.
- An agent that always applies a skill preloads it with the `skills` field of its file: `builder` (tdd, commit, patterns), `architect` (patterns, writing-for-agents), `spec-reviewer` (review), `standards-reviewer` (review, patterns), and `judge` (judge-rules). Its brief does not repeat the skill's path.
- Five agents set `effort: medium`: `architect`, `judge`, `spec-reviewer`, `standards-reviewer`, and `ontologist`. The others take the session's effort.
- `architect` also surveys one focus area for `/alper:improve-codebase` (`task: survey`): it reads the code and returns deepening candidates, and writes nothing.
- Only `builder` writes product code. `tester` writes only acceptance checks, and only in the hub. `designer` writes only prototype code, on a prototype branch or in the hub; that code never merges. `ontologist` writes only its own context file in the hub's `knowledge/`. `explorer` writes nothing.
- `standards-reviewer` checks each trust boundary in the diff against the security checklist, and the diff against the smell baseline (Fowler, _Refactoring_, ch. 3). Both lists live in the `review` skill. The checklist is part of the standards axis, not a third axis, so the review stays at two agents. The judge leans to `fix` for a security finding with evidence.

### Secret scan

- `alper commit` and `alper hub-commit` scan the staged change before they commit. The scan reads only the added lines, and the names of added files.
- The rules aim at few false positives: private keys, the token shapes of AWS, GitHub, GitLab, Slack, Stripe, Google, Anthropic, OpenAI, and npm, a password in a URL to a host that is not local, a secret-named assignment with a random value, and env and key files (`.env`, `*.pem`, `id_rsa`). A template such as `.env.example` passes.
- In `alper commit`, the scan is part of the gate (brake 1). A hit counts one attempt, so a false positive ends in brake 2, not in a loop. In `alper hub-commit`, a hit unstages the file and commits nothing.
- `secrets.allow` in `alper.yaml` lists path globs that the scan skips. `builder` never writes in the hub, so only the developer can allow a path.
- The output masks each value: the first four characters and the length.
- The scan has no dependencies. It is not a full secret scanner; a team that needs one adds it to the repo's own hooks.

### Hub sanitization (`hub-sanitization` skill)

- The skill runs three checks and shows one report: `alper hub-scan` (the secret scan of every file the hub tracks at HEAD, not its history), `alper prune` (specs to archive), and `alper config-review --no-budget` (stale repos and missing options, with no cost measure).
- It changes only one thing by itself: it archives the specs that the developer picks. For a secret, it tells the developer to rotate it first. For stale config, it sends the developer to `/alper:setup` review mode, which owns the config.
- `alper prune` lists the candidates: a done spec whose spec branches are in the base in each repo, and any other spec with no write in its folder for `--days` days (default 30). `cost.json` does not count as a write.
- A branch is in the base when the local or `origin` base holds its commits, or when a merge of it into the base changes nothing (a squash merge on the remote).
- `alper prune <spec>...` archives each spec: it moves the folder to `.local/archive/`, and deletes the spec's `sdd/<spec>/*` branches that are in the base and not checked out. It keeps unmerged branches, `prototype/<spec>-*` branches (they never merge), and `alper/<spec>/` stashes, and reports each with the reason.
- It refuses a running spec with a write in the last day, unless `--force`: a build may be live.
- Archived IDs stay taken. The CLI never decides alone: the `hub-sanitization` skill shows the candidates and the developer picks.

### Handoff (`handoff` skill)

- A handoff is one markdown file with frontmatter (`created`, `spec`, `from`, `phase`, `focus`, `consumed`) and the sections Goal, Verified, Assumed, Next step, Suggested skills, and optional Pointers.
- It lives in `.local/`, never in a commit. A handoff about a spec goes in the spec folder, and prune archives it with the spec. A handoff about other work goes in `.local/handoffs/`.
- `alper handoff write` refuses a missing section or a secret (the same rules as the commit scan), and then writes nothing. `list` shows pending handoffs; `consume` marks one as picked up.
- Writing a handoff changes no build state. The build asks nothing while it runs; at a stop, it reads a pending build handoff of its spec to find the cause, and consumes it after the unblock; the brainstorm offers a pending handoff of its spec.
- The handoff points to specs, tickets, commits, and diffs. It never copies them.

### Pull request (`pr` skill)

- The body has three sections, in order: **Summary** (the smallest visual that shows the change: pseudocode, a call tree, a component tree, a file tree, Mermaid, or a shaped diff), **Evidence** (a before and an after, or "No evidence" with the reason), and **Merge Danger** (`**Door:** one-way|two-way` with its reason, and `**Blast Radius:**` with the consumers that can break). The shape comes from Matt Pocock's `pr` skill; its menu of visuals comes from Dex Horthy's `show-me`.
- Evidence stays, because the agent that wrote the change also grades its door. Without a before and an after, the reviewer reads only a claim. When unsure, the skill writes one-way: a wrong one-way costs less than a wrong two-way. A spec decision or an ADR that names a change one-way wins over the skill's list.
- Any head, any base, in any git repo. A hub is optional. With a hub, `alper pr context` puts the body in `.local/prs/`, and points to the spec (when the head is `sdd/<spec>/...`), the repo profile, the glossary, and the ADRs. Without a hub, the body goes to the repo root as `.alper-pr-<branch>.md`, and the CLI adds that pattern to `.git/info/exclude`, which is local and never versioned.
- `alper pr check` refuses a missing section, the wrong order, a door that is not one-way or two-way, an empty blast radius, and a secret (the same rules as the commit scan). A PR body is public on GitHub, so the scan runs before `gh`.
- The skill writes only the file until the developer answers one question: open, open as a draft, update the open PR, or keep only the file. One yes covers the push of the head and `gh pr create`. It never force-pushes; a remote that is ahead or diverged stops it. When `gh` exits 0, the file is deleted. The build still never pushes or opens a PR: only the developer starts `/alper:pull-request`.

### Improve codebase (`improve-codebase` skill)

- A survey for **deepening candidates**: places where shallow modules could become one deep module, by the words and the deletion test of the `patterns` skill's MODULES.md (with **locality** and **leverage**). The idea and the report's shape come from Matt Pocock's `improve-codebase-architecture`.
- It changes no code and asks no design question before the developer picks. Its one decision is which candidate goes into a brainstorm. (Users of the original found its grill too eager: one idea, then many questions. Here the grill is the brainstorm, which the developer starts.)
- **Focus.** A direction from the developer wins. A spec ID makes the focus the modules that the spec changes. With neither, `alper hotspots` cuts the whole app into areas (the inventory's cut, tests, docs, and dot folders left out), ranked by their commits in 90 days, because a deeper module pays back where the code keeps changing. It also lists the biggest folders with no change, because a shallow module that every caller goes through changes rarely and still costs the most. The survey takes up to 6 areas, hot ones first, or every area when the developer says `all`. The review's coverage section lists each area that no agent read, so nobody takes the page as a clean bill for code nobody read.
- **Survey.** One `architect` (`task: survey`) for each focus area, in parallel. Each returns candidates with their facts, the deletion test's result, a dependency category, and a strength. The main thread merges, drops, keeps 3 to 6, and picks the top recommendation.
- **Report.** One HTML page of kind `architecture-review` (see HTML documents): a card for each candidate with a before and an after diagram, and the top recommendation.
- **Pick.** One round (`alper ask --title "Improve · Pick"`): which candidate goes into a brainstorm, and which candidates the developer rejects for good. A rejection with a reason that a later survey needs becomes an ADR.
- **Hand off.** With a hub, the picked candidate's `id` becomes a new spec (`alper spec-new`), with a pending handoff (`--phase improve`) that `/alper:brainstorm` offers. The brainstorm's "What" settles which behavior stays the same, and its "How" designs the deeper interface twice. With no hub, the skill shows the candidate in chat and offers `/alper:setup`.
- A hub is optional for the survey and the report, as for `/alper:pull-request`.

### HTML documents (`html` skill)

- A page that a person reads, such as the architecture review. The model writes only the body (sections, cards, diagrams) by the `html` skill's components and the template of its kind. `alper html build <kind> --title T` checks the body, wraps it in the page shell (`templates/html-shell.html`), and writes it.
- The page works offline, by double-click: no CDN, like the dashboard. Users of the original report saw it break with no error when a hook or a proxy blocked its CDN. When the body draws mermaid, the CLI copies the plugin's own mermaid next to the page.
- The CLI owns the fixed parts: the shell and its CSS (the dashboard's colors), the header and the legend, each candidate's strength badge (a glyph and a label, never color alone), and the path: `.local/reports/<kind>-<stamp>.html`, or the OS temp folder with no hub.
- It refuses, and writes nothing: a script, a `<link>`, a frame, or a form; an event handler; a `src` or CSS `url()` that is not a `data:` URL; an `@import`; a secret (the commit scan's rules); and each part that the kind needs. For `architecture-review`: the candidates section, each candidate's slug `id`, title, strength, files, before, after, problem, solution, and wins, and exactly one top link to a candidate.
- Kinds: `architecture-review`, and `doc` (no fixed parts) for any other page. A new kind adds its checks to `scripts/lib/html.mjs` and its template to the `html` skill.

### Knowledge (`knowledge` skill)

- The knowledge is the product's **ontology**: one YAML file for each domain **context** in the hub's `knowledge/` folder, versioned, so the team shares it. The file format is documented at the top of [scripts/lib/knowledge.mjs](scripts/lib/knowledge.mjs), and [mockups/knowledge/checkout.yaml](mockups/knowledge/checkout.yaml) is its example. It replaced Gherkin features: a rule needs its examples and its evidence, not the Given/When/Then syntax, and a feature had no place for the concepts that many rules share. No hub held expert decisions in features, so nothing was migrated.
- The sources are the application code and the schema files that the repos version: migrations, ORM models, schema files, and enums. A live database is not a source: it would bring credentials and production data into the hub. (NVIDIA's Auto Ontology proves an inferred relation by running its join on the database; here the CLI proves only that the evidence exists, so a relation's `confidence` says how sure the ontologist is.)
- The **expert** is the person who knows how the product must behave: a PO, an analyst, or a domain specialist. The knowledge has two readers, the expert and the developer.
- The **elements** are the concept, the attribute, the relation, the state, the transition, the rule, and the port. Each element except the port has an `id`, a status, a `confidence` (`high`, `medium`, `low`), and evidence. The status is one of `inferred` (the default), `confirmed`, `wrong`, or `proposed`.
- A **concept** is a thing the business names (an order, a cart, a coupon), with its `kind` (`entity`: a thing with an identity that lasts; `value`: a measure or description with no identity of its own; `event`: a thing that happens at a moment; `role`: a part that a person or a system plays), its synonyms (each repo's own word), the words to avoid, the terms it is not to be confused with (`distinct`), and the places it lives in the code and the schema. A **relation** joins two concepts, with a name and a cardinality; `to` names a concept of the same context, or `<context>/<concept>` in another one. A **transition** moves a concept from one state to another, with its trigger.
- The **rule** is a yes-or-no statement `about` a concept, an attribute, or a transition, with at least one example. An example has a `case`, the inputs under `given`, and the outcome under `then`, each a block map of concrete values (amounts, dates, statuses), so the expert can check it by hand. `suspect: true` is a flag on top of a rule's status, and its `suspects` lines say why. A rule's `tests` lines name the test cases that check it, in the evidence format, and `knowledge check` reads them as it reads the evidence. A rule's `confidence` is `high` only with a `tests` line (the check refuses it otherwise), `medium` when the whole path was read and no test checks it, and `low` when a step is inferred. The model's own sense of certainty gave `high` to nearly every element in the first real run, so the word now rests on a fact the CLI can check.
- The expert reviews rules and relations, suspects first. Concepts, attributes, states, and transitions stay `inferred` unless the expert asks to review them: a review of every element would multiply the rounds, and the expert answers a rule with yes or no more easily than a concept.
- A suspect sign stands unless the code base shows intent: a test that asserts the behavior, a comment, an ADR, or an expert note. A reason that the agent can imagine is not evidence; it goes in a note next to the suspect line. (From the second sample: a price that two paths read differently became a note, because a reason was imaginable.)
- An element has two readers. `notes` hold questions for the expert and the expert's words. `dev` lines hold code to fix that leaves the rule as it is: a guard that only the client applies, a screen that offers what the server refuses. The expert cannot decide it. The line names its reader, not its kind, so a new kind of finding has a place; the harm in its text says how serious it is. The dashboard and the discovery report show the two apart.
- A finding in another context's code goes to that context's `leads` in `contexts.yaml`, in the evidence format, so `knowledge check` keeps it true and that context's discovery reads it.
- Each evidence line names its **code unit** (`repo:path:line [Unit] note`), in the notation of its language (`Class#method`, `pkg.Type.Method`, `Module.fun/2`, `function`). The graph links elements by code unit, not by file, so that two rules meet only where they share logic.
- The **catalog** (`knowledge/contexts.yaml`) lists the product's contexts with a risk (`high`, `medium`, `low`), the signals behind it, up to 5 entry points with their code units, and the candidate concepts. `explorer` (`task: catalog`) lists the concept candidates of one area by the code's own names (models, entities, tables, enums, migrations) with its entry points, and counts the signals; the main thread merges the same candidate across areas and repos, cuts the contexts, and ranks them, and the developer corrects the cut. A context's id is its file's name. The catalog holds no rules: it is the map of what to discover next.
- `alper knowledge inventory` cuts the repos into **areas** before the catalog explorers run, so no explorer reads a whole product. It uses only facts that hold in any stack: the files git tracks, their lines, test files by common name conventions, doubt comments, and commits in 90 days. It finds no entry points, because that needs each stack's idioms. Areas hold logic files only (no tests, docs, styles, or dot folders); schema formats stay, because they declare concepts. A folder over the line budget splits into its sub-folders, and small folders of the same parent pack together. Each area has an id (`A1`, ...) and a file count, so a catalog explorer can report what share of its area it covered.
- A **port** is a place where a context meets code outside it: `<in|out> <kind> <name> [@system] | <evidence>`, in the context's `ports` list, and in `contexts.yaml` (the `in` ports of the entry points, from the catalog). The kinds are `http`, `event`, `rpc`, `graphql`, `job`, and `webhook`. Tables are not ports: a shared table is a concept that two contexts relate to. The ontologist finds the ports and writes each name as its peer sees it (the full path, the topic on the wire), because only judgment can resolve a mount prefix or a constant. The CLI writes each name one way (the method in capitals, each path parameter as `{}`), so two peers meet at one port node in the graph. `knowledge check` checks each port's evidence, and warns about each port with no peer in the hub: an `in event` that no context publishes, or an `out` port that no context serves. An `in` route, operation, webhook, or job needs no peer, and an `@system` port lives outside the hub. The warning is not an error: until most contexts are discovered, most ports have no known peer.
- `alper knowledge impact` maps a change to the knowledge: a diff of one repo (`--repo <name> --diff <base>...<head>`), or files, code units, and ports. It returns the concepts, relations, and rules that the change touches (`match`: `line`, `unit` by git's function context of a hunk, or `file`), the ports with the contexts on each side, the grey contexts on the same code, the stale contexts, and the parts that no knowledge covers. It matches; the reader decides what a match means. `/alper:brainstorm` turns a touched `confirmed` rule or relation into a question, `/alper:spec` lists the rules it changes and keeps under `### Rules`, the contract's consumer check starts from the port's contexts, `spec-reviewer` reports a milestone diff that changes a rule the spec keeps, changes a `confirmed` rule the spec does not list, or leaves a rule the spec changes as it was, and `/alper:pull-request` puts the touched rules, relations, and the port's contexts in the blast radius. Brainstorm and spec are the first readers: the ontology pays when the brainstorm asks the right domain questions and the spec uses the domain's terms.
- The **glossary** is generated. The CLI writes `GLOSSARY.md` from every concept that is not `wrong`: the term, its kind, its definition, the words to avoid, each repo's own word, the terms not to confuse it with, and its status, so a reader sees which terms the expert confirmed. (Most concepts stay `inferred`, because the expert reviews rules and relations.) When a brainstorm settles a term, it records it with the CLI as a `proposed` concept in the context the developer names, so a greenfield product has its terms before its code. The next discovery of that context finds the concept in the code, or leaves it `proposed`.
- A context that is not discovered is a grey node, linked to the code units of its entry points, so it meets the elements that already use them. A context whose repo commit differs from its `repos` line is **stale**.
- One `ontologist` agent (opus, `effort: medium`) discovers one context end to end: it maps the context, reads each unit and schema file, and writes the concepts, relations, states, rules, and ports, by `skills/knowledge/CONTEXT.md`. Several contexts run in parallel. The elements and the suspects are judgment, so they need the strongest model, but they do not need the main thread: one context's elements depend only on its own code. Each agent writes only its own context file. The main thread is the one writer of `contexts.yaml`: it merges the agents' leads and the concepts that two contexts both claim, runs the check on all files, and reports. The cost: the main thread did not read the code, so it reads a context's evidence before it answers a question about that context. A lead for a context in the same batch waits for that context's next discovery.
- The skill has no subcommands. It reads the intent from the developer's words, or asks it in a round by the brainstorm's round format, with a recommendation from the hub state (no catalog, contexts not discovered, stale contexts, rules and relations to review).
- `alper knowledge check` checks each file's structure (the fields, the statuses, unique ids, a rule with an example, a relation's target) and each evidence line against the local repos: the file, the line, and the unit name must be there. A relation whose target is in no context is a warning, as a port with no peer is. A repo that moved on since the file was inferred is a warning. `alper knowledge set <context>/<element>` changes an element's status, flag, or notes in place. `alper knowledge propose <context>/<concept>` records a term from a YAML map on stdin (name, kind, definition, synonyms, avoid, distinct, notes) as a `proposed` concept: it creates the context's file when the context is new, replaces a concept that is still `proposed`, and refuses one that the code holds. A context of `proposed` concepts only needs no `repos` line. `alper knowledge glossary` writes `GLOSSARY.md`; `set` and `propose` write it too. It refuses while a context file has an error, so the glossary never drops a file's terms with no sign.
- The page is read-only. The expert's decisions go through `/alper:knowledge` in a Claude Code session, as a review round: one question for each rule or relation, suspects first. Its recommendation is always "no decision now", so `ok` confirms nothing; only the expert's answer does.

**Open: from one sample.** The POC used one product (a Rails billing API with a React front) to shape these choices, before the switch to an ontology. Each one is a hypothesis until it holds on products with other stacks and domains:

- Code units as the link: in the sample, one service file held many rules. A product with long functions can put many rules in one unit, and the graph is noise again.
- One context for one expert review session: the sample's flow gave 13 rules. A context can hold more than a flow did. The right size is unknown.
- The suspect signs and the risk signals: they come from general bug classes, and one sample confirmed one sign (a state change with a zero effect). Their precision is unknown.
- The inventory's line budget (40,000 lines of logic in one area): the sample gave 17 areas at 40,000, 13 at 60,000, and 8 at 100,000. The budget that one explorer covers well is unknown.
- Ports as the link between contexts: the sample had one API and one front end, so its ports were routes. Event names built at run time, and a mount prefix in another file, can give two names for one port, and the graph then shows no link. How often that happens is unknown.
- The merge of one concept across repos: the API's `Order` and the front end's `Cart` can be one concept or two. The main thread decides, and how often it decides wrong is unknown.
- A relation's evidence: the CLI proves that a line exists, not that the join holds. How often an inferred relation is wrong is unknown.

### Dashboard

The reference mockup is [mockups/dashboard.html](mockups/dashboard.html). It uses fake data.

**Generation**

- One script, the **state reader**, reads the hub's `.local/` files and git. It has two outputs: text for `/alper:status`, and HTML for the dashboard. The two outputs always show the same data.
- The dashboard is a read-only view. It never stores state and never writes to the hub.
- The state reader also reads the hub's knowledge. The page has three views behind a switch in the header: **Hub** (the hub's repos with their branch, last commit, and check commands; its specs; its settings; its ADRs; its pending handoffs; and its glossary), **Workshop** (the pipeline), and **Knowledge** (contexts, concepts, relations, rules, code units, and ports as a force graph, a tree of each context's concepts and rules, and the rule's examples). The hash says which view is on (`#h` for Hub, `#k` or `#k/<node id>` for Knowledge), and each view keeps its last hash. The Workshop sidebar and the spec title show each spec by its number only. The spec head groups the spec's repos by base branch, with each repo's ticket count, so many repos stay readable. The overview has one titled level for the spec, the milestone, and the milestone's tickets and review. The knowledge rides in `state.js`, so a new element shows with no reload.
- Only the dashboard server serves the page (see Server). No command writes a page into the hub, so a state write costs no render. The page builder renders the markdown of the spec, milestone, and ticket files to HTML, and embeds all data in the page and in `state.js`, in memory.
- The plugin ships its own copy of mermaid, and the server serves it, so the page works offline. No CDN.
- `alper dashboard` gives the URL of the hub's page when the server serves it, else null. Skills run `alper dashboard up` to give the developer the URL.
- The page stays on this machine. It is never published or shared.

**Server**

- `/alper:dashboard` turns the dashboard server up or down. The server is one local process for the whole machine. It serves many hubs, one hub at a time, each at `/h/<id>/`. `/` lists the hubs; with one hub, it opens that hub. When the server serves two or more hubs, the page header has a hub picker.
- The code is in `server/`: `server.mjs` is the process, and `control.mjs` keeps the list of hubs and starts and stops the process. The CLI commands are `alper dashboard up [--port N]`, `down`, `status`, and `forget [hub]`.
- Its files are outside every hub and outside the plugin, because a plugin update replaces the plugin folder: `$ALPER_HOME/dashboard/`, else `~/.alper/dashboard/`. `hubs.json` is the list of hubs, `server.json` is the running process (pid, port, URL, plugin folder, plugin version), and `server.log` is its output, and `settings.json` holds the developer's port.
- `up` adds the current hub to the list and starts the server when it is not running. It removes the page that older versions wrote to the hub's `.local/dashboard/`. A server from another plugin folder or version stops first, so the page always comes from the plugin that runs the command. `down` stops the process and keeps the list. A hub's id is its URL path, so it never changes once given.
- On each request, the server reads the hub fresh from its files and git with the state reader, and builds the page and `state.js` in memory. It writes nothing to a hub. A hub folder with no `alper.yaml` is an error, not an empty hub. A failed read gives the stale mark in `state.js`, so an open page keeps its last state. A server that does not answer gives the same mark on the page.
- It serves the files of each spec's `prototypes/` folder at `/h/<id>/f/<path from the hub root>`, and no other hub file, so the Prototypes links open. Each such file has a `sandbox` Content-Security-Policy: it gets its own origin, so a prototype's script cannot read the hubs.
- It listens on 127.0.0.1 only, takes only GET and HEAD, and refuses a request whose Host is not `127.0.0.1` or `localhost` with its port, so a web page cannot read a hub through DNS rebinding. The server starts on the saved port, else 7480; a busy port moves it to the next free one. `up --port N` saves the port for later starts and moves a running server to it. With no port, `up` leaves a running server on its port.

**Behavior**

- Every 10 seconds, the page loads `state.js` again as a script. The server reads the hub fresh on each load. If the data changed, the page redraws in place, with no reload, so the live view keeps running. If `state.js` names a new dashboard version, the page reloads. A "Live" button pauses and resumes the refresh.
- The URL hash holds the view and the selection, for example `#001-saved-card/M002/T006/~ticket`. They stay after a reload.
- The page scrolls inside its panels, so the browser does not keep the scroll position on reload. The page saves the scroll position of each panel before a reload and restores it after. A change of view starts at the top.
- Rendered mermaid diagrams are cached in the browser session, so a reload does not draw them again or change the page height.

**Layout**

- **Left:** the list of specs, each with its state (stopped, running, done), and the repos with their local paths.
- **Center**, with a view bar: Overview, Spec, Milestone. A path (`spec / milestone / ticket`) leads back up.
- **Right:** the live view (see below), with the event log at the bottom. A click on a ticket opens the ticket view in the center. The spec view starts with an index of its sections.

| View | Content |
|---|---|
| Overview | Stop banner, number tiles (tickets, milestones squashed, stops, unverified, follow-ups), milestone tabs, milestone state (phase, brake meters, acceptance, squash SHAs), ticket graph or table, review findings, follow-ups |
| Spec | Key, branch, bases, problem, solution, all spec diagrams, user stories, pattern picks, test seams, out of scope, links to the prototype verdicts, milestone list |
| Milestone | Goal, facts, milestone state, ticket graph, the full acceptance check, tickets with their test seams, review |
| Ticket | Stop reason, what to build, test seam, criteria, a dependency graph (only blockers, this ticket, and what it blocks), commit message |

**Ticket graph**

- The renderer draws it as inline SVG, not mermaid.
- One lane for each repo. Columns by dependency depth: a ticket with no blockers is in column 0.
- Click a ticket to open its ticket view. Hover a ticket to highlight its edges. A ticket selected by a stop is outlined, and the tickets not connected to it are dim.
- A Graph/Table switch shows the same data as a table.

**Live view**

- The right sidebar shows the selected spec as a ball of nodes that turns slowly. The spec is the core. Milestones and repos are hubs on the shell. Branches, acceptance checks, tickets, findings, and follow-ups sit near their milestone. Files sit near the work that touched them, so a file that two milestones touched sits between them. A milestone with many files spreads them wider.
- Edges: spec to milestones and repos, milestone to its tickets, ticket to its repo (until it has files), ticket dependencies, ticket to the files its commit touched, a squash commit's files to the milestone, a finding to the files in its evidence, a follow-up to its finding.
- The ball grows with the build: a new node grows out of its parent. A done ticket goes dim and sinks just below the shell (to about 0.85 of the radius), so the middle of the ball stays clear for the spec core. A removed node fades out.
- The page compares the new state with the last state that the browser tab saw, and writes each change as an event in the log.
- A small event (ticket started or done, files touched, phase change, finding, verdict, follow-up, branch, acceptance) glows at its node and sends pulses along its edges. The ball does not turn.
- A big event (a stop, a blocked ticket, a finished milestone) waits in a queue. The ball turns its node to the front, one event at a time, then stays still for 1.6 seconds.
- Tempo: the ball turns faster when more events happen, and slows down when it is quiet. A stopped spec turns slowest.
- The fill of a milestone or ticket shows its state, so the state reads with no color: hollow = not started, a dot in a ring = running, full = done or stopped.
- A file has a spike out from the ball. Its length shows the lines that the commits changed in the file (log scale). The state reader gets the lines from `git show --numstat`.
- Links are faint, so the nodes stand out.
- The stop path: while a milestone is stopped or a ticket is blocked, the links from the spec to that milestone, to its stopped and blocked tickets, and to their files are gold. The rest of the ball goes dim.
- The hover label stays inside the ball's box. It goes left of the cursor when it does not fit on the right.
- Labels of milestones, repos, and the spec do not cover each other: a label that would cover a nearer label is not drawn.
- The selection is linked to the ball. A milestone picked in the URL hash (a tab, the path, a table row) or an open ticket turns to the front, and the ball highlights it with what hangs from it: for a milestone, its tickets, branch, acceptance check, findings, and their files; for a ticket, its milestone, files, repo, and dependencies. The rest goes dim. With no milestone in the hash, the page picked one by itself, and the ball highlights nothing. A refresh does not turn the ball again. A click on empty space in the ball clears the highlight.
- Drag the ball to turn it. Hover a node for its name. Click a node to open its view. Click a log line to turn the ball to its node.
- With "reduce motion" set in the system, the ball does not turn by itself and moves to a node with no animation.

**Style**

- Dark base, square corners, 1 px borders, no shadows.
- Labels are uppercase with wide letter spacing. IDs, SHAs, paths, and counters use a monospace font. All other text uses the system sans-serif font.
- Spec diagrams use a mermaid theme that matches: dark boxes, grey lines, square corners.
- Status is never shown by color only. Each status has a glyph and a label.
- Amber is the only accent. It is used only for stops, blocked tickets, and brake meters at their limit.

| Role | Color | Glyph |
|---|---|---|
| Page | `#0b0c0d` | |
| Surface | `#121315` | |
| Border | `#23262a` | |
| Text | `#e7e7e4` | |
| `todo` | `#6f737a` | empty square |
| `in-progress` | `#9aa8ff` | half-filled square |
| `done` | `#7fd9c4` | filled square |
| `blocked` / stop | `#f5c46a` | triangle |

The status colors pass the color-blind separation and contrast checks on the surface color. They fail the lightness band check on purpose, because they are pale by design.

### Skills

- **Commands:** `/alper:setup`, `/alper:brainstorm`, `/alper:prototype`, `/alper:spec`, `/alper:build`, `/alper:status`, `/alper:dashboard`, `/alper:hub-sanitization`, `/alper:handoff`, `/alper:knowledge`, `/alper:pull-request`, `/alper:diagnose`, `/alper:improve-codebase`.
- **Internal:** `commit`, `tdd`, `patterns`, `review`, `judge-rules`, `writing-for-agents`, `html`.

## Testing Decisions

- A good test checks external behavior through a module's interface, not its implementation details.
- Alper's deterministic logic must be testable without a model: commit key validation, commit message format, the milestone ceiling, ticket graph generation, frontier calculation, resume reconciliation, the state reader, the secret scan, and prune.
- `alper hotspots` and `alper html build` must be testable without a model: the ranking of changed files, the areas that cover every logic file, and each check, path, and rendered part of a page.
- The variant joiner must also be testable without a model. Its test fixtures follow the contracts in [agents/designer.md](agents/designer.md).
- The model script needs a test: with an entry in `models`, it returns that model. Without an entry, or with no `models` map, it returns nothing.
- The state reader needs tests on the fixture product: the status text and the data embedded in the dashboard must match for the same hub state.
- The pipeline needs a fixture product: a hub and 2 or more small repos with known profiles, used to run setup, spec, and build from end to end.
- Brakes need tests that force each stop condition and check the status output.

## Out of Scope

- AI tools other than Claude Code. The provider adapter (see Cost) is the seam for later: on another provider, cost is not available and brake 7 is off.
- Pushing, PRs, and merging into base branches.
- GitHub Issues, Linear, or any ticket tracker other than markdown files in the hub. Keep an adapter seam for later.
- Specs shared through the hub (specs stay in `.local/` in v1).
- Worktrees and parallel tickets in the same repo.
- New tickets or milestones created by the judge.
- A human gate in the build after the breakdown is approved.
- Different commit key patterns for different repos in one product. One hub has one `keyPattern`.
- Live push updates, or edits from the dashboard. The page is read-only, and the server only reads.
- Publishing or sharing the dashboard.
- A prototype of a whole product. A prototype answers one question.
- Merging a prototype branch, or building a ticket from prototype code. `builder` builds the verdict again with TDD.

## Further Notes

- "Start slow" still applies to full autonomy. The brakes are the only control between the approved breakdown and the spec branch. Add brakes when a real failure shows a gap. Do not remove brakes to go faster.
- Credit Matt Pocock's skills in the README as the source of the idea → spec → build model, the grill rounds, prototypes (variant switcher and logic demo), tracer-bullet tickets, two-axis review, and writing for agents. Alper rebuilds these ideas and does not copy his files.
