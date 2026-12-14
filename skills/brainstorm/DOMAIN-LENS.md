# Domain lens

The brainstorm runs this lens in every round, in "What" and in "How". It keeps the product's words exact: each domain word the developer uses is checked against the hub's `GLOSSARY.md`, and each term goes into the glossary when it settles, as a concept of the ontology. The CLI writes `GLOSSARY.md` from the concepts.

## Each round

Before you write the round, check each domain word in the developer's latest answers. Each problem you find becomes a question in the round, in a `Words` or an `Edge cases` category.

1. **Check the glossary.** Find the word in `GLOSSARY.md`, and act on what you find:
   - **It is a term.** Use it as it is.
   - **It is in a term's "Words to avoid".** Name the term, and ask whether the developer means it. Example: "The glossary calls this a Customer, and avoids 'client'. Do you mean Customer?"
   - **It is a repo's own word for a term** ("In the repos" column). Ask whether the developer means the product term, or only that repo's word.
   - **Two terms can fit.** List each term with its meaning, and ask which one the developer means.
   - **It is not in the glossary.** When the word names a product concept, propose a term and its meaning as a question.
2. **Make vague words exact.** A word that has two meanings ("account", "order", "user") gets a question. Name each meaning, and recommend one term.
3. **Test the edges with a scenario.** When an answer draws a line between two concepts, write a concrete case on that line, and ask what happens. Example: "A customer cancels one line of an order after it ships. Is that a cancellation or a return?"
4. **Check claims about the code.** A claim about how the code works today is a fact, not a decision. Send it to `explorer` with the round's other facts. Give both the glossary's word and the developer's word, so that `explorer` finds the code by either name. A contradiction becomes a question. Example: "The code cancels whole orders. You said that a customer can cancel one line. Which is right?"

Done, each round, when each domain word in the latest answers is checked, and each conflict, vague word, edge, and contradiction is a question in the round.

## As terms settle

- **Record the term.** When the developer accepts a term, run `alper knowledge propose <context>/<concept id>` with a YAML map on stdin: `name` (the term), `kind` (`entity`, `value`, `event`, or `role`, by the **Concepts** section of `skills/knowledge/CONTEXT.md`), `definition` (its meaning in one sentence), `synonyms` (each repo's own word for it), `avoid` (the words not to use), `distinct` (the terms it is not to be confused with), and `notes` (a question that stays open). The concept id is the term in lowercase, with `-` for spaces. Use a context that `alper knowledge` lists. When none fits, ask the developer to name a new one, and pass `--context-name <name>`. The CLI records the term as a `proposed` concept and writes its glossary row. Check: the command exits 0.
- **A term that the code holds.** When the CLI refuses because the concept exists, use that concept's name. A meaning that differs from its definition is a question for the developer: the code does one thing, and the developer wants another.
- **A repo word on a contract.** When a repo's own word differs from the term, and the word crosses a cross-repo contract, ask in "How": does the provider rename it, or does the consumer translate it (the Anti-Corruption Layer in the `patterns` catalog)?
- **Offer an ADR.** A decision that is hard to reverse, that would surprise a new reader, and that was a real trade-off becomes a question: "Record this as an ADR?" Recommend yes or no. Write each accepted ADR by step 5 of the brainstorm skill.

Done when each term the brainstorm settled is a concept with its row in `GLOSSARY.md`, and each decision that passes the ADR test was offered.
