---
name: html
description: Alper HTML documents. How to write an HTML page that a person reads - a report, a review, an explainer - as a body of sections and diagrams that `alper html build` checks, wraps in Alper's page shell, and writes offline with no CDN. Holds the component templates (cards, badges, before and after, diagrams) and the template of each kind. Used by /alper:improve-codebase for its architecture review, and by any Alper skill that shows a person a page instead of chat text.
user-invocable: false
---

# HTML documents

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd>`, with `--hub <hub>` after the command when a hub exists.

You write only the **body**: the sections, the cards, and the diagrams. `alper html build` owns everything else:

- the page shell, its CSS, and the header (title, kind, date, legend);
- the fixed parts of each kind, such as the strength badges of a review;
- the file path: `<hub>/.local/reports/<kind>-<stamp>.html`, or the OS temp folder with no hub;
- the offline mermaid: it copies the plugin's own copy next to the file when the body draws a mermaid diagram.

The page works offline, by double-click, with no network. The CDN pages that other tools write break with no error when a proxy, a firewall, or a security hook blocks the CDN. Alper's pages do not.

## 1. Pick the kind

| Kind | Use it for | Template |
|---|---|---|
| `architecture-review` | The deepening candidates of `/alper:improve-codebase` | [ARCHITECTURE-REVIEW.md](ARCHITECTURE-REVIEW.md) |
| `doc` | Any other page: an explainer, a comparison, a summary for a person | No fixed parts. Use [COMPONENTS.md](COMPONENTS.md). |

Done when you know the kind, and you read its template.

## 2. Write the body

1. Start from the kind's template. Copy the components you need from [COMPONENTS.md](COMPONENTS.md). Use only the shell's classes, listed at the top of COMPONENTS.md.
2. Draw each diagram by [Diagrams](#diagrams). The diagrams carry the page. When a diagram needs a paragraph to explain it, draw it again.
3. Write the prose by [Words](#words).
4. Check each item of the kind's template checklist.

Done when the body is one file in your scratch folder, and each checklist item holds.

## 3. Build

Run `alper html build <kind> --title "<title>" --open --input <body file>`.

- It returns `ok: true` and the `file`: give the developer the absolute path in your reply. `--open` opens the file in the default browser. When `opened` is `false`, the developer opens the path.
- It returns `ok: false` with `errors` and `findings`: it wrote nothing. Fix each error in the body. Redact each secret finding. Then run it again.

Done when the CLI returned `ok: true`, and the developer has the absolute path.

## Diagrams

Pick the form that shows the point. Mix the forms in one page: a page with only one form reads as generic.

| The point | Form | Component |
|---|---|---|
| X calls Y calls Z, and look at the mess | Mermaid `flowchart` | Mermaid graph |
| Six round trips become one | Mermaid `sequenceDiagram` | Mermaid graph |
| One thick deep module with faint internals | Boxes in HTML, wires in SVG | Boxes and wires |
| A call goes through many thin layers | Stacked bands | Cross-section |
| The interface is as wide as the implementation | Two bars for each module | Mass diagram |
| A tree of calls folds into one module | Nested boxes | Call-graph collapse |

- Use Mermaid only for a graph or a sequence. Its layout fights you on weight and nesting: use boxes there.
- Show one idea in each diagram. Label each module with its name in the code or in the glossary.
- Mark a leak in red (`.leak`), and a seam as a dashed line (`.seam`). The legend in the header explains them.
- Keep each diagram 240 to 360 px tall, so that a before and an after sit side by side.
- Status and strength are never color alone. The CLI writes a glyph and a label with each badge. Do the same in your own diagrams.

## Words

- Use the hub's `GLOSSARY.md` words for the domain: "the Order intake module", not "the FooBarHandler".
- Use the words of `${CLAUDE_PLUGIN_ROOT}/skills/patterns/MODULES.md` for the design: module, interface, implementation, depth, deep, shallow, seam, port, adapter, contract, locality, leverage. Do not use component, service, or unit for module, API or signature for interface, or boundary for seam.
- Write short, plain sentences. A sentence that could be a bullet is a bullet. A bullet that could go goes.
- Do not write "easier to maintain" or "cleaner code". Name the gain in MODULES.md words: "locality: bugs concentrate in one module".

## Rules

These are the checks of `alper html build`. Write the body so that it passes the first time.

- No `<script>`, `<link>`, `<meta>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, or `<html>`/`<head>`/`<body>` tag. The shell writes the head, and the page runs no script of its own.
- No event handler attribute (`onclick=`). The page is static, except for Mermaid's own render.
- No file or network load: `src`, `srcset`, `poster`, and CSS `url()` take only `data:` URLs (or `#id` in SVG). Draw images as inline SVG. A link (`<a href="https://...">`) is fine: it loads nothing until a person clicks it.
- No CSS `@import`. A `<style>` block in the body is allowed for one diagram's layout. Use the shell's colors through its variables (`var(--line-2)`).
- No secret. The CLI runs the commit secret scan on the body.
- Each part that the kind's template lists.
