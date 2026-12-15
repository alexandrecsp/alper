# Design it twice

The first design of an interface is rarely the best one (Ousterhout, _A Philosophy of Software Design_). Several `architect` agents each design the interface under a different constraint. You compare their designs, and the designs become the options of one round question.

Use it in brainstorm's "How" phase, before you ask a question about a module's interface or a cross-repo contract whose shape the developer has not named. The words come from [MODULES.md](../patterns/MODULES.md).

## Steps

1. **Frame the problem.** Write one short paragraph for the developer:
   - what the interface must do, by the user stories it serves;
   - the constraints that every design must meet;
   - each dependency, with its category from MODULES.md;
   - a rough sketch of one call, to make the constraints concrete. It is an illustration, not a proposal.

   For a contract, first send `explorer` (`task: facts`) one question for each consumer repo: "List each place this repo calls <the interface>, with `repo:path:line`, what it sends, and which fields, order, and errors of the reply it depends on." What each consumer depends on is a constraint. Done when the developer has the paragraph, with each consumer's dependencies in it.

2. **Start the architects.** Start one `architect` with `task: design` for each constraint below that applies, all in one message (model from `alper model architect`). Each brief holds the same fields: `task: design`, `cli`, `hub`, `spec`, `framing` (the paragraph from step 1), `brainstorm`, `profiles`, `repos`, `seamFiles` (the paths of the code around the seam), its own `constraint`, and `others` (the other constraints, so that it stays clear of them).
   - **A. Small:** one to three entry points, each one doing as much as it can.
   - **B. Flexible:** serve many use cases, and leave room to extend.
   - **C. Common caller:** make the most common call trivial.
   - **D. Ports**, when a dependency is owned and remote, or not owned: put each remote dependency behind a port that the module declares, with an in-memory adapter for tests.
   - **E. Additive**, when the interface is a contract: each current consumer keeps working unchanged. The design only adds to the contract.

   Done when each architect returns every field of its design block, and no two designs have the same shape. When two designs match, start one of the architects again with a sharper constraint.

3. **Compare and recommend.** Show each design in a few lines. Then compare them in one table: one column for each design, one row for each criterion, and in each cell `best`, `ok`, or `worst` with a reason of a few words. Use no number scores. The criteria:
   - **depth:** how much behavior a caller gets for each thing it learns;
   - **locality:** where a future change lands;
   - **seam placement:** where the seam sits, and what goes behind it;
   - **contract cost**, for a contract: which consumers change, and how.

   Recommend one design, or a mix of parts from several. Give the question a `flip` (ROUND-FORMAT.md): the runner-up design, and the fact that would make it win. Done when the question is in the next round, with one option for each design, your recommendation, and its flip.

4. **Record it.** When the developer answers, write the chosen interface in `brainstorm.md` under How decisions. For a contract, write its shape under Contracts too. Done when the record holds the chosen interface.
