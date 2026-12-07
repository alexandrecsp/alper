---
name: status
description: Alper status. Shows each spec's milestones and tickets, their states and brake counters, and the reason for any stop, from the hub's files and git. The same data as the dashboard. Use when the developer runs /alper:status or asks where an Alper build is.
argument-hint: "[spec ID]"
---

# Status

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" status <spec ID, if given>`. Add `--hub <hub>` after the arguments when the current folder is not inside the hub.
2. Show the output as is, in a code block, with nothing added: the state reader is the single source, and the dashboard shows the same data.
3. Add one line with the next step:
   - A stop: the brake, and how to resume: `/alper:build <spec>`. It finds the cause and resolves the stop with the developer in the conversation.
   - A milestone done, and others not: `/alper:build <spec>` builds the next one. `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" cost <spec>` shows the cost so far, when the provider can measure.
   - Every milestone done: review the spec branches, then push and open the PRs (`/alper:pull-request`). The `cost` command above shows what the spec cost.
   - Stage `planning`: `/alper:brainstorm <spec>` or `/alper:spec <spec>`.
   - Stage `approved` and not started: `/alper:build <spec>`.

Glyphs: `[ ]` todo, `[~]` in progress, `[x]` done, `[!]` blocked or stopped.
