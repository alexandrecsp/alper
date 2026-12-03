---
name: commit
description: Alper commit rules. How to write a commit subject that states the new state of the software, and how the hub's key format and the repo's prefix shape the message. Used by builder for ticket and fix commits, and by the build orchestrator for squash commits.
user-invocable: false
---

# Commit

Alper's git history reads as a list of **capabilities**. Each commit says what the software does now.

## The subject

- A present-tense sentence that states the **new state of the software**.
- Its grammatical subject is a **part of the software**: a module, an endpoint, a page, a job. Never the developer ("I", "we").
- It never starts with a task verb: "Add", "Fix", "Update", "Refactor", "Change", "Handle", "Address", "Implement", "Remove", and similar. The CLI rejects them.
- One line, 100 characters or fewer, no prefix and no key. The CLI adds those.

| Bad | Good |
|---|---|
| Add validation to payment endpoint | Payment API rejects amounts above the customer's credit limit |
| Fix login bug | Login form shows an error when the password is wrong |
| Refactor user service | User lookup goes through one repository interface, not three SQL queries |
| Address review findings | Payment API returns 422, not 500, for amounts above the limit |

To find the subject, finish this sentence: "After this commit, ___." Then drop "After this commit,".

## The body

Optional. Why, and the constraints, in 3 lines or fewer. No trailers: no `Co-Authored-By`, no `Signed-off-by`, no `Refs`.

## The message

The CLI builds the message. Never build it by hand:

1. The hub's `keyFormat` places the spec's key, for example `{key}: {subject}` gives `FUNC-1234: Payment API rejects amounts above the credit limit`. A hub with no `keyPattern` uses the subject alone.
2. The repo profile's `commitPrefix` goes in front, only when the profile has one. With `{type}`, pass `--type` (for example `feat`, `fix`). Pick the type that fits the change; the subject still states the new state.

## The commands

- Ticket or fix commit (runs the check gate first): `alper commit --spec <spec> --repo <repo> --subject "<subject>" [--body "<why>"] [--type <type>] [--ticket <M>/<T>]`
- Preview a message: `alper commit-msg --spec <spec> --repo <repo> --subject "<subject>"`
- Squash commit: `alper squash <spec> <M> <repo> --subject "<subject>"`

## Squash commits

A squash commit describes **the repo after the milestone**, not the list of tickets. Read the milestone's tickets in that repo, and write one sentence that covers them: "Payment API stores card tokens and lists a customer's saved cards".
