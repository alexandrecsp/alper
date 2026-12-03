---
name: brainstorm
description: Alper brainstorm. An interactive grill in rounds of questions grouped by category, each with options and a recommended answer, "What" first (with a clickable sketch in a greenfield product), then a confirmed summary, then "How" (pattern picks, contracts, test seams, ADRs). Prototypes answer questions that talk cannot settle. Use when the developer runs /alper:brainstorm or wants to plan a new feature or product change with Alper.
argument-hint: "<slug or spec ID>"
---

# Brainstorm

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`.

You run the grill in the main thread, because subagents cannot talk to the developer. `explorer` finds **facts**. The developer makes **decisions**. You never ask the developer for a fact that the repos hold.

## 1. Take the spec ID

- With a spec ID that exists, continue its brainstorm: read `brainstorm.md` and resume at the open round.
- Otherwise, agree a slug with the developer (`a-z`, `0-9`, `-`, 12 characters or fewer), then `alper spec-new <slug>`. It takes the next free number and writes `.local/specs/<id>/brainstorm.md`.

`brainstorm.md` is the record. Write each round, each answer, and each fact into it as you go, so that `/alper:spec` can write the spec with no new questions, and a crash loses nothing. The record must pass the Spec and brainstorm record checklist in `${CLAUDE_PLUGIN_ROOT}/skills/writing-for-agents/SKILL.md`.

Read the hub's `GLOSSARY.md`, the cross-repo ADRs in `docs/adr/`, and each repo profile (`alper config`). Decide greenfield (no product code yet) or brownfield, and record it.

## 2. Rounds

Each round:

1. Build the **frontier**: every open question whose prerequisites are settled. Ask a question only when no pending answer can make it useless. Record each question's prerequisites. A choice you would make silently is a frontier question too.
2. Send `explorer` (`task: facts`) the questions that facts can answer, in one call before you ask. Put the facts in `brainstorm.md` under Facts, with sources. Drop the questions that facts settle.
3. Write the round by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`: questions grouped under categories, each with its options and a recommended answer. Ask every frontier question in it.
4. Read the developer's reply by ROUND-FORMAT.md's **Reading the answers**. Record each answer in `brainstorm.md`.
5. When an answer is not clear, ask again in the next round.

**What, then How.** A "What" decision leaves the implementation open: two different builds could both satisfy it. A "How" decision picks between builds. During "What", **park** each "How" question: write it under Parked for How in `brainstorm.md`, and keep it out of the round. During "How", a gap in "What" goes into the next round with the `(What)` tag. Hold back the "How" questions that depend on it until it is answered.

A question that talk cannot settle (how a screen looks, how a flow feels, whether a state model holds) becomes a **prototype question**. Run the `prototype` skill in question mode, and record its one-line verdict as the answer.

## 3. "What"

Settle the product, not the code: the goal, the users, their main jobs, the user stories, the rules, the empty and error states, the data the product needs, and what is out of scope.

- First round: the goal, the users, and the main jobs.
- **Greenfield:** after the first round, run the `prototype` skill in **sketch mode** between rounds. The sketch's gaps become the next round's questions.
- Update `GLOSSARY.md` when a term is settled: one row per term, in the product's words.

When the "What" frontier is empty, write the **What summary** in `brainstorm.md`: goal, users, numbered user stories ("As a <actor>, I want <feature>, so that <benefit>."), rules, out of scope, and, last, the Parked for How list. Show it and wait for the developer to confirm it. A change goes back into the rounds. In greenfield, the confirmation freezes the sketch. The parked questions go into the first "How" frontier.

Set `whatConfirmed: true` and `phase: how` in `brainstorm.md`.

## 4. "How"

1. Start `architect` with `task: how` (model from `alper model architect`). Its brief points to `brainstorm.md`, the patterns skill (`${CLAUDE_PLUGIN_ROOT}/skills/patterns/`), the profiles, and the repos.
2. Ask its decisions as rounds, with the parked questions in the first one: each module's and each contract's pattern pick (or `none`, the default) with its reason, the cross-repo contracts, the test seams, and the base branch rules. Its options and recommendations become the round's options and recommendations.
3. A pick that changes a brownfield repo's architecture needs an ADR in that repo. No ADR, no change.
4. Record the answers under How decisions, Contracts, and Test seams.

## 5. Write the decisions down

- **Cross-repo ADRs** go in the hub's `docs/adr/`, from `${CLAUDE_PLUGIN_ROOT}/templates/adr.md`, numbered `NNNN-<slug>.md`.
- **Repo-only ADRs** go into that repo, on the spec branch. The spec branch does not exist yet: write the ADR text into `brainstorm.md` under ADRs, with the repo and the file name. `/alper:spec` commits them after the breakdown is approved.
- The glossary is current.
- Each prototype verdict is in a story, the glossary, or an ADR (the `prototype` skill does this).

## Done

Done when "What" is confirmed, every "How" question has an answer, Open questions in `brainstorm.md` is empty, and the glossary and ADRs are written. Offer to commit the hub's versioned changes (glossary, ADRs). Tell the developer the next step: `/alper:spec <id>`.
