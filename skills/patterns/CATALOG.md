# Pattern catalog

Language-neutral. Each entry has **Use when**, **Skip when**, and **How to test it**. `none` is the default for every module and every contract. The words come from [MODULES.md](MODULES.md).

## Architecture styles

### Layered

- **Use when:** a service has clear request, business, and data steps, and the team already works this way.
- **Skip when:** layers would only pass calls through (Middle Man), or the module is a small script.
- **How to test it:** test the business layer through its public functions with a fake data layer. Add a few tests through the top layer.

### Hexagonal (ports and adapters)

- **Use when:** the core logic needs two or more driven ports: dependencies of the **owned, remote** or **not owned** category in MODULES.md. Each port has two adapters today: the real one and the in-memory fake that tests use. The fake counts as the second adapter (MODULES.md rule 4).
- **Skip when:** the module needs one driven port or none. One port in a plain module is enough, and the layers would only pass calls through (Middle Man). A dependency that is **in-process** or a **local stand-in** gets no port, so it does not count.
- **How to test it:** test the core through its ports with in-memory adapters. Test each adapter against the real system, or with a contract test, on its own.

### MVC

- **Use when:** a UI or server-rendered app maps user input to model changes and views, and the framework is built around it.
- **Skip when:** the screen is static, or the framework uses another model (for example components with local state).
- **How to test it:** test models and controllers through their interfaces. Test views through the rendered output or the browser.

### Feature folders (vertical slices)

- **Use when:** features change on their own and share little, and the repo already groups by feature.
- **Skip when:** most changes cut across features, or the repo groups by layer.
- **How to test it:** test each slice through its entry point (route, handler, page).

### Event-driven

- **Use when:** two or more consumers react to the same fact **today**, or a producer must not wait for its consumers.
- **Skip when:** there is one consumer and a direct call works. Events hide the flow.
- **How to test it:** test that the producer emits the event with the right shape (a contract test). Test each consumer with a sample event.

## Design patterns

### Creating objects

#### Factory

- **Use when:** creating an object needs rules, or picks a type from data, and several callers create it **today**.
- **Skip when:** a constructor or a plain function does the job.
- **How to test it:** test that each input gives the right kind of object.

#### Builder

- **Use when:** an object has many optional parts, or is put together in steps, and several callers build it **today**.
- **Skip when:** a constructor or one options object reads clearly.
- **How to test it:** test that each build path gives a valid object, and that a missing required part fails.

### Structure

#### Adapter

- **Use when:** an outside API's shape does not match what the code needs, and the code must not depend on it.
- **Skip when:** the outside shape already fits. In a hexagonal repo, an adapter that only fills a port is the architecture, not a pick.
- **How to test it:** test the adapter against recorded or fake responses of the outside API.

#### Facade

- **Use when:** callers need one simple entry to a subsystem with many parts, and several callers exist **today**. A deepened module often takes this shape.
- **Skip when:** there is one caller, or the facade only forwards calls (Middle Man).
- **How to test it:** test through the facade. It is the seam.

#### Decorator (middleware)

- **Use when:** behavior that cuts across calls (logging, retries, auth) wraps them, and the framework already uses middleware.
- **Skip when:** only one call needs it.
- **How to test it:** test the wrapper with a fake inner call. Test the order of the wrappers once.

### Behavior

#### Strategy

- **Use when:** one step has two or more algorithms that the code picks between **today** (for example tax rules for two countries).
- **Skip when:** there is one algorithm, or an `if` with two short branches is clearer. Repeated Switches over the same type are the signal to use it.
- **How to test it:** test each strategy on its own. Test the selection once.

#### Template Method

- **Use when:** two or more variants share a fixed sequence of steps **today**, and differ in a few of the steps.
- **Skip when:** the steps vary on their own. Use Strategy for each step instead.
- **How to test it:** test the sequence once with a fake variant. Test the steps of each variant on their own.

#### Pipeline

- **Use when:** data goes through ordered steps, and two or more flows share steps or order them differently **today**.
- **Skip when:** there is one fixed sequence of calls. Plain function calls in order are clearer.
- **How to test it:** test each step on its own. Test each full pipeline once, with its real steps.

#### State machine

- **Use when:** an entity has a lifecycle with rules about which transitions are allowed (the spec has a state diagram).
- **Skip when:** the entity has two states and one transition. A flag is enough.
- **How to test it:** test each allowed transition, and test that each forbidden transition fails. The mockup's golden checks are a good start.

#### Observer (publish and subscribe, in process)

- **Use when:** two or more parts react to a change **today**, and the source must not know them.
- **Skip when:** there is one listener. A direct call is clearer.
- **How to test it:** test that the source notifies with the right data. Test each listener on its own.

#### Command

- **Use when:** actions must be queued, retried, undone, or logged as data.
- **Skip when:** actions run once, now. A function call is enough. The input data of a use case is not this pattern.
- **How to test it:** test that each command does its effect. Test the queue or the undo once.

### Domain

#### Repository

- **Use when:** domain code needs to load and save entities, and the storage must stay out of the domain (two stores, or a fake for tests).
- **Skip when:** the code is a thin CRUD layer over the ORM, and the ORM already plays this role.
- **How to test it:** test domain code with an in-memory repository. Test the real repository against a test database.

#### Value Object

- **Use when:** a domain idea is defined by its values and has rules that must live in one place (Money, Email, CardToken). It is the fix for Primitive Obsession.
- **Skip when:** the value has no rules. A plain type is enough.
- **How to test it:** test that creation rejects each invalid value. Test that two objects with the same values are equal.

#### Result type

- **Use when:** a caller must handle expected failures (a declined card, a missing record), and the repo already returns failures as values, or the contract names them.
- **Skip when:** the repo uses exceptions for expected failures, and the caller cannot act on them.
- **How to test it:** test that each failure case returns its value, and that the caller handles each one.

## Across repos

Each of these sits on a contract. Give each side of the contract its own row in Pattern picks, in its own repo.

### Transactional Outbox (provider)

- **Use when:** a repo must save its change and also publish an event or call another repo, and neither may happen without the other.
- **Skip when:** a lost or a repeated message does no harm.
- **How to test it:** test that the save writes the outbox row in the same transaction. Test that the relay sends each row once, with a fake bus.

### Idempotent Consumer (consumer)

- **Use when:** a consumer can get the same message twice (at-least-once delivery, retries, an outbox relay). Key it on the ID that the contract names.
- **Skip when:** handling the message twice gives the same result by nature.
- **How to test it:** send the same message twice. Assert one effect.

### Tolerant Reader (consumer)

- **Use when:** a consumer must keep working while the provider adds fields. The consumer reads only the fields it uses.
- **Skip when:** the spec requires the consumer to check a strict schema.
- **How to test it:** give the consumer a message with extra fields, and one without its optional fields. Assert the same behavior.

### Anti-Corruption Layer (consumer)

- **Use when:** the provider names its concepts differently from the consumer's glossary words. Translate in the consumer's adapter, so that the provider's words stop at the edge.
- **Skip when:** both sides use the glossary's words.
- **How to test it:** test the adapter's mapping with recorded provider payloads.

### Consumer-Driven Contract (provider and consumers)

- **Use when:** the provider must know that a change breaks no consumer before it lands, because each repo ships on its own. Each consumer's expectations run in the provider's test suite.
- **Skip when:** the provider and its only consumer change in the same milestone, and the milestone's acceptance check calls both.
- **How to test it:** name the seam in the spec's Testing Decisions. The provider's suite runs each consumer's expectations.
