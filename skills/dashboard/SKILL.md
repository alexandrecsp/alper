---
name: dashboard
description: Alper dashboard. Turns the local dashboard server up or down. The server serves the pipeline page of many hubs, one hub at a time (specs, milestones, tickets, ticket graph, review, stops, and a live view of the build), and the page updates itself while a build runs, with a Knowledge view of the rules that /alper:discover inferred. Use when the developer runs /alper:dashboard, wants to watch an Alper build, or asks to start, stop, or list the dashboard server or its hubs.
argument-hint: "[up | down | status | forget <hub>]"
---

# Dashboard

The dashboard is one local server for the whole machine. It serves each hub on its list at its own URL. The CLI starts it, stops it, and keeps its list of hubs.

`alper` below is `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs"`. Add `--hub <hub>` when the current folder is not inside the hub.

## Pick the action

Take the action from the argument or from the developer's words:

| Words | Action |
|---|---|
| none, `up`, start, open, watch | [Up](#up) |
| `down`, stop, close, turn off | [Down](#down) |
| `status`, list, which hubs, is it on | [Status](#status) |
| `forget <hub>`, remove a hub | [Forget](#forget) |

When the words fit no row, ask the developer which action they want, with the four rows as options.

## Up

1. Run `alper dashboard up`. It adds the current hub to the server's list, and starts the server when it is not running. A second hub joins the running server. A server that runs older code (another plugin folder, or changed server code) restarts. Outside a hub, it starts the server with the hubs already on the list, and `hub` is null: tell the developer to run `/alper:dashboard` inside a hub to add one. It prints JSON: `url`, `hub`, `hubs` (the number of hubs on the list), `removedOld` (true when it removed the page that older versions wrote to the hub's `.local/dashboard/`), and `server` (`pid`, `port`, `savedPort`, `started`, `restarted`, `moved`).
2. Give the developer the `url`. Open it yourself only when they ask.
3. When `server.restarted` is true, tell the developer to reload any open dashboard tab. When `server.moved` is true, tell them that the server moved to the new port, so the old URLs stop working.
4. When `hubs` is more than 1, tell the developer that the header has a hub picker.

The server starts on the saved port, else 7480. When that port is busy, the server takes the next free port, and `url` has the port it took. Pass `--port N` only when the developer names a port ("dashboard on port 9000"). The CLI saves it for each later start, and moves a running server to it. With no port named, a running server stays on its port.

## Down

1. Run `alper dashboard down`. It stops the server and keeps the list of hubs, so the next `up` serves them all again.
2. When `stopped` is false, tell the developer that no server was running. Otherwise, tell them that open pages stop updating.

## Status

1. Run `alper dashboard status`. It prints `running`, `url`, and each hub with its `url` and `found` (false when the hub's folder has no `alper.yaml` any more).
2. Show the hubs as a table: name, path, URL. Mark each hub with `found: false` as not found, and offer [Forget](#forget) for it.

## Forget

1. Run `alper dashboard forget <hub id or path>`. With no hub, it forgets the current hub. The server stops serving it at once; no restart.
2. When the exit code is 1, the list has no such hub: run [Status](#status) and show the list.

## The page

- Only the server serves the page. No command writes a page into the hub. Other skills run `alper dashboard up` to give the developer the URL.
- The server reads the hub fresh from its files and git on each request. It writes nothing to a hub. It also serves the files of each spec's `prototypes/` folder at `/h/<id>/f/<path>`, in a sandbox, so the Prototypes links open. It listens on 127.0.0.1 only, and answers only to `127.0.0.1` and `localhost`. It is never published or shared.
- `/` lists the hubs. With one hub, it opens that hub.
- The page loads its state again every 10 seconds (the hub's `dashboard.refresh`) and redraws in place, with no reload. The **Live** button pauses and resumes it. When a read fails or the server does not answer, the button shows **Stale**, and the page keeps its last state. The selection lives in the URL hash, and the main panel keeps its scroll position.
- Shows a live view in the right sidebar: the selected spec as a turning ball of nodes (milestones, repos, branches, tickets, touched files, findings, follow-ups), with an event log below it. Small events glow in place. A stop, a blocked ticket, or a finished milestone turns the ball to bring its node to the front, one at a time. Click a node or a log line to go to it.
- Shows its own version (the `alper-dashboard-version` meta tag in `scripts/dashboard/template.html`) at the bottom of the left sidebar. This version is apart from the plugin version. Bump it when the page changes. When the template version changes, an open page reloads itself.
- Shows the spec's cost in the Overview tiles (total, planning and build, against `budget.spec.usd`) and each milestone's cost in its panel (against `budget.milestone.usd`). It is the last cost that `alper cost` wrote to `cost.json`, not a live number, so the tile shows when it was measured. The page never measures.
- Has three views behind a switch in the header: **Hub** (the hub's repos with their branch, last commit, and checks; its specs, settings, ADRs, pending handoffs, and glossary; the hash `#h`), **Workshop** (the pipeline), and **Knowledge** (the hub's `knowledge/*.feature` as a graph of features, rules, and code units, with each rule's scenarios). The hash `#k` opens the Knowledge view. The Knowledge graph shows every node on one sphere: drag turns it, the wheel zooms to the cursor, and a click turns the node to the front. On the sphere, rule, code, and flow names show only near the middle of the screen; feature names, the selection and its neighbors, and search matches always show. The **Sphere** button switches to the flat graph, and the browser keeps that choice.
- Has a **Brainstorm** tab when the spec has a `brainstorm.md`. It shows the record's phase, its counts, and an alert when Open questions is not empty. Each round is a group of question cards: options, the recommendation, and the answer, with a mark when the answer is not the recommendation. A line that does not follow the record's question format shows as plain markdown. Sections that hold only template hints stay hidden.
- Is read-only. It never writes to the hub.
