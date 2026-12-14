---
id: {{id}}
title: {{title}}
key: {{key}}
stage: spec
bases: {}
---

# {{title}}

## Problem Statement

## Solution

## Diagrams

### Journey

<!-- The user's path: a flowchart LR or a sequenceDiagram, new steps marked new (skills/spec/DIAGRAMS.md).
     No user path: a line "None: <reason>". -->

```mermaid
flowchart LR
```

### Module map

<!-- The modules this spec builds or changes, marked new or changed, and the unmarked ones they call.
     One subgraph for each touched repo when the map spans repos. -->

```mermaid
flowchart TD
```

<!-- One sequence diagram for each flow that crosses repos. Optional: a state diagram for each entity
     with a lifecycle, and an ER diagram for schema changes. -->

## User Stories

<!-- Numbered. "As a <actor>, I want <feature>, so that <benefit>." -->

## Implementation Decisions

<!-- Modules, contracts, schema changes, ADR links.
     Each changed contract: its provider and consumers, each consumer's check results, and its new shape pinned
     (the route, event, message, or schema; each field with its type and whether it is optional; the shape it replaces). -->

### Rules

<!-- Only when the hub has knowledge (knowledge/<context>.yaml) that the spec touches.
     Changes: <context>/<rule> -> the new behavior. Keeps: <context>/<rule> (each confirmed rule or relation in the touched code).
     A relation's id is <context>/<concept>.<relation>. -->

### Pattern picks

| Module | Repo | Pick | Reason |
|---|---|---|---|

## Testing Decisions

<!-- What a good test is here, the seams (the interfaces tests go through), and prior art. -->

## Out of Scope

## Risks

<!-- From the spec challenge (spec skill step 4): one row for each risk, or one line "None: <reason>".
     Disposition: story <n>, decision, out-of-scope, follow-up, or accepted: <reason>. -->

| ID | Risk | Evidence | Warning sign | Disposition |
|---|---|---|---|---|

## Further Notes

## Prototypes

<!-- A link to each prototype verdict.md, relative to this file, and its verdict in one line. -->
