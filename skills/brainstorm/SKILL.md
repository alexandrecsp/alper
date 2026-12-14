---
name: brainstorm
description: Alper brainstorm. Grills the developer in rounds of questions with options and a recommendation, first the What, then the How (pattern picks, contracts, test seams, ADRs). Use when the developer runs /alper:brainstorm or wants to plan a new feature or product change with Alper.
argument-hint: "<slug or spec ID>"
---

# Brainstorm

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`. Run `alper paths` once from the hub folder, and keep its hub path. After that, put `--hub <hub>` after the command and its arguments in each call, so a call works from any folder.

`explorer` finds **facts**. The developer makes **decisions**. You never ask the developer for a fact that the repos hold.

## 1. Take the spec ID

- With a spec ID that exists, continue its brainstorm: read `brainstorm.md` and resume at the open round. When `alper handoff list --spec <id>` lists a pending handoff, show its name and focus, and offer `/alper:handoff pickup <name>` before the round.
- Otherwise, agree a slug with the developer (`a-z`, `0-9`, `-`, 12 characters or fewer), then `alper spec-new <slug>`. It takes the next free number and writes `.local/specs/<id>/brainstorm.md`.

`brainstorm.md` is the record. Write each round, each answer, and each fact into it as you go, so that `/alper:spec` can write the spec with no new questions, and a crash loses nothing. The record must pass the Spec and brainstorm record checklist in `${CLAUDE_PLUGIN_ROOT}/skills/writing-for-agents/SKILL.md`.

Read the hub's `GLOSSARY.md` and each repo profile (`alper config`). Decide greenfield (no product code yet) or brownfield, and record it. The cross-repo ADRs wait for "How".

Run `alper knowledge`. When it lists contexts, the hub has **knowledge**: the product's ontology. Its concepts, their relations and states, the rules that the product follows today, and the ports where its contexts meet. Read the knowledge by [Knowledge](#knowledge) in each round.

Done when `brainstorm.md` exists and its `greenfield` field holds `true` or `false`.

## 2. Rounds

Each round:

1. Build the **frontier**: every open question whose prerequisites are settled. Ask a question only when no pending answer can make it useless. Record each question's prerequisites. A choice you would make silently is a frontier question too. Each open question that waits on a frontier question goes in the round's `held`, with the keys of the questions it waits on (ROUND-FORMAT.md). The questions in the last round's `deferred` join the frontier.
2. Run the **domain lens** on the developer's latest answers, by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/DOMAIN-LENS.md`. Its questions join the frontier, and its claims about the code join the facts.
3. Get the facts without a stop before the round:
   - A **small fact** is in one file or one symbol. Look it up in the main thread with Grep or Read.
   - Send the other fact questions to `explorer` (`task: facts`) in one background call. Ask the round while it works.
   - A question that a pending fact can settle waits for the next round. When every frontier question waits on a fact, wait for `explorer`.
   - When facts return, put them in `brainstorm.md` under Facts, with sources. Drop the questions that facts settle.
   - When the hub has knowledge, run [Knowledge](#knowledge) on the parts of the product that the latest answers name.

   The step ends when the round holds no question that a pending fact can settle.
4. Write the round by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`: questions grouped under categories, each with its options and a recommended answer. Send every frontier question in it through `alper ask --spec <id>`. It puts the keystone first, keeps at most `roundCap` questions, numbers them, and records the round.
5. Read the developer's reply by ROUND-FORMAT.md's **Reading the answers**. Record it with `alper answer --spec <id> <token>...`.
6. When an answer is not clear, ask again in the next round.

**What, then How.** A "What" decision leaves the implementation open: two different builds could both satisfy it. A "How" decision picks between builds. During "What", **park** each "How" question: write it under Parked for How in `brainstorm.md`, and keep it out of the round. During "How", a gap in "What" goes into the next round with the `(What)` tag. Hold back the "How" questions that depend on it until it is answered.

**Prototypes.** Ask every question in words first. A question becomes a **prototype question** only when it came back unsettled: the developer saw the options and cannot pick, and the answer depends on how a screen looks or how a state model behaves in use. Then ask it again with a prototype as one option, by ROUND-FORMAT.md's `(Prototype)` tag. Run the `prototype` skill only when the developer picks that option, and record its one-line verdict as the answer.

## 3. "What"

Settle the product, not the code: the goal, the users, their main jobs, the user stories, the rules, the empty and error states, the data the product needs, and what is out of scope.

- First round: the goal, the users, and the main jobs. These are decisions, so ask them at once, with no `explorer` call.

When the "What" frontier is empty, write the **What summary** in `brainstorm.md`: goal, users, numbered user stories ("As a <actor>, I want <feature>, so that <benefit>."), rules, out of scope, and, last, the Parked for How list. Show it and wait for the developer to confirm it. A change goes back into the rounds. The parked questions go into the first "How" frontier.

When the developer confirms it, run `alper what-confirm <id>`. It checks that the summary has numbered user stories, and records `whatConfirmed: true` and `phase: how`. When it fails, fix the summary, show it again, and ask again. Done when `alper what-confirm <id>` exits 0.

## 4. "How"

1. Read the cross-repo ADRs in the hub's `docs/adr/`. Then start `architect` with `task: how` (model from `alper model architect`). Brief: `cli`, `hub`, `spec`, `brainstorm`, `profiles`, and `repos`.
2. Ask its decisions as rounds, with the parked questions in the first one: each module's and each contract's pattern pick (or `none`, the default) with its reason, the cross-repo contracts, the test seams, and the base branch rules. Its options, recommendations, and flips become the round's options, recommendations, and `flip` fields. Give `assume: true` to each question whose wrong answer is cheap to undo (ROUND-FORMAT.md, **Assumed questions**).
3. **Design it twice.** Before you ask a question about a module's interface or a cross-repo contract, and the developer has not named its shape, run `${CLAUDE_PLUGIN_ROOT}/skills/patterns/DESIGN-TWICE.md`. Its designs become that question's options.
4. **Each changed contract** gets a question: do its consumers change too, or does the contract stay compatible (an additive change)? Name the consumers in the question. When the hub has knowledge, run `alper knowledge impact "<kind> <name>"` for the contract's port: its `in` and `out` lists name the contexts on each side.
5. A pick that changes a brownfield repo's architecture needs an ADR in that repo. No ADR, no change.
6. Record the answers under How decisions, Contracts, and Test seams.

Done when each module has a row in How decisions, each cross-repo flow has a contract, and each repo has a test seam.

## Knowledge

The knowledge says what the product does today. Use it as facts, never as decisions.

1. **Find what the change touches.** Run `alper knowledge impact <target> ...` with each file, code unit (`repo:path [Unit]`), or port (`<kind> <name>`) that the answers or the facts name. Follow its `next` line.
2. **Read each rule, relation, and concept it returns** in its `knowledge/<context>.yaml`. Put each one under Facts in `brainstorm.md`, with its id, its status, and one line on what it says. For a rule, add one of its examples: the case and its outcome.
3. **Turn the rules into questions.** Each of these goes into the next "What" round:
   - a `confirmed` rule or relation that the change would change: the expert decided it. Ask the developer to keep it or change it, and name its id;
   - a `wrong` rule, or a rule with `suspect: true`, in the touched code: ask whether this spec fixes it;
   - a port with contexts on its other side: ask whether those contexts change too;
   - a context in `stale`: say that its elements may no longer hold.
4. **Say what it does not cover.** When `uncovered` is not empty, write under Facts that no knowledge covers those parts.

Check: each rule, relation, and concept that `impact` returned is under Facts, and each confirmed rule or relation that the change would change has a question.

## 5. Write the decisions down

- **Cross-repo ADRs** go in the hub's `docs/adr/`, from `${CLAUDE_PLUGIN_ROOT}/templates/adr.md`, numbered `NNNN-<slug>.md`.
- Each ADR's **Revisit when** holds the flip of the question that decided it, from `brainstorm.md`, or "none".
- **Repo-only ADRs** go into that repo, on the spec branch. The spec branch does not exist yet: write the ADR text into `brainstorm.md` under ADRs, with the repo and the file name. `/alper:spec` commits them after the breakdown is approved.
- The glossary is current, by DOMAIN-LENS.md's **As terms settle**.
- Each prototype verdict is in a story, the glossary, or an ADR (the `prototype` skill does this).

Done when each ADR that the developer accepted is a file in `docs/adr/` or a block under ADRs in `brainstorm.md`.

## Done

Done when "What" is confirmed, every "How" question has an answer, Open questions in `brainstorm.md` is empty, and the glossary and ADRs are written. Offer to commit the hub's versioned changes (the proposed concepts in `knowledge/`, the glossary, ADRs) with `alper hub-commit --subject "<subject>" --body "<bullets>" [--key <key>]` (the `commit` skill). The spec's key comes later, in `/alper:spec`: when the hub has a `keyPattern`, ask for the key of this commit, and check it with `alper key-check <value>`. Tell the developer the next step: `/alper:spec <id>`.
