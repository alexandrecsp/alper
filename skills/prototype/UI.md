# UI branch

The UI branch builds **several radically different variants** of one screen. The developer flips between them, picks one or takes parts of each, and the rest goes away.

A variant is easy to judge only next to the rest of the app: the real header, the real navigation, the real data, and the real density. On an empty page, every variant looks fine. So the variants live **in the product repo, on the real page**, on a throwaway branch.

| Situation | Where | Steps |
|---|---|---|
| The repo has the app, and a page can hold the screen | The real route, behind `?variant=` | [In the repo](#in-the-repo) |
| The repo has the app, and no page can hold the screen (a new top-level surface) | A new throwaway route, with `prototype` in its path | [In the repo](#in-the-repo) |
| Greenfield: no app code yet | Standalone HTML files in the hub | [In the hub](#in-the-hub) |

A new section, card, or step of an existing page goes on that page. Use a new route only when no page can hold the screen.

Set `where` in `verdict.md`.

## In the repo

### Set up

1. Start `explorer` with `task: host`, the question, and the repo. It finds the page that holds the screen, the routing convention, the styling system and component library, where shared UI lives, the dev command and URL, the types check, and the default branch. Write its facts into `verdict.md` under `## Host`.
2. In the repo's local path, run `git status --porcelain`. If it shows changes, ask the developer to commit or stash them. Write the current branch into `from`.
3. Tell the developer that their checkout moves to the prototype branch. Run `git switch -c prototype/<spec ID>-<name> <default branch>`. Write `repo` and `protoBranch`.

Done when the checkout is on the prototype branch, and `verdict.md` has `repo`, `protoBranch`, `from`, and the host facts.

### Round 1: spread out

1. Write 3 structure briefs, for variants `A`, `B`, and `C`. Each brief names a different layout, a different information hierarchy, and a different primary action. Test them in pairs: if two briefs could give the same layout, rewrite one.
2. Pick the files: one variant file for each key, next to the page, with `Prototype` in the file name. Use the repo's file layout.
3. Start 3 `designer` calls in parallel, with `kind: ui-variant`, `where: repo`, one brief each.
4. Start 1 `designer` call with `kind: ui-switcher`. It writes the floating switcher and mounts the 3 variants on the route behind `?variant=`.
5. Run the repo's types check from its profile. If it fails, send the output to the `designer` call that wrote the failing file, once. If it still fails, show the developer the errors.
6. Write `run` in `verdict.md`: the dev command, and the URL with `?variant=A`.

Show the developer the command, the URL, and each key with its name. Ask what to take from which variant, for example "header from B, list from C". That combination is the design that the developer wants.

### Round 2 and later: combine

1. Start 1 `designer` call with `kind: ui-variant`, the next free key, and `previous` set to the variant files and the developer's feedback, word for word. The call also adds its key to the switcher.
2. Run the types check, as in round 1.

The loop ends when the developer names the winner. Write its key into `final`.

### Capture

1. Commit all prototype files on the prototype branch. Follow the `commit` skill and the repo's commit prefix.
2. Run `git switch <from>`. The developer's checkout is back where it was.
3. Ask the developer whether to push the prototype branch, so that teammates can run it. Push only on a yes.
4. Under `## Decisions` in `verdict.md`, also list the winning variant's file path on the prototype branch.

The prototype branch is the evidence for the verdict. It never merges. The ticket that builds this screen points to `verdict.md`, and `builder` reads the winning variant with `git show <protoBranch>:<file>`.

## In the hub

There is no page to hold the variants. Make each one a complete page, so that it is not judged empty.

1. Write `<spec>/prototypes/<name>/data.md` from the stories and the glossary: the entities, their fields, realistic values and counts, and the largest realistic case.
2. Round 1: write 3 structure briefs, as in the repo. Start 3 `designer` calls in parallel, with `kind: ui-variant`, `where: hub`, and outputs `r1-a.html`, `r1-b.html`, `r1-c.html`. Run the variant joiner script on the 3 files. It writes `r1.html`.
3. Show the absolute path of `r1.html`. Ask what to take from which variant.
4. Round 2 and later: 1 `designer` call, output `r<n>.html`, with `previous` set to the last file and the developer's feedback, word for word.

The loop ends when the developer names the winner. Write its file name into `final`. The ticket that builds this screen points to it.

## Variants that teach something

- Variants disagree about structure: layout, hierarchy, and primary action. Variants that differ only in color or copy answer nothing.
- Each variant owns its layout. A shared header is fine. A shared layout makes the variants the same.
- Variants only read. A variant that must change data calls a stub.
