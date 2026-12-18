---
name: writing-for-agents
description: Alper writing rules for documents that an agent acts on (tickets, milestones, briefs, acceptance checks, specs, the brainstorm record, and Alper's skill and agent files). Use before you write or change one.
user-invocable: false
---

# Writing for agents

An Alper agent starts with a fresh context. The document it gets is all it knows about the task. Write each document so that every run of the agent takes the **same path** through it, and stops at the **same point**.

The rules below apply to every document. [The checklists](#checklists) at the end say what each Alper document needs.

## 1. Point, do not copy

A **pointer** names a file and says **when** to read it: "Read `api/test/http/refunds.spec.ts` before you write the first test." A copy of the file's content goes stale, and it costs context in every run, also in the runs that do not need it.

- The wording of the pointer decides whether the agent reads the file. "See also X" is weak. "Read X before step 3" is strong.
- Name the condition when only some cases need the file: "When the ticket gives a golden check's result, read its fixture."
- Copy only what the agent cannot find by looking: a reason, a decision, an unwritten rule. A command in `package.json`, a value in the repo profile, or a path in the hub layout is already in the environment. Point to it.

## 2. Steps first, reference after

A document holds **steps** (what to do, in order) and **reference** (rules and facts to look up). Put the steps where the agent sees them first.

- Reference that every case needs stays in the file, under its own heading, after the steps.
- Reference that only some cases need goes into a separate file, behind a pointer with its condition. The brainstorm skill does this: ROUND-FORMAT.md, DOMAIN-LENS.md, and DESIGN-TWICE.md each hold one step.
- Keep a concept's rule, its exceptions, and its example under one heading. A rule split over three places gets applied in one of them.

## 3. Each step ends on a check

Each step ends on a condition that the agent can **observe**: a test passes, a file exists, a command exits 0, a list is empty. "Understand the code" has no end, so the agent ends it early to reach the next step.

- Make the condition **complete**: "each acceptance criterion has a test", not "write tests".
- When a condition cannot be sharp, and agents still rush it, move the later steps into a separate agent call. Later steps in the same context pull the agent forward.

## 4. One word for one thing

Use the glossary's word, and the same word every time. A second word for the same thing reads as a second thing.

Alper's own words carry a full behavior in one token. Use them as they are: **tracer bullet**, **seam**, **frontier**, **brake**, **gap**, **verdict** (the judge's fix, defer, or reject), **pointer**, **state sentence**. Prefer a word that the model already knows to a new one. A new word costs a definition.

Before you give a word a new meaning, look for it in the glossary and in these words. A word with two meanings in one pipeline makes the agent apply the wrong one.

## 5. Say what to do

Write the target behavior: "Commit each finding on its own." A sentence that names a forbidden act puts that act in the agent's mind. Keep a prohibition only for a hard limit that has no positive form, and put the target next to it: "Change files only in `repoPath`. Never write in the hub."

## 6. Cut what does not change behavior

Read each sentence and ask: does the agent act differently with it? When the answer is no, delete the whole sentence.

- A sentence that asks for what the agent does by default ("be careful", "write clean code") changes nothing.
- A fact that two files state is a fact that one file will get wrong. Keep it in one place, and point to it.
- A line that described the old behavior is worse than no line. When the behavior changes, change or delete the line in the same edit.

## 7. Keep the always-loaded text small

Each skill's `description` and each agent's `description` load in every session, also in the sessions that never use them. This is **context load**: each word costs on each turn.

- Write the description as what the file is, then one trigger for each distinct case. Two wordings of one case are one case: keep one.
- Cut from the description what the body already says.
- A skill that only the developer starts gets `disable-model-invocation: true`. Its description is then one line for the developer, with no triggers.
- A skill that an agent preloads (`skills:`), or that another skill must reach, stays model-invoked. An agent does not preload a skill with `disable-model-invocation: true`, and it gives no error.

## Checklists

### Ticket (architect writes it, builder reads it)

- [ ] The title is a state sentence in the glossary's words.
- [ ] **What to build** names one behavior in one repo, and what is out of the ticket's reach.
- [ ] **Tracer bullet** draws one path from the trigger to the outcome, and its `seam` node is the interface that **Test seam** names.
- [ ] **Test seam** names the interface the tests go through, and one prior-art file.
- [ ] Each **acceptance criterion** is observable through the seam: an input and the expected result.
- [ ] **Context** holds pointers with conditions: spec sections, ADRs, the provider ticket of a contract, the golden check in `fixtures/checks.md` for a calculated result.
- [ ] Each **acceptance criterion** splits into clauses that builder can each give one Test plan row.
- [ ] A ticket on a changed contract names its step (expand, migrate, or contract) and points to the pinned shape in the spec.
- [ ] The ticket, its pointers, and the code it touches fit one fresh context window.

### Subagent brief (the orchestrator writes it)

- [ ] Every field that the agent file's brief table lists, and only those.
- [ ] Paths, not content. Absolute paths for files outside the hub.
- [ ] Feedback from the developer goes in word for word, never summarized.

### Milestone and acceptance check

- [ ] **Goal** states what works end to end, across which repos.
- [ ] **Shape** marks only this milestone's modules `new` or `changed`, with the same names as the spec's module map.
- [ ] **Acceptance check** names behavior that a person could observe, not code.
- [ ] `stories` lists each user story that the acceptance check proves.
- [ ] `check` is `live` only for a risk that tests with fakes do not see, and `checkReason` names that risk. Otherwise it is `review`.
- [ ] `check.md` says how to run the check from the hub, and what a pass looks like.
- [ ] A script check prints `PASS`, `FAIL`, or `SKIP` for each step, runs every step, and has a dry mode (`ALPER_CHECK_DRY=1`).

### Spec and brainstorm record

- [ ] Each decision is in one place: a story, the glossary, an ADR, or Implementation Decisions. Other places point to it.
- [ ] Each pattern pick names the variation that exists now, or the pattern already in play.
- [ ] Open questions are empty before the spec is written.

### Alper's own skills and agent files

- [ ] The `description` starts with what the file is, then lists each distinct case that should trigger it, once (rule 7).
- [ ] Each step ends on a check (rule 3).
- [ ] The CLI's `--help`, the hub layout, and the templates are the source for commands and paths. The skill points to them.
