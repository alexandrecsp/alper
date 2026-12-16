---
name: review
description: Alper milestone review. The spec and standards axes, the finding format, the security checklist, and the smell baseline. Use when you review a milestone diff.
user-invocable: false
---

# Review

Each milestone gets two reviews, **in parallel**, on the milestone diff. Each axis hides the other when one reviewer does both, so each reviewer does only one.

| Axis | Agent | Question | Inputs |
|---|---|---|---|
| `spec` | `spec-reviewer` | Does the milestone do what the spec says, all of it, and nothing else? | Diff, spec, milestone, tickets |
| `standards` | `standards-reviewer` | Does the code follow the repo, the design choices, and good structure? | Diff, repo profile, pattern picks, security checklist, smell baseline |

## The finding format

One finding is one problem, with evidence. Write it so that the judge can check it without asking.

```json
{"axis": "spec", "text": "wrong: Saved card list shows expired cards as selectable (spec: story 3; evidence: web:src/checkout/CardPicker.tsx:42)"}
```

- `spec` kinds: `missing`, `extra`, `wrong`. Each cites a story, decision, or ticket criterion. On a milestone with `check: review`, a clause of its Acceptance check is also a reference: no live check proves it, so the review does.
- `standards` rules: the profile, a pattern pick, an ADR, a repo standard, a security item (`security: <item>`), or a smell name. Each cites `repo:path:line`.
- No style nits that a linter could catch. The check gate already ran the linter.

## The security checklist

A **trust boundary** is each place where the diff takes data from outside the process: a request, a form, a file, a queue message, an env var, a third-party response. Check each trust boundary in the diff against this list. A diff with no trust boundary skips the list, except the Secrets and Sensitive data items.

A security finding names the source and the sink: `security: injection: request param "sort" reaches the SQL string with no allow list (evidence: api:src/cards/repo.ts:31)`. When you cannot name the path from the outside source to the sink, leave the finding out.

| Item | Sign |
|---|---|
| Validation | Outside data reaches the domain with no check of type, size, range, or format at the boundary. The fix is a check at the boundary that rejects bad data, not code that strips characters from it. |
| Injection | Outside data goes into SQL, a shell command, a file path, a regex, a template, or an HTML string by concatenation, not through a parameter or the framework's safe API. |
| Output encoding | Outside data reaches HTML, a URL, or a header with no escape. A raw-HTML API (`dangerouslySetInnerHTML`, `v-html`, `innerHTML`) gets outside data. |
| Access control | A new route or action reads or changes a record, and does not check that the caller may do it. Compare with how the repo checks access on its other routes. |
| Secrets | A key, token, or password in code, a test, a log line, or an error message. `alper commit` stops the common token shapes. This item covers the rest, for example a secret passed to a log call. |
| Sensitive data | A token, a password, a card number, or personal data in a log, an error response, a URL, or the client bundle. |
| Unsafe defaults | Debug mode, a wide CORS rule, TLS checks off, or a cookie with no `HttpOnly`, `Secure`, or `SameSite`, in code that is not test code. |

This list catches what one milestone adds. It does not replace a security review of the full product.

## The smell baseline

From Fowler, _Refactoring_, chapter 3. A documented repo standard always overrides it. Each smell is a **judgement call, never a hard violation**: write "possible <smell>".

| Smell | Sign | Fix |
|---|---|---|
| Mysterious Name | A name that does not say what the thing does or holds. | Rename it to what it does or holds. When no honest name fits, the design is unclear. |
| Duplicated Code | The same logic in two places in this diff, or copied from existing code. | Move the logic into one function, and call it from both places. |
| Feature Envy | A function that uses another module's data more than its own. | Move the function into the module whose data it uses. |
| Data Clumps | The same group of values passed together in many places, with no type of their own. | Give the group its own type, and pass that type. |
| Primitive Obsession | A domain idea (money, an ID, a token) carried as a raw string or number. | Give the idea a small type of its own (a Value Object). |
| Repeated Switches | The same `switch` or `if` chain on the same type in more than one place. | Replace the chains with one map, or one polymorphic call, that each place uses. |
| Shotgun Surgery | One change in behavior needs small edits in many modules. | Gather the parts that change together into one module. |
| Divergent Change | One module changes for many unrelated reasons. | Split the module, so that each part changes for one reason. |
| Speculative Generality | Hooks, parameters, or abstractions for a variation that does not exist today. | Delete it. Inline it back until a real variation exists. |
| Message Chains | `a.b().c().d()`: the caller knows too much of the structure. | Hide the walk behind one function on the first object. |
| Middle Man | A module or class that only forwards calls. | Delete it, and call the real target. |
| Refused Bequest | A subtype that ignores or overrides most of what it inherits. | Replace the inheritance with composition. |
