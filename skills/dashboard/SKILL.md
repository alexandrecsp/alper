---
name: dashboard
description: Alper dashboard. Renders the hub's pipeline as a local, offline HTML page (specs, milestones, tickets, ticket graph, review, stops, and a live view of the build) that updates itself while a build runs, with a Knowledge view of the rules that /alper:discover inferred. Use when the developer runs /alper:dashboard or wants to watch an Alper build.
---

# Dashboard

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" dashboard`. Add `--hub <hub>` when the current folder is not inside the hub. It reads the same state as `/alper:status`, writes `.local/dashboard/index.html` from the template of the installed plugin and `state.js` (the same data, for the open page), and copies the plugin's own mermaid file next to it. It prints JSON: `file`, `version` (the dashboard version it wrote), `was` (the version of the page it replaced, or `null` when there was no page), and `changed`.
2. Check the version. If `changed` is true and `was` is not `null`, tell the developer: "Dashboard updated from v`was` to v`version`. Reload the browser tab." If `changed` is false, say nothing about the version.
3. Give the developer the absolute path in `file`, and tell them to open it in a browser. Open it yourself only when they ask.

The page:

- Works offline and stays on this machine. It is never published or shared.
- Reads `state.js` again every 10 seconds (the hub's `dashboard.refresh`) and redraws in place, with no reload. The **Live** button pauses and resumes it. The selection lives in the URL hash, and the main panel keeps its scroll position.
- Shows a live view in the right sidebar: the selected spec as a turning ball of nodes (milestones, repos, branches, tickets, touched files, findings, follow-ups), with an event log below it. Small events glow in place. A stop, a blocked ticket, or a finished milestone turns the ball to bring its node to the front, one at a time. Click a node or a log line to go to it.
- Shows its own version (the `alper-dashboard-version` meta tag in `scripts/dashboard/template.html`) at the bottom of the left sidebar. This version is apart from the plugin version. Bump it when the page changes.
- Shows the spec's cost in the Overview tiles (total, planning and build, against `budget.spec.usd`) and each milestone's cost in its panel (against `budget.milestone.usd`). It is the last cost that `alper cost` wrote to `cost.json`, not a live number, so the tile shows when it was measured. The page never measures.
- Has two views behind a switch in the header: **Workshop** (the pipeline) and **Knowledge** (the hub's `knowledge/*.feature` as a graph of features, rules, and code units, with each rule's scenarios). The hash `#k` opens the Knowledge view. The Knowledge graph shows every node on one sphere: drag turns it, the wheel zooms to the cursor, and a click turns the node to the front. On the sphere, rule, code, and flow names show only near the middle of the screen; feature names, the selection and its neighbors, and search matches always show. The **Sphere** button switches to the flat graph, and the browser keeps that choice.
- Has a **Brainstorm** tab when the spec has a `brainstorm.md`. It shows the record's phase, its counts, and an alert when Open questions is not empty. Each round is a group of question cards: options, the recommendation, and the answer, with a mark when the answer is not the recommendation. A line that does not follow the record's question format shows as plain markdown. Sections that hold only template hints stay hidden.
- Is read-only. It never writes to the hub. The build redraws it after each state write.
