// Question rounds (skills/brainstorm/ROUND-FORMAT.md). The model sends the questions with no
// numbers; the CLI numbers them, renders the round, and records it in brainstorm.md. The
// developer's letter codes ("1B 3A", "ok") are read here too, so a number always names the
// question that the developer saw.

import fs from "node:fs";
import path from "node:path";
import { readDoc, writeDoc } from "./frontmatter.mjs";
import { parseRoundLine, isOpen } from "./brainstorm.mjs";

export class RoundError extends Error {}

const TAGS = ["What", "Prototype", "multi"];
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
// { categories: [{ name, questions: [{ key?, title, text, options?, recommend, reason, tags?, onlyIf?: { q: <key>, answer: <letter> }, prereq?, flip?: { option: <letter>, text }, assume? }] }] }
// assume: the model's judgment that a wrong answer is cheap to undo. The CLI keeps the fixed rules:
// only a question with options and no What, multi, or Prototype tag, and no only-if link, can be assumed.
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
      if (!opts.length && (tags.includes("multi") || tags.includes("Prototype"))) throw new RoundError(`${at}: the tags multi and Prototype need options`);
      let recommend;
      if (opts.length) {
        recommend = typeof q.recommend === "string" ? q.recommend.trim().toUpperCase() : "";
        if (!/^[A-Z]+$/.test(recommend)) throw new RoundError(`${at}: recommend: give the letter of an option`);
        for (const l of recommend) if (LETTERS.indexOf(l) >= opts.length) throw new RoundError(`${at}: recommend: no option ${l}`);
        if (new Set(recommend).size !== recommend.length) throw new RoundError(`${at}: recommend: a letter appears twice`);
        if (recommend.length > 1 && !tags.includes("multi")) throw new RoundError(`${at}: recommend: one letter, or add the tag multi`);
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
      // flip: the option that would win over the recommendation, and one sentence by the model that says the fact that would make it win.
      let flip = null;
      if (q.flip != null) {
        if (!opts.length) throw new RoundError(`${at}: flip: needs options; a flip names the option that would win`);
        const l = String(q.flip.option ?? "").trim().toUpperCase();
        if (!/^[A-Z]$/.test(l) || LETTERS.indexOf(l) >= opts.length) throw new RoundError(`${at}: flip.option: give one letter of an option`);
        if (recommend.includes(l)) throw new RoundError(`${at}: flip.option: give an option that is not the recommendation`);
        flip = { option: l, text: oneLine(q.flip.text, `${at}: flip.text`) };
      }
      if (q.assume != null && typeof q.assume !== "boolean") throw new RoundError(`${at}: assume: true or false`);
      const assume = q.assume === true;
      if (assume) {
        if (!opts.length) throw new RoundError(`${at}: assume: needs options with a recommended letter; a fact or an answer in words is always asked`);
        for (const t of ["What", "multi", "Prototype"]) if (tags.includes(t)) throw new RoundError(`${at}: assume: a question with the tag ${t} is always asked; remove assume`);
        if (onlyIf) throw new RoundError(`${at}: assume: an only-if question is always asked; remove assume`);
      }
      if (onlyIf && qs[onlyIf.n - 1].assume) throw new RoundError(`${at}: onlyIf: Q${onlyIf.n} is assumed; a question that an only-if names is always asked, so remove its assume`);
      const item = { n, key, category: cat, title, text, options: opts, tags: TAGS.filter(t => tags.includes(t)), recommend, reason, onlyIf, prereq, flip, assume };
      if (key) keys.set(key, item);
      qs.push(item);
    });
  });
  return qs;
}

export const DEFAULT_CAP = 7;

// Fit a round: the keystone first, and at most `cap` questions. input.held lists the questions
// that wait for answers of this round: [{ title, waitsOn: [<key>, ...] }]. A question's count is the
// number of held questions that wait on its key. The keystone is the question with the highest
// count (the earliest on a tie), and no onlyIf: it moves to Q1 with its category, unless that puts
// an only-if question before the question it names. Above the cap, the questions with the lowest
// count (the latest on a tie) move to `deferred`, as their input, for the next round; a kept
// only-if question keeps the question it names.
// Returns { qs, deferred, keystone, held }: qs numbered from 1, held with the numbers they wait on.
// Assumed questions (allowAssume: only a brainstorm How round) are not ranked and do not count
// toward the cap: they follow the asked questions, numbered after them, in their input order.
export function fitRound(input, { cap = DEFAULT_CAP, allowAssume = false } = {}) {
  if (!(Number.isInteger(cap) && cap > 0)) throw new RoundError(`roundCap must be a whole number above 0, got ${JSON.stringify(cap)}; fix it with alper config-set`);
  const planned = planRound(input);
  const assumedIn = planned.filter(q => q.assume);
  if (assumedIn.length && !allowAssume) throw new RoundError(`Q${assumedIn[0].n} "${assumedIn[0].title}": assume: only a How round of a brainstorm assumes; remove assume and ask it in full`);
  const all = planned.filter(q => !q.assume);
  const raw = input.categories.flatMap(c => c.questions.map(q => ({ category: c.name, ...q })));
  const byKey = new Map(all.filter(q => q.key).map(q => [q.key, q]));
  const held = input.held ?? [];
  if (!Array.isArray(held)) throw new RoundError("held: a list of { title, waitsOn }");
  const deps = new Map();
  const heldItems = held.map((h, i) => {
    const at = `held ${i + 1}`;
    const title = oneLine(h?.title, `${at}: title`);
    const waits = h.waitsOn;
    if (!Array.isArray(waits) || !waits.length) throw new RoundError(`${at}: waitsOn: a list with the key of one question of this round or more`);
    const keys = [...new Set(waits.map(String))];
    for (const k of keys) {
      const a = assumedIn.find(q => q.key === k);
      if (a) throw new RoundError(`${at}: waitsOn: "${k}" is assumed; a question that a held question waits on is always asked, so remove its assume`);
      if (!byKey.has(k)) throw new RoundError(`${at}: waitsOn: no question of this round has the key "${k}"`);
      deps.set(k, (deps.get(k) || 0) + 1);
    }
    return { title, keys };
  });
  const count = q => (q.key && deps.get(q.key)) || 0;
  const keystone = all.filter(q => !q.onlyIf && count(q) > 0).sort((a, b) => count(b) - count(a) || a.n - b.n)[0] || null;

  // Keep the questions by rank, each with the chain of questions its onlyIf names.
  const rank = [...all].sort((a, b) => (b === keystone) - (a === keystone) || count(b) - count(a) || a.n - b.n);
  const chain = q => { const c = []; for (let x = q; x; x = x.onlyIf ? planned[x.onlyIf.n - 1] : null) c.push(x); return c; };
  const keep = new Set();
  for (const q of rank) {
    const add = chain(q).filter(x => !keep.has(x));
    if (keep.size + add.length <= cap) add.forEach(x => keep.add(x));
  }
  let order = all.filter(q => keep.has(q));
  if (keystone) {
    const cats = [...new Set(order.map(q => q.category))];
    const moved = [keystone.category, ...cats.filter(c => c !== keystone.category)]
      .flatMap(c => order.filter(q => q.category === c).sort((a, b) => (b === keystone) - (a === keystone)));
    const pos = new Map(moved.map((q, i) => [q.n, i]));
    if (moved.every(q => !q.onlyIf || pos.get(q.onlyIf.n) < pos.get(q.n))) order = moved;
  }
  order = [...order, ...assumedIn];
  const newN = new Map(order.map((q, i) => [q.n, i + 1]));
  const qs = order.map(q => ({
    ...q,
    n: newN.get(q.n),
    tags: q === keystone ? [...q.tags, "keystone"] : q.assume ? [...q.tags, "assumed"] : q.tags,
    onlyIf: q.onlyIf ? { ...q.onlyIf, n: newN.get(q.onlyIf.n) } : null,
  }));
  const deferred = all.filter(q => !keep.has(q)).map(q => raw[q.n - 1]);
  const heldOut = heldItems.map(h => ({
    title: h.title,
    waitsOn: h.keys.map(k => { const n = newN.get(byKey.get(k).n); return n ? `Q${n}` : `next round: ${byKey.get(k).title}`; }),
  }));
  return { qs, deferred, keystone: keystone ? newN.get(keystone.n) : null, held: heldOut };
}

const titleTags = q => [q.title, ...q.tags.map(t => `(${t})`), ...(q.onlyIf ? [`(only if Q${q.onlyIf.n} = ${q.onlyIf.letter})`] : [])].join(" ");

// The round as the developer reads it, in the layout of ROUND-FORMAT.md.
// held and deferred come from fitRound: one line on each, above the reply line.
// Assumed questions come last, one line each, under "Assumed".
export function renderRound(heading, qs, { held = [], deferred = [] } = {}) {
  const out = [`# ${heading}`, ""];
  let cat = null;
  const assumed = qs.filter(q => q.assume);
  for (const q of qs.filter(q => !q.assume)) {
    if (q.category !== cat) {
      if (cat !== null) out.push("---", "");
      cat = q.category;
      out.push(`## 🔷 ${cat}`, "");
    }
    out.push(`### ❓ Q${q.n} - ${titleTags(q)}`, "", q.text, "");
    if (q.options.length) {
      q.options.forEach((o, i) => out.push(`- **${LETTERS[i]}** - ${o}`));
      out.push("", `✅ **${q.recommend}** - ${q.reason}`, "");
      if (q.flip) out.push(`🔀 **${q.flip.option}** - ${q.flip.text}`, "");
    } else out.push(`✅ ${q.recommend} - ${q.reason}`, "");
  }
  if (assumed.length) {
    if (cat !== null) out.push("---", "");
    out.push("## ⏩ Assumed", "", "Each answer is cheap to change later. Alper takes it unless you name the question.", "");
    for (const q of assumed) out.push(`- **Q${q.n}** ${q.title} - ✅ **${q.recommend}** - ${q.reason}`);
    out.push("");
  }
  out.push("---", "");
  const waited = [...new Set(held.flatMap(h => h.waitsOn.filter(w => /^Q\d+$/.test(w))))];
  if (held.length) out.push(`⏸ ${held.length} more ${held.length === 1 ? "question waits" : "questions wait"} on these answers${waited.length ? ` (${waited.join(", ")})` : ""}.`, "");
  if (assumed.length) out.push(`To see an assumed question in full, reply with its number and \`?\`, as in \`${assumed[0].n}?\`.`, "");
  if (deferred.length) out.push(`⏭ ${deferred.length} ${deferred.length === 1 ? "question moves" : "questions move"} to the next round, to keep this round short.`, "");
  out.push(REPLY_LINE);
  return out.join("\n") + "\n";
}

// One question line of the record (templates/brainstorm.md), read back by parseRoundLine.
const recordLine = q => [
  `- Q${q.n} [${q.category}] ${titleTags(q)}`,
  ...(q.options.length ? [`Options: ${q.options.map((o, i) => `${LETTERS[i]} ${o}`).join("; ")}`] : []),
  `Recommended: ${q.recommend}`,
  ...(q.flip ? [`Flip: ${q.flip.option} - ${q.flip.text}`] : []),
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

// The record of the rounds asked outside a brainstorm (setup, spec, knowledge, hub-sanitization).
export const LOG_KEEP = 20;
const LOG_HEAD = `# Rounds\n\nThe question rounds that Alper asked outside a brainstorm, the last ${LOG_KEEP}. \`alper ask\` writes each round and \`alper answer\` writes each answer.\n\n## Rounds\n`;

// Check, number, and record a round, and render it.
// In brainstorm.md (log false): the heading is "<Phase> · Round <n>" from the phase field, unless
// title gives one, and a round with open questions blocks the next one.
// In the log (log true): title is the heading, the open questions of the last round become
// "dropped", and the log keeps the last LOG_KEEP rounds.
export function askRound(file, input, { title = null, log = false, cap = DEFAULT_CAP } = {}) {
  if (log && !title) throw new RoundError("a round outside a brainstorm needs --title");
  if (!log && !fs.existsSync(file)) throw new RoundError(`no brainstorm.md at ${file}`);
  const { data, body } = log && !fs.existsSync(file) ? { data: null, body: LOG_HEAD } : readDoc(file);
  // Only a How round of a brainstorm (no --title) may assume: What decisions and spec rounds are always asked.
  const allowAssume = !log && !title && String(data?.phase || "").toLowerCase() === "how";
  const fit = fitRound(input, { cap, allowAssume });
  const { qs } = fit;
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
  const heldLines = fit.held.map(h => `- Held: ${h.title} · Waits on: ${h.waitsOn.join(", ")}`);
  lines.splice(at, end - at, "", `### ${heading}`, "", ...qs.map(recordLine), ...heldLines, "");
  if (log) {
    const all = readRounds(lines).rounds;
    if (all.length > LOG_KEEP) lines.splice(all[0].line, all[all.length - LOG_KEEP].line - all[0].line);
  }
  const text = lines.join("\n");
  if (!log) writeDoc(file, data, text);
  else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
  return { heading, ...roundResult(heading, fit), ...(log ? { dropped } : {}) };
}

// What ask prints about a fitted round: the questions, the keystone, the deferred questions, and the text.
export function roundResult(heading, fit) {
  return {
    questions: fit.qs.map(q => ({ n: q.n, key: q.key, title: q.title, ...(q.assume ? { assumed: true } : {}) })),
    keystone: fit.keystone ? `Q${fit.keystone}` : null,
    deferred: fit.deferred,
    text: renderRound(heading, fit.qs, fit),
  };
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
    else throw new RoundError(`"${t}" is not an answer; use ok, 2B, 2ACD (multi), "2=<the developer's words>", or 2? (ask again)`);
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
    if (a.value.length > 1 && !x.q.tags.includes("multi")) throw new RoundError(`Q${n} takes one letter`);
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
      else { answer = q.recommended; from = q.tags.includes("assumed") ? "assumed" : "recommended"; }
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
    list("assumed").length ? `Assumed ${list("assumed").join(", ")}.` : "",
    list("skipped").length ? `Skipped ${list("skipped").join(", ")}: its condition failed.` : "",
    list("again").length ? `Will ask ${list("again").join(", ")} again.` : "",
  ].filter(Boolean).join(" ");
  return { heading: last.heading, answers: result, note, again: list("again") };
}
