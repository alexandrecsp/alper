---
id: {{id}}
started: {{date}}
phase: what
greenfield: null
whatConfirmed: false
---

# Brainstorm · {{id}}

The record of every round. `/alper:spec` writes the spec from this file and asks no new questions.

## Facts

<!-- Facts that `explorer` found in the repos, each with its source (repo:path). -->

## Rounds

<!-- `alper ask` writes each round and `alper answer` writes each answer. One block per round, one line per question:
### What · Round N
- Q1 [<category>] <title> · Options: A <option>; B <option> · Recommended: B · Flip: <letter> - <the sentence that says the fact that would make it win>, when given · Answer: B · Prereq: <round.Q, or none>
-->

## Parked for How

<!-- "How" questions that came up during "What". They go into the first "How" round. -->

## What summary

<!-- Goal, users, main jobs, user stories (numbered), out of scope. The developer confirms it before "How" starts. -->

## How decisions

<!-- One row per module: module (repo) | pattern pick or "none" | reason (the real variation that exists now) -->

| Module | Repo | Pick | Reason |
|---|---|---|---|

## Contracts

<!-- Every cross-repo contract: provider repo, consumer repo, shape (endpoint, event, schema). -->

## Test seams

## ADRs

<!-- Cross-repo ADRs written in the hub, and repo-only ADRs to commit on the spec branch: repo | title | file -->

## Prototypes

<!-- name | question | verdict | link to verdict.md -->

## Open questions

<!-- Must be empty before /alper:spec. -->
