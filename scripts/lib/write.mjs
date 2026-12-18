// Structured writes of hub documents from an agent's input. The agent sends its prose as
// markdown on stdin; this module checks the shape (the sections, the criteria, the fields)
// and writes the file in a fixed layout. The parts that carry state (the Test plan table,
// the criteria marks, the Last run of a check) are the CLI's, never the agent's.

import fs from "node:fs";
import path from "node:path";
import { readDoc, writeDoc, sections, setSection } from "./frontmatter.mjs";
import { renderMarkdown } from "./markdown.mjs";
import { readProfiles } from "./hub.mjs";
import { stamp } from "./state.mjs";
import { PLAN_NOTE } from "./ops.mjs";
import { slotErrors } from "./diagrams.mjs";
import { checkMermaid, markdownItems } from "./mermaid-check.mjs";
import { syntaxCheck } from "./acceptance.mjs";

export class WriteError extends Error {}

const CRIT_RE = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/;
const EMPTY_PLAN = `${PLAN_NOTE}\n\n| Criterion | Clause | Seam | Test | Assertion |\n|---|---|---|---|---|`;

// The "## " sections of an input, by lowercased title. Refuses a title that is not in `allowed`,
// and a section listed twice.
function inputSections(md, allowed, what) {
  const out = {};
  for (const s of sections(String(md || "").replace(/\r\n?/g, "\n"))) {
    if (!s.title) { if (s.text) throw new WriteError(`${what}: text before the first "## " section; put it in a section`); continue; }
    const key = s.title.toLowerCase();
    if (!allowed.includes(key)) throw new WriteError(`${what}: unknown section "## ${s.title}"; the sections are: ${allowed.map(a => `"## ${TITLES[a]}"`).join(", ")}`);
    if (key in out) throw new WriteError(`${what}: "## ${s.title}" appears twice`);
    out[key] = s.text;
  }
  return out;
}
const required = (secs, keys, what) => {
  const missing = keys.filter(k => !secs[k]);
  if (missing.length) throw new WriteError(`${what}: missing or empty: ${missing.map(k => `"## ${TITLES[k]}"`).join(", ")}`);
};
const TITLES = { "what to build": "What to build", "tracer bullet": "Tracer bullet", "shape": "Shape", "test seam": "Test seam", "acceptance criteria": "Acceptance criteria", "context": "Context", "goal": "Goal", "acceptance check": "Acceptance check", "what it proves": "What it proves", "how to run": "How to run" };

// The dashboard renders each of these documents: refuse markdown that its renderer cannot read.
function renderable(md, what) {
  try { renderMarkdown(md); } catch (e) { throw new WriteError(`${what}: the dashboard cannot render this markdown (${e.message})`); }
}

// Each mermaid block of the input must parse: the dashboard renders it.
function mermaidOk(md, what) {
  const errors = checkMermaid(markdownItems(md, what));
  if (errors.length) throw new WriteError(errors.join("; "));
}

// A ticket body from the architect's input: What to build, Tracer bullet, Test seam,
// Acceptance criteria, and an optional Context. The CLI adds the empty Test plan.
// The tracer bullet marks the node its tests go through as "seam", unless the ticket has
// no tests (a test-setup ticket, or a no-tests repo).
export function ticketBody(md, { needsSeam = true } = {}) {
  const what = "ticket body";
  const s = inputSections(md, ["what to build", "tracer bullet", "test seam", "acceptance criteria", "context"], what);
  required(s, ["what to build", "tracer bullet", "test seam", "acceptance criteria"], what);
  const bullet = slotErrors(s["tracer bullet"], { what: `${what}: "## Tracer bullet"`, marks: needsSeam ? ["seam"] : [] });
  if (bullet.length) throw new WriteError(bullet.join("; "));
  mermaidOk(md, what);
  const lines = s["acceptance criteria"].split("\n").filter(l => l.trim());
  const crit = lines.map(l => l.match(CRIT_RE)).filter(m => m && m[2].trim());
  if (!crit.length) throw new WriteError(`${what}: "## Acceptance criteria" needs at least one "- [ ] <observable behavior>" line`);
  if (crit.some(m => m[1] !== " ")) throw new WriteError(`${what}: write each criterion as "- [ ]"; only alper commit marks a criterion [x]`);
  const stray = lines.filter(l => !CRIT_RE.test(l) && !/^\s+\S/.test(l));
  if (stray.length) throw new WriteError(`${what}: "## Acceptance criteria" holds only "- [ ]" lines; move this text to another section: ${stray[0].trim().slice(0, 80)}`);
  const body = [
    "## What to build", "", s["what to build"], "",
    "## Tracer bullet", "", s["tracer bullet"], "",
    "## Test seam", "", s["test seam"], "",
    "## Acceptance criteria", "", s["acceptance criteria"], "",
    "## Test plan", "", EMPTY_PLAN, "",
    "## Context", "", s.context || "<!-- Pointers, not copies: spec sections, ADRs, the golden checks in fixtures/checks.md that this ticket's behavior must give, the provider ticket for a contract. -->", "",
  ].join("\n");
  renderable(body, what);
  return body;
}

// A milestone body from the architect's input: Goal, Shape, and Acceptance check. The CLI adds the ticket graph block.
export function milestoneBody(md) {
  const what = "milestone body";
  const s = inputSections(md, ["goal", "shape", "acceptance check"], what);
  required(s, ["goal", "shape", "acceptance check"], what);
  const shape = slotErrors(s.shape, { what: `${what}: "## Shape"` });
  if (shape.length) throw new WriteError(shape.join("; "));
  mermaidOk(md, what);
  const body = ["", "## Goal", "", s.goal, "", "## Shape", "", s.shape, "", "## Acceptance check", "", s["acceptance check"], "", "## Ticket graph", "", "<!-- alper:graph -->", "<!-- /alper:graph -->", ""].join("\n");
  renderable(body, what);
  return body;
}

export const CHECK_KINDS = ["e2e", "script", "unverified"];

// The tester's check.md: the fields, and the prose (What it proves, How to run) from stdin.
// A check that exists keeps its Last run.
export function writeCheck(hub, dir, fields, md) {
  const what = "check.md";
  const kind = fields.kind;
  if (!CHECK_KINDS.includes(kind)) throw new WriteError(`${what}: kind must be one of ${CHECK_KINDS.join(", ")}`);
  const val = k => (fields[k] === undefined || fields[k] === null || fields[k] === "" ? null : String(fields[k]));
  const data = { kind, repo: val("repo"), command: val("command"), reason: val("reason") };
  const unknown = Object.keys(fields).filter(k => !(k in data));
  if (unknown.length) throw new WriteError(`${what}: unknown field ${unknown.join(", ")}; the fields are kind, repo, command, reason`);
  if (kind === "e2e" && (!data.repo || !data.command)) throw new WriteError(`${what}: kind e2e needs repo and command`);
  if (kind === "e2e" && !readProfiles(hub)[data.repo]) throw new WriteError(`${what}: repo "${data.repo}" has no profile in repos/`);
  if (kind === "script" && !data.command) throw new WriteError(`${what}: kind script needs command`);
  if (kind === "unverified" && !data.reason) throw new WriteError(`${what}: kind unverified needs reason`);
  const s = inputSections(md, ["what it proves", "how to run"], what);
  required(s, kind === "unverified" ? ["what it proves"] : ["what it proves", "how to run"], what);
  const syntax = syntaxCheck(dir);
  if (syntax.errors.length) throw new WriteError(`${what}: a script of the check does not parse; fix it and run the command again: ${syntax.errors.join("; ")}`);
  const file = path.join(dir, "check.md");
  // A check that exists keeps its Dry run and its Last run. Its dry run stays valid only while
  // the command and the scripts are the same (the fingerprint in `dry`).
  const old = fs.existsSync(file) ? readDoc(file) : null;
  const kept = title => old ? (sections(old.body).find(x => x.title.toLowerCase() === title) || {}).text : "";
  const dry = kept("dry run"), last = kept("last run");
  const body = ["", "## What it proves", "", s["what it proves"], "", "## How to run", "", s["how to run"] || "No automatic check.", "",
    ...(dry ? ["## Dry run", "", dry, ""] : []), "## Last run", "", last || "Not run yet.", ""].join("\n");
  renderable(body, what);
  fs.mkdirSync(dir, { recursive: true });
  writeDoc(file, { ...data, ...(old && old.data.dry ? { dry: old.data.dry } : {}) }, body);
  return { file, ...data, ...(syntax.warnings.length ? { warnings: syntax.warnings } : {}) };
}

export const RESULTS = ["pass", "fail", "unverified"];

// The tester's result of one run, under Last run. The evidence goes in a code block, as is.
export function writeResult(dir, result, evidence) {
  const file = path.join(dir, "check.md");
  if (!fs.existsSync(file)) throw new WriteError(`no check.md in ${dir}; write it first with alper acceptance write`);
  if (!RESULTS.includes(result)) throw new WriteError(`result must be one of ${RESULTS.join(", ")}`);
  const ev = String(evidence || "").replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  if (result === "fail" && !ev) throw new WriteError("a fail needs its evidence on stdin: the command, the expected and actual result, and the last lines of output");
  const ticks = Math.max(3, ...[...ev.matchAll(/`+/g)].map(m => m[0].length + 1));
  const fence = "`".repeat(ticks);
  const at = stamp(Date.now());
  const text = [`- Date: ${at}`, `- Result: ${result}`, ...(ev ? ["", fence + "text", ev, fence] : [])].join("\n");
  const { data, body } = readDoc(file);
  writeDoc(file, data, setSection(body, "Last run", text));
  return { file, at, result };
}
