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
- **Short and plain: 60 characters or fewer.** One line, no prefix and no key. The CLI adds those. Name the main change only. Put each detail in the body.
- Use simple words. A reader understands it in one look, with no knowledge of the code.

| Bad | Good |
|---|---|
| Add validation to payment endpoint | Payment API rejects amounts above the credit limit |
| Fix login bug | Login form shows an error for a wrong password |
| Refactor user service | User lookup goes through one repository |
| Address review findings | Payment API returns 422 for amounts over the limit |
| Vista list and Itens da Vista list return imageStr null without reading the image column | Vista lists load with no images |

To find the subject, finish this sentence: "After this commit, ___." Then drop "After this commit,". When it is longer than 60 characters, keep the main change, and move the rest to the body.

## The body

Optional. A bullet list: each line starts with `- `, 6 bullets or fewer, 100 characters or fewer each. Put the details there: what else changed, why, and the constraints.

```
Vista lists load with no images

- The Vista list and the Itens da Vista list return imageStr null
- The API does not read the image column for these lists
- The add dialog loads each Vista image by id, after the text
```

No trailers: no `Co-Authored-By`, no `Signed-off-by`, no `Refs`. Pass the body with real line breaks inside the quotes of `--body`.

## The message

The CLI builds the message. Never build it by hand:

1. The hub's `keyFormat` places the spec's key, for example `{key}: {subject}` gives `FUNC-1234: Payment API rejects amounts above the credit limit`. With the key, the first line stays within git's usual 72 characters. A hub with no `keyPattern` uses the subject alone.
2. The repo profile's `commitPrefix` goes in front, only when the profile has one. With `{type}`, pass `--type` (for example `feat`, `fix`). Pick the type that fits the change; the subject still states the new state.

## The commands

- Ticket or fix commit (runs the gate first: the secret scan, then the checks): `alper commit --spec <spec> --repo <repo> --subject "<subject>" [--body "<bullets>"] [--type <type>] [--ticket <M>/<T>]`
- Preview a message: `alper commit-msg --spec <spec> --repo <repo> --subject "<subject>" [--body "<bullets>"]`
- Squash commit: `alper squash <spec> <M> <repo> --subject "<subject>" [--body "<bullets>"]`
- Hub commit (config, profiles, glossary, ADRs): `alper hub-commit --subject "<subject>" [--body "<bullets>"] [--key <key> | --spec <spec>]`. The same rules apply, and the hub's key rules too. The hub has no prefix. A secret in a staged file stops the commit and unstages that file.

## Squash commits

A squash commit describes **the repo after the milestone**, not the list of tickets. Read the milestone's tickets in that repo. Write one short subject that covers them, and one bullet for each main change:

```
Payment API stores and lists saved cards

- The API stores a card token, never the card number
- GET /cards lists a customer's saved cards
```
