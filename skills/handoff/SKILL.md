---
name: handoff
description: Alper handoff. Writes a side task that came up in the middle of a phase (for example a plugin fix found during a build) into one file in the hub's .local/, so a fresh session picks it up later while this session goes on. Also picks up a pending handoff in a new session. Use when the developer runs /alper:handoff, or /alper:handoff pickup to continue one.
argument-hint: "[what the next session is for] | pickup [name]"
disable-model-invocation: true
---

# Handoff

A handoff carries the live thread of one side task to a fresh session: what is in flight, why, and what is next. The current session goes on with its own work. A handoff is not a resume: the hub's files already resume a brainstorm or a build.

The CLI is `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs"`. Below, `alper <command>` means that CLI. `alper help` shows where each handoff goes.

When the argument starts with `pickup`, go to [Pick up](#pick-up). Else, write.

## Write

This mode writes one file and changes nothing else. A build in progress keeps its state: do not touch tickets, milestones, or counters.

### 1. Find the destination

1. Take the argument as the focus of the next session. With no argument, ask for it in one line.
2. Decide the home of the handoff, and say it in one line:
   - The next session works on a spec of this hub: pass `--spec <spec ID>`.
   - The next session works on something else (the Alper plugin, another repo, a tool): pass no `--spec`. When this session works on a spec, pass `--from <spec ID>`.
3. Pick a slug: lowercase `a-z`, `0-9`, and `-`, 12 characters or fewer.

Done when you have the focus, the home, and the slug.

### 2. Write the body

Write markdown with these sections, in this order. `alper handoff write` refuses a body that lacks one.

- `## Goal`: the side task in one or two sentences, and why it matters.
- `## Verified`: facts that this session checked, each with its evidence (a command, a file and line, a test run).
- `## Assumed`: beliefs that nobody checked. Write "none" when this is empty. A belief written under Verified becomes a false premise for the next agent.
- `## Next step`: the first action for the next session, as a command.
- `## Suggested skills`: the skills the next agent calls, with when.
- `## Pointers` (optional): files, commits, specs, tickets, and URLs, each with when to read it.

Rules:

- Point, do not copy: a spec, a ticket, a diff, or a commit appears as a path or a SHA. Use absolute paths when the next session works in another directory.
- Keep only what bears on the focus. Leave out the rest of this session.
- Redact keys, tokens, passwords, and personal data.
- Follow the rules in `${CLAUDE_PLUGIN_ROOT}/skills/writing-for-agents/SKILL.md`.

Done when each Verified line has its evidence.

### 3. Save

1. Run `alper handoff write <slug> [--spec S | --from S] --phase <this session's phase> --focus "<focus>"`, with the body on stdin through a quoted heredoc (`<<'EOF'`), so the shell expands nothing.
2. On exit 1 with `findings`, redact each line it names, then run it again. On a missing section, add it and run it again.

Done when the command prints `file`. Show the developer the full path, and how to continue: open a session where the work happens and run `/alper:handoff pickup <name>`. Outside the hub, add `--hub <hub path>` to the CLI calls.

## Pick up

1. Run `alper handoff list`. With a name in the argument, use that handoff. With one pending, use it. With more, ask which one, and show each name, focus, and date.
2. Run `alper handoff show <name>`, and read it.
3. Show the developer the Goal, the Next step, and the date. When the handoff is older than 7 days, say so: the code may have moved.
4. Check each line under Assumed before you act on it. Say which lines held and which did not.
5. Run `alper handoff consume <name>`.

Done when the handoff is consumed. Then do the Next step, through the Suggested skills.
