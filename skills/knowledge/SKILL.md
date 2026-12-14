---
name: knowledge
description: Alper knowledge. Lists a product's domain contexts ranked by risk, or infers the ontology of contexts from the code and the schema files (concepts, relations, states, rules with examples, and ports) in the hub's knowledge/ folder, and flags code that looks like a rule bug. Use when the developer runs /alper:knowledge, asks which contexts or domains the product has or where to start, asks to map the domain, its concepts, or its business rules, to find rule bugs, to confirm or reject an inferred rule or relation, or to check whether a new rule fits.
argument-hint: "[what you want, in words: a context, several contexts, a rule to confirm, a rule to propose]"
---

# Knowledge

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`. Run `alper paths` once from the hub folder, and keep its hub path. After that, put `--hub <hub>` after the command and its arguments in each call.

The hub's `knowledge/` folder is the record, versioned and shared with the team: `contexts.yaml` is the catalog of the product's domain contexts, and `<id>.yaml` holds the ontology of one discovered context. A context's id is its file's name. Read both formats in `${CLAUDE_PLUGIN_ROOT}/scripts/lib/knowledge.mjs` (at the top, and above `readCatalog`) before you write or change a file.

Read the opening of `${CLAUDE_PLUGIN_ROOT}/skills/knowledge/CONTEXT.md` (what an element is, and who the expert is) before the first mode. Its Concepts, Rules, Suspects, and Findings for the developer sections hold the element format.

## Intent

The developer gives the intent in words, or gives nothing. There is no fixed syntax.

1. **Read the hub state.** Run `alper knowledge`, and read `knowledge/contexts.yaml` when it exists. Note: whether a catalog exists, the contexts not discovered by risk, the stale contexts, and the contexts with suspect rules, or with `inferred` rules and relations.
2. **Read the argument.** Map it to one of the modes below, with its targets (contexts, elements). Check: when the argument names the mode and every target, skip step 3.
3. **Ask the round.** Write `# Knowledge · Intent` by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`. Ask only what the argument left open. Recommend from the hub state:
   - no catalog: recommend [Catalog](#catalog);
   - contexts not discovered: recommend [Discover contexts](#discover-contexts), with the 2 or 3 contexts of highest risk;
   - stale contexts: recommend [Discover contexts](#discover-contexts) on them, as a re-discovery;
   - suspect or `inferred` rules and relations, and nothing above: recommend [Review](#review).

   Ask the contexts in the same round, in a question tagged `(multi)` and `(only if Q1 = B)`. List each context as an option: `id - name (risk, discovered | not discovered | stale)`.
4. **Read the reply** by ROUND-FORMAT.md's **Reading the answers**. Ask again what is not clear.

| Mode | When |
|---|---|
| [Catalog](#catalog) | map the product's contexts, or map them again |
| [Discover contexts](#discover-contexts) | infer the ontology of one or more contexts |
| [Review](#review) | record the expert's decisions on inferred rules and relations |
| [Propose](#propose) | check a new rule against the rules, the concepts, and the code |

## Catalog

The catalog answers "which domain contexts does the product have, and where do we start?". It is a map, not a discovery: it holds no rules.

1. **Read the hub.** Read `GLOSSARY.md`, and run `alper config`. When `knowledge/contexts.yaml` exists, this is a **re-catalog**.
2. **Cut the product into areas.** Run `alper knowledge inventory`. It cuts each repo's logic and schema files into areas that one explorer can read: each entry in `areas` has an `id`, a `repo`, its `paths`, and its `files` and `lines`. With more than 8 areas, tell the developer the count, and ask in one line whether to run them all at once.
3. **List the concepts and the entry points.** Start one `explorer` with `task: catalog` for each area, all in one message. Brief: `repos` (the area's repo and its absolute local path), `area` (its id, its paths, and its file count), and `known` (the ids, candidate concepts, and entry points of the contexts in `contexts.yaml` in that repo, or none). Get the model with `alper model explorer`. Check: each area has at least one `GROUP` or a `NOT FOUND` that names the places searched, and a `COVERAGE` line.
4. **Cut the contexts.** A **context** is one part of the domain: a few concepts that change together, with the entry points that act on them, across repos (a screen, the API it calls, the job that finishes the work, the tables they write). Start from the explorers' groups and concepts. First merge the same concept across areas and repos: the API's model and the front end's type of one thing are one candidate. Then merge or split the groups until each context fits one review session with the expert. Name each context and each candidate concept in the glossary's words, and give each context an id (`a-z`, `0-9`, `-`). Give it its candidate concepts, up to 5 entry points from the explorers' facts, each with its `[unit]`, and the `in` port of each entry point under `ports`. Check: each `GROUP` and each `CONCEPT` is in a context, or you wrote down why it holds no business meaning (a health check, an admin tool, a technical table).
5. **Rank the risk.** Give each context `high`, `medium`, or `low`, and write in `why` the signals that you saw:
   - the outcome matters to a user or the business: money, access, data that cannot be undone, a state the user sees;
   - deciding code with few or no tests;
   - doubt comments in the deciding code;
   - many entry points that reach the same deciding code;
   - many recent commits.

   Rank by the signals you saw, not by the context's name. Check: each context has a `why`.
6. **Write the catalog.** Write `knowledge/contexts.yaml`. In a re-catalog, keep each id that exists: the id names the context's file. Run `alper knowledge check`. Check: `errors` is empty.
7. **Show it.** Run `alper dashboard up`. Show the contexts by risk, in a table: id, name, candidate concepts, risk, why. Tell the developer that the cut is a judgment, and ask them to correct it.
8. **Ask the next step.** Write `# Knowledge · Next` by ROUND-FORMAT.md, with one question: the contexts to discover, as in [Intent](#intent) step 3. Recommend the 2 or 3 contexts of highest risk. Tell the developer that a rule or relation that nobody reviews stays `inferred`, so pick only the contexts that the expert will review. Offer to commit the catalog: `alper hub-commit --subject "<state sentence>" knowledge/contexts.yaml`.

## Discover contexts

One `ontologist` agent discovers one context. They run in parallel. You own `knowledge/contexts.yaml`, the check of all files, and the report.

1. **Name each context.** A context from `knowledge/contexts.yaml` keeps its id, its entry points, its candidate concepts, and its `leads`. For a context in words, agree an id with the developer (`a-z`, `0-9`, `-`, the context in a few words). When `contexts.yaml` exists, add the context to it now, before the agents start.
2. **Agree the batch.** Each context costs one `ontologist` on its model (`alper model ontologist`, or its default, opus). With more than 3 contexts, tell the developer the count, and ask in one line whether to run them all at once.
3. **Read the hub.** Read `GLOSSARY.md` for the language, and run `alper config` for the repos and their local paths.
4. **Start the agents.** Start one `ontologist` for each context, all in one message, so they run in parallel. Pass the model from `alper model ontologist` when the script prints one. The brief for each:
   - `cli`: `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs"`;
   - `plugin`: the value of `${CLAUDE_PLUGIN_ROOT}`; `hub`: the hub path;
   - `id`, `context`, `entries`, `concepts`, `leads`: from step 1, or none;
   - `repos`: each repo's name and absolute local path;
   - `language`: the glossary's language.
5. **Handle each return.**
   - `done`: go on to step 6 with it.
   - `blocked` with no entry point and no concept: ask the developer for one (a route, a screen, a table, a class), and start that context's agent again.
   - `blocked` with a split: put the two contexts in `knowledge/contexts.yaml` in place of the one, and start one agent for each.

   Check: each context of the batch is `done`, or you told the developer why it stopped.
6. **Merge the leads and the concepts.** For each line under a return's LEADS, find the context in `knowledge/contexts.yaml` whose entry points or units hold that code. Add the line to that context's `leads`. Take the leads that you passed in each brief out of that context's `leads` list. When no context holds a lead, keep it for step 8. A lead for a context of this batch waits for that context's next discovery: say so in step 8. When two contexts of the batch both wrote one concept, keep it in the context that holds its schema, and change the other into a relation to `<context>/<concept>`, by CONTEXT.md's [Concepts](CONTEXT.md#concepts).
7. **Check the files.** Run `alper knowledge check`. Check: `errors` is empty. When a context has an error, fix it yourself by CONTEXT.md, or start its agent again with the error. Then run `alper knowledge glossary`. Check: `written` is true.
8. **Show it.** Run `alper dashboard up`. For each context, tell the developer, in this order:
   - the number of concepts, relations, transitions, rules, and examples;
   - each suspect, in one line, with its rule id;
   - **for the developer:** each DEV line, with its element id, apart from the expert's questions;
   - **for the expert:** each EXPERT line, with its element id;
   - each lead that you added to another context, and each lead that no context holds;
   - each relation under RELATIONS OUT and each port under PORTS: the context that would hold its peer, when the catalog names one.

   Then give the dashboard `url` from `alper dashboard up`, with `#k` at the end, to open the Knowledge view. Offer [Review](#review) for these contexts. Offer to commit the files: `alper hub-commit --subject "<state sentence>" knowledge/<id>.yaml ... knowledge/contexts.yaml GLOSSARY.md`. Commit only when the developer says yes.

## Review

The expert decides; you record the decision. The expert can answer through the developer. The expert reviews rules and relations. A concept, an attribute, a state, or a transition gets a question only when the expert asks for it.

1. **Pick the elements.** Take the contexts from the intent, or the contexts with suspect rules, or with `inferred` rules and relations. Read each one.
2. **Ask the round.** Write `# Knowledge · Review <context>` by ROUND-FORMAT.md. One question for each element: suspect rules first, then the rules and relations with a note that asks the expert, then the other `inferred` rules, then the `inferred` relations. `alper ask` keeps at most `roundCap` questions in each round: ask the ones in its `deferred` in the next round. In each question about a rule, write its statement, one example, and its `suspects` or note line. In each question about a relation, write it as a sentence in the expert's words ("Um carrinho tem 1 ou mais itens"), with its cardinality. Options:
   - **A** - confirm: the code does what the product must do;
   - **B** - wrong: write why in the reply;
   - **C** - no decision now;
   - **D** - add a note: write it in the reply.

   Recommend **C** for every element, so that `ok` changes nothing. Only the expert confirms an element.
3. **Record each answer.** Put the expert's words in the note word for word. A developer's finding is a `dev` line or a `suspects` line in the file, never a note.

   | Answer | Command |
   |---|---|
   | A, a rule | `alper knowledge set <rule id> --status confirmed --suspect off` |
   | A, a relation | `alper knowledge set <relation id> --status confirmed` |
   | B, a rule | `alper knowledge set <rule id> --status wrong --suspect off --note "<why>"` |
   | B, a relation | `alper knowledge set <relation id> --status wrong --note "<why>"` |
   | C | none |
   | D | `alper knowledge set <element id> --note "<text>"` |

   `knowledge set` also writes the glossary. Check: each output shows the new status. A B or a D with no words goes back into the next round.
4. **Close.** Run the next round until no element is left, or the expert stops. After a `wrong`, tell the developer in one line that `/alper:brainstorm` can turn the correction into a spec.

## Propose

The developer gives a rule in words, for a context. Ask the context or the rule in the intent round when one is missing.

1. **Draft it.** Write the rule in the context's language and the glossary's words, by CONTEXT.md's [Rules](CONTEXT.md#rules), with its `about` and at least one example with concrete values. Show it to the developer, and change it until they agree.
2. **Compare it with the rules.** Read the context's rules, the rules about the same concept, and the rules in other contexts that use the same code units. Pick one **fit** for each rule that it touches:
   - `breaks <rule id>`: the same condition, with a different outcome.
   - `fits <rule id>`: the rule already says this, or says something that agrees with it.
   - `new`: no rule covers this condition.
   - `ambiguous`: the outcome depends on a decision that nobody made. Name the decision.
3. **Compare it with the code.** Read the code units that the proposal would change. Add an evidence line with its `[unit]` for each, and say in its note whether the code already does it.
4. **Write it.** Add the rule to `knowledge/<context>.yaml` with `status: proposed`, one `fits` line for each fit, and its evidence. Run `alper knowledge check <context>`. Check: `errors` is empty.
5. **Show it.** Run `alper dashboard up`. Tell the developer each fit in one line, and whether the code already does it.
