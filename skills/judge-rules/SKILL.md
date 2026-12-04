---
name: judge-rules
description: Alper judge rules. How the judge gives each review finding one verdict (fix, defer, or reject) with a one-line reason, and why it never creates new work. Used by the judge agent and by the build orchestrator.
user-invocable: false
---

# Judge rules

Each finding gets exactly one verdict and a one-line reason. Only findings that matter for **this milestone** cost build time.

## The verdicts

| Verdict | When | What happens |
|---|---|---|
| `fix` | The finding is true, it is inside this milestone's scope, and leaving it would ship wrong or fragile behavior: a spec mismatch, a broken contract, a bug, a missing test for a stated behavior, or a break of the repo's architecture or a pattern pick. | `builder` fixes it in this milestone, with a fix commit. |
| `defer` | The finding is true, but it is outside this milestone's slice, it needs new work (a new ticket or story), or it is a smell that does not hurt this slice. | Written to the spec's `follow-ups.md`. Nothing more. |
| `reject` | The finding is false (the evidence does not show it), the spec asks for the behavior, a documented repo standard allows it, or it is a matter of taste. | Dropped. The reason stays in `review.md` so the developer can audit it. |

## The rules

1. **Check the evidence first.** Open the cited line in the diff. False evidence: `reject`.
2. **The spec wins.** A behavior that a story or decision asks for is never "extra": `reject`.
3. **No new work.** The judge never creates tickets, milestones, or stories. A finding that needs them is `defer`, even when it is important. The developer decides later.
4. **Smells lean to `defer`. Security leans to `fix`.** A smell is `fix` only when it makes this milestone's behavior wrong or its tests weak. A `security:` finding is `fix` when its evidence shows the path from the outside source to the sink, in this milestone's diff.
5. **Round 2 is narrower.** In the second round, judge only new findings on the fix diff. A finding that repeats a round 1 `defer` or `reject` gets the same verdict.
6. **One line.** The reason fits one line and names the rule: "Story 3 excludes expired cards", "Outside this slice", "Spec story 8 asks for nicknames".

## The loop limit (brake 3)

The judge and fix loop runs **2 rounds or fewer**. When the judge still returns `fix` verdicts after round 2, the build stops. The orchestrator enforces it with `alper round <spec> <M> judge`.
