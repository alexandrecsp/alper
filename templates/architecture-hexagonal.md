# Architecture: hexagonal, by module

This repo groups code by module first, then by layer. Each module isolates its core logic from the outside systems it needs. The words come from the Alper `patterns` skill's MODULES.md: port, adapter, driven, driving.

## Layout

```
src/<module>/
  domain/
    entities/        classes with an identity
    value-objects/   values with no identity, equal by their fields
    ports/           the driven ports: interfaces the module needs (a store, a gateway, a clock)
  application/
    use-cases/       one file for each thing a caller can do; the driving side of the module
    services/        code that two or more use-cases share
  infra/
    adapters/        the code that fills a port (a database store, an HTTP client) or calls a use-case (an HTTP handler, a queue consumer)
    config/          the wiring: which adapter fills which port
```

Create a folder when its first file arrives. An empty folder is not part of the layout.

## When a module uses the layers

A module uses the layers when it needs two or more driven ports. A module with one driven port or none stays flat: `src/<module>/` holds its files and its one port, with no layer folders. This is the catalog's rule for hexagonal, applied to each module.

## Dependency direction

| Layer | May import |
|---|---|
| `domain` | Nothing outside `domain` |
| `application` | `domain` |
| `infra` | `application`, `domain` |

A module imports another module only through that module's use-cases. Never import another module's `domain` or `infra`.

## Directives

- **Entities are classes.** Each entity class has an identity, checks its invariants in its constructor, and changes its state only through its methods. A class with only fields and getters does not satisfy this directive: move the rule that uses those fields into the class.
- **Domain logic lives in the entities and the value objects.** There is no `domain/services` folder.
- **`application/services` holds only code that two or more use-cases use today.** Code that one use-case uses stays in that use-case.
- **Each port has two adapters**: the real one in `infra/adapters`, and the in-memory fake that tests use.

## Tests

- Test each use-case through its interface, with in-memory adapters for its ports.
- Test each adapter on its own, against the real system or with a contract test.

## Change this document

A change to this document is a change to the repo's architecture. It needs an ADR in this repo's ADR folder.
