# UI branch

The UI branch has two phases. The **wireframe** phase settles the structure: layout, hierarchy, primary action, and flow. The optional **hi-fi** phase shows the settled structure in the app's theme. Each phase has its own round count and its own checkpoint.

All files go in `<spec>/prototypes/<name>/`.

## Wireframe phase

### Round 1: spread out

1. Write 3 structure briefs. Each brief names a different layout, a different hierarchy, and a different primary action. Test them in pairs: if two briefs could give the same layout, rewrite one of them.
2. If the screen goes into an existing page, ask `explorer` how that page is framed (header, navigation, sidebars), and add it to each brief as `host`.
3. Start 3 `designer` calls in parallel, with `kind: wireframe`, `round: 1`, variants `A`, `B`, `C`, and outputs `r1-a.html`, `r1-b.html`, `r1-c.html`.
4. Run the variant joiner script on the 3 files. It writes `r1.html` with the switcher: the ←/→ keys and `?v=A`.
5. Show `r1.html`. Ask which parts the developer takes from which variant, for example "header from B, list from C".

### Round 2 and later: narrow down

- Start 1 `designer` call, with `kind: wireframe` and output `r<n>.html`. Set `previous` to the last file and the developer's feedback, word for word.
- The phase ends when the developer says the structure is settled, or picks **Settle** at a checkpoint. Write the final wireframe to `final` in `verdict.md`.

### Offer the hi-fi phase

Ask one numbered question: run the hi-fi phase, or keep the wireframe as the final artifact. Recommend hi-fi when the look of the screen is part of the question. If the developer skips it, go to step 5 of [SKILL.md](SKILL.md).

## Hi-fi phase

The hi-fi page keeps the wireframe's structure and adds the theme. When the developer asks for a structure change in this phase, go back to the wireframe phase and continue its round count.

### Get the theme

**Brownfield:**

1. If `<spec>/theme/` exists, use it.
2. If not, start `explorer` with the theme sources from the repo profile. It writes `<spec>/theme/tokens.css` and `<spec>/theme/components.md`. If the profile has no theme sources, `explorer` searches the repo.
3. If `tokens.css` starts with `confidence: low`, show what `explorer` found and what it guessed. Ask the developer to pick one option:
   - **Point:** the developer gives the theme files. Start `explorer` again with them. Offer to add them to the repo profile's theme sources.
   - **Accept:** use the partial theme. Set `theme: low-confidence` in `verdict.md`.
   - **Skip:** no hi-fi phase. The wireframe is the final artifact.

**Greenfield:** there is no theme yet. Round 1 picks one:

1. Write 3 visual direction briefs: type, color, spacing, and density. Each one must feel different at first sight.
2. Start 3 `designer` calls in parallel, with `kind: hifi`, outputs `hifi-r1-a.html` to `hifi-r1-c.html`, and `previous` set to the final wireframe.
3. Run the variant joiner script. It writes `hifi-r1.html`. Show it, and ask which direction to take, or which parts of each.
4. Copy the block between `/* alper:theme */` and `/* /alper:theme */` from the chosen file into `<spec>/theme/tokens.css`. List the components that the page draws in `<spec>/theme/components.md`.
5. Write the chosen direction to a cross-repo ADR. Set `theme: chosen` in `verdict.md`.

### Rounds

- Brownfield round 1, and every later round: 1 `designer` call, with `kind: hifi`, `theme` set to `<spec>/theme/`, and output `hifi-r<n>.html`. In round 1, `previous` is the final wireframe. Later, it is the last hi-fi file and the developer's feedback, word for word.
- For each `component` gap (a component that the app does not have), ask one numbered question:
  - **New:** the component is new work. Write it into a user story.
  - **Existing:** name the existing component that replaces it. The next round uses it.
- The phase ends when the developer says the page is settled, or picks **Settle** at a checkpoint. Write the last hi-fi file to `final` in `verdict.md`. It replaces the wireframe as the final artifact.

## What to tell `builder`

The ticket that builds this screen points to the `final` file. `builder` builds that structure and look with the repo's real components.
