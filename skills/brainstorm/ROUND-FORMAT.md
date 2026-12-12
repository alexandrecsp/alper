# Round format

Every round that Alper asks the developer uses this layout: the brainstorm rounds, the setup questions, and the spec's bases-and-key round.

## The CLI numbers the questions

Never write a question number yourself. `alper ask` numbers the questions and renders the round in this layout.

1. Send the questions as JSON on stdin, with no numbers:

   ```json
   { "categories": [ { "name": "Scope", "questions": [
     { "key": "cards", "title": "Which cards", "text": "Which cards does the page show?",
       "options": ["Visa only", "Visa and Master"], "recommend": "B", "reason": "Visa and Master - most customers use them." },
     { "title": "Retry delay", "text": "How long before the retry?", "options": ["1 s", "10 s"],
       "recommend": "A", "reason": "1 s - the customer waits on the page.", "onlyIf": { "q": "cards", "answer": "B" } }
   ] } ] }
   ```

   - `options` is optional. Without it, `recommend` is the answer in words.
   - `tags` takes `What`, `Prototype`, and `multi`.
   - `onlyIf` names an earlier question of the round by its `key`. The CLI writes `(only if Q<n> = <letter>)`.
   - `prereq` is optional. It names a question of an earlier round, such as `What · Round 1 · Q2`.
   - `flip` is optional, for a question with options: `{ "option": "A", "text": "<one sentence>" }`. Give it on each "How" question where a real trade-off decided the recommendation. The `text` is one sentence in the language of the round that reads well after `🔀 **A** - `. It names a fact that can change later and would make A win, such as a load, a count, or a consumer. It is not an advantage of A, and not "the developer prefers it". Example: "Better if Amex passes 10% of payments." In Portuguese: "Melhor se o Amex passar de 10% dos pagamentos."
   - `assume` is optional, only in a "How" round of a brainstorm: `true` when a wrong answer is cheap to undo later. See **Assumed questions**.
   - `held` is optional, next to `categories`: the open questions that wait for answers of this round, as `[{ "title": "<question>", "waitsOn": ["<key>", ...] }]`. Give a `key` to each question that a held question waits on.
   - The CLI orders and cuts the round. The **keystone**, the question that the most held questions wait on, goes first with the tag `(keystone)`. A round holds at most `roundCap` questions (`alper.yaml`, default 7). The CLI returns the rest in `deferred`, as you sent them: put them in the next round.
2. Pick where the round goes:
   - A brainstorm round: `alper ask --spec <id>`. It records the round in `brainstorm.md` and makes the heading from the phase.
   - Another round about one spec, as in the spec skill: `alper ask --spec <id> --title "Spec · <step>"`.
   - Any other round: `alper ask --title "<Skill> · <step>"`. It records the round in the hub's `.local/rounds.md`. Before the hub folder exists, it records nothing, and you read the reply yourself.
3. Show the `text` that it returns exactly as it is. Change no word and no number.
4. Record the reply with `alper answer <token>...`, with the same `--spec <id>` as the `ask`. Give one token for each question that the reply names:
   - `ok` takes every recommendation.
   - `2B`, or `2ACD` for a `(multi)` question.
   - `"2=<the developer's words>"` for an answer in words.
   - `2?` when the reply to Q2 is not clear. The CLI marks it `ask again`. Put it in the next round.

When `ask` or `answer` refuses the input, fix what its `errors` names and run it again. It wrote nothing.

A round in `brainstorm.md` with an open question blocks the next `ask`. In `.local/rounds.md`, the next `ask` marks those questions `dropped` and names them in `dropped`.

## Assumed questions

The developer reads each question in full only when it needs them. Most technical "How" picks take the recommendation, so a round shows them as one line each.

1. **Your judgment.** Give `assume: true` when a wrong answer is cheap to undo: a later ticket can change it with no data migration, no change to a contract that another repo uses, and no lost work. Give it only when you are sure of the recommendation.
2. **The CLI's rules.** `alper ask` refuses `assume` in a "What" round, in a round with `--title`, and on a question that the developer must always read:
   - a question with no options (a fact, or an answer in words);
   - a question with the tag `What`, `multi`, or `Prototype`;
   - an only-if question, or a question that an only-if names;
   - a question that a `held` question waits on.
3. **The round.** The assumed questions come after the asked questions, with the next numbers, under `## ⏩ Assumed`, one line each. They do not count toward `roundCap`. `alper ask` marks them `assumed: true` in `questions`, and the record tags them `(assumed)`.
4. **The reply.** An assumed question that the reply does not name takes its recommendation, and the `note` names it. `8B` picks another option. `8?` asks it again: put it in full in the next round, with no `assume`.

## The layout

1. **Heading.** Write the phase and the round number: `# What · Round 2`, `# How · Round 1`. Outside a brainstorm, write the skill's step: `# Setup · Repos`, `# Spec · Bases and key`.
2. **Categories.** Group the questions under a `## 🔷 <category>` heading. The category is a short label for what its questions share: `Scope`, `Users`, `Data`, `Errors`, `Contracts`, `Test seams`. End each category with a `---` line.
3. **Questions.** The questions have numbers from `Q1` in each round, across categories (`alper ask` gives them). Head each one `### ❓ Q<n> - <title>`. Under it, write the question in one or two sentences. One question asks one decision.
4. **Options.** List each option as `- **A** - <option>`, with letters from `A`. When the question has no natural options, write no letters.
5. **Recommendation.** Close each question with `✅ **<letter>** - <the answer, then its reason in one line>`. Without letters, write `✅ <the answer> - <its reason>`. Word the question so that `ok` accepts the recommendation. A question with a `flip` gets one more line: `🔀 **<letter>** - <the flip text>`.
6. **Tags.** Put a tag after a question's title when it applies:
   - `(What)` on a question in a "How" round that reopens a "What" decision.
   - `(Prototype)` on a question that came back unsettled, when one option is "build a prototype". That option is never the recommendation, so `ok` never starts a prototype.
   - `(multi)` on a question that takes more than one letter. Say so in the question.
   - `(keystone)`: the CLI adds it. Never send it as a tag.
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
- `1B 3A` picks those options. `2ACD` picks more than one option of a `(multi)` question. A question the reply does not name takes its recommendation.
- A question tagged `(only if ...)` gets no answer when its condition fails.
- Show one line above the next round that names the questions that took the recommendation and the questions that got no answer. `alper answer` returns this line as `note`.
- Words in the reply answer the question they name. When a reply is not clear, ask the question again in the next round.

Done when every question in the round has an answer, or is in the next round.
