# Discover one context

The `ontologist` agent follows this file for one context. The `knowledge` skill follows its [Rules](#rules), [Suspects](#suspects), and [Findings for the developer](#findings-for-the-developer) when it writes or changes an element itself.

In this file, `cli <cmd>` means the `cli` from the brief, with `--hub <hub>` after the command and its arguments.

An element says what the code **does**, not what it should do. Only the **expert** can say it is right: the person who knows how the product must behave, such as a PO, an analyst, or a domain specialist. So every element you write is `inferred`, and only the expert's decision changes that.

Read the format at the top of `scripts/lib/knowledge.mjs` under the brief's `plugin` path before you write the file. `mockups/knowledge/checkout.yaml` under the same path is a whole example.

## Steps

1. **Read the hub.** Read `GLOSSARY.md` in the hub. Run `cli knowledge`: it lists the other contexts, so a relation can name their concepts. When `knowledge/<id>.yaml` exists, this is a **re-discovery**: read the file, and run `cli knowledge check <id>`. Its warnings name the repos that moved on since the file was inferred.
2. **Map the context.** Report what the code does, never whether it is right. Start from the brief's entry points and candidate concepts, when it has any.
   1. **Schema.** For each candidate concept, find where it is declared: a migration, an ORM model, a schema file, an enum, a type. Write down its fields, its references to other concepts (a foreign key, an association, an id field), and its status field with the values it takes, each with `repo:path:line [Unit]`.
   2. **Entry points.** Find where the context starts in each repo: an HTTP route, an RPC or GraphQL operation, a scheduled job, a queue consumer, a webhook, a CLI command, a screen or a UI action, an event handler.
   3. **Deciding units.** Follow the calls from each entry point. A **unit** is a method or a function. List each unit that decides an outcome: a condition, a calculation, an order, a state change, a skip. Skip framework code, and units that only pass data on. For each unit: `repo:path:start-end [Unit]` (the unit's qualified name as the language writes it, for example `Billing::Invoice#total`, `billing.Invoice.total`, `(*Invoice).Total`, `Billing.total/2`, or `totalFor`), one line on what it decides, and the units that call it.
   4. **Tests.** List the test files that cover the context, and the deciding units that no test covers.
   5. **Notes.** List each comment inside the deciding units that states an intent or a doubt (`TODO`, `FIXME`, `NOTE`, `HACK`).
   6. **Ports.** List each place where the context meets code outside it, by [Ports](#ports): each entry point is an `in` port, and each call, publish, or enqueue on the path is an `out` port.
   7. **Head.** Run `git rev-parse --short HEAD` in each repo you read.

   Check: the map has at least one concept with its schema or class, one entry point, and one deciding unit. When it has none, return `STATUS: blocked`, and name the places that you searched.
3. **Write the concepts.** Write each concept by [Concepts](#concepts): its attributes, its relations, its states, and its transitions. Check: each candidate concept from the brief is a concept, or it is under SKIPPED with the reason. Each reference to another concept from step 2.1 is a relation, or it is under SKIPPED with the reason.
4. **Read the code.** Read each deciding unit at its lines, and the callers that give it its inputs. Write down each decision as a condition and an outcome, with its `repo:path:line [Unit]`. Check: each unit is read, or it is under SKIPPED with the reason.
5. **Read the leads.** Read each lead in the brief at its line. A lead is a finding that another discovery made in this context's code.
6. **Write the rules.** Write each decision from step 4 as a rule by [Rules](#rules), and the ports from step 2 under `ports`. Check: each decision from step 4 is in a rule, or it is under SKIPPED with the reason that it does not matter to the expert. Each lead is in an element, or under SKIPPED with the reason.
7. **Flag the suspects.** Set `suspect: true` on a rule by [Suspects](#suspects), and write each `dev` line by [Findings for the developer](#findings-for-the-developer).
8. **Keep what is outside the context.** A finding in code that belongs to another context goes under LEADS in your return, in the evidence format. Write it in your return only: the main thread writes the other files.
9. **Check the file.** Run `cli knowledge check <id>`. Fix each error, and add a `[unit]` for each warning that names one. A relation warning with "no such concept in the hub yet" and a port warning with "no peer in the hub" are facts to report, not errors: put them under RELATIONS OUT and PORTS in your return. Check: `errors` is empty.

**Re-discovery.** Keep each element's `id`. Keep each note that holds the expert's words. When a `confirmed` or `wrong` element's code changed, read the code again. Same behavior: keep the status, and update the evidence. Different behavior: run `cli knowledge set <element id> --status inferred --note "The code changed since the expert's decision: <what changed>"`. A `proposed` concept that a brainstorm recorded: when the code now holds it, add its `lives`, and run `cli knowledge set <concept id> --status inferred --note "Found in the code."`; when the code does not hold it yet, leave it as it is. Update `repos` and `inferred` last.

## Concepts

- **One concept is one thing the business names**: an order, a cart, a coupon, a payment. A table that only joins two concepts is a relation, not a concept.
- **`kind`** says what the concept is. Start from the entities: the schema lists them.
  - `entity`: a thing with an identity that lasts and changes. It has an id, a table, or an aggregate (an order, a cart).
  - `value`: a measure or a description with no identity of its own, that the business names and decides on (the shipping cost, a delivery window). A value that only one concept holds, with no rule of its own, is an attribute of that concept, not a concept.
  - `event`: a thing that happens at a moment, that the code records or publishes (a payment approved, an order shipped). A change of status is a transition; it is an event only when the code records or publishes it on its own.
  - `role`: a part that a person or a system plays (a VIP customer, the carrier). A role that is only a flag on an entity is an attribute or a state of it.
- **Name it in the glossary's words**, in the brief's language. Put each repo's own word for it in `synonyms`, the words the glossary avoids in `avoid`, and the glossary's "Not to be confused with" terms in `distinct`. A code name goes in the evidence, never in a name.
- **`definition`** is one sentence that a person who does not read code understands.
- **`lives`** lists where the concept is declared: its schema line and its class or type, one line in each repo that holds it.
- **An attribute** is a field with a business meaning that the expert can check: an amount and its currency, a unit, a date and what it marks, the values it takes. An id, a timestamp with no business meaning, and a foreign key are not attributes.
- **A relation** comes from a reference in the schema or the code: a foreign key, an association, an id field. Write its `name` as a verb the expert reads ("tem", "is billed by"), its `cardinality` from the schema (a nullable reference is `0..1`), and the evidence on the line that holds the reference. A concept of another context is `<context>/<concept>`, with the ids that `cli knowledge` lists; for a context that nobody discovered yet, use its catalog id and the concept's id in that context's words.
- **States and transitions** come from a status field and the code that changes it. Each transition names its `from` and `to` states, its `trigger` in the expert's words, and the evidence on the line that changes the state.
- **`confidence`**: `high` when a schema line or a declaration shows it; `medium` when you inferred it from how the code uses it; `low` when you are unsure.

## Rules

- **One rule is one business statement** that the expert can answer yes or no to. A rule holds what the expert cares about: amounts, order, who gets what, when something stops. How the code does it stays in the evidence.
- **`about` names what the rule is about**: a concept (`frete`), or one of its attributes or transitions (`carrinho.subtotal`, `pedido.aprovar`).
- **One context fits one review session with the expert.** When the rules do not fit one session, return `STATUS: blocked` with a split into two contexts, each with its entry points and concepts.
- **At least one example for each rule**, with concrete values (amounts, dates, statuses), so the expert can check it by hand: a `case`, the inputs under `given`, and the outcome under `then`, each a block map. Write an example for each branch that the expert would decide differently.
- **Write in the brief's language**, and use the glossary's words.
- **Each rule has evidence**: `repo:path:line [Unit] what this line decides`, in the product code. The unit is the method or function that holds the line, so the graph links elements by the logic they share.
- **`tests`** lists each test case that checks the rule, in the same format: the line of the case, and the case's name as the unit (`api:test/conta.test.ts:42 [arredonda para cima]`). A test case checks the rule when it calls the code and asserts the rule's outcome. A test that only passes through the code is not one. Search the repo's tests for each rule. Check: each rule has a `tests` line, or you searched the tests and found none.
- **`confidence`** says how the rule is known:
  - `high`: a test case in `tests` checks it. `cli knowledge check` refuses `high` with no `tests` line.
  - `medium`: no test checks it, and you read every step from the entry point to the outcome.
  - `low`: no test checks it, and a step is inferred: a value from configuration or data, a caller you did not read, or code you are unsure of at run time.
- **Ask, do not guess.** A note holds a question that only the expert can answer: a business choice that the code made, such as which contract a ticket goes to. A suspect sign is not a note: see [Suspects](#suspects).
- **Quote a line that holds ": "** in `notes`, `dev`, and `suspects`: unquoted, YAML reads it as a map, and the check refuses it.

## Ports

A port is a place where the context meets the world outside its own code. The graph links two contexts at a port even when they share no code, so a port's name must be the name its peer uses. The format is at the top of `scripts/lib/knowledge.mjs`.

| Kind | `in` (the context takes it) | `out` (the context sends it) |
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
- **A screen that calls the API** is an `out http` port of the front-end repo. The same route is an `in http` port of the API repo. Write both when the context covers both repos.
- **A table is not a port.** A table that two contexts share is a concept of one context, and a relation from the other.

## Suspects

A rule is suspect when the code does something that looks like a bug in a business rule. The signs:

- A state change that has no effect, or the effect is zero, and still counts (a quota, a credit, or a trial counted as used when nothing was used).
- Two paths that should mirror each other and do not (one path does X, the path that undoes it does not undo X).
- A silent skip: a case that the code drops with no error and no record.
- A check on the wrong value (a value read before the step that changes it, the wrong time zone, the wrong unit).
- A `TODO` or `FIXME` on the rule itself.

For each sign:

1. **Read the code that could prevent the harm** on the server side: validations, guards, the callers, the database constraints. A check that only the client applies (a screen, a hidden button, a form validation) does not prevent the harm. Write it as a `dev` line, and go on to step 2.
2. **Look for evidence of intent:** a record of a decision that wanted this behavior. It is one of these:
   - a code comment that states the behavior and why;
   - an ADR, a spec, or a ticket that decided it;
   - a test whose name or comment says why, or that points to the ADR, spec, or ticket that decided it;
   - an expert note in the file.

   A test that only asserts the current output is not evidence of intent. It proves what the code does, so it goes in `tests` and raises the `confidence`, but the harm stays. This includes a test tagged with a knowledge id (`@id:<context>-<rule>`): it was written from an inferred rule, so it repeats the inference. A reason that you can imagine is not evidence either.
3. **Write the example that shows the harm,** with concrete values.
4. **Flag it.** Set `suspect: true`, and add a `suspects` line with the harm in the expert's words: who loses what. When you can imagine a reason, add it as a note, as a question for the expert.

Leave the rule with `suspect: false` only when one of these is true:

- server-side code prevents the harm (step 1): add an evidence line for that code;
- you found evidence of intent (step 2): add an evidence line for the comment, the decision, or the test that states why;
- no example with concrete values shows a harm (step 3).

Check: each sign is a suspect rule with a `suspects` line and a harm example, or a rule with the evidence line that clears it. Code style, speed, and code smells are never suspects.

## Findings for the developer

The file has two readers. A note is for the expert: a question that only the expert can answer, or the expert's words. A `dev` line is for the developer: code to fix that leaves the rule as it is, so the expert has nothing to decide. Examples:

- a guard that only the client applies: the server takes the user id from the request body and not from the login, so a direct call gets past the screen;
- a client that offers what the server refuses: the screen shows a button in a status where the server always says no.

Write each one on the element that it touches:

- `dev: ["<what the code does> | <the harm>"]`. Say the harm so that the developer can rank it: "another user closes the ticket" is serious, "the button always fails" is small.
- Add the evidence on the element: the line on each side, when two places disagree.
- A `dev` line does not change the element's status or its suspect flag.

Check: each finding that the expert cannot decide is a `dev` line, not a note. Code style, speed, and code smells stay out of the file.
