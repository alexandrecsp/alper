# Kind: architecture-review

The page of `/alper:improve-codebase`. It shows the deepening candidates, each as one card with a before and an after, then one top recommendation, then the coverage: which areas of the app the survey read and which it did not. A person scans it in a few minutes and picks one candidate.

The header comes from the CLI: the title, the date, and a legend (module, deep module, seam, leak). Write no introduction. Start with the candidates.

## Template

```html
<section id="candidates">
  <article class="candidate" id="order-intake" data-strength="strong" data-dependency="in-process">
    <h2>Deepen the Order intake module</h2>
    <ul class="files" data-part="files">
      <li>api/src/orders/handler.ts</li>
      <li>api/src/orders/validator.ts</li>
      <li>api/src/orders/repo.ts</li>
    </ul>
    <div class="ba">
      <div data-part="before"><span class="lb">Before</span> <!-- a diagram from COMPONENTS.md --> </div>
      <div data-part="after"><span class="lb">After</span> <!-- the same modules, deepened --> </div>
    </div>
    <div class="facts">
      <span class="lb">Problem</span><p data-part="problem">The Order intake module is shallow: 5 modules each pass the order on, and pricing leaks across the seam.</p>
      <span class="lb">Solution</span><p data-part="solution">One Order intake module with one submit interface; the 5 modules move behind it.</p>
      <span class="lb">Wins</span>
      <ul class="wins" data-part="wins">
        <li>Tests cross one interface</li>
        <li>Locality: pricing bugs in one module</li>
        <li>Delete 4 pass-through modules</li>
      </ul>
    </div>
    <p class="callout" data-part="adr">Contradicts ADR-0007, but worth reopening: ...</p>
  </article>
  <!-- one article for each candidate -->
</section>

<section id="top">
  <h2>Top recommendation</h2>
  <div class="top">
    <p><a href="#order-intake">Deepen the Order intake module</a></p>
    <p>One sentence: why this candidate first.</p>
  </div>
</section>

<section id="coverage">
  <h2>Coverage</h2>
  <p>Surveyed: A1 api/src/orders/, A2 api/src/billing/ (hot), A4 api/src/auth/ (cold, 9,800 lines).</p>
  <ul>
    <li>A3 api/src/reports/: 6,200 lines, 2 changes in 90 days</li>
    <li>A5 web/src/admin/: 4,100 lines, 0 changes</li>
  </ul>
</section>
```

## The parts that the CLI checks

| Part | Rule |
|---|---|
| `<section id="candidates">` | Holds each candidate. |
| `<article class="candidate">` | One for each candidate, with a unique `id`, and an `<h2>` title. The `id` becomes the spec slug when the developer picks the candidate: `a-z`, `0-9`, and `-`, 12 characters or fewer. The CLI puts the badges after the `<h2>`. |
| `data-strength` | `strong`, `worth-exploring`, or `speculative`. |
| `data-dependency` | Optional: the category of the main dependency behind the new seam, from MODULES.md: `in-process`, `local-stand-in`, `owned-remote`, or `not-owned`. |
| `data-part="files"` | The files and modules in the candidate. |
| `data-part="before"`, `data-part="after"` | The two diagrams, side by side in a `ba`. |
| `data-part="problem"` | One sentence: what hurts. |
| `data-part="solution"` | One sentence: what changes. |
| `data-part="wins"` | `<li>` bullets of 6 words or fewer each, in MODULES.md words. |
| `data-part="adr"` | Optional: one line, when the candidate contradicts an ADR. |
| `<section id="top">` | Exactly one link, `href="#<id>"`, to a candidate. |
| `<section id="coverage">` | One `<li>` for each area from `alper hotspots` that no agent surveyed, with its paths, lines, and changes. When the survey read every area, or the developer named the focus, one `<li>` that says so. |

## Strength

| Strength | When |
|---|---|
| `strong` | The deletion test is clear: delete the shallow modules, and their complexity concentrates in one module, not in each caller. The friction is in the hot spots. |
| `worth-exploring` | The deletion test is clear, but the gain depends on where the code goes next. |
| `speculative` | A plausible deepening with thin evidence. Show it only when the page has fewer than 3 other candidates. |

## Checklist

- [ ] 3 to 6 candidates. Each passed the deletion test by MODULES.md rule 2: its complexity concentrates in one module, not in each caller.
- [ ] Each before and after is a diagram, not prose. The before and the after of one candidate use the same form, so the change reads at a glance. Different candidates use different forms.
- [ ] Each title names the deepening in glossary words: "Deepen the Order intake module", not "Refactor handler.ts".
- [ ] Problem and solution are one sentence each. No paragraph of explanation anywhere.
- [ ] An ADR conflict shows only when the friction is real enough to reopen the ADR.
- [ ] The coverage lists each area that no agent read. A reader must not take the page as a clean bill for code nobody read.
- [ ] No interface is proposed. The interface waits for the brainstorm's design it twice.
