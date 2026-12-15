---
name: tdd
description: Alper test-driven development. Red, green, refactor, through the spec's test seams. Use when you build a behavior test-first in an Alper repo.
user-invocable: false
---

# TDD

Build each behavior of the ticket in a loop: **red, green, refactor**. One behavior at a time.

## What a good test is

- It checks **external behavior through a module's interface**, not its implementation details. It survives a refactor that keeps the behavior.
- It goes through a **seam** that the spec's Testing Decisions name: an HTTP interface, a public function, a page in a browser, a CLI. When the ticket names a seam, use it.
- It follows the prior art that the spec names. Copy the repo's test style, file layout, and helpers.
- It uses the fakes that the design provides (for example the in-memory adapter of a port). Each dependency's category in `${CLAUDE_PLUGIN_ROOT}/skills/patterns/MODULES.md` says what runs for real and what gets a fake. Code you own runs for real.

## The loop

Before the first test, the ticket's Test plan has one row for each clause of each acceptance criterion. Each cycle builds one row.

1. **Red.** Write the test of one Test plan row. Run it. It fails for the right reason: the behavior is missing, not a typo.
2. **Green.** Write the least code that passes it. Run the test again.
3. **Refactor.** Remove duplication and fix names, in code and tests, while all tests stay green. Follow the repo's architecture and the spec's pattern pick. The builder's rules for clean code and small refactors set the limits.
4. Next behavior.

Run the repo's full test command before you commit. The CLI runs the full check gate on commit, and a failed gate counts an attempt.

## When TDD does not fit

- **Test setup ticket** (`kind: test-setup`): install and configure the repo's test runner, add the test command to the repo, and write one passing smoke test.
- **`no-tests` repo:** skip tests. The types and lint checks still gate the commit.
- **Pure config or docs:** no test, when no behavior changes. Say so in the commit body.

## Signs that you are off track

- A test that checks a private function or a call order. Test the behavior that the caller sees instead.
- Many tests break after a small refactor. They test implementation details.
- You write code that no failing test asks for. Delete it, or write the test first.
- **Tautological test:** the test computes its expected value the way the code does, so it cannot fail. Take each expected value from the ticket, the spec, or a worked example.
- **Mock drift:** a fake returns, throws, or stores what the real dependency never would. Take each fake's behavior from the contract that the spec pins, a recorded response, or the dependency's types.
