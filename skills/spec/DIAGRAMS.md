# Diagrams

The spec, each milestone, and each ticket carry mermaid **diagrams**, so the developer sees the shape of the work before reading its prose. The dashboard draws each `mermaid` block where it stands, and GitHub draws them in PRs.

You draw each diagram. The CLI checks only what a script can check, and refuses or reports the rest:

| Slot | Where | The CLI checks |
|---|---|---|
| Journey | `spec.md`, `## Diagrams` → `### Journey` | a `flowchart`, `graph`, or `sequenceDiagram`, or a line `None: <reason>` (`alper validate`) |
| Module map | `spec.md`, `## Diagrams` → `### Module map` | a `flowchart` or `graph`, with one `subgraph` named for each touched repo when the spec touches more than one (`alper validate`) |
| Milestone shape | `milestone.md`, `## Shape` | a `flowchart` or `graph` (`alper new-milestone`, `alper validate`) |
| Tracer bullet | the ticket, `## Tracer bullet` | a `flowchart` or `graph`, with a node marked `seam`, except a test-setup ticket or a no-tests repo (`alper new-ticket`, `alper validate`) |

**Syntax.** The same commands, and `alper spec-confirm`, parse every `mermaid` block with the plugin's own mermaid, the copy that the dashboard draws with. A block that does not parse is an error that names the block, its line, and the fix. Fix it and run the command again. `alper mermaid-check <file>...` checks any markdown or HTML file. The usual cause: a label with `( ) [ ] { } |` and no double quotes. Write `a["Call foo(x)"]`, not `a[Call foo(x)]`.

Draw the **smallest view** that makes the point: one idea for each diagram, about 12 nodes or fewer, labeled with the glossary's words. When a diagram needs a paragraph to be understood, draw it again. When the prose only repeats the diagram, cut the prose.

## Marks

Each diagram marks what the work touches with the same classes, so a reader learns them once. End the diagram with the `classDef` lines it uses, copied as they are:

```text
classDef new stroke:#10b981,fill:#10b98126
classDef changed stroke:#f59e0b,fill:#f59e0b26
classDef seam stroke:#0ea5e9,stroke-dasharray:4 4
```

- `new`: a module, state, or step that the work builds.
- `changed`: one that it changes.
- `seam`: where a test proves the behavior.
- No mark: context that the reader needs to place the rest.

Attach a class with `node:::new`, or `class a,b new`. In a `sequenceDiagram`, wrap the new messages in `rect rgba(16, 185, 129, 0.15)` … `end`.

## Journey

The user's path through the feature: a `flowchart LR` of the actions and screens, with a diamond at each decision the user meets. Use a `sequenceDiagram` when the feature is an exchange between the user and the system. Mark the steps that the feature adds `new`. When the work has no user path, such as a refactor, write one line: `None: <reason>`.

```mermaid
flowchart LR
    list["Invoice list"] --> pick["Pick invoices"]
    pick --> export["Export as CSV"]:::new
    export --> big{"Over 1,000 rows?"}:::new
    big -- no --> download["Download file"]:::new
    big -- yes --> email["Emailed when ready"]:::new
    classDef new stroke:#10b981,fill:#10b98126
```

## Module map

A `flowchart` of the modules that the spec builds or changes, and the unmarked modules they call or that call them. An arrow reads "calls" or "sends to". Label an arrow with the interface when that interface changes. When the spec touches more than one repo, put each repo's modules in a `subgraph` named with the repo's name from `repos/`. Each arrow that crosses a subgraph's edge is then a contract between repos. Draw a consumer repo that the spec does not touch as a subgraph too, unmarked.

```mermaid
flowchart TD
    subgraph web
      ui["Invoice list page"]:::changed
    end
    subgraph api
      endpoint["Export endpoint"]:::new
      exporter["InvoiceExporter"]:::new
      store["InvoiceRepository"]
    end
    ui -- "POST /exports" --> endpoint
    endpoint --> exporter
    exporter --> store
    classDef new stroke:#10b981,fill:#10b98126
    classDef changed stroke:#f59e0b,fill:#f59e0b26
```

When the schema changes, add an `erDiagram` of the entities it touches. When a state model changes, add a `stateDiagram-v2`.

## Milestone shape

The spec's module map, with only the modules that this milestone builds or changes marked `new` or `changed`, and the rest unmarked. Read in order, the milestones fill the map in. Keep the modules that place this milestone's part, and drop the others.

## Tracer bullet

The path that the ticket cuts: a `flowchart LR` from its trigger (a user action, a request, an event) through each layer it touches, to the outcome. Mark `seam` the node where its acceptance criteria are tested. Draw one path. Add a branch only for an acceptance criterion that tests it.

```mermaid
flowchart LR
    click["Click Export"] --> endpoint["POST /invoices/export"]:::new
    endpoint --> exporter["InvoiceExporter.toCsv"]:::new
    exporter --> store["InvoiceRepository.find"]
    exporter --> file["CSV download"]:::seam
    classDef new stroke:#10b981,fill:#10b98126
    classDef seam stroke:#0ea5e9,stroke-dasharray:4 4
```

## Syntax

A block that does not parse shows as code in the dashboard. Write it to parse the first time:

- Give each node a short camelCase id (`exporter`, `invoiceRepo`), and put its name in a quoted label: `exporter["InvoiceExporter.toCsv()"]`. The quotes keep parentheses, slashes, and commas from breaking the parse.
- The word `end` breaks the parse as an id. Name that node `done`.
- Write one statement on each line, and the `classDef` lines last.
