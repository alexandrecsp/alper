---
name: patterns
description: Alper pattern catalog and module design rules. How to pick a pattern, or "none" (the default), for each module and each cross-repo contract, and how to test each pick. Used by architect in the "How" phase of brainstorm, by builder when it builds, and by standards-reviewer when it checks a diff.
user-invocable: false
---

# Patterns

Each module and each cross-repo contract in a spec gets a **pattern pick**: one entry from [CATALOG.md](CATALOG.md), or `none`. The picks go in the spec's Pattern picks table, one row each.

Read [MODULES.md](MODULES.md) first. This skill uses its words: module, interface, seam, port, adapter, depth, locality, leverage, and contract.

When the shape of an interface or a contract is still open in "How", brainstorm designs it twice, by [DESIGN-TWICE.md](DESIGN-TWICE.md).

## The rules

1. **`none` is the default.** Most modules need no named pattern. Plain functions and the repo's existing structure are enough.
2. **A pattern needs a real variation that exists now.** Name it: "two adapters today: the processor client and an in-memory fake for tests". "We might add more payment methods later" is not a reason. That is Speculative Generality.
3. **In a brownfield repo, the current architecture wins.** A new module follows the repo's style, even when another style looks better. A change to the repo's architecture needs an ADR in that repo.
4. **Pick the pattern in play.** When the repo already solves the same problem with a pattern in the area you touch, pick that pattern. For a contract, pick what the provider already uses for its other contracts.
5. **The architecture places its own parts.** In a repo whose profile says hexagonal, every port and adapter is the architecture, not a pick. Write a pick only where the module adds to the architecture or departs from it.
6. **The pick is language-neutral.** Name the role of each part, not a class hierarchy. A strategy can be a map of functions.
7. **Each pick says how to test it**: from its catalog entry, and from the category of each dependency in MODULES.md.
8. **A pattern outside the catalog** is allowed when a well-known source names it (Fowler, the Gang of Four, Enterprise Integration Patterns). Name the source in the reason.

## How to pick

1. **List what to weigh.** List each module that the spec builds or changes, and each cross-repo contract that it adds or changes. Done when each module and each arrow between repo subgraphs in the module map is on the list.
2. **Read what is there.** For each item, read the repo's architecture in its profile and the code around the item. Write down the pattern in play for the same problem, or "none in play".
3. **Ask what varies today.** When nothing varies, the pick is `none`.
4. **Match the catalog.** When something varies, find the entry whose "Use when" matches. Then read its "Skip when". For a contract, read the catalog's **Across repos** section.
5. **Write the rows.** One row for each pick in each repo: `| <module or contract> | <repo> | <pick or none> | <the variation that exists now, or "in play: <path>"> |`. A pick on a contract gets one row on each side, so that each repo's tickets copy only their own row. Done when each item from step 1 has a row in each repo that it touches.

## For reviewers

- A module with `none` that adds a pattern: possible Speculative Generality.
- A module with a pick that does not follow it: a standards finding.
- A pick whose variation no longer exists: a finding for the judge, usually `defer`.
- A port with one adapter, and no test that uses a second one: possible Speculative Generality (MODULES.md rule 4).
- A test that reaches inside a module: the module has the wrong shape (MODULES.md rule 3).
- A module that fails the deletion test: possible Middle Man.
