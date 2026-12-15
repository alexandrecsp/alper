---
name: dashboard
description: Alper dashboard. Starts, stops, or lists the local server that shows each hub's pipeline, and a live view of the build. Use when the developer runs /alper:dashboard, wants to watch an Alper build, or asks to start, stop, or list the dashboard server or its hubs.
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

The server reads each hub fresh from its files and git, and writes nothing to a hub. It listens on 127.0.0.1 only, and is never published or shared.
