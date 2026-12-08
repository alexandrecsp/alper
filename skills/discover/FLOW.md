# Discover one flow

The `discoverer` agent follows this file for one flow. The `discover` skill follows its [Rules](#rules), [Suspects](#suspects), and [Findings for the developer](#findings-for-the-developer) when it writes or changes a rule itself.

In this file, `cli <cmd>` means the `cli` from the brief, with `--hub <hub>` after the command and its arguments.

A rule says what the code **does**, not what it should do. Only the **expert** can say it is right: the person who knows how the product must behave, such as a PO, an analyst, or a domain specialist. So every rule you write is `@inferred`, and only the expert's decision changes that.

Read both file formats in `scripts/lib/knowledge.mjs` under the brief's `plugin` path (at the top, and above `readFlows`) before you write a file. `mockups/knowledge/checkout-frete.feature` under the same path is an example.

## Steps

1. **Read the hub.** Read `GLOSSARY.md` in the hub. When `knowledge/<id>.feature` exists, this is a **re-discovery**: read the file, and run `cli knowledge check <id>`. Its warnings name the repos that moved on since the file was inferred.
2. **Map the flow.** Report what the code does, never whether it is right. Start from the brief's entry points, when it has any.
   1. **Entry points.** Find where the flow starts in each repo: an HTTP route, an RPC or GraphQL operation, a scheduled job, a queue consumer, a webhook, a CLI command, a screen or a UI action, an event handler.
   2. **Deciding units.** Follow the calls from each entry point. A **unit** is a method or a function. List each unit that decides an outcome of the flow: a condition, a calculation, an order, a state change, a skip. Skip framework code, and units that only pass data on. For each unit: `repo:path:start-end [Unit]` (the unit's qualified name as the language writes it, for example `Billing::Invoice#total`, `billing.Invoice.total`, `(*Invoice).Total`, `Billing.total/2`, or `totalFor`), one line on what it decides, and the units that call it.
   3. **Tests.** List the test files that cover the flow, and the deciding units that no test covers.
   4. **Notes.** List each comment inside the deciding units that states an intent or a doubt (`TODO`, `FIXME`, `NOTE`, `HACK`).
   5. **Ports.** List each place where the flow meets code outside it, by [Ports](#ports): each entry point is an `in` port, and each call, publish, or enqueue on the path is an `out` port.
   6. **Head.** Run `git rev-parse --short HEAD` in each repo you read.

   Check: the map has at least one entry point and one deciding unit, and each unit on a path from an entry point to an outcome is listed. When it has no entry point or no unit, return `STATUS: blocked`, and name the places that you searched.
3. **Read the code.** Read each deciding unit at its lines, and the callers that give it its inputs. Write down each decision as a condition and an outcome, with its `repo:path:line [Unit]`. Check: each unit is read, or it is under SKIPPED with the reason.
4. **Read the leads.** Read each lead in the brief at its line. A lead is a finding that another discovery made in this flow's code.
5. **Write the rules.** Write `knowledge/<id>.feature` by [Rules](#rules), with the ports from step 2 as `# port:` lines before the first rule. Check: each decision from step 3 is in a rule, or it is under SKIPPED with the reason that it does not matter to the expert. Each lead is in a rule, or under SKIPPED with the reason.
6. **Flag the suspects.** Mark a rule `@suspect` by [Suspects](#suspects), and write each `# dev:` line by [Findings for the developer](#findings-for-the-developer).
7. **Keep what is outside the flow.** A finding in code that belongs to another flow goes under LEADS in your return, in the evidence format. Never write it in another feature file or in `knowledge/flows.yaml`.
8. **Check the file.** Run `cli knowledge check <id>`. Fix each error, and add a `[unit]` for each warning that names one. A port warning with "no peer in the hub" is a fact to report, not an error: put it under PORTS in your return. Check: `errors` is empty.

**Re-discovery.** Keep each rule's `@id:`. Keep each `# note:` that holds the expert's words. When a `@confirmed` or `@wrong` rule's code changed, read the code again. Same behavior: keep the status, and update the evidence. Different behavior: run `cli knowledge set <rule id> --status inferred --note "The code changed since the expert's decision: <what changed>"`. Update `# repos:` and `# inferred:` last.

## Rules

- **One rule is one business statement** that the expert can answer yes or no to. A rule holds what the expert cares about: amounts, order, who gets what, when something stops. How the code does it stays in the evidence.
- **One feature fits one review session with the expert.** When the rules do not fit one session, return `STATUS: blocked` with a split into two flows, each with its entry points.
- **At least one scenario for each rule**, with concrete values (amounts, dates, statuses), so the expert can check it by hand. Write a scenario for each branch that the expert would decide differently.
- **Write in the brief's language**, with a `# language:` line, and use the glossary's words. A code name goes in the evidence, never in a rule's name.
- **Each rule has evidence**: `# evidence: repo:path:line [Unit] what this line decides`. The unit is the method or function that holds the line, so the graph links rules by the logic they share.
- **`@confidence:`** `high` when you read the whole path from the entry point; `medium` when a step is inferred (a value from configuration, a caller you did not read); `low` when you are unsure what the code does at run time.
- **Ask, do not guess.** A `# note:` holds a question that only the expert can answer: a business choice that the code made, such as which contract a ticket goes to. A suspect sign is not a note: see [Suspects](#suspects).

## Ports

A port is a place where the flow meets the world outside its own code. The graph links two flows at a port even when they share no code, so a port's name must be the name its peer uses. The format is at the top of `scripts/lib/knowledge.mjs`.

| Kind | `in` (the flow takes it) | `out` (the flow sends it) |
|---|---|---|
| `http` | a route it serves | a route it calls |
| `event` | a topic or queue it consumes | a topic or queue it publishes to |
| `rpc` | an RPC method it serves | an RPC method it calls |
| `graphql` | an operation it serves | an operation it calls |
| `job` | a scheduled or queued job it runs | a job it enqueues |
| `webhook` | a webhook it receives | a webhook it sends |

- **Write the name as the peer sees it.** For `http`, write `<METHOD> <path>` with the full path a client calls, with each mount prefix and version. For `event`, write the topic as it goes on the wire. Read the constant or the configuration that builds a name. When the name is built at run time and you cannot resolve it, put it under SKIPPED with the reason.
- **Mark a peer outside the hub's repos** with `@<system>` after the name, such as `@stripe`. A port to a system inside the hub has no `@`.
- **Each port has evidence:** the line that serves, calls, publishes, or consumes, with its `[unit]`.
- **A screen that calls the API** is an `out http` port of the front-end repo. The same route is an `in http` port of the API repo. Write both when the flow covers both repos.
- **A table is not a port.** Shared tables stay out of the ports.

## Suspects

A rule is `@suspect` when the code does something that looks like a bug in a business rule. The signs:

- A state change that has no effect, or the effect is zero, and still counts (a quota, a credit, or a trial counted as used when nothing was used).
- Two paths that should mirror each other and do not (one path does X, the path that undoes it does not undo X).
- A silent skip: a case that the code drops with no error and no record.
- A check on the wrong value (a value read before the step that changes it, the wrong time zone, the wrong unit).
- A `TODO` or `FIXME` on the rule itself.

For each sign:

1. **Read the code that could prevent the harm** on the server side: validations, guards, the callers, the database constraints. A check that only the client applies (a screen, a hidden button, a form validation) does not prevent the harm. Write it as a `# dev:` line, and go on to step 2.
2. **Look for evidence of intent:** a test that asserts the behavior, a code comment that states it, an ADR, or an expert note in the file. A reason that you can imagine is not evidence.
3. **Write the scenario that shows the harm,** with concrete values.
4. **Flag it.** Add `@suspect`, and a `# suspect:` line with the harm in the expert's words: who loses what. When you can imagine a reason, add it as a `# note:` after the `# suspect:` line, as a question for the expert.

Leave the rule without `@suspect` only when one of these is true:

- server-side code prevents the harm (step 1): add an evidence line for that code;
- you found evidence of intent (step 2): add an evidence line for the test, the comment, or the ADR;
- no scenario with concrete values shows a harm (step 3).

Check: each sign is a `@suspect` rule with a `# suspect:` line and a harm scenario, or a rule with the evidence line that clears it. Code style, speed, and code smells are never suspects.

## Findings for the developer

The file has two readers. A `# note:` is for the expert: a question that only the expert can answer, or the expert's words. A `# dev:` line is for the developer: code to fix that leaves the rule as it is, so the expert has nothing to decide. Examples:

- a guard that only the client applies: the server takes the user id from the request body and not from the login, so a direct call gets past the screen;
- a client that offers what the server refuses: the screen shows a button in a status where the server always says no.

Write each one on the rule that it touches:

- `# dev: <what the code does> | <the harm>`. Say the harm so that the developer can rank it: "another user closes the ticket" is serious, "the button always fails" is small.
- Add the evidence on the rule: the line on each side, when two places disagree.
- A `# dev:` line does not change the rule's status or its `@suspect` flag.

Check: each finding that the expert cannot decide is a `# dev:` line, not a `# note:`. Code style, speed, and code smells stay out of the file.
