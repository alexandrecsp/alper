---
name: patterns
description: Alper pattern catalog. How to pick an architecture style or design pattern for each module, or "none" (the default). Used by architect in the "How" phase of brainstorm, by builder when it builds, and by standards-reviewer when it checks a diff.
user-invocable: false
---

# Patterns

Each module in a spec gets a **pattern pick**: one entry from [CATALOG.md](CATALOG.md), or `none`. The pick and its reason go in the spec's Implementation Decisions.

## The rules

1. **`none` is the default.** Most modules need no named pattern. Plain functions and the repo's existing structure are enough.
2. **A pattern needs a real variation that exists now.** Name it: "two adapters today: the processor client and an in-memory fake for tests". "We might add more payment methods later" is not a reason. That is Speculative Generality.
3. **In a brownfield repo, the current architecture wins.** A new module follows the repo's style, even when another style looks better. A change to the repo's architecture needs an ADR in that repo.
4. **The pick is language-neutral.** Name the role of each part, not a class hierarchy. A strategy can be a map of functions.
5. **Each pick says how to test it**, from the catalog entry.

## How to pick

1. Read the module's job in the spec, and the repo's architecture in its profile.
2. Ask: what varies here, **today**? If nothing varies, pick `none`.
3. If something varies, find the catalog entry whose "Use when" matches, and check its "Do not use when".
4. Write the pick: `<module> (<repo>) | <pick> | <reason that names the variation>`.

## For reviewers

- A module with `none` that adds a pattern: possible Speculative Generality.
- A module with a pick that does not follow it: a standards finding.
- A pick whose variation no longer exists: a finding for the judge, usually `defer`.
