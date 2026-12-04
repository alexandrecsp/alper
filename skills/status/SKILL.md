---
name: status
description: Alper status. Shows each spec's milestones and tickets, their states and brake counters, and the reason for any stop, from the hub's files and git. The same data as the dashboard. Use when the developer runs /alper:status or asks where an Alper build is.
argument-hint: "[spec ID]"
---

# Status

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" status <spec ID, if given>`.
2. Show the output as is, in a code block. Do not summarize it, and do not read the markdown files to add to it: the state reader is the single source, and the dashboard shows the same data.
3. Add one line with the next step:
   - A stop: the brake, and how to resume: resolve the cause, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" unblock <spec> <T or M> --reason "<what you changed>"`, then `/alper:build <spec>`.
   - Done, or a milestone done: `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" cost <spec>` shows what it cost, when the provider can measure.
   - Stage `planning`: `/alper:brainstorm <spec>` or `/alper:spec <spec>`.
   - Stage `approved` and not started: `/alper:build <spec>`.
   - Done: review the spec branches, then push and open the PRs yourself.

Glyphs: `[ ]` todo, `[~]` in progress, `[x]` done, `[!]` blocked or stopped.
