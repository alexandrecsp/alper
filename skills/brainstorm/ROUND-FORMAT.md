# Round format

Every round that Alper asks the developer uses this layout: the brainstorm rounds, the setup questions, and the spec's bases-and-key round.

## The layout

1. **Heading.** Write the phase and the round number: `# What · Round 2`, `# How · Round 1`. Outside a brainstorm, write the skill's step: `# Setup · Repos`, `# Spec · Bases and key`.
2. **Categories.** Group the questions under a `## 🔷 <category>` heading. The category is a short label for what its questions share: `Scope`, `Users`, `Data`, `Errors`, `Contracts`, `Test seams`. End each category with a `---` line.
3. **Questions.** Number the questions from `Q1` in each round, and count on across categories. Head each one `### ❓ Q<n> - <title>`. Under it, write the question in one or two sentences. One question asks one decision.
4. **Options.** List each option as `- **A** - <option>`, with letters from `A`. When the question has no natural options, write no letters.
5. **Recommendation.** Close each question with `✅ **<letter>** - <the answer, then its reason in one line>`. Without letters, write `✅ <the answer> - <its reason>`. Word the question so that `ok` accepts the recommendation.
6. **Tags.** Put a tag after a question's title when it applies:
   - `(What)` on a question in a "How" round that reopens a "What" decision.
   - `(Prototype)` on a question that came back unsettled, when one option is "build a prototype". That option is never the recommendation, so `ok` never starts a prototype.
   - `(several)` on a question that takes more than one letter. Say so in the question.
   - `(only if Q<n> = <letter>)` on a question that counts only for one answer of an earlier question in the round.
7. **Last line.** End the round with the answer line from the template.

Write each sentence in plain words. An instruction has 20 words or fewer. A description has 25 words or fewer. Use the glossary's word for each thing. Check each sentence before you send the round.

## Template

```
# What · Round 1

## 🔷 <category>

### ❓ Q1 - <question title>

<the question>

- **A** - <option>
- **B** - <option>

✅ **B** - <your recommendation, and its reason in one line>

### ❓ Q2 - <question title>

<the question>

✅ <your recommended answer> - <its reason in one line>

---

## 🔷 <another category>

### ❓ Q3 - <question title> (What)

<the question>

- **A** - <option>
- **B** - <option>
- **C** - <option>

✅ **A** - <your recommendation, and its reason in one line>

---

Reply with letters (`1B 3A`), `ok` to take every recommendation, or your own words.
```

## Reading the answers

- `ok` accepts every recommendation in the round.
- `1B 3A` picks those options. `2ACD` picks several options of a `(several)` question. A question the reply does not name takes its recommendation.
- A question tagged `(only if ...)` gets no answer when its condition fails. Name those questions in one line above the next round: `Took the recommendation for Q2, Q4.`
- Words in the reply answer the question they name. When a reply is not clear, ask the question again in the next round.

Done when every question in the round has an answer, or is in the next round.
