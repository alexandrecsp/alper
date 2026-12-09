# Components

Copy a component, then change its words and its boxes. Each one uses only the classes of the page shell (`${CLAUDE_PLUGIN_ROOT}/templates/html-shell.html`). A class that the shell does not define has no style.

## The shell's classes

| Class | What it is |
|---|---|
| `card` | A framed block on the surface color. `article.candidate` has the same frame. |
| `lb` | A small uppercase label. |
| `muted`, `faint` | Second and third text color. |
| `files` | A list of paths in monospace. |
| `facts` | A two-column grid: a `lb` label, then its text. |
| `wins` | The list of gains. |
| `callout` | A warning line with an amber bar, such as an ADR conflict. |
| `top` | The frame of the one top recommendation. |
| `ba` | Two columns: a before and an after. |
| `diagram` | A frame for one diagram, with SVG text in the mono font. |
| `mod`, `mod deep`, `mod ghost` | A module box; a deep module (thick border); a module that the after removes or hides (dashed, faint). |
| `inner` | A row of small modules inside a `mod`. |
| `stack`, `row` | A vertical or a horizontal group of boxes. |
| `band`, `band thick` | One layer of a cross-section; the layer that absorbs the others. |
| `mass`, `col`, `bars`, `bar iface`, `bar impl` | The mass diagram. |
| SVG: `wire`, `seam`, `leak` | A plain line, a dashed seam line, a red leak line. |
| `leak-text` | Red text for a leak label. |

Colors as CSS variables, for a `<style>` block of your own: `--page`, `--surface`, `--surface-2`, `--line`, `--line-2`, `--ink`, `--ink-2`, `--ink-3`, `--done`, `--run`, `--todo`, `--stop`, `--leak`.

## Section

```html
<section id="<id>">
  <h2>Section title</h2>
  <p class="muted">One line that says what the section shows.</p>
</section>
```

## Card

```html
<div class="card">
  <h2>Title</h2>
  <ul class="files"><li>api/src/orders/intake.ts</li></ul>
  <div class="facts">
    <span class="lb">Problem</span><p>One sentence.</p>
    <span class="lb">Solution</span><p>One sentence.</p>
  </div>
</div>
```

## Callout

```html
<p class="callout">Contradicts ADR-0007 (<code>docs/adr/0007-split-pricing.md</code>), but worth reopening: the split now costs 4 hops on each price change.</p>
```

## Before and after

```html
<div class="ba">
  <div><span class="lb">Before</span> <!-- a diagram --> </div>
  <div><span class="lb">After</span> <!-- a diagram --> </div>
</div>
```

## Mermaid graph

The CLI copies the plugin's mermaid next to the page when the body has a `class="mermaid"` block. Write the graph as text in a `<pre class="mermaid">`. Escape `<` and `>` in labels as `&lt;` and `&gt;`.

```html
<pre class="mermaid">
flowchart LR
  H[OrderHandler] --> V[OrderValidator]
  V --> R[OrderRepo]
  R -. leak .-> P[PricingClient]
  classDef leak stroke:#ef8f8f,stroke-width:2px;
  classDef deep stroke:#a89f90,stroke-width:3px;
  class R,P leak
</pre>
```

For "before: 6 round trips, after: 1", use `sequenceDiagram`.

## Boxes and wires

Use it when the after is one thick deep module with its old parts faint inside. The boxes are HTML. The wires are one SVG over the boxes, in the same grid of percentages.

```html
<div class="diagram" style="height: 260px">
  <svg viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute; inset:0; height:100%">
    <line class="wire" x1="50" y1="22" x2="50" y2="40" vector-effect="non-scaling-stroke"/>
    <line class="seam" x1="0" y1="40" x2="100" y2="40" vector-effect="non-scaling-stroke"/>
  </svg>
  <div class="stack" style="position:relative; height:100%; justify-content:space-between">
    <div class="mod" style="align-self:center">Checkout</div>
    <div class="mod deep">Order intake
      <div class="inner">
        <span class="mod ghost">validate</span><span class="mod ghost">price</span><span class="mod ghost">persist</span>
      </div>
    </div>
  </div>
</div>
```

## Cross-section

Use it for a call that passes through layers that each do nothing. Before: many thin bands. After: one thick band with the job that it absorbed.

```html
<div class="stack">
  <div class="band">OrderController</div>
  <div class="band">OrderFacade</div>
  <div class="band">OrderManager</div>
  <div class="band">OrderHelper</div>
  <div class="band">OrderRepo</div>
</div>
<!-- after -->
<div class="stack">
  <div class="band">OrderController</div>
  <div class="band thick">Order intake: validate, price, persist</div>
</div>
```

## Mass diagram

Use it for "the interface is as wide as the implementation". Each module is one `col` with two bars side by side; the shell labels them "interface" and "implementation". Set each bar's height in percent. A shallow module has two bars of almost the same height. A deep module has a short interface bar and a tall implementation bar. Put several modules in one `mass` to compare them.

```html
<div class="mass">
  <div class="col">
    <div class="bars">
      <div class="bar iface" style="height: 70%"></div>
      <div class="bar impl" style="height: 80%"></div>
    </div>
    <span class="lb">Order helpers</span>
  </div>
</div>
<!-- after -->
<div class="mass">
  <div class="col">
    <div class="bars">
      <div class="bar iface" style="height: 15%"></div>
      <div class="bar impl" style="height: 90%"></div>
    </div>
    <span class="lb">Order intake</span>
  </div>
</div>
```

Under the bars, give the numbers that set the heights: "14 exports, 160 lines" and "2 exports, 420 lines".

## Call-graph collapse

Before: the tree of calls as nested boxes. After: the same tree inside one deep module, faint.

```html
<div class="stack">
  <div class="mod">submitOrder
    <div class="inner">
      <span class="mod">validateLines</span><span class="mod">applyDiscount</span><span class="mod">roundTotal</span><span class="mod">saveOrder</span>
    </div>
  </div>
</div>
<!-- after -->
<div class="mod deep">Order intake · submit(order)
  <div class="inner">
    <span class="mod ghost">validateLines</span><span class="mod ghost">applyDiscount</span><span class="mod ghost">roundTotal</span><span class="mod ghost">saveOrder</span>
  </div>
</div>
```

## Table

```html
<table>
  <tr><th>Module</th><th>Exports</th><th>Callers</th></tr>
  <tr><td>Order helpers</td><td>14</td><td>9</td></tr>
</table>
```
