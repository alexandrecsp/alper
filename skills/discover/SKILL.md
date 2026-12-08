---
name: discover
description: Alper discover. Asks the developer's intent in a round of questions, then lists a product's flows as a catalog ranked by risk, or infers the business rules of several flows in parallel from the code, as BDD (Gherkin) in the hub's knowledge/ folder, with evidence for each rule, and flags code that looks like a bug in a rule. Also runs the expert's review of inferred rules as a round, and checks a proposed rule against the other rules and the code. The dashboard's Knowledge view shows the result. Use when the developer runs /alper:discover, asks which flows the product has or where to start, asks to document one or more flows as BDD or Given/When/Then, asks to find rule bugs in a flow, to confirm or reject an inferred rule, or to check whether a new rule fits.
argument-hint: "[what you want, in words: a flow, several flows, a rule to confirm, a rule to propose]"
---

# Discover

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`. Run `alper paths` once from the hub folder, and keep its hub path. After that, put `--hub <hub>` after the command and its arguments in each call.

The hub's `knowledge/` folder is the record, versioned and shared with the team: `flows.yaml` is the catalog of the product's flows, and `<id>.feature` holds the rules of one discovered flow. A flow's id is its feature's id. Read both formats in `${CLAUDE_PLUGIN_ROOT}/scripts/lib/knowledge.mjs` (at the top, and above `readFlows`) before you write or change a file.

Read the opening of `${CLAUDE_PLUGIN_ROOT}/skills/discover/FLOW.md` (what a rule is, and who the expert is) before the first mode. Its Rules, Suspects, and Findings for the developer sections hold the rule format.

## Intent

The developer gives the intent in words, or gives nothing. There is no fixed syntax.

1. **Read the hub state.** Run `alper knowledge`, and read `knowledge/flows.yaml` when it exists. Note: whether a catalog exists, the flows not discovered by risk, the stale features, and the features with `@suspect` or `@inferred` rules.
2. **Read the argument.** Map it to one of the modes below, with its targets (flows, rules, a feature). Check: when the argument names the mode and every target, skip step 3.
3. **Ask the round.** Write `# Discover · Intent` by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`. Ask only what the argument left open. Recommend from the hub state:
   - no catalog: recommend [Catalog](#catalog);
   - flows not discovered: recommend [Discover flows](#discover-flows), with the 2 or 3 flows of highest risk;
   - stale features: recommend [Discover flows](#discover-flows) on them, as a re-discovery;
   - `@suspect` or `@inferred` rules and nothing above: recommend [Review](#review).

   Ask the flows in the same round, in a question tagged `(several)` and `(only if Q1 = B)`. List each flow as an option: `id - name (risk, discovered | not discovered | stale)`.
4. **Read the reply** by ROUND-FORMAT.md's **Reading the answers**. Ask again what is not clear.

| Mode | When |
|---|---|
| [Catalog](#catalog) | map the product's flows, or map them again |
| [Discover flows](#discover-flows) | infer the rules of one or more flows |
| [Review](#review) | record the expert's decisions on inferred rules |
| [Propose](#propose) | check a new rule against the rules and the code |

## Catalog

The catalog answers "which flows does the product have, and where do we start?". It is a map, not a discovery: it holds no rules.

1. **Read the hub.** Read `GLOSSARY.md`, and run `alper config`. When `knowledge/flows.yaml` exists, this is a **re-catalog**.
2. **Cut the product into areas.** Run `alper knowledge inventory`. It cuts each repo's logic files into areas that one explorer can read: each entry in `areas` has an `id`, a `repo`, its `paths`, and its `files` and `lines`. With more than 8 areas, tell the developer the count, and ask in one line whether to run them all at once.
3. **List the entry points.** Start one `explorer` with `task: catalog` for each area, all in one message. Brief: `repos` (the area's repo and its absolute local path), `area` (its id, its paths, and its file count), and `known` (the ids and entry points of the flows in `flows.yaml` in that repo, or none). Get the model with `alper model explorer`. Check: each area has at least one `GROUP` or a `NOT FOUND` that names the places searched, and a `COVERAGE` line.
4. **Cut the flows.** A **flow** is one job that a user or the business cares about, from its trigger to its outcome, across repos (a screen, the API it calls, the job that finishes the work). Start from the explorers' groups. First merge the groups that have the same name in different areas. Then merge or split them until each flow is one such job. Name each flow in the glossary's words, and give it an id (`a-z`, `0-9`, `-`). Give it up to 5 entry points from the explorer's facts, each with its `[unit]`, and the `in` port of each entry point under `ports`. Check: each `GROUP` is in a flow, or you wrote down why it holds no business rule (a health check, an admin tool, a technical job).
5. **Rank the risk.** Give each flow `high`, `medium`, or `low`, and write in `why` the signals that you saw:
   - the outcome matters to a user or the business: money, access, data that cannot be undone, a state the user sees;
   - deciding code with few or no tests;
   - doubt comments in the deciding code;
   - many entry points that reach the same deciding code;
   - many recent commits.

   Rank by the signals you saw, not by the flow's name. Check: each flow has a `why`.
6. **Write the catalog.** Write `knowledge/flows.yaml`. In a re-catalog, keep each id that exists: the id names the flow's feature file. Run `alper knowledge check`. Check: `errors` is empty.
7. **Show it.** Run `alper dashboard up`. Show the flows by risk, in a table: id, name, risk, why. Tell the developer that the grouping is a judgment, and ask them to correct it.
8. **Ask the next step.** Write `# Discover · Next` by ROUND-FORMAT.md, with one question: the flows to discover, as in [Intent](#intent) step 3. Recommend the 2 or 3 flows of highest risk. Tell the developer that a flow that nobody reviews stays `@inferred`, so pick only the flows that the expert will review. Offer to commit the catalog: `alper hub-commit --subject "<state sentence>" knowledge/flows.yaml`.

## Discover flows

One `discoverer` agent discovers one flow. They run in parallel. You own `knowledge/flows.yaml`, the check of all files, and the report.

1. **Name each feature.** A flow from `knowledge/flows.yaml` keeps its id, its entry points, and its `leads`. For a flow in words, agree a feature id with the developer (`a-z`, `0-9`, `-`, the flow in a few words). When `flows.yaml` exists, add the flow to it now, before the agents start.
2. **Agree the batch.** Each flow costs one `discoverer` on its model (`alper model discoverer`, or its default, opus). With more than 3 flows, tell the developer the count, and ask in one line whether to run them all at once.
3. **Read the hub.** Read `GLOSSARY.md` for the rules' language, and run `alper config` for the repos and their local paths.
4. **Start the agents.** Start one `discoverer` for each flow, all in one message, so they run in parallel. Pass the model from `alper model discoverer` when the script prints one. The brief for each:
   - `cli`: `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs"`;
   - `plugin`: the value of `${CLAUDE_PLUGIN_ROOT}`; `hub`: the hub path;
   - `id`, `flow`, `entries`, `leads`: from step 1, or none;
   - `repos`: each repo's name and absolute local path;
   - `language`: the glossary's language.
5. **Handle each return.**
   - `done`: go on to step 6 with it.
   - `blocked` with no entry point: ask the developer for one entry point (a route, a screen, a class), and start that flow's agent again.
   - `blocked` with a split: put the two flows in `knowledge/flows.yaml` in place of the one, and start one agent for each.

   Check: each flow of the batch is `done`, or you told the developer why it stopped.
6. **Merge the leads.** For each line under a return's LEADS, find the flow in `knowledge/flows.yaml` whose entry points or units hold that code. Add the line to that flow's `leads`. Take the leads that you passed in each brief out of that flow's `leads` list. When no flow holds a lead, keep it for step 8. A lead for a flow of this batch waits for that flow's next discovery: say so in step 8.
7. **Check the files.** Run `alper knowledge check`. Check: `errors` is empty. When a feature has an error, fix it yourself by FLOW.md's [Rules](FLOW.md#rules), or start its agent again with the error.
8. **Show it.** Run `alper dashboard up`. For each flow, tell the developer, in this order:
   - the number of rules and scenarios;
   - each suspect, in one line, with its rule id;
   - **for the developer:** each DEV line, with its rule id, apart from the expert's questions;
   - **for the expert:** each EXPERT line, with its rule id;
   - each lead that you added to another flow, and each lead that no flow holds;
   - each port under PORTS: a port with no peer in the hub, and the flow that would hold its peer when the catalog names one.

   Then give the dashboard `url` from `alper dashboard up`, with `#k` at the end, to open the Knowledge view. Offer [Review](#review) for these features. Offer to commit the files: `alper hub-commit --subject "<state sentence>" knowledge/<id>.feature ... knowledge/flows.yaml`. Commit only when the developer says yes.

## Review

The expert decides; you record the decision. The expert can answer through the developer.

1. **Pick the rules.** Take the features from the intent, or the features with `@suspect` or `@inferred` rules. Read each one.
2. **Ask the round.** Write `# Discover · Review <feature>` by ROUND-FORMAT.md. One question for each rule: suspects first, then the rules with a `# note:` question, then the other `@inferred` rules. Ask 10 rules or fewer in each round. In each question, write the rule's statement, one scenario, and its `# suspect:` or `# note:` line. Options:
   - **A** - confirm: the code does what the product must do;
   - **B** - wrong: write why in the reply;
   - **C** - no decision now;
   - **D** - add a note: write it in the reply.

   Recommend **C** for every rule, so that `ok` changes nothing. Only the expert confirms a rule.
3. **Record each answer.** Put the expert's words in the note word for word. A developer's finding is a `# dev:` line or a `# suspect:` line in the file, never a note.

   | Answer | Command |
   |---|---|
   | A | `alper knowledge set <rule id> --status confirmed --suspect off` |
   | B | `alper knowledge set <rule id> --status wrong --suspect off --note "<why>"` |
   | C | none |
   | D | `alper knowledge set <rule id> --note "<text>"` |

   Check: each output shows the new status. A B or a D with no words goes back into the next round.
4. **Close.** Run the next round until no rule is left, or the expert stops. After a `wrong`, tell the developer in one line that `/alper:brainstorm` can turn the correction into a spec.

## Propose

The developer gives a rule in words, for a feature. Ask the feature or the rule in the intent round when one is missing.

1. **Draft it.** Write the rule in the feature's language and the glossary's words, by FLOW.md's [Rules](FLOW.md#rules), with at least one scenario with concrete values. Show it to the developer, and change it until they agree.
2. **Compare it with the rules.** Read the feature's rules, and the rules in other features that use the same code units. Pick one **fit** for each rule that it touches:
   - `breaks <rule id>`: the same condition, with a different outcome.
   - `fits <rule id>`: the rule already says this, or says something that agrees with it.
   - `new`: no rule covers this condition.
   - `ambiguous`: the outcome depends on a decision that nobody made. Name the decision.
3. **Compare it with the code.** Read the code units that the proposal would change. Add a `# evidence:` line with its `[unit]` for each, and say in its note whether the code already does it.
4. **Write it.** Add the rule to `knowledge/<feature>.feature` with `@proposed`, one `# fit:` line for each fit, and its evidence. Run `alper knowledge check <feature>`. Check: `errors` is empty.
5. **Show it.** Run `alper dashboard up`. Tell the developer each fit in one line, and whether the code already does it.
