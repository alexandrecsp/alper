# Logic branch

The logic branch builds a **state demo**: a page where the developer presses buttons and watches a state model change. It finds the cases that look right on paper and feel wrong in use.

All files go in `<spec>/prototypes/<name>/`.

## Rounds

1. In the brief, describe the state model in the glossary's words: the states, the actions, and the rules that you know. Add the edge cases that worry the developer, from the brainstorm. `designer` builds the guided scenarios from them.
2. Start 1 `designer` call, with `kind: state-demo` and output `r<n>.html`. From round 2, set `previous` to the last file and the developer's feedback, word for word.
3. Show the file. Ask the developer to run each scenario tab, then to try free play. Watch for "that must not be possible" and "I thought X would happen". Each one is a rule the model does not hold yet.
4. Turn each such moment into a numbered question: what must the rule be? The next round puts the answer into the model.

The branch ends when the developer says the model is right, or picks **Settle** at a checkpoint. Write the last file to `final` in `verdict.md`.

## Capture

- Write each rule that the demo settled into a user story or the glossary.
- If an entity has a lifecycle, the spec's state diagram for it follows the demo's states and transitions.
- The `<script>` module in the `final` file is pure logic. The ticket that builds this logic points to it, so that `builder` can take the validated model as a starting point and build it with TDD.
