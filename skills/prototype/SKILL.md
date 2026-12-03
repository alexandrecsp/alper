---
name: prototype
description: Alper prototype. Answers a question that talk cannot settle with a throwaway HTML prototype in the hub, drawn by the designer agent. Use when a brainstorm round holds a screen, flow, or state-model question that answers do not settle; when a greenfield brainstorm needs a sketch between "What" rounds; or when the developer runs /alper:prototype.
argument-hint: "[spec ID] [question]"
---

# Prototype

A prototype is a **throwaway** HTML file that answers one **question**. You run the loop and talk to the developer. The `designer` agent draws. The prototype ends in a one-line **verdict**, and the decisions behind it go into text that `builder` reads.

Hold these in every branch:

- **The text is the truth.** A decision counts only when you write it into a user story, the glossary, or an ADR. The picture is evidence.
- **Hub only.** You and `designer` write only in the spec folder in the hub's `.local/`. Product repos stay untouched.
- **One file for each `designer` call.** You write the briefs, the records, and the text. `designer` writes the HTML.
- [agents/designer.md](../../agents/designer.md) defines the brief fields, the HTML contracts, and the return block. Build every brief from that file.

## Scripts

`alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`.

| Script | Command | Result |
|---|---|---|
| Model lookup | `alper model designer` (or `explorer`) | The model to pass, or nothing |
| Spec paths | `alper paths <spec>` | The spec folder and its `prototypes/`, `sketch/`, and `theme/` paths |
| New spec ID | `alper spec-new <slug>` | A new spec folder (from `/alper:prototype` with no spec) |
| Variant joiner | `alper join <out> <variant files...> [--question "<q>"]` | One page with the ←/→ switcher and `?v=` |
| Story trace check | `alper trace <screens.html> <spec.md or brainstorm.md> [--no-ui 4,7]` | Screens with no story, stories with no screen; exit 1 when either exists |
| Gap count | `alper gaps <sketch/gaps.md> <round>` | Opened and closed gaps in the round; exit 1 when the loop must stop |

## 1. Find the spec

- From brainstorm: use the spec ID that brainstorm took.
- From `/alper:prototype`: ask the developer which spec. If the question belongs to no spec yet, take the next free spec ID.

Every path below is inside that spec's folder: `<spec>/`.

Done when you have one spec folder.

## 2. Pick the mode and branch

| Situation | Branch | Read |
|---|---|---|
| Brainstorm asks for a sketch in a greenfield product, between "What" rounds | Sketch | [SKETCH.md](SKETCH.md) |
| A question about what a screen or flow looks like | UI | [UI.md](UI.md) |
| A question about state, rules, or transitions | Logic | [LOGIC.md](LOGIC.md) |

Sketch mode runs only when brainstorm calls it. From here, it follows [SKETCH.md](SKETCH.md), and uses only items 1 to 3 of step 4 to call `designer`. It has its own records and its own stop rule.

If a question fits UI and logic both, ask the developer one numbered question, with your recommended branch.

Done when you have read the branch file.

## 3. Set up the question

1. Write the question in one line. A good question has one answer that a picture or a demo can show. If it holds two questions, split it now.
2. Name the prototype: lowercase `a-z`, `0-9`, and `-`, 12 characters or fewer.
3. Create `<spec>/prototypes/<name>/verdict.md` with the record below, in phase `wireframe` (UI) or `logic` (logic).
4. Start `explorer` for the data facts: real field names, data shapes, realistic values and counts, and the largest realistic case. Write its report to `<spec>/prototypes/<name>/data.md`. In greenfield, write `data.md` yourself from the stories and the glossary.

Done when `verdict.md` and `data.md` exist.

## 4. Run the rounds

Each round:

1. Build each brief from [agents/designer.md](../../agents/designer.md). The brief carries paths to files, and `designer` reads them.
2. Get the model from the model lookup script. Start `designer` with that model, or with no model if the script returns nothing. Start parallel calls in one message.
3. Read each return block. `blocked`: fix the brief and call again, or ask the developer for the missing input. `done`: keep the file path and the gaps.
4. Show the developer the absolute path of the file to open, the question, and what to judge in this round. Turn each gap into a numbered question with a recommended answer. The drawing's assumption is often a good recommendation.
5. Take the developer's reaction. Add 1 to the phase's round count in `verdict.md`.

**Checkpoint:** after every 3 rounds of one phase, stop and ask the developer to pick one option:

- **Settle:** the current file is the verdict.
- **Split:** cut the question smaller. Each smaller question is a new prototype that starts at round 1.
- **Continue:** run 3 more rounds.

The branch file says when the loop ends.

## 5. Capture the verdict

1. Write the verdict in one line in `verdict.md`, with the final artifact.
2. Write each decision into a user story, the glossary, or an ADR. List each place in `verdict.md`.
3. Close each gap: answered (with the place you wrote the answer), or accepted as the drawing shows it.
4. From brainstorm: give the verdict back to the round as one line. From `/alper:prototype` on a spec with an approved breakdown: if a decision changed, tell the developer to run `/alper:spec` again and approve the new breakdown.

Done when `verdict.md` names the verdict and the final artifact, every decision has a place in the text, and no gap is open.

## The `verdict.md` record

```markdown
---
question: <one line>
branch: ui | logic
phase: wireframe | hifi | logic | done
rounds: { wireframe: 0, hifi: 0, logic: 0 }
theme: extracted | low-confidence | chosen | none
final: <file name of the final artifact>
---

## Verdict
<one line>

## Decisions
- <decision> → <user story number, glossary term, or ADR>

## Gaps
- <area> | <decision the stories did not settle> | <answer> → <where it is written>
```
