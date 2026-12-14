# Contract change

A **contract change** changes an interface that one repo (the **provider**) offers to other repos (the **consumers**): an API, an event, a queue message, or a shared schema. Alper builds the spec onto one spec branch in each repo. The developer then merges and deploys each repo on its own schedule, so no moment exists when every repo switches at once.

A contract change therefore goes in three steps. Each step leaves every repo working with every other repo, in any deploy order:

1. **Expand**, in the provider: offer the new shape beside the old one (a new optional field, a `v2` route next to `v1`). Every consumer keeps working.
2. **Migrate**, in each consumer: move to the new shape. The old shape still exists, so each consumer can ship alone.
3. **Contract**, in the provider: remove the old shape, after every consumer's migrate is deployed.

A change that every consumer already accepts needs only the expand step. An example is a new optional field that each consumer ignores (a Tolerant Reader in the `patterns` catalog).

## Consumer check

The main thread runs this check in `/alper:spec`, before the breakdown, for each contract that the spec changes.

1. **Ask the knowledge.** Run `alper knowledge impact "<kind> <name>"` for the contract's port. Each context in its `in` and `out` lists is a consumer or a provider, and its `evidence` is a call site to give `explorer`. A consumer that the knowledge does not name can still exist: the knowledge covers only the discovered contexts.
2. **Check each consumer.** Send `explorer` (`task: facts`) one question for each consumer repo, all in one call:

> On branch `<the consumer's base>`, list each place this repo calls or reads `<the interface>`, with `repo:path:line`. Read the files with `git -C <path> show <base>:<file>`, because the working tree may hold another branch. For each place, say whether it works with `<the new shape>`: **works**, **breaks** (say how), or **unknown** (say what would tell).

A consumer repo that the hub does not register cannot be checked. List it as **unchecked**. Done when each call site in each registered consumer has a result.

## Pin the shape

The spec pins the new shape of each changed contract under Implementation Decisions, so that a consumer can build a fake for it before the provider's code exists:

- the route, event, queue message, or schema;
- each field, with its type, and whether it is optional;
- the shape it replaces.

## In the breakdown

- **Expand:** a ticket in the provider. It blocks each migrate ticket.
- **Migrate:** one ticket in each consumer that has a call site that **breaks** or is **unknown**. A consumer whose call sites all **work** gets no migrate ticket. A migrate ticket builds against the pinned shape, and its test fakes the provider by that shape.
- **Contract:** by default, leave this step out of the spec. Write it in the spec's Further Notes as a follow-up: "Remove the old `<shape>` from `<provider>` after `<consumers>` deploy." The reason: the provider's spec branch holds all of its milestones. A removal on that branch ships together with the expand, and breaks each consumer that is not deployed yet. Keep the step in the spec only when the developer says that the repos deploy together. Then it is a ticket in the last milestone, blocked by each migrate ticket.
- **An unchecked consumer:** keep the old shape, and say why in Further Notes.

Done when each changed contract has an expand ticket, each consumer that breaks or is unknown has a migrate ticket, and the contract step is a ticket or a follow-up in Further Notes.
