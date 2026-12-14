---
name: diagnose
description: Alper diagnose. Finds the root cause of a hard bug or a performance regression with a loop that goes red on the bug, then fixes it with a regression test. Use when the developer runs /alper:diagnose, asks to diagnose or debug something, or a failure, flake, or slowdown survives a first look.
argument-hint: "[symptom]"
---

# Diagnose

In this skill, `alper <cmd>` means `node "${CLAUDE_PLUGIN_ROOT}/scripts/alper.mjs" <cmd> --hub <hub>`.

Diagnosis is a loop: one **tight** command that goes **red** on this bug and **green** when it is fixed. Each later step uses that loop. Each step is a gate: start the next step only when the **Done when** of this step is true.

The developer runs no shell command. You run every command for them.

## Start

1. Find the hub: run `alper config` once from the current folder, with no `--hub`. When it finds a hub, keep its `hub`, `profiles` (each repo's check commands), and `local` (each repo's path). When it finds none, work in the current repo only, and read its check commands from its `package.json` or its README.
2. The **failing path** is the chain of code from the trigger to the symptom. When it crosses into another repo (an API call, an event, a queue, a shared schema), that repo joins the path. The root cause can be in any repo on the path, and the fix goes where the cause is.

Done when you know the repo where the symptom shows, its path, and its test command.

## Redact

Replace each secret in every command, output, and capture that you show with `<REDACTED>`. Keep credentials in env vars. Quote only the lines of a capture that carry the signal, because captures carry auth headers and cookies. When the redacted output is too thin to diagnose from, say so and ask the developer.

## 1. Build a tight loop

This step is the hard part. Spend the effort here. The ways to build a loop, best first:

1. A **failing test** at a seam that reaches the bug: unit, integration, or e2e.
2. An **HTTP script** (curl or similar) against a running dev server.
3. A **CLI run** on a fixture input, with its output diffed against a known-good snapshot.
4. A **headless browser script** (Playwright, Puppeteer) that asserts on the DOM, the console, or the network.
5. A **replayed capture**: a real request, payload, or event log saved to disk and run through the code path alone. When the path crosses repos, capture at the boundary. This cuts the other repo out of the loop.
6. A **throwaway harness**: a small slice of the system (one service, fake dependencies) that hits the bug path in one call.
7. A **property or fuzz loop**, for "sometimes wrong output": run 1000 random inputs and catch the failure.
8. A **bisect harness**, when the bug came between two known states (commit, dataset, version): script "set up state X, check", and give it to `git bisect run`. Across repos, bisect one repo at a time, and hold the others at a fixed commit.
9. A **differential loop**: the same input through the old and the new version (or two configs), with the outputs diffed.
10. A **human-in-the-loop script**, last: copy [scripts/hitl-loop.template.sh](scripts/hitl-loop.template.sh), edit its steps, and run it. The developer follows its prompts, and their answers come back as `KEY=VALUE` lines.

Then make the loop tighter:

- **Faster:** cache the setup, skip unrelated init, and narrow the scope.
- **Sharper:** assert the exact symptom, not only "did not crash".
- **Same result each run:** pin the time, seed the random generator, isolate the file system, and block the network.

For a bug that does not occur on each run, get a **reproduction rate** that you can debug against: run the trigger 100 times, run in parallel, add stress, narrow the timing windows, or add sleeps. A 50% rate is enough. A 1% rate needs more work.

In this step, read code only to find the seam and the trigger. Theories wait for step 3.

When you cannot build a loop, stop. Report what you tried. Ask the developer for one of these: access to an environment that shows the bug, a redacted capture (HAR file, log dump, core dump, screen recording with times), or permission to add temporary instrumentation in production.

Done when you can name **one command** that you already ran, with its call and output shown, and that is:

- **Red on this bug:** it drives the real bug path and asserts the developer's exact symptom.
- **Stable:** the same result on each run, or a fixed, high reproduction rate for a flaky bug.
- **Fast:** seconds, not minutes.
- **Runnable by an agent:** it runs with no person, or through the human-in-the-loop script.

## 2. Reproduce and minimize

Run the loop and see it go red. Confirm that the red is the developer's failure, not a different failure near it: a wrong bug gets a wrong fix. Confirm that it stays red across runs. Capture the exact symptom (error message, wrong output, timing) for step 5.

Then make the repro smaller. Remove inputs, callers, config, data, and steps, **one at a time**. Run the loop after each removal. A small repro leaves fewer suspects for step 3, and becomes the regression test in step 5.

Done when the loop is red on the developer's symptom across runs, the symptom is captured, and each part that is left is necessary: removing any one part turns the loop green.

## 3. Hypothesize

Read what the hub records about each repo on the path, when a hub exists: `GLOSSARY.md`, the ADRs in `docs/adr/`, and the rules of the knowledge that cover the path, when the hub has knowledge: run `alper knowledge impact` with each file or code unit on the path, and read each rule it returns in its `knowledge/<context>.yaml`. A rule marked `suspect` that matches the symptom becomes a hypothesis.

Write 3 to 5 hypotheses before you test one. One hypothesis alone anchors you on the first idea that looks right. Each hypothesis names the repo where its cause is, and is a **prediction** that a test can prove false: "If X is the cause, then changing Y turns the loop green (or changing Z makes it worse)." Make a hypothesis sharper, or drop it, when you cannot state its prediction.

When the path enters another repo of the hub, start one `explorer` for each such repo, all in one message. Brief: `task: facts`, `repos` (the name and the path from `local`), `profile` (`repos/<name>.yaml`), and these `questions`:

1. Starting at the call site `<repo:path:line>`, which hops does the path take through this repo, up to where it makes or reads the shape that the call site and the capture show? Stop at a call into another repo, and name that call site.
2. Which commits changed those files since the last good state (`git log --oneline <commit>..HEAD -- <files>`, or `--since=<date>`, or the last 20 commits when there is neither)?
3. Where does the code disagree with the shape that the capture shows (at `<absolute path of the redacted capture>`)?

When the other side is one file that you can already name, read it yourself.

Show the ranked list to the developer. They can change the order ("we just deployed a change to #3") or remove some. Test in your own order until they answer.

Done when you read what the hub records about each repo on the path, each explorer answered its 3 questions, and the developer saw 3 to 5 ranked hypotheses, each with its prediction and its repo.

## 4. Instrument

When the path crosses a repo boundary, the first probe is the payload at that boundary. Compare it with the contract in the spec or the ADR that pins it, or with the other side's code. A payload that breaks the contract puts the cause in the producer. A payload that keeps the contract puts the cause in the consumer.

Each probe tests one prediction from step 3, and changes **one variable**. Use a debugger or a REPL first, when the environment has one. Otherwise, add logs at the boundaries that tell the hypotheses apart. **Tag** each debug log with one unique prefix, such as `[DEBUG-a4f2]`, so one grep finds them all at cleanup.

For a performance regression, measure, do not log: take a baseline (a timing harness, `performance.now()`, a profiler, a query plan), then bisect against it.

Done when one hypothesis passed its prediction and the others failed theirs. That one is the **root cause**. When each hypothesis fails, go back to step 3 with what the probes showed. When the path now reaches a new repo, that repo joins the path.

## 5. Fix with a regression test

The fix goes in the repo where the root cause is. When the cause is two repos that disagree across a contract:

- **One side breaks the contract that the spec or an ADR pins:** fix that side.
- **The contract is wrong or not written, or the fix changes a shape that another repo calls:** this is a contract change. It goes expand, migrate, contract across the repos (`${CLAUDE_PLUGIN_ROOT}/skills/spec/CONTRACT-CHANGE.md`). Do not fix it here. Go to step 6. The report names the root cause, the provider, and each consumer, and offers `/alper:brainstorm` to plan the change.

The regression test goes at a **correct seam**: a seam where the test runs the bug as it occurs at the call site, with each caller and step that step 2 proved necessary. For a bug across a contract, the correct seam is the side that broke the contract, tested in that repo's own suite, with the recorded boundary payload as the fixture. A shallower seam (a test with one caller for a bug with many callers, a unit test that skips the chain that triggers the bug) gives false confidence. When no correct seam exists, write that down for the report, and skip the test. Apply the fix, and run the step 1 loop on the original scenario.

With a correct seam, write the test by the `tdd` skill (`${CLAUDE_PLUGIN_ROOT}/skills/tdd/SKILL.md`), with this seam as a confirmed seam:

1. Turn the small repro into a failing test at that seam. See it go red on the captured symptom. When you forced the red by changing code or a fixture, diff against a clean copy to prove the change applied.
2. Apply the fix. See the test go green.
3. Run the step 1 loop on the original, full scenario.

Done when the step 1 loop is green and the regression test is green, or the missing seam is written down, or you went to step 6 with no fix.

## 6. Clean up and report

With no fix, do items 1 and 4 only.

1. Remove each tagged log, and delete the throwaway harnesses. A grep for the prefix in each repo that you instrumented finds nothing.
2. Run the full checks of each repo that the fix changed: `alper checks <repo>`, or the repo's test command with no hub.
3. Commit in each repo that the fix changed, one commit in each. Write the subject and the body by the `commit` skill (`${CLAUDE_PLUGIN_ROOT}/skills/commit/SKILL.md`). Put in the body the hypothesis that was right, so the next person who debugs learns from it. Stage the fix, then:
   - During a spec's build, on its milestone branch: `alper commit --spec <spec> --repo <repo> --subject "<subject>" --body "<bullets>"`.
   - Outside a spec, with a hub: ask the developer for the commit key when the hub's `keyPattern` needs one. Then `alper commit --key <key> --repo <repo> --subject "<subject>" --body "<bullets>"`.
   - With no hub: `git commit` with the same subject and body.

   The CLI runs the secret scan and the checks, and checks the message. When it refuses, fix the cause and run it again.
4. Report to the developer:
   - the root cause, and the repo where it is;
   - the fix, and the commit SHA in each repo;
   - the regression test, or the missing seam;
   - when a `knowledge/` rule was wrong or missed the trap, the rule and what to change. Offer `/alper:knowledge` to review it.

Done when the tag grep finds nothing in each instrumented repo, each changed repo's checks pass and the repo holds its commit, and the developer has the report.
