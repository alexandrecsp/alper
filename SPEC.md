# SPEC: Alper

Alper is a Claude Code plugin that works as a software workshop. It takes a product from idea to spec to built code, across many repos, through one pipeline.

Alper is inspired by Matt Pocock's skills (grill, prototype, to-spec, to-tickets, implement, tdd, code-review). It does not call or copy them. It is rebuilt from zero, and the README credits him.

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
| **Prototype** | A throwaway artifact that answers a question that talk cannot settle. Wireframes, sketches, and state demos are standalone HTML files in the hub. |
| **Hi-fi prototype** | The final version of a UI prototype: the full page, styled with the app's theme, that replaces the wireframe. It is still a standalone HTML file in the hub, with no product code and no server. |
| **Theme** | The app's visual language: colors, type, spacing, borders, and the look of its components. Brownfield: `explorer` extracts it from the repo. Greenfield: the developer picks it in the hi-fi phase. |
| **Wireframe** | A prototype of a screen or flow: grey boxes, system font, real labels, and sample data. No color, no brand, no design system. |
| **Sketch** | In a greenfield product, a clickable wireframe of the core flows plus a drawing of the domain. It grows between the "What" rounds. |
| **Gap** | A point that `designer` had to decide while it drew, and that the user stories do not say. Each gap becomes a question in the next round. |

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

1. **Brainstorm**: an interactive grill in rounds. "What" first, then "How". Prototypes answer the questions that talk cannot settle. In a greenfield product, a sketch shows the product before code exists.
2. **Spec**: Alper writes the spec, cuts it into milestones, and cuts each milestone into single-repo tickets. The developer approves the breakdown.
3. **Build**: Alper builds all milestones without a human. It uses TDD, it reviews and judges each milestone, and it squashes each milestone into a spec branch in each repo. It stops at the spec branch. The developer reviews, pushes, and opens PRs.

```mermaid
flowchart LR
    setup["/alper:setup<br/>hub + repo profiles"] --> brainstorm
    subgraph interactive["Interactive (main thread + developer)"]
        brainstorm["/alper:brainstorm<br/>What (+ sketch) → confirm → How<br/>prototypes on demand"] --> spec["/alper:spec<br/>spec → milestones → tickets"]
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

18a. As a developer, I want a question that talk cannot settle to become a prototype, so that I react to something concrete instead of guessing.
18b. As a developer, I want a UI question to start with 3 wireframes that differ in structure, so that I compare real options and not 3 versions of one layout.
18c. As a developer, I want to switch between wireframe variants with the arrow keys and a URL param, so that I compare them fast and can point to one.
18d. As a developer, I want later rounds to combine my picks into one wireframe, so that the loop narrows to one answer.
18e. As a developer, I want a logic question to become a state demo with guided scenarios, so that I test the model with real cases before it has code.
18f. As a developer of a new product, I want a clickable sketch of the core flows during the "What" rounds, so that I see the product before any code exists.
18g. As a developer, I want the sketch to return the gaps it found as the next round's questions, so that the picture shows me what I did not decide.
18h. As a developer, I want the sketch to draw the domain (entities and their states), so that I find lifecycle gaps before code.
18i. As a developer, I want every screen in the sketch traced to a user story, so that the sketch never grows beyond the plan.
18j. As a developer, I want each decision from a prototype written into the stories, the glossary, or an ADR, so that `builder` sees it as text.
18k. As a developer, I want a prototype loop to stop and ask me every 3 rounds, so that a question that does not converge never becomes a second build.
18l. As a developer, I want every prototype kept as a standalone HTML file in the hub, so that no prototype needs a server, an app, or a change to a product repo.
18m. As a developer, I want an optional hi-fi phase that turns the winning wireframe into a full page in the app's theme, so that I see the screen as it will look before `builder` writes it.
18n. As a developer, I want the hi-fi page to use only look-alikes of components that the app already has, and to mark each new component as a gap, so that I never approve a screen the app cannot build.
18o. As a developer, I want Alper to tell me when it cannot extract a reliable theme, and let me point to the files, accept a partial theme, or skip the hi-fi phase, so that I never judge a page in a theme that Alper guessed without telling me.
18p. As a developer of a new product, I want the hi-fi phase to propose visual directions, so that I pick the theme before `builder` writes UI code.
18q. As a developer, I want to run `/alper:prototype` at any time for one spec, so that I can settle a UI or logic question after the brainstorm too.

### Spec and breakdown

19. As a developer, I want Alper to write the spec from the brainstorm without new questions, so that the spec matches what I decided.
20. As a developer, I want the spec to include a repo map and a sequence diagram for each cross-repo flow, so that I see the multi-repo impact at a glance.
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
40. As a developer, I want the standards review to check the code against the repo profile, the pattern picks, and a code smell baseline, so that design choices are enforced.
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
59. As a developer, I want the page to update itself while the build runs, without losing my selection or my scroll position, so that I can watch one ticket.
60. As a developer, I want a stop shown at the top of the page with its brake number and reason, so that I see at once why the build stopped.
61. As a developer, I want to read the spec, each milestone, and each ticket on the page, with their diagrams, so that I do not open markdown files to see the plan.
62. As a developer, I want the ticket graph drawn with one lane for each repo, so that I see cross-repo blocking edges at a glance.
63. As a developer, I want `/alper:status` and the dashboard to show the same data, so that the two never disagree.
64. As a developer, I want the dashboard to work offline and stay on my machine, so that spec content never leaves it.

## Implementation Decisions

### Platform and scope

- Claude Code only. Alper uses Claude Code plugins, skills, and subagents.
- Plain git only. Alper never pushes, never opens PRs, and never merges into a base branch. Because of this, v1 does not need GitHub.
- Supports greenfield and brownfield repos.
- A shared plugin: all paths and defaults come from the hub config, never from fixed values in the skills.

### Hub

- The hub is a git repo for one product.
- **Versioned:** the hub config, one repo profile for each repo, the product glossary, and cross-repo ADRs.
- **Ignored (`.local/`):** specs, milestones, tickets, acceptance checks, follow-ups, and the local path of each repo.
- The hub config and the repo profiles are YAML.
- The hub config holds the commit key rules for all repos:
  - `keyPattern`: a regex, for example `^FUNC-\d+$` or `^INC\d{7}$`. Empty means no key.
  - `keyFormat`: a template that places the key, for example `{key} {subject}` or `{key}: {subject}`.
- The hub config can override the model of each agent, in a `models` map, for example `models: { designer: opus, judge: opus }`. See Agents.
- The hub layout is defined in one place, so that moving specs out of `.local/` later changes one path.
- Proposed `.local/` layout, with the spec ID as the folder name:
  - `specs/001-saved-card/spec.md`
  - `specs/001-saved-card/follow-ups.md`
  - `specs/001-saved-card/sketch/r1-screens.html`, `r1-domain.html`, … (one pair for each sketch round)
  - `specs/001-saved-card/sketch/gaps.md` (each gap, with the round that opened it and the round that closed it) and `sketch/data.md` (sample data facts)
  - `specs/001-saved-card/prototypes/<name>/data.md` (the data facts from `explorer`)
  - `specs/001-saved-card/prototypes/<name>/r1-a.html`, `r1-b.html`, `r1-c.html`, `r1.html` (the joined page), `r2.html`, …
  - `specs/001-saved-card/prototypes/<name>/hifi-r1.html`, `hifi-r2.html`, … (the hi-fi phase; `hifi-r1-a.html` and so on when a round has variants)
  - `specs/001-saved-card/prototypes/<name>/verdict.md` (the question, the round count for each phase, and the verdict)
  - `specs/001-saved-card/theme/tokens.css` and `theme/components.md` (the theme for hi-fi pages)
  - `specs/001-saved-card/milestones/M001/milestone.md`
  - `specs/001-saved-card/milestones/M001/acceptance/` (the check that `tester` writes)
  - `specs/001-saved-card/milestones/M001/review.md` (findings and judge verdicts)
  - `specs/001-saved-card/milestones/M001/tickets/T001.md`
  - `dashboard/index.html` and `dashboard/mermaid.min.js` (generated, see Dashboard)

### Repo profile

Each repo profile holds:

- The repo name and remote URL.
- The check commands: types, lint, tests.
- The theme sources, if the repo has a UI: the paths to its tokens, theme config, and component library. Hi-fi prototypes use them.
- The detected (brownfield) or chosen (greenfield) architecture style.
- The required commit prefix, if any (for example a Conventional Commits prefix enforced by commitlint).
- Test mode: default (a repo with no test runner gets a test setup ticket), or `no-tests` (its tickets skip TDD and its milestones are `unverified`).

### Brainstorm

- It runs in the main thread, because subagents cannot talk to the developer.
- It takes the spec ID when it starts, so that prototype files have a folder before the spec exists.
- It works in rounds. Each round asks every question on the frontier, grouped under categories, each with its options and a recommended answer, in the layout of the brainstorm skill's `ROUND-FORMAT.md`. The developer answers with letters (`1B 3A`), or with "ok" to accept every recommendation. Setup and spec ask their questions in the same layout.
- During "What", a "How" question is parked, and it opens the first "How" round. During "How", a gap in "What" goes back into a round with the `(What)` tag.
- `explorer` finds facts. The developer makes decisions.
- A **domain lens** runs in every round: each domain word in the latest answers is checked against the glossary. A word the glossary avoids, a vague word, an edge between two concepts, or a claim that the code contradicts becomes a question. Each settled term gets a glossary row with its words to avoid and each repo's own word for it.
- "What" runs first. When its frontier is empty, Alper shows a summary and waits for confirmation. Then "How" starts.
- "How" picks a pattern or "none" for each module and each cross-repo contract, from the `patterns` skill.
- A question that talk cannot settle becomes a prototype question in the round. The `prototype` skill answers it in question mode, in "What" or "How".
- In a greenfield product, the `prototype` skill runs in sketch mode between the "What" rounds.
- **Design it twice:** before "How" asks about a module's interface or a cross-repo contract whose shape is open, several `architect` agents each design it under a different constraint (small, flexible, common caller, ports, additive). Their designs become the question's options. The `patterns` skill's `DESIGN-TWICE.md` holds the steps.
- Output: the product glossary and cross-repo ADRs in the hub, and the prototype files in the spec folder. Repo-only ADRs go in that repo on the spec branch.

### Prototype (`prototype` skill)

- A prototype answers a question with a picture or a clickable model, when talk cannot settle it. It is throwaway: no tests, no error handling, no persistence, and no product code.
- Brainstorm calls it. The developer can also run it at any time with `/alper:prototype`. The main thread runs the loop and talks to the developer. `designer` draws. Each `designer` call writes one file and returns.
- Every prototype is a standalone HTML file in the hub's `.local/`: wireframes, hi-fi pages, sketches, and state demos. It opens by double-click, with no server and no build. No prototype touches a product repo.
- [agents/designer.md](agents/designer.md) is the single source of truth for the `designer` contracts: the brief fields, the meta tags, the `data-screen` and `data-stories` attributes, the theme markers, and the return block. The `prototype` skill and the prototype scripts follow that file. A change to a contract changes that file first.
- The text is the source of truth, not the picture. The main thread writes each decision from a prototype into a user story, the glossary, or an ADR. A decision that exists only in a picture never reaches `builder`.

| Mode | When | Scope | Output |
|---|---|---|---|
| Question | Brownfield or greenfield. One question that talk cannot settle, in "What" or "How". | One screen, one flow, or one state model | A one-line verdict |
| Sketch | Greenfield, between the "What" rounds | Only the flows in the current user stories, and the domain from the glossary | A clickable wireframe of the core flows, a domain drawing, and a gaps list |

**Question mode**

- The main thread writes the question in one line, at the top of the prototype. `explorer` collects real field names, data shapes, and realistic counts from the repos, for `designer` to use.
- A UI question runs a wireframe loop:
  1. Round 1 spreads out: 3 `designer` calls run in parallel. Each gets a different structure brief (layout, hierarchy, primary action). The variants must differ in structure, not in color or copy.
  2. A script joins the variant files into one page with a switcher: the ←/→ keys and a `?v=` URL param. It reads each variant's key and name from the `alper:variant` meta tags.
  3. The developer reacts, for example "header from B, list from C".
  4. Round 2 and later narrow down: 1 `designer` call combines the picks.
  5. The loop ends when the developer says "settled".
- Checkpoint: every 3 rounds, the loop stops and the main thread asks the developer to pick one option:
  - Settle: take the current version as the verdict.
  - Split: cut the question smaller. Each smaller question starts at round 1.
  - Continue: run 3 more rounds.
  `verdict.md` keeps the round count. The same checkpoint applies to the hi-fi phase, which starts its own count.
- If the screen goes into an existing page, the wireframe draws that page's frame as grey boxes, so that the variants are not judged on an empty page.
- After the wireframe verdict, the developer can start the hi-fi phase (see below). If the developer skips it, the wireframe is the final artifact.
- A logic question gets 1 `designer` call, which writes a state demo:
  - A pure logic module, with no DOM code, that `builder` can move into the real code later.
  - A state panel that renders again after each click.
  - Free-play buttons, one for each action.
  - One tab for each guided scenario: the happy path, a hard edge case, and an action that must fail.
  - Labels in the product glossary's words, not code names.
- The main thread writes the question and the verdict to `verdict.md`. The verdict goes back into the round as one line.

**Hi-fi phase (UI questions, optional)**

- It starts after the wireframe verdict, when the developer asks for it. `designer` turns the winning wireframe into a full page in the app's theme. The hi-fi page replaces the wireframe as the final artifact.
- It answers one question: how does the settled structure look in the app's theme, with realistic data and density? It does not open the structure question again.
- The hi-fi page is still a standalone HTML file in the hub. It uses plain HTML and CSS that look like the app's components. It never imports the real components, and it needs no server.
- Brownfield: `explorer` extracts the theme from the repo profile's theme sources into the spec's `theme/` folder:
  - `tokens.css`: colors, type, spacing, borders, and radii, as CSS variables.
  - `components.md`: the components that the app has, with a short description of the look of each one.
- Low-confidence theme: if the repo has no clear theme sources (for example, only scattered CSS), `explorer` marks the theme `confidence: low` at the top of `tokens.css`. It lists what it found and what it guessed. Before the hi-fi phase starts, the main thread shows this to the developer, who picks one option:
  - Point: give the paths to the real theme files. `explorer` extracts again, and the developer can add them to the repo profile's theme sources.
  - Accept: use the partial theme. `verdict.md` records that the hi-fi page used a low-confidence theme.
  - Skip: no hi-fi phase. The wireframe is the final artifact.
- `designer` uses only look-alikes of the components in `components.md`. A component that the app does not have is a gap: the developer accepts it as new work or picks an existing component. This keeps the hi-fi page buildable.
- Greenfield: there is no theme yet. Round 1 proposes 3 visual directions (type, color, spacing, density). The main thread writes the chosen direction to `theme/` and to a cross-repo ADR, so that `builder` sees it as text.
- Data: sample data with the real field names and realistic values and counts that `explorer` found. No real data.
- Variants, if any, use the same switcher (←/→ keys, `?v=`).

**`/alper:prototype` command**

- It runs question mode at any time, for one spec. The developer names the spec, or the command takes a new spec ID.
- Sketch mode runs only inside brainstorm.
- It never changes an approved spec by itself. If a verdict changes a decision in a spec whose breakdown is approved, the developer runs `/alper:spec` again and approves the new breakdown.

**Sketch mode**

- It starts after the first "What" round (goal, users, main jobs). Then it runs between rounds:
  1. 1 `designer` call sketches the flows of the current user stories. A second `designer` call, in parallel, draws the domain: the entities from the glossary, and a state demo for each entity with a lifecycle.
  2. Each `designer` call returns its file and a gaps list.
  3. The developer clicks through the sketch.
  4. The main thread turns the gaps into the numbered questions of the next round.
  5. The developer's answers update the user stories and the glossary. The next sketch starts from them.
- One `designer` call draws all the screens, so that the sketch stays one product. Parallel sketches of the same product cost 3 times as much and return the same gaps.
- Examples of gaps: an empty state, a data source, the next screen after an action, roles, and an entity with states but no story that changes them.
- Rules:
  1. Each screen marks the numbers of its user stories in the HTML. A screen with no story is a gap: the developer adds a story, or the screen goes.
  2. Grey boxes, system font, real labels, and sample data only. No color, no brand, no design system.
  3. When the developer confirms the "What" summary, the sketch freezes. Later changes go through question mode.
  4. If a round opens more gaps than it closes, the loop stops, and the main thread asks the developer to cut the scope.
- `designer` never writes user stories, the glossary, or ADRs. It only returns gaps.

**How many `designer` calls**

| Step | Calls | Why |
|---|---|---|
| UI question, round 1 | 3, in parallel | Separate calls with different briefs give real variety. One call that draws 3 variants tends to make 3 similar grids. |
| UI question, round 2 and later | 1 | The round combines picks. It does not look for new options. |
| Hi-fi, brownfield, each round | 1 | The structure and the theme are fixed, so there is little to vary. |
| Hi-fi, greenfield, round 1 | 3, in parallel | Different visual directions need separate briefs. |
| Hi-fi, greenfield, round 2 and later | 1 | The round combines picks. |
| Logic question | 1 | One state model. |
| Sketch round | 2, in parallel: screens and domain | One product. The two calls write different files. |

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
- Required diagrams: one repo map, and one sequence diagram for each flow that crosses repos.
- Optional diagrams: a state diagram for an entity with a lifecycle, and an ER diagram for schema changes.
- Links to the final sketch (if any) and to each prototype verdict.

### Milestones and tickets

- A milestone is a tracer bullet across repos. It has a hard ceiling of tickets, set in the hub config (default 6). There is no minimum.
- A ticket belongs to exactly one repo, fits one fresh context window, and makes exactly one commit.
- Tickets declare blocking edges. Edges can cross repos. Provider tickets (the repo that exposes a contract) block consumer tickets.
- Each ticket has a Test plan table: one row for each clause of each acceptance criterion (clause, seam, test, assertion). `builder` fills it before the first test. `alper commit` refuses a ticket with no rows, or with a row that has no test or assertion, and the refusal counts no attempt. `no-tests` repos and `test-setup` tickets skip it. `spec-reviewer` checks that each row's assertion proves its clause.
- A **contract change** goes expand, migrate, contract (the spec skill's `CONTRACT-CHANGE.md`), because each repo merges and deploys on its own schedule. Before the breakdown, a consumer check reads each consumer repo's call sites on its base branch, and gives each one a verdict: works, breaks, or unknown. The spec pins the new shape. The expand ticket in the provider blocks one migrate ticket for each consumer that breaks. The step that removes the old shape goes to a follow-up by default, because the provider's spec branch would ship it together with the expand. The final report gives the merge and deploy order.
- Each milestone defines an acceptance check. `tester` picks the first option that works:
  1. An existing e2e test in a repo.
  2. A script that `tester` writes (HTTP calls, CLI calls, a smoke run).
  3. No automatic check is possible: the milestone is marked `unverified`, and the final report shows it.
- `tester` writes the check from the spec and the milestone, not from the code. It starts at the milestone start, in parallel with the first builders.
- The acceptance script spans repos, so it lives in the hub (`.local/`), not in a code repo. This keeps the rule "one ticket, one repo, one commit" true.
- A ticket that builds a screen links to that screen's final artifact (the hi-fi page, or the wireframe if there is no hi-fi page) as a context pointer. `builder` builds it with the repo's real components. It never copies the prototype's HTML.
- Alper generates a mermaid ticket graph for each milestone from the ticket files.
- Ticket status: `todo`, `in-progress`, `done`, `blocked`.

### State

All state lives in files in the hub's `.local/` folder, and in git. There is no database and no separate state file. The files are the index. Git is the proof.

| File | Fields | Written by |
|---|---|---|
| Ticket file | `status`, `attempts` (failed check runs, for brake 2), `commit` (SHA), `stash` (name, if resume stashed work), `stopReason`, `stopSpec` (a fingerprint of `spec.md` at a brake 4 or 5 stop), `unblocks` (date, brake, old reason, developer's reason) | That ticket's `builder` only. The orchestrator writes `stash` and the status reset during resume, when no builder runs. The developer writes `unblocks` and the reset, through `alper unblock`. |
| Milestone file | `phase`, `phases` (each phase change and its time, for cost), `judgeRounds` (for brake 3), `acceptanceFixRounds` (for brake 6), `verified` (`yes` or `unverified`), `squash` (SHA for each repo), `stopReason` (brake number, text, spec fingerprint), `budgetExtra` and `unblocks` (through `alper unblock`) | Orchestrator only, except `alper unblock` (developer) |
| `cost.json` | The spec's last measured cost | `alper cost`, `alper budget` |
| Review file (`review.md`) | Each finding: ID, axis, text, verdict (`fix`, `defer`, `reject`), reason, fix commit (SHA, for `fix` verdicts) | Orchestrator only, from the reviewer and judge reports |
| Acceptance folder | The acceptance check that `tester` writes | `tester` only |
| `follow-ups.md` | Deferred findings | Orchestrator only |
| Prototype files (`sketch/*.html`, `prototypes/*/*.html`) | Wireframes, hi-fi pages, domain drawings, state demos | `designer` only, one file for each call. The joiner script writes the joined variant page. |
| `theme/` | `tokens.css`, `components.md` | `explorer` (brownfield), or the main thread from the chosen direction (greenfield) |
| `gaps.md`, `verdict.md`, `data.md` | Gaps for each round (opened, closed); the question, round count for each phase, and verdict; sample data facts. The formats are in [skills/prototype/](skills/prototype/). | Main thread only |

Milestone `phase` values, in order: `pending`, `building`, `accepting`, `reviewing`, `judging`, `fixing`, `squashing`, `done`. A new milestone starts as `pending`. A stopped milestone keeps its phase and sets `stopReason`.

**Write rule:** each file has one writer. Parallel agents never write the same file. Subagents return results to the orchestrator, and the orchestrator writes the shared files.

**Counters never reset on resume, and a stop stays until the developer clears it.** After they resolve the cause, the developer runs `alper unblock <spec> <T|M> --reason "<what changed>"`. It resets only the counter of the brake that fired (`attempts` for 2, `judgeRounds` for 3, `acceptanceFixRounds` for 6; for 7, `--budget` or `--minutes` raises that milestone's budget), and appends the reason to `unblocks`. The next builder reads `unblocks`. For brakes 4 and 5 it refuses while `spec.md` has its fingerprint from the stop (`--force` skips this check). Status shows how many times each ticket and milestone was unblocked.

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
- Parallel across repos, sequential in one repo. No worktrees and no merge agent.
- Each ticket: `builder` builds with TDD at the spec's seams, runs the repo's check commands, and commits through the `commit` skill.
- The deterministic logic is in scripts that the skills call: key validation, commit message format check, milestone ceiling, frontier calculation, ticket graph generation, resume reconciliation, the model lookup, the state reader, and the dashboard renderer.

**Brakes.** Each brake stops the build and writes its number and reason to `stopReason` (see State):

1. A ticket cannot commit until its checks pass.
2. A ticket that fails its checks 3 times stops the build.
3. The judge and fix loop runs 2 rounds or fewer.
4. A ticket that needs a decision the spec does not contain stops the build.
5. A cross-repo contract change that the spec does not contain stops the build.
6. A failed acceptance check gets one fix round: `builder` gets the failure evidence, then `tester` runs the check again. A second failure stops the build. The review never starts on a milestone that fails its acceptance check.
7. A milestone or a spec that costs more than its budget (`budget:` in `alper.yaml`: `milestone.usd`, `milestone.activeMinutes`, `spec.usd`) stops the build. `alper frontier` and `alper phase` check it, so the check does not depend on the orchestrator. Running builders finish, so the cost can pass the budget by the work that already runs. The brake is off with no budget, and off when the provider cannot measure cost (see Cost).

**Cost.** The provider is the AI tool that runs Alper (`provider:` in `alper.yaml`, else Claude Code when the CLI runs inside it). A provider adapter in `scripts/lib/providers/` reads the provider's own usage records. Only the Claude Code adapter exists: it reads the session logs, splits them by Alper command (planning: brainstorm, prototype, spec; build), and splits the build by milestone and phase with the phase times the CLI records. `alper cost <spec>` writes the result to `cost.json` in the spec folder; status shows it. It runs after approval in `/alper:spec` (the planning cost), at each milestone end and at the build's end, and in setup's review; with a budget, also at each `frontier` and `phase`. With no records for the spec (old logs deleted), the last `cost.json` stays. `cost.json` is local to each machine, like the logs. `alper estimate <spec>` multiplies the ticket count by the build cost of each ticket in the hub's other measured specs. Raw tokens are not a budget unit: cache reads are most of the tokens and cost little.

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
        O->>ST: Milestone diff + repo profile + pattern picks + smell baseline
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
| `explorer` | Finds facts in repos. Never changes a repo. Writes only the extracted theme, in the hub. | No | Fast, low cost |
| `architect` | Drafts "How" options, pattern picks, and the milestone and ticket breakdown | No | Strongest |
| `builder` | Builds one ticket in one repo with TDD, runs checks, commits. Also applies judge fixes. | Yes | Strong general |
| `tester` | Writes the milestone acceptance check from the spec, and runs it at milestone end. Never edits product code. | Only acceptance checks in the hub | Strong general |
| `spec-reviewer` | Compares the milestone diff with the spec: missing, extra, and wrong behavior | No | Strong general |
| `standards-reviewer` | Compares the milestone diff with the repo profile, pattern picks, and smell baseline | No | Strong general |
| `judge` | Gives each finding a verdict: fix, defer, or reject | No | Strongest |
| `designer` | Draws one wireframe, one hi-fi page, one domain drawing, or one state demo from a brief, as a standalone HTML file. Returns the file and a gaps list. Never talks to the developer. | Only prototype files in the hub | Strong general |

- Each agent's default model is the `model` field of its file in the plugin's `agents/` folder. That field is fixed when the plugin installs.
- The hub config's `models` map overrides the default. Each time the main thread starts an agent, a script gives it the model: the map entry, or nothing if the agent has no entry. The main thread passes that model in the call. With nothing, the agent uses its default.
- An agent that always applies a skill preloads it with the `skills` field of its file: `builder` (tdd, commit, patterns), `architect` (patterns, writing-for-agents), `spec-reviewer` (review), `standards-reviewer` (review, patterns), and `judge` (judge-rules). Its brief does not repeat the skill's path.
- The agents that judge subtle cases set `effort: high`: `architect`, `judge`, `spec-reviewer`, and `standards-reviewer`.
- Only `builder` writes product code. `tester` writes only acceptance checks, and only in the hub. `designer` writes only prototype files, and only in the hub. `explorer` writes nothing but the extracted theme, and only in the hub.
- `standards-reviewer` uses this smell baseline (Fowler, _Refactoring_, ch. 3). A documented repo standard always overrides it, and each smell is a judgement call, never a hard violation: Mysterious Name, Duplicated Code, Feature Envy, Data Clumps, Primitive Obsession, Repeated Switches, Shotgun Surgery, Divergent Change, Speculative Generality, Message Chains, Middle Man, Refused Bequest.

### Dashboard

The reference mockup is [mockups/dashboard.html](mockups/dashboard.html). It uses fake data.

**Generation**

- One script, the **state reader**, reads the hub's `.local/` files and git. It has two outputs: text for `/alper:status`, and HTML for the dashboard. The two outputs always show the same data.
- The dashboard is a read-only view. It never stores state and never writes to the hub.
- The renderer writes a static page to `.local/dashboard/index.html`. It renders the markdown of the spec, milestone, and ticket files to HTML, and embeds all data in the page. It also writes the same data to `.local/dashboard/state.js`, for an open page. No server.
- The plugin ships its own copy of mermaid. The renderer copies it to `.local/dashboard/`, so the page works offline. No CDN.
- The orchestrator runs the renderer after each state write.
- `/alper:dashboard` runs the renderer and gives the path of the page.
- The page stays in `.local/`. It is never published or shared.

**Behavior**

- Every 10 seconds, the page loads `state.js` again as a script (a `file://` page can load a script but cannot fetch a file). If the data changed, the page redraws in place, with no reload, so the live view keeps running. If `state.js` names a new dashboard version, the page reloads. A "Live" button pauses and resumes the refresh.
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
| Spec | Key, branch, bases, problem, solution, all spec diagrams, user stories, pattern picks, test seams, out of scope, links to the sketch and prototype verdicts, milestone list |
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

- **Commands:** `/alper:setup`, `/alper:brainstorm`, `/alper:prototype`, `/alper:spec`, `/alper:build`, `/alper:status`, `/alper:dashboard`.
- **Internal:** `commit`, `tdd`, `patterns`, `review`, `judge-rules`, `writing-for-agents`.

## Testing Decisions

- A good test checks external behavior through a module's interface, not its implementation details.
- Alper's deterministic logic must be testable without a model: commit key validation, commit message format, the milestone ceiling, ticket graph generation, frontier calculation, resume reconciliation, and the state reader.
- The prototype scripts must also be testable without a model: the variant joiner, the story trace check (screens with no story, and stories with no screen), and the gap count for each round (stop rule 4 of sketch mode). Their test fixtures follow the contracts in [agents/designer.md](agents/designer.md).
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
- A dashboard server, live push updates, or edits from the dashboard. The page is read-only and static.
- Publishing or sharing the dashboard.
- Prototypes in a product repo, prototype branches, or prototypes that need a server or the real components.
- Wireframes and sketches with color, brand, or the theme. Those belong to the hi-fi phase.
- A hi-fi phase in sketch mode. The sketch stays grey until the "What" summary is confirmed.
- Sketch screens that no user story needs.

## Further Notes

- "Start slow" still applies to full autonomy. The brakes are the only control between the approved breakdown and the spec branch. Add brakes when a real failure shows a gap. Do not remove brakes to go faster.
- Credit Matt Pocock's skills in the README as the source of the idea → spec → build model, the grill rounds, prototypes (variant switcher and logic demo), tracer-bullet tickets, two-axis review, and writing for agents. Alper rebuilds these ideas and does not copy his files.
