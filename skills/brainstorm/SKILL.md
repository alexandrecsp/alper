---
name: brainstorm
description: Alper brainstorm. Grills the developer in rounds with options and a recommendation, the What, then the How. Use when the developer wants to plan a feature or product change with Alper.
argument-hint: "<slug or spec ID> [--mockup <name>]"
---

# Brainstorm

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`. Run `alper paths` once from the hub folder, and keep its hub path. After that, put `--hub <hub>` after the command and its arguments in each call, so a call works from any folder.

`explorer` finds **facts**. The developer makes **decisions**. You never ask the developer for a fact that the repos hold.

## 1. Take the spec ID

- With a spec ID that exists, continue its brainstorm: read `brainstorm.md` and resume at the open round. Run `alper handoff list --spec <id>`. For each entry in `handoffs`, show its name and focus, and offer `/alper:handoff pickup <name>` before the round.
- Otherwise, agree a slug with the developer (`a-z`, `0-9`, `-`, 12 characters or fewer), then `alper spec-new <slug>`. It takes the next free number and writes `.local/specs/<id>/brainstorm.md`.

`brainstorm.md` is the record. Write each round, each answer, and each fact into it as you go, so that `/alper:spec` can write the spec with no new questions, and a crash loses nothing. The record must pass the Spec and brainstorm record checklist in `${CLAUDE_PLUGIN_ROOT}/skills/writing-for-agents/SKILL.md`.

Read the hub's `GLOSSARY.md` and each repo profile (`alper config`). Decide greenfield (no product code yet) or brownfield, and record it. The cross-repo ADRs wait for "How".

Done when `brainstorm.md` exists and its `greenfield` field holds `true` or `false`.

## 2. Harvest a mockup

Do this step only when the developer names a mockup ("implement this flow", `--mockup <name>`). Otherwise go to step 3.

1. Run `alper mockup show <name>`. Take its live `decisions` and `checks`. A decision with a spec in `specs` is in another spec already.
2. Ask one round about the part that goes into this spec. Each option is a group of decisions, named by what the developer does on the page. Recommend the smallest group that a user can use alone.
3. Each check in that part needs `fixtures/<C>.json` in the mockup folder: `{ call, args, expect }`, the rule's function, the smallest inputs that give the result, and the result. Write the ones that are missing. Take the rows from `data.json`. With real data, keep only the fields that the check needs, and replace the names of people and customers. When the mockup has `src/rules.js`, run `alper mockup check <name>` first: a harvest takes only checks that pass.
4. Run `alper mockup harvest <name> --spec <id> --decisions <IDs> --checks <IDs|none>`. Run each `next`, and ask each `ask`.
5. Weeks can pass between a mockup and its harvest. Send `explorer` (`task: facts`) one question for each decision: does the current code do this already, or does it conflict? Each conflict is a question in the first What round.
6. Write each decision into `brainstorm.md`, under Facts, as "Mockup <name> <D>: <rule>". The What rounds use them as settled answers, and ask only the gaps: the users, the empty and error states, and what is out of scope.

Done when `alper mockup harvest` exits 0 and each decision is under Facts.

## 3. Rounds

Each round:

1. Build the **frontier**: every open question whose prerequisites are settled. Ask a question only when no pending answer can make it useless. Record each question's prerequisites. A choice you would make silently is a frontier question too. Each open question that waits on a frontier question goes in the round's `held`, with the keys of the questions it waits on (ROUND-FORMAT.md). The questions in the last round's `deferred` join the frontier.
2. Run the **domain lens** on the developer's latest answers, by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/DOMAIN-LENS.md`. Its questions join the frontier, and its claims about the code join the facts.
3. Get the facts without a stop before the round:
   - A **small fact** is in one file or one symbol. Look it up in the main thread with Grep or Read.
   - Send the other fact questions to `explorer` (`task: facts`) in one background call. Ask the round while it works.
   - A question that a pending fact can settle waits for the next round. When every frontier question waits on a fact, wait for `explorer`.
   - When facts return, put them in `brainstorm.md` under Facts, with sources. Drop the questions that facts settle.

   The step ends when the round holds no question that a pending fact can settle.
4. Write the round by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`: questions grouped under categories, each with its options and a recommended answer. Send every frontier question in it through `alper ask --spec <id>`. It puts the keystone first, keeps at most `roundCap` questions, numbers them, and records the round.
5. Record the developer's reply with `alper answer --spec <id> <token>...`, by ROUND-FORMAT.md's step 4.
6. When an answer is not clear, ask again in the next round.

**What, then How.** A "What" decision leaves the implementation open: two different builds could both satisfy it. A "How" decision picks between builds. During "What", **park** each "How" question: write it under Parked for How in `brainstorm.md`, and keep it out of the round. During "How", a gap in "What" goes into the next round with the `(What)` tag. Hold back the "How" questions that depend on it until it is answered.

**Mockups.** Ask every question in words first. A question becomes a **mockup question** only when it came back unsettled: the developer saw the options and cannot pick, and the answer depends on how a screen or a calculation behaves in use. Then ask it again with "stop and build a mockup" as one option, by ROUND-FORMAT.md's `(Mockup)` tag. When the developer picks it, record the answer as "mockup", and run `/alper:mockup` with the question as the seed. The brainstorm waits. The harvest into this spec (step 2) brings the answer back.

## 4. "What"

Settle the product, not the code: the goal, the users, their main jobs, the user stories, the rules, the empty and error states, the data the product needs, and what is out of scope.

- First round: the goal, the users, and the main jobs. These are decisions, so ask them at once, with no `explorer` call.

When the "What" frontier is empty, write the **What summary** in `brainstorm.md`: goal, users, numbered user stories ("As a <actor>, I want <feature>, so that <benefit>."), rules, out of scope, and, last, the Parked for How list. Show it and wait for the developer to confirm it. A change goes back into the rounds. The parked questions go into the first "How" frontier.

When the developer confirms it, run `alper what-confirm <id>`. It checks that the summary has numbered user stories, and records `whatConfirmed: true` and `phase: how`. When it fails, fix the summary, show it again, and ask again. Done when `alper what-confirm <id>` exits 0.

## 5. "How"

1. Read the cross-repo ADRs in the hub's `docs/adr/`. Then start `architect` with `task: how` (model from `alper model architect`). Brief: `cli`, `hub`, `spec`, `brainstorm`, `profiles`, and `repos`.
2. Ask its decisions as rounds, with the parked questions in the first one: each module's and each contract's pattern pick (or `none`, the default) with its reason, the cross-repo contracts, the test seams, and the base branch rules. Its options, recommendations, and flips become the round's options, recommendations, and `flip` fields. Give `assume: true` to each question whose wrong answer is cheap to undo (ROUND-FORMAT.md, **Assumed questions**).
3. **Design it twice.** Before you ask a question about a module's interface or a cross-repo contract, and the developer has not named its shape, run `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/DESIGN-TWICE.md`. Its designs become that question's options.
4. **Each changed contract** gets a question: do its consumers change too, or does the contract stay compatible (an additive change)? Name the consumers in the question.
5. A pick that changes a brownfield repo's architecture needs an ADR in that repo. No ADR, no change.
6. Record the answers under How decisions, Contracts, and Test seams.

Done when each module has a row in How decisions, each cross-repo flow has a contract, and each repo has a test seam.

## 6. Write the decisions down

- **Cross-repo ADRs** go in the hub's `docs/adr/`, from `${CLAUDE_PLUGIN_ROOT}/templates/adr.md`, numbered `NNNN-<slug>.md`.
- Each ADR's **Revisit when** holds the flip of the question that decided it, from `brainstorm.md`, or "none".
- **Repo-only ADRs** go into that repo, on the spec branch. The spec branch does not exist yet: write each one from `${CLAUDE_PLUGIN_ROOT}/templates/adr.md` to `.local/specs/<spec>/adrs/<repo>/<file>.md` in the hub. Name the file as the repo names its ADRs in its `adrDir`. Add one line under ADRs in `brainstorm.md`: repo, title, file. `/alper:spec` commits them after the breakdown is approved.
- The glossary is current, by DOMAIN-LENS.md's **As terms settle**.
- Each harvested mockup decision is in a story, a rule, the glossary, or an ADR.

Done when each ADR that the developer accepted is a file in the hub's `docs/adr/` or in the spec's `adrs/<repo>/`, with its line under ADRs in `brainstorm.md`.

## Done

Done when "What" is confirmed, every "How" question has an answer, Open questions in `brainstorm.md` is empty, and the glossary and ADRs are written. Offer to commit the hub's versioned changes (glossary, ADRs) with `alper hub-commit --subject "<subject>" --body "<bullets>" [--key <key>]` (the `commit` skill). The spec's key comes later, in `/alper:spec`: when the hub has a `keyPattern`, ask for the key of this commit, and check it with `alper key-check <value>`. Tell the developer the next step: `/alper:spec <id>`.
