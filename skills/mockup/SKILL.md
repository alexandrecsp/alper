---
name: mockup
description: Alper mockup. One offline page on real or fake data that you change in rounds with the developer until the product's rules show in it. Use when the developer wants to build an idea, a screen, a report, or a calculation from scratch and iterate on it before any spec.
argument-hint: "[name] [refresh]"
---

# Mockup

A **mockup** is one offline HTML page that you build and change in rounds with the developer. The developer reacts to the page, not to prose. Each round settles **decisions** (the product's rules) and **checks** (examples that a fixture proves: `alper mockup check` runs them). Later, a harvest takes one part of it into a spec (`/alper:brainstorm --mockup <name>`). The mockup lives in the hub's git-ignored `.local/mockups/<name>/`, outside any spec. It can stay parked for weeks as a tool.

**You write the page yourself, in this session.** Start no agent for it. One context holds the data, the rules, and every reaction, and that keeps each round short.

`alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`. Run `alper paths` once from the hub folder, and keep its hub path. After that, put `--hub <hub>` after the command and its arguments in each call.

| Script | Command | Result |
|---|---|---|
| New mockup | `alper mockup new <name> --source real\|fake [--base <shell>]` (seed on stdin) | The folder and `mockup.md` |
| Build | `alper mockup build <name> [--extract "<command>"] [--as-of <date>]` | `mockup.html`: the sources with `data.json` in them |
| Refresh | `alper mockup refresh <name>` | The steps that take new real data |
| Notes | `alper mockup notes <name>` (the page's notes on stdin, as JSON) | One `- ` line for each note, for the round's Reaction |
| Round | `alper mockup round <name>` (prose on stdin) | The round number and the new IDs |
| Check | `alper mockup check <name>` | Each live check's fixture, run through `RULES`: passed, failed, missing |
| Show, list, park | `alper mockup show <name>`, `alper mockup list`, `alper mockup park <name>` | The live decisions and checks; all mockups; the parked state |

Run each `next` that a command returns, and ask each `ask`.

## 1. Start or resume

1. With a name that `alper mockup list` shows: run `alper mockup show <name>`. With `refresh`, run `alper mockup refresh <name>` and go to step 4. Otherwise go to step 5 and wait for the developer's next reaction.
2. A new mockup: agree a name with the developer (`a-z`, `0-9`, `-`, 12 characters or fewer). Pick the data source:
   - **real**: a database or an API that the developer can read now. Recommend it when the idea computes from data that exists. Real data shows the cases that nobody thinks of.
   - **fake**: data that you write by hand. Use it for a new app, or when no data exists yet. The fake `data.json` is the first draft of the data model.
3. Pick the size, by **Sources** below: one `template.html` for one report or one screen, or `src/` pieces for more. For a whole app, recommend one **shell** mockup (layout, look, shared rules) and one **area** mockup for each area that has its own users and its own data. Make the shell first, then each area with `--base <shell>`.
4. Run `alper mockup new <name> --source <real|fake> [--base <shell>]`, with the seed on stdin: the developer's idea, in their words, or the path of their notes.

Done when `alper mockup show <name>` exits 0.

## 2. Ground

1. Read what exists. In a brownfield product:
   - With real data: the schema, and counts and samples from the source, read only. Look for the cases that the seed does not cover.
   - The app's look: its theme tokens (colors, font, radius), its layout (sidebar, page header), and its table, card, badge, and input components. The page copies these, so it looks like the product.
   In a greenfield product, use a neutral style: system font, gray surfaces, one accent color. The developer can change it in a round.
2. Find the **gaps**: each rule that the seed leaves open, or that the data contradicts. A gap that a wrong answer makes expensive comes first. Example: a monthly value compared with a lifetime cost, with no time dimension.
3. Ask the gaps in one round with `alper ask --title "Mockup · <name>"`, by `${CLAUDE_PLUGIN_ROOT}/skills/brainstorm/ROUND-FORMAT.md`. Each question has options and a recommendation. Record the reply with `alper answer`.
4. Record the answers as round 1 (step 5, item 5): the Reaction is the reply, and each answer that sets a rule is a Decision.

Done when the gap round has answers and `alper mockup round` recorded round 1.

## 3. Build

1. **Data.**
   - real: write an extract that prints one JSON object (read only: `SELECT` only, on a local copy when one exists). Run it into `data.json` in the mockup folder.
   - fake: write `data.json` by hand. Give each case of the seed a row, plus the edge cases: empty, one, many, and overlaps in time.
2. **Sources.** Write `template.html`, or `src/layout.html` and its pieces, in the mockup folder, by **Sources** and **The page** below.
3. Run `alper mockup build <name>`. With real data, add `--extract "<the command>"` on the first build, and `--as-of <YYYY-MM-DD>` after each new extract: the date to which the source is true. For a backup or a copy, that is the day of the backup, not today.

Done when `alper mockup build` exits 0. When it names dependents in `next`, build each one too.

## 4. Check in the browser

Do this step after each build, when the browser tools are available. When they are not, tell the developer that the round is not checked.

1. Open `mockup.html`. When the browser cannot open a `file://` page, serve the folder on `127.0.0.1` with a static server that you start, and stop it at the end.
2. Look at each screen that the round changed, with a screenshot. Read the console errors.
3. Check each number that you will report: put an input in, compute the result yourself, and compare. Each match is a check for the round: "<input> → <result>".
4. Remove the inputs that you typed from `localStorage`, close the tab, and stop the server. Do not remove the `alper-notes:<name>` key: it holds the developer's notes.

Done when each changed screen has a screenshot, the console shows no error, and each reported number has a check.

## 5. Rounds

Each round:

1. Take the developer's reaction to the page: their words in the chat, and their notes on the page (**Notes** below). Read the notes at the start of each round:
   - With the browser tools: open `mockup.html` and run `JSON.stringify(window.alperNotes.export())`.
   - Without them: ask the developer to press **Copy notes** on the page and paste the text into the chat.
   Send the JSON to `alper mockup notes <name>` on stdin. A note's `route`, `rect`, and `target` tell you where it is. Open that screen and look at that part before you change it.
2. Change the sources (or `data.json`, or the extract) for it. Change only the pieces that the reaction is about. Edit files with the Edit tool or with node. Python text mode writes CRLF on Windows.
3. Run step 3's build and step 4's check.
4. When the check shows that a rule is wrong, also a rule that you recommended, say so first in your reply, with the case from the data that shows it.
5. Run `alper mockup round <name>`, with these sections on stdin:
   - `## Reaction`: the developer's words, as they are, and the `reaction` lines that `alper mockup notes` gave.
   - `## Decisions`: each rule that this round settled, one `- ` line each, in the glossary's words. Start a line with `(replaces D2)` when it changes an earlier rule. Write `- none` when the round changed only the look.
   - `## Checks`: each check from step 4, as `- <input> → <result>`. Start a line with `(replaces C1)` when the result changed. Or `- none`.
   - `## Drops` (optional): `- D3: <reason>` for a rule that no longer holds and has no replacement.
6. For each new check, write `fixtures/<C>.json` as the round's `next` says: the rule's function name in `RULES`, its inputs, and its result. Then run `alper mockup check <name>`. A failed check is a rule that changed or a fixture that is wrong: fix the fixture, or record the new rule in the next round.
7. Reply to the developer: what changed, how you checked it, the new IDs, and the path of `mockup.html`.

Done when `alper mockup round` exits 0, and `alper mockup check` exits 0 when the mockup has `src/rules.js`. Then wait for the next reaction.

## 6. Park

When the developer stops the rounds, run `alper mockup park <name>`. Tell the developer:

- the path of `mockup.html`;
- with real data, `/alper:mockup <name> refresh` takes new data;
- `/alper:brainstorm --mockup <name>` takes one part into a spec, when they want to build it.

Done when `alper mockup park` exits 0.

## Sources

- **One file** (`template.html`) holds a small page: one report, or one screen. A large file makes each edit slow and risky.
- **Pieces** (`src/`) hold more. `src/layout.html` is the page. Each `<!-- @include <file> -->` (in HTML) or `/*@include <file>*/` (in CSS or JS) puts one file of `src/` in its place. Suggested pieces: `style.css`, `rules.js`, `state.js` (inputs and storage), and one file in `screens/` for each screen. The build refuses a file of `src/` that no include takes, so a dead piece cannot stay.
- **`src/rules.js`** holds every calculation as pure functions in one object: `const RULES = { income: (value, share, months) => ..., ... };`. A rule reads only its arguments: no `document`, no `window`, no `localStorage`, no `DATA`. The screens call `RULES.<name>(...)`. `alper mockup check` runs `rules.js` alone in node, so a rule that reads the page fails there.
- **A shell and areas.** An area mockup made with `--base <shell>` takes pieces from the shell with `@include base:<file>`: the layout, the style, and the shared rules. Its own `rules.js` starts with `/*@include base:rules.js*/` and adds its rules with `Object.assign(RULES, { ... })`. A rule that two areas use goes into the shell, and a round on the shell records it. After a change to the shell, build each area again: the shell's build names them in `next`.

## Notes

Each build puts a notes tool at the end of `mockup.html`. It is not in the sources, and no harvest takes it. Do not write one yourself.

- The developer presses **Notes**, draws a rectangle over a part of the page (or clicks one element), and writes a note. The tool records the route, the rectangle, the element under it, its visible text, and the nearest `data-note` value.
- The notes stay in `localStorage` under `alper-notes:<name>`, so a new build keeps them.
- Put `data-note="<what this shows>"` on each row, card, or total that the data makes, for example `data-note="asset 7"`. Then a note names the record, not only the pixels.
- After `alper mockup round` exits 0, clear the notes that the round took, as its `next` says.
- The dashboard serves a mockup in a sandbox, where the page has no `localStorage`: there a reload loses the notes. Tell the developer to open the `mockup.html` file for notes.

## The page

- **Offline.** All CSS and JS inline, from the sources. No CDN, no font download, no network call. Put `/*__MOCKUP_DATA__*/` once, where the data goes: `const DATA = /*__MOCKUP_DATA__*/;`.
- **Real data shows its date.** With real data, put `const META = /*__MOCKUP_META__*/;` and show `META.snapshot` in the header. The data is a snapshot, and the developer must see how old it is.
- **Screens are hash routes** (`#/list`, `#/item/<id>`). A reload keeps the screen.
- **Inputs persist** in `localStorage`, under one key with a version (`<name>:v1`), with buttons to export, import, and clear them as JSON. A new build keeps the inputs, because they are not in the file. When a round changes the shape of the inputs, read the old shape, or say in the reply which inputs no longer load.
- **Rules in one place.** Keep each calculation in `RULES`, apart from the rendering: in `src/rules.js`, or in one `<script>` block of `template.html`. List the rules in plain words at the foot of the page, so the developer reads them there.
- **Commit an input on Enter or on blur** for a date or a number field. A field that saves on each key loses the text that the developer types.
- **Real data stays local.** The page and `data.json` hold real names. Keep them in `.local/`. Publish the page or share it only when the developer asks.
