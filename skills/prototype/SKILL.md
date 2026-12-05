---
name: prototype
description: Alper prototype. Builds throwaway code that answers one design question that talk left open - UI variants on the app's real page, or a state demo for a logic model. Use when the developer runs /alper:prototype, or picks the prototype option for a brainstorm question. A design that the developer already settled goes to /alper:spec, not here.
argument-hint: "[spec ID] [question]"
---

# Prototype

A prototype is **throwaway code that answers one question**. The question decides the shape. You run the loop and talk to the developer. The `designer` agent writes the prototype code. The prototype ends in a one-line **verdict**, and the decisions behind it go into text that `builder` reads.

## Scripts

`alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`. Run `alper paths` once from the hub folder, and keep its hub path. After that, put `--hub <hub>` after the command and its arguments in each call, so a call works from any folder.

| Script | Command | Result |
|---|---|---|
| Model lookup | `alper model designer` (or `explorer`) | The model to pass, or nothing |
| Spec paths | `alper paths <spec>` | The spec folder and its `prototypes/` path |
| New spec ID | `alper spec-new <slug>` | A new spec folder (from `/alper:prototype` with no spec) |
| Variant joiner | `alper join <out> <variant files...> [--question "<q>"]` | One page with the ←/→ switcher and `?v=` (hub variants only) |

## 1. Check the question

1. Write the question in one line. A good question has one answer that a page or a demo can show. If it holds two questions, split it, and run one now.
2. Check that talk cannot settle it. The developer has seen the options in words and still cannot pick, or the answer depends on how the page or the model feels in use. If a plain answer can settle it, ask it as a question and stop here.
3. Find the spec. From brainstorm, use the spec ID that brainstorm took. From `/alper:prototype`, ask the developer which spec. If the question belongs to no spec yet, take a new spec ID.

Done when the question is one line, the developer agrees that it needs a prototype, and you have one spec folder.

## 2. Pick the branch

| The question | Branch | Read |
|---|---|---|
| "What should this screen look like?" | UI | [UI.md](UI.md) |
| "Does this logic or state model hold?" | Logic | [LOGIC.md](LOGIC.md) |

The two branches make very different artifacts. A wrong pick wastes the whole prototype. If the question fits both, ask the developer one numbered question, with your recommended branch.

Name the prototype: lowercase `a-z`, `0-9`, and `-`, 12 characters or fewer. Create `<spec>/prototypes/<name>/verdict.md` from [the record](#the-verdictmd-record) below.

Done when `verdict.md` exists and you have read the branch file.

## 3. Run the rounds

The branch file gives the steps of each round. For each `designer` call:

1. Build the brief from [agents/designer.md](../../agents/designer.md). The brief carries paths, and `designer` reads them.
2. Get the model from the model lookup script. Start `designer` with that model, or with no model if the script returns nothing. Start parallel calls in one message.
3. Read each return block. `blocked`: fix the brief and call again, or ask the developer for the missing input.

After each round, show the developer how to open the prototype and what to judge. Take the developer's reaction word for word. Add 1 to `rounds` in `verdict.md`.

**Checkpoint:** after 3 rounds, stop and ask the developer to pick one option:

- **Settle:** the current version is the verdict.
- **Split:** the question is too big. Cut it smaller. Each smaller question is a new prototype.
- **Continue:** run 3 more rounds.

Done when the developer names the winner, or picks **Settle**.

## 4. Capture the verdict

1. Write the verdict in one line in `verdict.md`, and set `final`.
2. Write each decision into a user story, the glossary, or an ADR. List each place in `verdict.md`. A decision that is only in the prototype never reaches `builder`.
3. Do the branch file's capture steps.
4. From brainstorm: give the verdict back to the round as one line. From `/alper:prototype` on a spec with an approved breakdown: if a decision changed, tell the developer to run `/alper:spec` again and approve the new breakdown.

Done when `verdict.md` names the verdict and `final`, and every decision has a place in the text.

## Rules for both branches

- **Throwaway.** No tests, no error handling beyond what makes it run, no abstractions. The point is to learn one thing fast.
- **No persistence.** State lives in memory. Mutations go to a stub.
- **Trivial to run.** One command, or one file to double-click.
- **Show the state.** After each action or variant switch, the full relevant state is visible.
- **Domain words.** Labels use the glossary's words, never code names.
- **Never in main.** The prototype lives in the hub, or on a `prototype/` branch that never merges. The validated decision reaches the product only through the text and `builder`.

## The `verdict.md` record

```markdown
---
question: <one line>
branch: ui | logic
where: repo | hub
repo: <repo name, when where is repo>
protoBranch: <prototype/<spec ID>-<name>, when where is repo>
from: <the branch that the checkout was on before, when where is repo>
run: <the command to start it, and the URL with ?variant=, when where is repo>
rounds: 0
final: <ui: the winning variant key; logic and hub variants: the file name>
---

## Verdict
<one line>

## Decisions
- <decision> → <user story number, glossary term, or ADR>
```
