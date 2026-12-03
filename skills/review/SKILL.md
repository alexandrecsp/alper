---
name: review
description: Alper milestone review. The two review axes (spec and standards), the finding format, and the code smell baseline. Used by spec-reviewer and standards-reviewer on the milestone diff, and by the build orchestrator to record findings.
user-invocable: false
---

# Review

Each milestone gets two reviews, **in parallel**, on the milestone diff. Each axis hides the other when one reviewer does both, so each reviewer does only one.

| Axis | Agent | Question | Inputs |
|---|---|---|---|
| `spec` | `spec-reviewer` | Does the milestone do what the spec says, all of it, and nothing else? | Diff, spec, milestone, tickets |
| `standards` | `standards-reviewer` | Does the code follow the repo, the design choices, and good structure? | Diff, repo profile, pattern picks, smell baseline |

The diff of a milestone, in each touched repo: `git diff sdd/<spec>/spec..sdd/<spec>/<milestone>`.

## The finding format

One finding is one problem, with evidence. Write it so that the judge can check it without asking.

```json
{"axis": "spec", "text": "wrong: Saved card list shows expired cards as selectable (spec: story 3; evidence: web:src/checkout/CardPicker.tsx:42)"}
```

- `spec` kinds: `missing`, `extra`, `wrong`. Each cites a story, decision, or ticket criterion.
- `standards` rules: the profile, a pattern pick, an ADR, a repo standard, or a smell name. Each cites `repo:path:line`.
- No style nits that a linter could catch. The check gate already ran the linter.

The orchestrator records findings with `alper review <spec> <M> add-json <file>`, only after **both** reviews return.

## The smell baseline

From Fowler, _Refactoring_, chapter 3. A documented repo standard always overrides it. Each smell is a **judgement call, never a hard violation**: write "possible <smell>".

| Smell | Sign |
|---|---|
| Mysterious Name | A name that does not say what the thing does or holds. |
| Duplicated Code | The same logic in two places in this diff, or copied from existing code. |
| Feature Envy | A function that uses another module's data more than its own. |
| Data Clumps | The same group of values passed together in many places, with no type of their own. |
| Primitive Obsession | A domain idea (money, an ID, a token) carried as a raw string or number. |
| Repeated Switches | The same `switch` or `if` chain on the same type in more than one place. |
| Shotgun Surgery | One change in behavior needs small edits in many modules. |
| Divergent Change | One module changes for many unrelated reasons. |
| Speculative Generality | Hooks, parameters, or abstractions for a variation that does not exist today. |
| Message Chains | `a.b().c().d()`: the caller knows too much of the structure. |
| Middle Man | A module or class that only forwards calls. |
| Refused Bequest | A subtype that ignores or overrides most of what it inherits. |
