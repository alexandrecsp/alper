// Question rounds (skills/brainstorm/ROUND-FORMAT.md). The model sends the questions with no
// numbers; the CLI numbers them, renders the round, and records it in brainstorm.md. The
// developer's letter codes ("1B 3A", "ok") are read here too, so a number always names the
// question that the developer saw.

import fs from "node:fs";
import path from "node:path";
import { readDoc, writeDoc } from "./frontmatter.mjs";
import { parseRoundLine, isOpen } from "./brainstorm.mjs";

export class RoundError extends Error {}

const TAGS = ["What", "Prototype", "several"];
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const PENDING = "pending";
const AGAIN = "ask again";
export const REPLY_LINE = "Reply with letters (`1B 3A`), `ok` to take every recommendation, or your own words.";

const SEP = /\s·\s/;
function oneLine(v, what, { noSemicolon = false } = {}) {
  if (typeof v !== "string" || !v.trim()) throw new RoundError(`${what}: missing or empty`);
  const s = v.trim();
  if (/[\r\n]/.test(s)) throw new RoundError(`${what}: write it on one line`);
  if (SEP.test(s)) throw new RoundError(`${what}: remove " · ", the record uses it as a separator`);
  if (noSemicolon && s.includes(";")) throw new RoundError(`${what}: remove ";", the record uses it between options`);
  return s;
}

// A round heading may hold " · " ("Setup · Repos"): only a question line uses it as a separator.
export function headingOf(title) {
  const s = typeof title === "string" ? title.trim() : "";
  if (!s) throw new RoundError("--title: missing or empty");
  if (/[\r\n]/.test(s)) throw new RoundError("--title: write it on one line");
  return s;
}

// Check the questions of a round and number them. input:
// { categories: [{ name, questions: [{ key?, title, text, options?, recommend, reason, tags?, onlyIf?: { q: <key>, answer: <letter> }, prereq?, flip?: { option: <letter>, when } }] }] }
// Returns the questions in order, numbered from 1 across the categories.
export function planRound(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.categories) || !input.categories.length)
    throw new RoundError("input: needs \"categories\", a list with one category or more");
  const qs = [], keys = new Map(), names = new Set();
  input.categories.forEach((c, ci) => {
    const cat = oneLine(c?.name, `categories[${ci}].name`);
    if (/[[\]]/.test(cat)) throw new RoundError(`category "${cat}": remove "[" and "]"`);
    if (names.has(cat.toLowerCase())) throw new RoundError(`category "${cat}" appears twice; put its questions in one category`);
    names.add(cat.toLowerCase());
    if (!Array.isArray(c.questions) || !c.questions.length) throw new RoundError(`category "${cat}": needs "questions", a list with one question or more`);
    c.questions.forEach((q, qi) => {
      const at = `category "${cat}", question ${qi + 1}`;
      if (!q || typeof q !== "object") throw new RoundError(`${at}: not an object`);
      const n = qs.length + 1;
      const title = oneLine(q.title, `${at}: title`);
      const text = typeof q.text === "string" ? q.text.trim() : "";
      if (!text) throw new RoundError(`${at}: text: missing or empty`);
      const options = q.options ?? [];
      if (!Array.isArray(options)) throw new RoundError(`${at}: options: a list of strings`);
      if (options.length === 1) throw new RoundError(`${at}: options: give two options or more, or none`);
      if (options.length > LETTERS.length) throw new RoundError(`${at}: options: ${LETTERS.length} at most`);
      const opts = options.map((o, i) => oneLine(o, `${at}: option ${LETTERS[i]}`, { noSemicolon: true }));
      const tags = q.tags ?? [];
      if (!Array.isArray(tags)) throw new RoundError(`${at}: tags: a list`);
      for (const t of tags) if (!TAGS.includes(t)) throw new RoundError(`${at}: unknown tag "${t}"; the tags are ${TAGS.join(", ")} (only-if goes in "onlyIf")`);
      if (new Set(tags).size !== tags.length) throw new RoundError(`${at}: a tag appears twice`);
      if (!opts.length && (tags.includes("several") || tags.includes("Prototype"))) throw new RoundError(`${at}: the tags several and Prototype need options`);
      let recommend;
      if (opts.length) {
        recommend = typeof q.recommend === "string" ? q.recommend.trim().toUpperCase() : "";
        if (!/^[A-Z]+$/.test(recommend)) throw new RoundError(`${at}: recommend: give the letter of an option`);
        for (const l of recommend) if (LETTERS.indexOf(l) >= opts.length) throw new RoundError(`${at}: recommend: no option ${l}`);
        if (new Set(recommend).size !== recommend.length) throw new RoundError(`${at}: recommend: a letter appears twice`);
        if (recommend.length > 1 && !tags.includes("several")) throw new RoundError(`${at}: recommend: one letter, or add the tag several`);
      } else recommend = oneLine(q.recommend, `${at}: recommend`);
      const reason = oneLine(q.reason, `${at}: reason`);
      let key = null;
      if (q.key != null) {
        key = oneLine(String(q.key), `${at}: key`);
        if (keys.has(key)) throw new RoundError(`${at}: key "${key}" appears twice`);
      }
      let onlyIf = null;
      if (q.onlyIf != null) {
        const ref = keys.get(String(q.onlyIf.q ?? ""));
        if (!ref) throw new RoundError(`${at}: onlyIf.q: give the key of an earlier question in this round`);
        const l = String(q.onlyIf.answer ?? "").trim().toUpperCase();
        if (!/^[A-Z]$/.test(l) || LETTERS.indexOf(l) >= ref.options.length) throw new RoundError(`${at}: onlyIf.answer: give one letter of an option of Q${ref.n}`);
        onlyIf = { n: ref.n, letter: l };
      }
      const prereq = q.prereq == null ? "none" : oneLine(String(q.prereq), `${at}: prereq`);
      // flip: the condition under which another option would win over the recommendation.
      let flip = null;
      if (q.flip != null) {
        if (!opts.length) throw new RoundError(`${at}: flip: needs options; a flip names the option that would win`);
        const l = String(q.flip.option ?? "").trim().toUpperCase();
        if (!/^[A-Z]$/.test(l) || LETTERS.indexOf(l) >= opts.length) throw new RoundError(`${at}: flip.option: give one letter of an option`);
        if (recommend.includes(l)) throw new RoundError(`${at}: flip.option: give an option that is not the recommendation`);
        flip = { option: l, when: oneLine(q.flip.when, `${at}: flip.when`) };
      }
      const item = { n, key, category: cat, title, text, options: opts, tags: TAGS.filter(t => tags.includes(t)), recommend, reason, onlyIf, prereq, flip };
      if (key) keys.set(key, item);
      qs.push(item);
    });
  });
  return qs;
}

const titleTags = q => [q.title, ...q.tags.map(t => `(${t})`), ...(q.onlyIf ? [`(only if Q${q.onlyIf.n} = ${q.onlyIf.letter})`] : [])].join(" ");

// The round as the developer reads it, in the layout of ROUND-FORMAT.md.
export function renderRound(heading, qs) {
  const out = [`# ${heading}`, ""];
  let cat = null;
  for (const q of qs) {
    if (q.category !== cat) {
      if (cat !== null) out.push("---", "");
      cat = q.category;
      out.push(`## 🔷 ${cat}`, "");
    }
    out.push(`### ❓ Q${q.n} - ${titleTags(q)}`, "", q.text, "");
    if (q.options.length) {
      q.options.forEach((o, i) => out.push(`- **${LETTERS[i]}** - ${o}`));
      out.push("", `✅ **${q.recommend}** - ${q.reason}`, "");
      if (q.flip) out.push(`↺ **${q.flip.option}** wins when ${q.flip.when}`, "");
    } else out.push(`✅ ${q.recommend} - ${q.reason}`, "");
  }
  out.push("---", "", REPLY_LINE);
  return out.join("\n") + "\n";
}

// One question line of the record (templates/brainstorm.md), read back by parseRoundLine.
const recordLine = q => [
  `- Q${q.n} [${q.category}] ${titleTags(q)}`,
  ...(q.options.length ? [`Options: ${q.options.map((o, i) => `${LETTERS[i]} ${o}`).join("; ")}`] : []),
  `Recommended: ${q.recommend}`,
  ...(q.flip ? [`Flip: ${q.flip.option} when ${q.flip.when}`] : []),
  `Answer: ${PENDING}`,
  `Prereq: ${q.prereq}`,
].join(" · ");

// The "## Rounds" section of brainstorm.md: its line range, and each "### " round in it with
// its question lines. HTML comments (the template hint) are skipped.
function readRounds(lines) {
  const start = lines.findIndex(l => /^## +Rounds\s*$/i.test(l));
  if (start < 0) throw new RoundError("brainstorm.md has no \"## Rounds\" section");
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) if (/^## +\S/.test(lines[i])) { end = i; break; }
  const rounds = [];
  let comment = false;
  for (let i = start + 1; i < end; i++) {
    const l = lines[i];
    if (comment) { if (l.includes("-->")) comment = false; continue; }
    if (l.includes("<!--")) { if (!l.includes("-->")) comment = true; continue; }
    const h = l.match(/^###\s+(.*?)\s*$/);
    if (h) { rounds.push({ heading: h[1], line: i, qs: [] }); continue; }
    const li = l.match(/^[-*+]\s+(.*)$/);
    const q = li && rounds.length ? parseRoundLine(li[1]) : null;
    if (q) rounds.at(-1).qs.push({ line: i, q });
  }
  return { start, end, rounds };
}

const openOf = round => round.qs.filter(x => isOpen(x.q.answer)).map(x => `Q${x.q.n}`);

// The record of the rounds asked outside a brainstorm (setup, spec, discover, hub-sanitization).
export const LOG_KEEP = 20;
const LOG_HEAD = `# Rounds\n\nThe question rounds that Alper asked outside a brainstorm, the last ${LOG_KEEP}. \`alper ask\` writes each round and \`alper answer\` writes each answer.\n\n## Rounds\n`;

// Check, number, and record a round, and render it.
// In brainstorm.md (log false): the heading is "<Phase> · Round <n>" from the phase field, unless
// title gives one, and a round with open questions blocks the next one.
// In the log (log true): title is the heading, the open questions of the last round become
// "dropped", and the log keeps the last LOG_KEEP rounds.
export function askRound(file, input, { title = null, log = false } = {}) {
  if (log && !title) throw new RoundError("a round outside a brainstorm needs --title");
  if (!log && !fs.existsSync(file)) throw new RoundError(`no brainstorm.md at ${file}`);
  const qs = planRound(input);
  const { data, body } = log && !fs.existsSync(file) ? { data: null, body: LOG_HEAD } : readDoc(file);
  const lines = body.split("\n");
  const { end, rounds } = readRounds(lines);
  const last = rounds.at(-1);
  const dropped = [];
  if (last && openOf(last).length) {
    if (!log) throw new RoundError(`"${last.heading}" has questions with no answer: ${openOf(last).join(", ")}; run alper answer first`);
    for (const x of last.qs) if (isOpen(x.q.answer)) { lines[x.line] = setAnswer(lines[x.line], "dropped"); dropped.push(`Q${x.q.n}`); }
  }
  let heading = title;
  if (!heading) {
    const phase = { what: "What", how: "How" }[String(data.phase || "").toLowerCase()];
    if (!phase) throw new RoundError(`brainstorm.md has phase "${data.phase}"; give --title for a round outside What and How`);
    const done = rounds.filter(r => new RegExp(`^${phase}\\s+·\\s+Round\\s+\\d+$`).test(r.heading)).length;
    heading = `${phase} · Round ${done + 1}`;
  } else heading = headingOf(heading);
  let at = end;
  while (at > 0 && !lines[at - 1].trim()) at--;
  lines.splice(at, end - at, "", `### ${heading}`, "", ...qs.map(recordLine), "");
  if (log) {
    const all = readRounds(lines).rounds;
    if (all.length > LOG_KEEP) lines.splice(all[0].line, all[all.length - LOG_KEEP].line - all[0].line);
  }
  const text = lines.join("\n");
  if (!log) writeDoc(file, data, text);
  else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
  return { heading, questions: qs.map(q => ({ n: q.n, key: q.key, title: q.title })), text: renderRound(heading, qs), ...(log ? { dropped } : {}) };
}

const setAnswer = (line, answer) => /\s·\sAnswer:/.test(line)
  ? line.replace(/(\s·\sAnswer:)\s*.*?(?=\s·\s|$)/, `$1 ${answer}`)
  : `${line} · Answer: ${answer}`;

// Read the reply tokens: "ok", "2B", "2ACD", "2=<words>", "2?" (ask it again).
function parseTokens(tokens) {
  const named = new Map();
  for (const raw of tokens) {
    const t = String(raw).trim();
    if (!t || /^ok\.?$/i.test(t)) continue;
    let m, n, a;
    if ((m = t.match(/^Q?(\d+)\s*=\s*([^]*)$/i))) { n = +m[1]; a = { kind: "words", value: oneLine(m[2], `answer to Q${n}`) }; }
    else if ((m = t.match(/^Q?(\d+)\?$/i))) { n = +m[1]; a = { kind: "again" }; }
    else if ((m = t.match(/^Q?(\d+)([A-Za-z]+)$/))) { n = +m[1]; a = { kind: "letters", value: m[2].toUpperCase() }; }
    else throw new RoundError(`"${t}" is not an answer; use ok, 2B, 2ACD (several), "2=<the developer's words>", or 2? (ask again)`);
    if (named.has(n)) throw new RoundError(`Q${n} has two answers`);
    named.set(n, a);
  }
  return named;
}

// Record the developer's reply to the last round of brainstorm.md. A question that the reply
// does not name takes its recommendation, and an only-if question whose condition fails is skipped.
export function answerRound(file, tokens) {
  if (!tokens.length) throw new RoundError("give the reply: ok, or one token for each question it names (2B \"3=<words>\" 4?)");
  if (!fs.existsSync(file)) throw new RoundError(`no round record at ${file}; run alper ask first`);
  const { data, body } = readDoc(file);
  const lines = body.split("\n");
  const last = readRounds(lines).rounds.at(-1);
  if (!last || !last.qs.length) throw new RoundError("the record has no round; run alper ask first");
  if (!openOf(last).length) throw new RoundError(`"${last.heading}" has an answer for each question; run alper ask for the next round`);
  const named = parseTokens(tokens);
  const byN = new Map(last.qs.map(x => [x.q.n, x]));
  for (const [n, a] of named) {
    const x = byN.get(n);
    if (!x) throw new RoundError(`"${last.heading}" has no Q${n}`);
    if (!isOpen(x.q.answer)) throw new RoundError(`Q${n} has an answer already: ${x.q.answer}`);
    if (a.kind !== "letters") continue;
    const letters = x.q.options.map(o => o.letter);
    if (!letters.length) throw new RoundError(`Q${n} has no options; answer it as "${n}=<the developer's words>"`);
    for (const l of a.value) if (!letters.includes(l)) throw new RoundError(`Q${n} has no option ${l}`);
    if (new Set(a.value).size !== a.value.length) throw new RoundError(`Q${n}: a letter appears twice`);
    if (a.value.length > 1 && !x.q.tags.includes("several")) throw new RoundError(`Q${n} takes one letter`);
  }
  const result = [], answers = new Map(last.qs.map(x => [x.q.n, isOpen(x.q.answer) ? null : x.q.answer]));
  for (const x of last.qs) {
    const q = x.q;
    if (answers.get(q.n) !== null) continue;
    const a = named.get(q.n);
    let answer, from;
    if (a) { answer = a.kind === "again" ? AGAIN : a.value; from = a.kind === "again" ? "again" : "named"; }
    else {
      const cond = q.tags.map(t => t.match(/^only if Q(\d+)\s*=\s*([A-Z])$/i)).find(Boolean);
      const ref = cond ? answers.get(+cond[1]) : null;
      if (cond && ref === AGAIN) { answer = AGAIN; from = "again"; }
      else if (cond && !(ref && /^[A-Z]+$/.test(ref) && ref.includes(cond[2].toUpperCase()))) { answer = `skipped (only if Q${cond[1]} = ${cond[2].toUpperCase()})`; from = "skipped"; }
      else { answer = q.recommended; from = "recommended"; }
      if (!answer) throw new RoundError(`Q${q.n} has no recommendation in brainstorm.md; name its answer`);
    }
    answers.set(q.n, answer);
    lines[x.line] = setAnswer(lines[x.line], answer);
    result.push({ n: q.n, title: q.title, answer, from });
  }
  if (Object.keys(data).length) writeDoc(file, data, lines.join("\n"));
  else fs.writeFileSync(file, lines.join("\n"));
  const list = from => result.filter(r => r.from === from).map(r => `Q${r.n}`);
  const note = [
    list("recommended").length ? `Took the recommendation for ${list("recommended").join(", ")}.` : "",
    list("skipped").length ? `Skipped ${list("skipped").join(", ")}: its condition failed.` : "",
    list("again").length ? `Will ask ${list("again").join(", ")} again.` : "",
  ].filter(Boolean).join(" ");
  return { heading: last.heading, answers: result, note, again: list("again") };
}
