---
name: hub-sanitization
description: Alper hub sanitization. Checks the hub for three kinds of dirt in one pass - secrets in files the hub already committed, specs that are done or abandoned, and repos whose local path or check commands went stale - then archives the specs the developer picks. Use when the developer runs /alper:hub-sanitization, or asks to clean up, sanitize, or audit the hub, or to archive old or abandoned specs.
argument-hint: "[--days N]"
---

# Hub sanitization

This skill finds the dirt and reports it. It changes only one thing by itself: it archives the specs that the developer picks. A secret needs the developer's hands, and the config belongs to `/alper:setup`.

The CLI is `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs"`. Below, `alper <command>` means that CLI. Add `--hub <hub>` after the command and its arguments when the current folder is not inside the hub.

## 1. Run the three checks

Run all three. Done when you have the JSON of each.

1. `alper hub-scan`: the secret scan of every file that the hub tracks. Exit 1 means a hit.
2. `alper prune [--days N]`: the specs that look done or abandoned. Pass `--days` only when the developer gave it.
3. `alper config-review --no-budget`: the options that `alper.yaml` lacks, and each repo's state.

## 2. Show one report

Show three sections, in this order. Write "clean" under a section with nothing in it.

1. **Secrets in the hub.** One line for each entry in `report`. When `repo` is false, say that the hub has no git repo, so nothing is committed.
2. **Specs to archive.** One line for each candidate: the ID, the title, the `reason`, the branches in `plan.deleteBranches`, and the count of items in `plan.keep`.
3. **Stale config.** From `config-review`: each repo with `checked: false` (its `note`), each entry in a repo's `changed` (`gone`: the check's script no longer exists; `new`: the repo has a check that the profile lacks), and each option in `missing`.

Done when each section shows its entries, or "clean".

## 3. Ask

Ask one round by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`. Put only the questions whose section has entries.

- **Specs:** one `(several)` question, with one option for each candidate. Recommend no spec, so that `ok` archives nothing.
- **Secrets:** this is not a question. Say these three facts for each hit:
  - A secret in a commit is leaked. Removing the line does not remove it from git history.
  - The fix is to rotate the secret at its provider first, then remove the line and commit with `alper hub-commit`.
  - A false positive (for example an example value in an ADR) goes into `secrets.allow` with `alper config-set "secrets.allow=[<glob>]"`. Ask before you run it.
- **Stale config:** not a question either. Tell the developer to run `/alper:setup` and pick "Review the hub". That mode fixes paths, checks, and options.

Done when the developer answered the Specs question, or no question was needed.

## 4. Archive the picked specs

No spec picked: skip to step 5.

Run `alper prune <spec>...` with the picked specs. Done when it exits.

- An entry in `errors` that says `--force` means a build may be live. Tell the developer. Run again with `--force` only when they confirm that no build runs.

## 5. Report

For each archived spec, say where the folder went (`archivedTo`), and list the branches in `deleted`. List each item in `kept` with its `why`. A kept branch holds work that is not in the base. Give the developer the command to delete it, `git -C <repo path> branch -D <branch>`, and leave the choice to them.

Archived specs keep their IDs, so a new spec never reuses one. To bring a spec back, move its folder from `.local/archive/` to `.local/specs/`. Done when each archived spec and each kept branch has its line.
