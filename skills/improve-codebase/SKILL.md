---
name: improve-codebase
description: Alper improve codebase. Surveys the product's repos for deepening candidates - shallow modules that could become one deep module, for better locality, leverage, and tests - shows them as an offline HTML architecture review with a before and an after for each, and takes the candidate that the developer picks into a new spec with a handoff for /alper:brainstorm. Changes no code. Use when the developer runs /alper:improve-codebase, asks for an architecture review, or asks how to make the code easier to change before a big build.
argument-hint: "[all | direction: a module, a folder, a pain, or a spec ID]"
disable-model-invocation: true
---

# Improve codebase

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`, with `--hub <hub>` after the command when a hub exists.

This skill is a survey. It changes no code, and it asks no design question. It ends on one decision: which candidate goes into a brainstorm. The brainstorm then designs the deeper interface, twice, and the normal pipeline builds it.

The developer runs no shell command. You run every command for them.

## Start

Run `alper config` once from the current folder, with no `--hub`. When it finds a hub, keep its `hub` and `local` (each repo's path). When it finds none, work in the current git repo only.

Read the domain words and the decisions:

- the hub's `GLOSSARY.md`;
- the ADRs in the hub's `docs/adr/`, and in each repo's `docs/adr/`.

Done when you know the repos and their paths, and you read the glossary and the ADR titles.

## 1. Pick the focus

A deeper module pays back when its code changes again, so the hot code comes first. But a shallow module that every caller goes through can change rarely and still cost the most. So the survey sees the whole app, and the review says which part it read.

- **The developer named a direction** (a module, a folder, a pain): that is the focus. Find its paths with Grep or Glob. Cut it into 1 to 4 focus areas.
- **The developer named a spec ID:** the focus is each module that the spec's module map (in `spec.md`, or the How decisions in `brainstorm.md`) marks new or changed. The question is "how do we make this change easy?". Cut it into 1 to 4 focus areas.
- **No direction:** run `alper hotspots`. It cuts the whole app into **areas** (`A1`, `A2`, ...), hottest first, each with its paths, lines, and changes in 90 days. It also lists the hot files, the hot folders, and the biggest folders that did not change (`cold`). Take up to 6 areas:
  1. the hot areas first;
  2. a cold area when it is large, or when a Grep shows that the hot files import from it.

  Follow its `next` line: when the repo has few commits, weigh lines as much as changes.
- **The developer said `all`:** run `alper hotspots`, and take every area. Tell the developer the number of areas, because each one is one agent.

Each **focus area** is one repo and a set of paths that one agent reads in one context, with the reason it is in focus. Keep the list of the areas that you did not take: the review shows it.

Done when each focus area has its repo, its paths, and its reason (the direction, or the area's `hotspots` numbers), and you have the list of the areas not taken.

## 2. Survey

Start one `architect` for each focus area, at most 6 in one message (model from `alper model architect` when a hub exists). With `all` and more than 6 areas, start the next 6 when the first ones return. Brief: `task: survey`, `cli`, `hub` (or `none`), `repos` (the area's repo and its absolute path), `focus` (the area's paths and reason), `glossary`, and `adrs` (each ADR folder that exists).

When the survey blocks return:

1. Merge two candidates from two areas that move the same modules behind one seam.
2. Drop each candidate whose DELETION line does not show its complexity concentrating in one module.
3. Keep 3 to 6 candidates. With `all`, keep up to 8. Drop `speculative` ones first. With fewer than 3, keep what passed.
4. Pick the **top recommendation**: the `strong` candidate with the most leverage in the hot spots.

Done when each kept candidate has every field of the architect's survey block, and one candidate is the top recommendation.

## 3. Write the review

Write the page by the `html` skill (`${CLAUDE_PLUGIN_ROOT}/skills/html/SKILL.md`), kind `architecture-review`, by its template in `${CLAUDE_PLUGIN_ROOT}/skills/html/ARCHITECTURE-REVIEW.md`. Each survey field becomes one part of the card: BEFORE and AFTER become the two diagrams, WINS the wins, STRENGTH the `data-strength`, DEPENDENCY the `data-dependency`, ADR the callout. Give each candidate an `id` that can be a spec slug.

The `coverage` section lists each area that no agent read, with its paths, lines, and changes, from the list of step 1. When the developer named the focus, its one item says so: "Focus: <the direction>; the rest of the app was not surveyed".

Build it with `alper html build architecture-review --title "Architecture review: <product or repo>" --open --input <body file>`.

Done when `alper html build` returned `ok: true`, and you gave the developer the absolute path of the file.

## 4. Pick

Ask one round by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`, with `alper ask --title "Improve · Pick"`:

- **Pick:** "Which candidate goes into a brainstorm?" One option for each candidate (its title and strength), and a last option "None: keep the report only". Recommend the top recommendation.
- **Reject:** "Which candidates do you reject for good, and why?" No options. Recommend "None: each one stays open for a later run". A reason that a later survey needs, so that it does not suggest the candidate again, becomes an ADR.

Record the reply with `alper answer <token>...`. With no hub, `ask` records nothing: read the reply yourself.

Done when both questions have an answer.

## 5. Hand off

1. **For each rejected candidate**, decide whether its reason is load-bearing: a later survey needs it to avoid the same suggestion. "Not now" and "too much work" are not load-bearing. For a load-bearing reason, offer an ADR in one line. When the developer says yes, write it from `${CLAUDE_PLUGIN_ROOT}/templates/adr.md` in the hub's `docs/adr/` (with no hub, in the repo's `docs/adr/`), numbered `NNNN-<slug>.md`. With a hub, offer to commit it with `alper hub-commit` by the `commit` skill.
2. **For the picked candidate, with a hub:**
   1. `alper spec-new <candidate id>`. Keep the spec ID that it returns.
   2. Write the handoff with `alper handoff write <candidate id> --spec <spec ID> --phase improve --focus "<candidate title>"`, its body on stdin by `${CLAUDE_PLUGIN_ROOT}/skills/handoff/SKILL.md`:
      - **Goal:** the deepening, and the behavior that must stay the same.
      - **Verified:** the survey's FACTS and DELETION lines, each with its source.
      - **Assumed:** each claim that no file or command proved, and each domain word for the new module that `GLOSSARY.md` does not hold.
      - **Next step:** `/alper:brainstorm <spec ID>`.
      - **Suggested skills:** `brainstorm` for What (which behavior stays) and How; `patterns` DESIGN-TWICE.md for the deeper interface.
      - **Pointers:** the review's absolute path and the candidate's `id`, and its files.
   3. Tell the developer the spec ID, and that `/alper:brainstorm <spec ID>` starts from the handoff.
3. **For the picked candidate, with no hub:** show the candidate's title, problem, solution, and files in chat. Say that brainstorm and spec need a hub, and offer `/alper:setup`.
4. **With "None":** keep the report, and stop.

Take one candidate into one brainstorm. The other candidates stay in the report for a later run: a second candidate in the same session fills the context with two designs.

Done when each load-bearing reject has an ADR or a "no" from the developer, and the picked candidate has a spec with a pending handoff, or the chat summary with no hub, or the developer picked "None".
