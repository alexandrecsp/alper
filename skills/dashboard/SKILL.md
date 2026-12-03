---
name: dashboard
description: Alper dashboard. Renders the hub's pipeline as a local, offline HTML page (specs, milestones, tickets, ticket graph, review, stops) that reloads itself while a build runs. Use when the developer runs /alper:dashboard or wants to watch an Alper build.
---

# Dashboard

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" dashboard`. It reads the same state as `/alper:status`, writes `.local/dashboard/index.html`, and copies the plugin's own mermaid file next to it.
2. Give the developer the absolute path of the page, and tell them to open it in a browser. Open it yourself only when they ask.

The page:

- Works offline and stays on this machine. It is never published or shared.
- Reloads every 10 seconds (the hub's `dashboard.refresh`). The **Live** button pauses and resumes it. The selection lives in the URL hash, and each panel keeps its scroll position across reloads.
- Is read-only. It never writes to the hub. The build redraws it after each state write.
