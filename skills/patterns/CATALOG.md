# Pattern catalog

Language-neutral. Each entry: **Use when**, **Do not use when**, **How to test it**. `none` is the default for every module.

## Architecture styles

### Layered

- **Use when:** a service has clear request, business, and data steps, and the team already works this way.
- **Do not use when:** layers would only pass calls through (Middle Man), or the module is a small script.
- **How to test it:** test the business layer through its public functions with a fake data layer; add a few tests through the top layer.

### Hexagonal (ports and adapters)

- **Use when:** the core logic talks to two or more outside systems that vary **today** (for example a real processor and a test fake, or two providers).
- **Do not use when:** there is one outside system and one way to test it. A plain module boundary is enough.
- **How to test it:** test the core through its ports with in-memory adapters; test each adapter against the real system (or a contract test) on its own.

### MVC

- **Use when:** a UI or server-rendered app maps user input to model changes and views, and the framework is built around it.
- **Do not use when:** the screen is static, or the framework uses another model (for example components with local state).
- **How to test it:** test models and controllers through their interfaces; test views through the rendered output or the browser.

### Feature folders (vertical slices)

- **Use when:** features change on their own and share little; the repo already groups by feature.
- **Do not use when:** most changes cut across features, or the repo groups by layer.
- **How to test it:** test each slice through its entry point (route, handler, page).

### Event-driven

- **Use when:** two or more consumers react to the same fact **today**, or a producer must not wait for consumers.
- **Do not use when:** there is one consumer and a direct call works. Events hide the flow.
- **How to test it:** test that the producer emits the event with the right shape (a contract test), and test each consumer with a sample event.

## Design patterns

### Strategy

- **Use when:** one step has two or more algorithms that the code picks between **today** (for example tax rules for two countries).
- **Do not use when:** there is one algorithm, or an `if` with two short branches is clearer. Repeated Switches over the same type are the signal to use it.
- **How to test it:** test each strategy on its own; test the selection once.

### Adapter

- **Use when:** an outside API's shape does not match what the code needs, and the code must not depend on it.
- **Do not use when:** the outside shape already fits.
- **How to test it:** test the adapter against recorded or fake responses of the outside API.

### Facade

- **Use when:** callers need one simple entry to a subsystem with many parts, and several callers exist **today**.
- **Do not use when:** there is one caller, or the facade only forwards calls (Middle Man).
- **How to test it:** test through the facade; it is the seam.

### Repository

- **Use when:** domain code needs to load and save entities, and the storage must stay out of the domain (two stores, or a fake for tests).
- **Do not use when:** the code is a thin CRUD layer over the ORM, and the ORM already plays this role.
- **How to test it:** test domain code with an in-memory repository; test the real repository against a test database.

### Observer (publish and subscribe, in process)

- **Use when:** two or more parts react to a change **today**, and the source must not know them.
- **Do not use when:** there is one listener. A direct call is clearer.
- **How to test it:** test that the source notifies with the right data; test each listener on its own.

### State machine

- **Use when:** an entity has a lifecycle with rules about which transitions are allowed (the spec has a state diagram).
- **Do not use when:** the entity has two states and one transition. A flag is enough.
- **How to test it:** test each allowed transition, and test that each forbidden transition fails. The prototype's state demo is a good start.

### Factory

- **Use when:** creating an object needs rules or picks a type from data, and several callers create it **today**.
- **Do not use when:** a constructor or a plain function does the job.
- **How to test it:** test that each input gives the right kind of object.

### Decorator (middleware)

- **Use when:** cross-cutting behavior (logging, retries, auth) wraps calls, and the framework already uses middleware.
- **Do not use when:** only one call needs it.
- **How to test it:** test the wrapper with a fake inner call; test the order of wrappers once.

### Command

- **Use when:** actions must be queued, retried, undone, or logged as data.
- **Do not use when:** actions run once, now. A function call is enough.
- **How to test it:** test that each command does its effect, and test the queue or undo once.
