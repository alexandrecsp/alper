# Module design

The words and rules for the shape of a module. `architect` uses them to pick, `builder` to build, and `standards-reviewer` to review. Use each word with the meaning below, every time.

## Words

| Word | Meaning |
|---|---|
| **Module** | Anything with an interface and an implementation: a function, a class, a package, a slice of a feature, or a whole repo as other repos see it. |
| **Interface** | All that a caller must know to use the module: the types, and also the order of calls, the errors, the config it needs, and how fast it is. |
| **Implementation** | The code inside the module. |
| **Depth** | How much behavior a caller gets for each thing it learns about the interface. A **deep** module hides much behavior behind a small interface. A **shallow** module has an interface almost as large as its code. |
| **Locality** | How much of one change, one bug, or one concept sits in one module. With good locality, a fix lands in one place, and its tests are there too. |
| **Leverage** | How many callers a module's interface serves. One deep interface with many call sites gives each caller the module's behavior for one thing learned. |
| **Seam** | A place where you can change behavior without an edit at that place. A module's interface sits at a seam. Where the seam goes is a decision of its own. |
| **Port** | An interface that the module owns at a seam. A **driven** port is one the module needs: a store, a gateway, a clock. A **driving** port is one the module offers to its callers. |
| **Adapter** | A thing that fills a port: a Postgres store, an HTTP client, an in-memory fake. |
| **Contract** | An interface between two repos: an API, an event, a queue message, or a shared schema. The **provider** repo offers it. Each **consumer** repo calls it. |

## Rules

1. **Depth belongs to the interface.** A deep module can hold many small parts inside. Keep those parts out of its interface, even when its own tests use them.
2. **Use the deletion test.** Imagine that you delete the module. When the complexity goes away with it, the module only passed calls through. When the complexity comes back in each caller, the module earns its place.
3. **The interface is the test surface.** Tests cross the same seam as callers. A test that must reach inside the module shows that the module has the wrong shape.
4. **Two adapters make a real seam.** One adapter is a guess about the future. Add a port only when two adapters exist today, usually the production adapter and the fake that tests use.
5. **A contract costs the most to change.** Each repo lands and ships on its own schedule, so a contract change reaches consumers late. Name every consumer before you shape a contract. Prefer a change that every consumer already accepts, such as a new optional field.

## Make it testable

- **Pass dependencies in.** The module gets its dependencies when it is created. It does not create them. The caller, or the app's start-up code, passes them in once.
- **Return results.** A function that returns a value is easy to test. Keep side effects at the edge of the module.
- **Keep the surface small.** Fewer functions need fewer tests. Fewer parameters need less test setup.

## Dependency categories

Put each dependency of a module in one category. The category says how the module takes the dependency, and what the tests run.

| Category | Examples | How the module takes it | What tests run |
|---|---|---|---|
| **In-process** | Pure logic, data in memory | A direct call. No port. | The real code |
| **Local stand-in** | A database with a test instance or an embedded engine, a file system with a temp folder | A direct call. The seam stays inside the module. | The stand-in |
| **Owned, remote** | Another repo of the product | A driven port, with one adapter that speaks the spec's contract | An in-memory adapter that keeps the contract's shapes and errors |
| **Not owned** | A payment provider, an email service | A driven port, with one adapter for the vendor's API | An in-memory adapter |

A dependency in the last two categories gets a port and two adapters, so rule 4 holds by itself. A dependency in the first two categories gets no port.

Done when each module you pick, build, or review has a category for each dependency, and each port has two adapters.
