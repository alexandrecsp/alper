# Sketch branch

A **sketch** shows a greenfield product before code exists. It is a clickable grey wireframe of the core flows, plus a drawing of the domain. Its real output is the **gaps**: the decisions that `designer` had to make because the stories do not say them. The gaps become the next round's questions, so the sketch and the grill feed each other.

Brainstorm calls this branch between "What" rounds, after the first round has set the goal, the users, and the main jobs. All files go in `<spec>/sketch/`.

## Records

`gaps.md` holds every gap, one row each:

```markdown
---
frozen: no | <round number>
---

| ID | Opened | Closed | Area | Decision the stories do not settle | Drawing assumes | Answer → where written |
|---|---|---|---|---|---|---|
| G1 | 1 | 2 | empty-state | What the list shows with no cards | A "No saved cards" line and an Add button | As drawn → story 4 |
```

`data.md` holds the sample data facts: the entities, their fields, and realistic counts. Write it from the stories and the glossary, and update it each round.

## Each round

1. Update `data.md` from the latest stories and glossary.
2. Start 2 `designer` calls in parallel:
   - `kind: sketch-screens`, output `r<n>-screens.html`, `stories` set to all current stories.
   - `kind: sketch-domain`, output `r<n>-domain.html`, `glossary` set to the product glossary.
   From round 2, set `previous` on each to the last file of its kind.
3. Run the story trace check on `r<n>-screens.html`.
   - A screen with no story is a `navigation` gap.
   - A story with no screen is fine when the story has no UI. Otherwise, add a gap.
4. Add every gap to `gaps.md`, with a new ID and `Opened` set to this round.
5. Run the gap count script. If this round opened more gaps than it closed, stop. Tell the developer the scope grows faster than it settles, and ask which flows to cut or to keep for a later spec.
6. Show both files. Give the gaps back to brainstorm. Brainstorm asks them as the next round's numbered questions, with the drawing's assumption as the recommended answer when it is sound.
7. When the developer answers, write each answer into a story or the glossary, and fill in `Closed` and the answer column.

## Freeze

When the developer confirms the "What" summary, set `frozen` in `gaps.md` to the last round number. The last `r<n>-screens.html` and `r<n>-domain.html` are the final sketch. The spec links to them.

After the freeze, a change to a screen goes through the UI branch, as a question.

Done when `gaps.md` is frozen and every gap has a `Closed` round.
