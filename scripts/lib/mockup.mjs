// Mockups. A mockup is one offline HTML page that the main session builds and changes in
// rounds with the developer, on real or fake data, until the product's rules show in it.
// It lives in the hub's git-ignored .local/mockups/<name>/, outside any spec: one mockup can
// feed many specs, and it can stay parked for weeks as a tool.
//
// The model writes the page's sources, data.json (fake data) or an extract command (real
// data), and the fixtures. The sources are one template.html, or pieces in src/: layout.html
// holds the page, and each "@include <file>" puts one piece in it. A piece named
// "base:<file>" comes from the src/ of the base mockup: the app shell that area mockups share.
// src/rules.js holds the calculations as pure functions in one object, RULES, and
// alper mockup check runs each check's fixture through it. The CLI writes mockup.md, rounds.md, mockup.html, and what a harvest
// copies into a spec. Each rule that a round settles gets an ID (D1, D2, ...), and each
// verified example an ID (C1, C2, ...). A later round can replace or drop an earlier ID.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import vm from "node:vm";
import { MOCKUPS_DIR, checkSlug, specPaths } from "./hub.mjs";
import { readDoc, writeDoc, sections, setSection } from "./frontmatter.mjs";

export class MockupError extends Error {}

export const SOURCES = ["real", "fake"];
export const DATA_MARK = "/*__MOCKUP_DATA__*/";
export const META_MARK = "/*__MOCKUP_META__*/";
// The notes tool that each build puts at the end of mockup.html (templates/mockup-notes.js).
// The developer draws a rectangle and writes a note; the note stays in localStorage under
// notesKey(name). It is not a source of the mockup, so a harvest never takes it.
const NOTES_TOOL = new URL("../../templates/mockup-notes.js", import.meta.url);
export const notesKey = name => `alper-notes:${name}`;
export const ROUND_SECTIONS = ["Reaction", "Decisions", "Checks"];
// Every HARVEST_EVERY rounds, the round's next offers a harvest. An offer, never a stop.
export const HARVEST_EVERY = 10;

const today = () => new Date().toISOString().slice(0, 10);
const TABLE_HEAD = {
  Decisions: "| ID | Round | Rule | Status | Specs |\n|---|---|---|---|---|",
  Checks: "| ID | Round | Check | Status | Specs |\n|---|---|---|---|---|",
  Harvests: "| Date | Spec | Decisions | Checks | Why no check |\n|---|---|---|---|---|",
};

export function mockupPaths(hub, name) {
  const dir = path.join(hub, MOCKUPS_DIR, name);
  return {
    dir,
    record: path.join(dir, "mockup.md"),
    rounds: path.join(dir, "rounds.md"),
    template: path.join(dir, "template.html"),
    src: path.join(dir, "src"),
    layout: path.join(dir, "src", "layout.html"),
    rules: path.join(dir, "src", "rules.js"),
    data: path.join(dir, "data.json"),
    page: path.join(dir, "mockup.html"),
    fixtures: path.join(dir, "fixtures"),
  };
}

function mustExist(hub, name) {
  const p = mockupPaths(hub, name);
  if (!fs.existsSync(p.record)) {
    const known = listMockups(hub).map(m => m.name);
    throw new MockupError(`no mockup "${name}"; known: ${known.join(", ") || "none"}. Run: alper mockup new <name>`);
  }
  return p;
}

// ------------------------------------------------------------------ tables

const cell = s => String(s ?? "").replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
const splitRow = line => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, "|"));

function readTable(body, title) {
  const s = sections(body).find(x => x.title === title);
  if (!s) return [];
  return s.text.split("\n").filter(l => /^\s*\|/.test(l)).slice(2).map(splitRow);
}
function tableText(title, rows) {
  return TABLE_HEAD[title] + (rows.length ? "\n" + rows.map(r => "| " + r.map(cell).join(" | ") + " |").join("\n") : "");
}

const toItem = ([id, round, text, status, specs]) => ({ id, round: Number(round), text, status, specs: specs ? specs.split(/,\s*/).filter(Boolean) : [] });
const fromItem = i => [i.id, i.round, i.text, i.status, i.specs.join(", ")];
const live = i => i.status === "live";

export function readMockup(hub, name) {
  const p = mustExist(hub, name);
  const { data, body } = readDoc(p.record);
  return {
    name,
    paths: p,
    data,
    body,
    seed: (sections(body).find(s => s.title === "Seed") || {}).text || "",
    decisions: readTable(body, "Decisions").map(toItem),
    checks: readTable(body, "Checks").map(toItem),
    harvests: readTable(body, "Harvests").map(([date, spec, decisions, checks, why]) => ({ date, spec, decisions: decisions ? decisions.split(/,\s*/).filter(Boolean) : [], checks: checks ? checks.split(/,\s*/).filter(Boolean) : [], why: why || "" })),
  };
}

function writeMockup(m, data = m.data) {
  let body = m.body;
  body = setSection(body, "Decisions", tableText("Decisions", m.decisions.map(fromItem)));
  body = setSection(body, "Checks", tableText("Checks", m.checks.map(fromItem)));
  body = setSection(body, "Harvests", tableText("Harvests", m.harvests.map(h => [h.date, h.spec, h.decisions.join(", "), h.checks.join(", "), h.why])));
  writeDoc(m.paths.record, data, body);
}

// ------------------------------------------------------------------ commands

export function newMockup(hub, { name, source, seed, base = null, date = today() }) {
  const errors = checkSlug(name);
  if (errors.length) throw new MockupError(errors.join("; "));
  if (!SOURCES.includes(source)) throw new MockupError(`--source must be ${SOURCES.join(" or ")}; got "${source ?? ""}"`);
  const text = String(seed || "").replace(/\r\n?/g, "\n").trim();
  if (!text) throw new MockupError("the seed is empty: pass the idea on stdin, in the developer's words");
  const p = mockupPaths(hub, name);
  if (fs.existsSync(p.record)) throw new MockupError(`mockup "${name}" exists. Run: alper mockup show ${name}`);
  if (base) {
    const b = readMockup(hub, base);
    if (b.data.base) throw new MockupError(`mockup "${base}" has a base itself (${b.data.base}); a base is the app shell, one level only`);
  }
  fs.mkdirSync(p.dir, { recursive: true });
  const data = { name, created: date, status: "active", source, base: base || null, extract: null, snapshot: null, rounds: 0 };
  const body = `\n# Mockup · ${name}\n\nThe CLI writes this file. The model sends prose to \`alper mockup round\`.\n\n## Seed\n\n${text}\n\n## Decisions\n\n${TABLE_HEAD.Decisions}\n\n## Checks\n\n${TABLE_HEAD.Checks}\n\n## Harvests\n\n${TABLE_HEAD.Harvests}\n`;
  writeDoc(p.record, data, body);
  fs.writeFileSync(p.rounds, `# Rounds · ${name}\n\nThe CLI appends one block for each round. The newest is last.\n`);
  return { name, dir: p.dir, record: p.record, source, base: base || null };
}

// ------------------------------------------------------------------ sources

const INCLUDE = /<!--\s*@include\s+(\S+?)\s*-->|\/\*\s*@include\s+(\S+?)\s*\*\//g;

// Put each "@include <ref>" of a source file in place, depth first. ref is a path in this
// mockup's src/, or "base:<path>" in the base mockup's src/. used collects each file of
// this mockup's src/ that a piece took.
export function assemble(hub, m, ref, { used = new Set(), stack = [] } = {}) {
  const isBase = ref.startsWith("base:");
  if (isBase && !m.data.base) throw new MockupError(`"@include ${ref}": mockup "${m.name}" has no base`);
  const root = isBase ? mockupPaths(hub, m.data.base).src : m.paths.src;
  const rel = isBase ? ref.slice(5) : ref;
  const file = path.resolve(root, rel);
  const inside = path.relative(root, file);
  if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) throw new MockupError(`"@include ${ref}" points outside ${isBase ? "the base's" : "the"} src/ folder`);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new MockupError(`"@include ${ref}": no file ${file}`);
  if (stack.includes(file)) throw new MockupError(`"@include ${ref}" includes itself: ${[...stack, file].map(f => path.basename(f)).join(" → ")}`);
  if (!isBase) used.add(file);
  // A piece of the base names other base pieces as plain paths: they resolve in the base.
  const owner = isBase ? { ...m, name: m.data.base, data: { ...m.data, base: null }, paths: mockupPaths(hub, m.data.base) } : m;
  return fs.readFileSync(file, "utf8").replace(INCLUDE, (_, a, b) => assemble(hub, owner, a || b, { used: isBase ? new Set() : used, stack: [...stack, file] }));
}

const listFiles = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(f => path.join(dir, String(f))).filter(f => fs.statSync(f).isFile()) : [];

// The page's source text: template.html, or src/layout.html with every piece in place.
function pageSource(hub, m) {
  const p = m.paths;
  const hasSrc = fs.existsSync(p.layout), hasTpl = fs.existsSync(p.template);
  if (hasSrc && hasTpl) throw new MockupError(`${p.dir} holds both template.html and src/layout.html: keep one (move the template's parts into src/)`);
  if (hasTpl) return { text: fs.readFileSync(p.template, "utf8"), from: "template.html" };
  if (!hasSrc) throw new MockupError(`no template.html and no src/layout.html in ${p.dir}`);
  const used = new Set();
  const text = assemble(hub, m, "layout.html", { used });
  const unused = listFiles(p.src).filter(f => !used.has(f)).map(f => path.relative(p.src, f).replace(/\\/g, "/")).filter(f => f !== "layout.html");
  if (unused.length) throw new MockupError(`no "@include" takes src/${unused.join(", src/")}: include it, or delete it`);
  return { text, from: "src/layout.html", pieces: used.size };
}

// The mockups whose base is this one: a change to the base needs their build too.
export const dependents = (hub, name) => listMockups(hub).filter(x => x.base === name).map(x => x.name);

// Put data.json (and the meta object) into template.html, and write mockup.html.
// A date of the source data: YYYY-MM-DD, a real day, and not in the future.
export function checkAsOf(v, now = new Date()) {
  const s = String(v ?? "");
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!d || d.toISOString().slice(0, 10) !== s) throw new MockupError(`--as-of must be a date as YYYY-MM-DD; got "${s}"`);
  if (s > now.toISOString().slice(0, 10)) throw new MockupError(`--as-of ${s} is in the future`);
  return s;
}

const fileHash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 16);

export function buildMockup(hub, name, { extract = null, asOf = null } = {}) {
  const m = readMockup(hub, name);
  const p = m.paths;
  const data = { ...m.data };
  if (extract) data.extract = extract;
  if (data.source === "real" && !data.extract) throw new MockupError(`a real-data mockup records the command that writes data.json, so a refresh can run it again: pass --extract "<command>"`);
  const source = pageSource(hub, m);
  if (!fs.existsSync(p.data)) throw new MockupError(`no data.json in ${p.dir}${data.source === "real" ? `; run the extract command first: ${data.extract}` : ""}`);
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(p.data, "utf8").replace(/^﻿/, "").trim()); } catch (e) { throw new MockupError(`data.json is not JSON: ${e.message}`); }
  const tpl = source.text;
  if (tpl.split(DATA_MARK).length !== 2) throw new MockupError(`${source.from} must hold ${DATA_MARK} once, where the data goes (for example: const DATA = ${DATA_MARK};)`);
  const hasMeta = tpl.includes(META_MARK);
  if (data.source === "real" && !hasMeta) throw new MockupError(`a real-data page must show its snapshot date: put ${META_MARK} in ${source.from} (for example: const META = ${META_MARK};) and show META.snapshot`);
  // The snapshot is the date to which the source data is true, as the model knows it: the
  // day of the backup, or the day of the extract on live data. No script can see that a
  // database is a backup. The CLI records it with a hash of data.json, and asks again when
  // data.json changes: new data needs a new date.
  if (data.source === "real") {
    const hash = fileHash(p.data);
    if (asOf) { data.snapshot = checkAsOf(asOf); data.snapshotOf = hash; }
    else if (!data.snapshot || data.snapshotOf !== hash) throw new MockupError(`${data.snapshot ? "data.json changed since the snapshot date was recorded" : "a real-data mockup records the date of its data"}: pass --as-of <YYYY-MM-DD>, the date to which the source is true (the day of the backup, or today for live data)`);
  } else {
    if (asOf) throw new MockupError("--as-of is for real data; fake data has no date");
    data.snapshot = null;
  }
  // "<" becomes <, so the JSON cannot close the <script> that holds it.
  const safe = v => JSON.stringify(v).replace(/</g, "\\u003c");
  const meta = { name, source: data.source, snapshot: data.snapshot, round: data.rounds, built: new Date().toISOString() };
  let html = tpl.replace(DATA_MARK, () => safe(parsed));
  if (hasMeta) html = html.split(META_MARK).join(safe(meta));
  html = withNotesTool(html, { mockup: name, key: notesKey(name), round: data.rounds }, safe);
  fs.writeFileSync(p.page, html);
  writeDoc(p.record, data, m.body);
  return { name, page: p.page, source: data.source, snapshot: data.snapshot, from: source.from, pieces: source.pieces ?? null, bytes: Buffer.byteLength(html), notesKey: notesKey(name), dependents: dependents(hub, name) };
}

// Put the notes tool before the last </body>, or at the end of a page that has none.
function withNotesTool(html, cfg, safe) {
  const tool = `<script data-alper-notes>\n${fs.readFileSync(NOTES_TOOL, "utf8").trim()}(${safe(cfg)});\n</script>\n`;
  const at = html.toLowerCase().lastIndexOf("</body>");
  return at < 0 ? `${html}\n${tool}` : html.slice(0, at) + tool + html.slice(at);
}

// The developer's notes on the page, as the notes tool exports them (window.alperNotes.export()
// in the browser, or the Copy button): { mockup, notes: [{ id, route, note, target, ... }] }.
// The result is one "- " line for each note, for the round's ## Reaction.
export function readNotes(hub, name, input) {
  readMockup(hub, name);
  let v;
  try { v = JSON.parse(String(input ?? "").replace(/^\uFEFF/, "").trim()); } catch (e) { throw new MockupError(`the notes are not JSON: ${e.message}. Send what window.alperNotes.export() returns, or what the Copy notes button copies`); }
  if (!v || typeof v !== "object" || Array.isArray(v) || !Array.isArray(v.notes)) throw new MockupError(`the notes are an object with a "notes" list, as window.alperNotes.export() returns it`);
  if (v.mockup !== name) throw new MockupError(`these notes are from the mockup "${v.mockup}", not "${name}"`);
  const one = s => String(s ?? "").replace(/\s+/g, " ").trim();
  const notes = v.notes.map((n, i) => {
    const id = one(n?.id) || `N${i + 1}`;
    const text = one(n?.note);
    if (!text) throw new MockupError(`note ${id} has no text`);
    const route = one(n?.route) || "#/";
    const t = n?.target && typeof n.target === "object" ? n.target : {};
    const shown = (Array.isArray(t.text) ? t.text : []).map(one).filter(Boolean);
    return { id, route, note: text, about: one(t.about) || null, shown, selector: one(t.selector) || null, rect: n?.rect ?? null };
  });
  const quote = s => `"${s.replace(/"/g, "'")}"`;
  const lines = notes.map(n => {
    const where = [n.route, n.about ? `on ${n.about}` : null, n.shown.length ? `over ${n.shown.slice(0, 3).map(quote).join(", ")}` : null].filter(Boolean).join(" · ");
    return `- ${n.id} (${where}): ${n.note}`;
  });
  return { name, key: notesKey(name), count: notes.length, notes, reaction: lines.join("\n") };
}

// The steps that take new real data: run the recorded extract command, then build.
export function refreshSteps(hub, name) {
  const m = readMockup(hub, name);
  if (m.data.source !== "real") throw new MockupError(`mockup "${name}" has fake data: change data.json, then run alper mockup build ${name}`);
  if (!m.data.extract) throw new MockupError(`mockup "${name}" has no extract command yet: run alper mockup build ${name} --extract "<command>"`);
  return { name, dir: m.paths.dir, extract: m.data.extract, snapshot: m.data.snapshot || null };
}

// Parse a round's prose. Sections: Reaction (text), Decisions and Checks ("- " lines, or
// "- none"), and Drops (optional, "- D3: reason"). A decision or check line may start
// with "(replaces D2)" or "(replaces C1, C4)".
const REPLACES = /^\(replaces\s+([DC]\d+(?:\s*,\s*[DC]\d+)*)\)\s*/i;
function listItems(text, what) {
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
  const bad = lines.filter(l => !/^[-*]\s+/.test(l));
  if (bad.length) throw new MockupError(`## ${what}: each line is a "- " item; got "${bad[0]}"`);
  const items = lines.map(l => l.replace(/^[-*]\s+/, "").trim());
  if (items.length === 1 && /^none\.?$/i.test(items[0])) return [];
  if (!items.length) throw new MockupError(`## ${what} is empty: write "- none" when the round settled nothing`);
  return items.map(t => {
    const r = t.match(REPLACES);
    return { text: r ? t.slice(r[0].length).trim() : t, replaces: r ? r[1].split(/\s*,\s*/).map(s => s.toUpperCase()) : [] };
  });
}

export function parseRound(md) {
  const text = String(md || "").replace(/\r\n?/g, "\n");
  const got = sections(text);
  const find = t => got.find(s => s.title.toLowerCase() === t.toLowerCase());
  const missing = ROUND_SECTIONS.filter(t => !find(t));
  if (missing.length) throw new MockupError(`the round lacks the sections: ${missing.map(s => `## ${s}`).join(", ")}`);
  const reaction = find("Reaction").text;
  if (!reaction) throw new MockupError("## Reaction is empty: copy the developer's words");
  const decisions = listItems(find("Decisions").text, "Decisions");
  const checks = listItems(find("Checks").text, "Checks");
  for (const c of checks) if (!/→|->/.test(c.text)) throw new MockupError(`## Checks: "${c.text}" has no arrow; write "<input> → <expected result>"`);
  const dropsS = find("Drops");
  const drops = dropsS && dropsS.text ? dropsS.text.split("\n").map(l => l.trim()).filter(Boolean).map(l => {
    const m = l.match(/^[-*]\s+([DC]\d+)\s*[:-]\s*(.+)$/i);
    if (!m) throw new MockupError(`## Drops: write "- D3: <reason>"; got "${l}"`);
    return { id: m[1].toUpperCase(), reason: m[2].trim() };
  }) : [];
  for (const d of decisions) if (d.replaces.some(id => id.startsWith("C"))) throw new MockupError(`## Decisions: a decision replaces only decisions (D…)`);
  for (const c of checks) if (c.replaces.some(id => id.startsWith("D"))) throw new MockupError(`## Checks: a check replaces only checks (C…)`);
  return { reaction, decisions, checks, drops };
}

const nextId = (items, prefix) => prefix + (items.reduce((n, i) => Math.max(n, Number(i.id.slice(1)) || 0), 0) + 1);

export function recordRound(hub, name, md, { date = today() } = {}) {
  const m = readMockup(hub, name);
  const r = parseRound(md);
  const round = (Number(m.data.rounds) || 0) + 1;
  const byId = id => (id.startsWith("D") ? m.decisions : m.checks).find(i => i.id === id);
  // Every ID that this round replaces or drops must be live now.
  const touched = [...r.decisions.flatMap(d => d.replaces), ...r.checks.flatMap(c => c.replaces), ...r.drops.map(d => d.id)];
  for (const id of touched) {
    const i = byId(id);
    if (!i) throw new MockupError(`${id} does not exist in mockup "${name}"`);
    if (!live(i)) throw new MockupError(`${id} is ${i.status}, not live`);
  }
  if (new Set(touched).size !== touched.length) throw new MockupError(`the round names one ID twice in its replaces and drops`);

  const added = { decisions: [], checks: [] };
  for (const [list, key, prefix] of [[r.decisions, "decisions", "D"], [r.checks, "checks", "C"]]) {
    for (const x of list) {
      const id = nextId(m[key], prefix);
      m[key].push({ id, round, text: x.text, status: "live", specs: [] });
      for (const old of x.replaces) byId(old).status = `replaced by ${id}`;
      added[key].push({ id, text: x.text, replaces: x.replaces });
    }
  }
  for (const d of r.drops) byId(d.id).status = `dropped in round ${round}`;

  const line = x => `- ${x.id} ${x.text}${x.replaces.length ? ` (replaces ${x.replaces.join(", ")})` : ""}`;
  const block = [
    `\n## Round ${round} · ${date}\n`,
    "### Reaction\n", r.reaction, "",
    "### Decisions\n", added.decisions.length ? added.decisions.map(line).join("\n") : "- none", "",
    "### Checks\n", added.checks.length ? added.checks.map(line).join("\n") : "- none", "",
    ...(r.drops.length ? ["### Drops\n", r.drops.map(d => `- ${d.id}: ${d.reason}`).join("\n"), ""] : []),
  ].join("\n");
  fs.appendFileSync(m.paths.rounds, block);
  writeMockup(m, { ...m.data, rounds: round, status: "active" });
  return { name, round, added, dropped: r.drops.map(d => d.id), live: { decisions: m.decisions.filter(live).length, checks: m.checks.filter(live).length }, offerHarvest: round % HARVEST_EVERY === 0, fixtures: m.paths.fixtures, hasRules: fs.existsSync(m.paths.rules) };
}

export function parkMockup(hub, name) {
  const m = readMockup(hub, name);
  writeMockup(m, { ...m.data, status: "parked" });
  return { name, status: "parked" };
}

const notHarvested = i => live(i) && !i.specs.length;

export function listMockups(hub) {
  const dir = path.join(hub, MOCKUPS_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(n => fs.existsSync(path.join(dir, n, "mockup.md"))).sort().map(n => {
    const m = readMockup(hub, n);
    return {
      name: n,
      status: m.data.status,
      source: m.data.source,
      snapshot: m.data.snapshot || null,
      base: m.data.base || null,
      rounds: Number(m.data.rounds) || 0,
      decisions: m.decisions.filter(live).length,
      notHarvested: m.decisions.filter(notHarvested).length,
      specs: [...new Set(m.harvests.map(h => h.spec))],
    };
  });
}

export function showMockup(hub, name) {
  const m = readMockup(hub, name);
  const fixture = id => path.join(m.paths.fixtures, `${id}.json`);
  return {
    name,
    ...m.data,
    seed: m.seed,
    files: { dir: m.paths.dir, page: m.paths.page, sources: fs.existsSync(m.paths.layout) ? m.paths.src : m.paths.template, rules: fs.existsSync(m.paths.rules) ? m.paths.rules : null, data: m.paths.data, rounds: m.paths.rounds },
    dependents: dependents(hub, name),
    decisions: m.decisions.filter(live).map(({ id, round, text, specs }) => ({ id, round, rule: text, specs })),
    checks: m.checks.filter(live).map(({ id, round, text, specs }) => ({ id, round, check: text, specs, fixture: fs.existsSync(fixture(id)) ? fixture(id) : null })),
    harvests: m.harvests,
  };
}

// Pick IDs from a list argument: "all" (every live one), "none", or "D1,D2".
function pick(items, arg, prefix, what) {
  const v = String(arg ?? "").trim();
  if (!v) throw new MockupError(`--${what} is required: IDs such as ${prefix}1,${prefix}2, all, or none`);
  if (v === "none") return [];
  if (v === "all") return items.filter(live);
  const ids = v.split(/\s*,\s*/).map(s => s.toUpperCase());
  return ids.map(id => {
    const i = items.find(x => x.id === id);
    if (!i) throw new MockupError(`--${what}: ${id} does not exist`);
    if (!live(i)) throw new MockupError(`--${what}: ${id} is ${i.status}; pick live IDs (alper mockup show)`);
    return i;
  });
}

// Record which part of the mockup goes into a spec. Each picked check needs its fixture:
// fixtures/<C>.json, the smallest data that gives the check's result. The fixtures go into
// the spec folder, so the spec stands alone when the mockup changes or is gone.
export function harvestMockup(hub, name, { spec, decisions, checks, why = null, date = today() }) {
  const m = readMockup(hub, name);
  const sp = specPaths(hub, spec);
  if (!fs.existsSync(sp.dir)) throw new MockupError(`no spec ${spec}`);
  const ds = pick(m.decisions, decisions, "D", "decisions");
  const cs = pick(m.checks, checks, "C", "checks");
  if (!ds.length) throw new MockupError("--decisions picks nothing: a harvest takes at least one live decision");
  const open = m.checks.filter(notHarvested);
  if (!cs.length && open.length && !why) {
    return { ok: false, ask: [`Mockup "${name}" has checks in no harvest: ${open.map(c => `${c.id} (${c.text})`).join("; ")}. Which of them prove the part you harvest? Pass them in --checks, or pass --checks none --why "<reason>".`] };
  }
  const missing = cs.filter(c => !fs.existsSync(path.join(m.paths.fixtures, `${c.id}.json`)));
  if (missing.length) {
    return { ok: false, errors: missing.map(c => `${c.id} has no fixture`), next: missing.map(c => `Write ${path.join(m.paths.fixtures, c.id + ".json")}: ${FIXTURE_SHAPE}, the smallest data that gives "${c.text}". Then run the harvest again.`) };
  }
  const bad = cs.map(c => { try { readFixture(m, c.id); return null; } catch (e) { return e.message; } }).filter(Boolean);
  if (bad.length) return { ok: false, errors: bad };

  const fx = path.join(sp.dir, "fixtures");
  fs.mkdirSync(fx, { recursive: true });
  const copied = cs.map(c => {
    const dest = path.join(fx, `${name}-${c.id}.json`);
    fs.copyFileSync(path.join(m.paths.fixtures, `${c.id}.json`), dest);
    return { id: c.id, check: c.text, fixture: dest };
  });
  for (const i of [...ds, ...cs]) if (!i.specs.includes(spec)) i.specs.push(spec);
  m.harvests.push({ date, spec, decisions: ds.map(d => d.id), checks: cs.map(c => c.id), why: cs.length ? "" : (why || "") });
  writeMockup(m);
  writeSpecChecks(hub, spec);
  const brainstorm = writeBrainstormLinks(hub, spec);
  return {
    ok: true,
    name,
    spec,
    decisions: ds.map(d => ({ id: d.id, rule: d.text })),
    checks: copied,
    checksFile: path.join(fx, "checks.md"),
    brainstorm,
    left: m.decisions.filter(notHarvested).map(d => d.id),
  };
}

// The harvests into one spec, from every mockup: [{ mockup, date, decisions, checks, why }].
export function harvestsFor(hub, spec) {
  return listMockups(hub).flatMap(x => {
    const m = readMockup(hub, x.name);
    return m.harvests.filter(h => h.spec === spec).map(h => ({ ...h, mockup: x.name, page: m.paths.page, source: m.data.source, snapshot: m.data.snapshot || null, rules: h.decisions.map(id => ({ id, text: (m.decisions.find(d => d.id === id) || {}).text || "" })), ruleIds: h.decisions, checkIds: h.checks, checks: h.checks.map(id => ({ id, text: (m.checks.find(c => c.id === id) || {}).text || "" })) }));
  });
}

// <spec>/fixtures/checks.md: every golden check of the spec, with its fixture. The tester reads it.
function writeSpecChecks(hub, spec) {
  const hs = harvestsFor(hub, spec);
  const lines = hs.flatMap(h => h.checks.map(c => `- ${h.mockup}-${c.id}: ${c.text} (fixture: ${h.mockup}-${c.id}.json)`));
  const shape = "Each fixture is { call, args, expect }: the mockup's rule function, its inputs, and its result. A test gives args to the real code's rule and asserts expect.";
  const file = path.join(specPaths(hub, spec).dir, "fixtures", "checks.md");
  fs.writeFileSync(file, `# Golden checks\n\nThe CLI writes this file at each mockup harvest. Each check was verified on the mockup. ${shape} An acceptance check proves each one against the real code.\n\n${[...new Set(lines)].join("\n") || "None."}\n`);
}

// The "## Mockups" section of the spec's brainstorm.md: the CLI owns it.
function writeBrainstormLinks(hub, spec) {
  const file = specPaths(hub, spec).brainstorm;
  if (!fs.existsSync(file)) return null;
  const hs = harvestsFor(hub, spec);
  const text = hs.map(h => `- ${h.mockup} (${h.date}): rules ${h.ruleIds.join(", ")}; checks ${h.checkIds.join(", ") || `none (${h.why})`}. Fixtures in fixtures/.`).join("\n");
  const { data, body } = readDoc(file);
  writeDoc(file, data, setSection(body, "Mockups", text || "None.", "Open questions"));
  return file;
}

// ------------------------------------------------------------------ checks

export const FIXTURE_SHAPE = '{ "call": "<a function of RULES>", "args": [<its inputs>], "expect": <its result>, "tolerance": <optional, default 0.005> }';

export function readFixture(m, id) {
  const file = path.join(m.paths.fixtures, `${id}.json`);
  let f;
  try { f = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new MockupError(`${id}: fixtures/${id}.json is not JSON: ${e.message}`); }
  if (!f || typeof f.call !== "string" || !Array.isArray(f.args) || !("expect" in f)) throw new MockupError(`${id}: fixtures/${id}.json must be ${FIXTURE_SHAPE}`);
  if (f.tolerance !== undefined && !(typeof f.tolerance === "number" && f.tolerance >= 0)) throw new MockupError(`${id}: tolerance must be a number of 0 or more`);
  return f;
}

// Equal values, with numbers equal within tol. Objects and arrays compare by key.
export function close(a, b, tol) {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= tol;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => close(x, b[i], tol));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && close(a[k], b[k], tol));
  }
  return a === b;
}

// The RULES object of src/rules.js (its includes in place), run in a fresh context with no
// require, no file, and no network. A rule that reads the page (document, window) fails here.
export function loadRules(hub, m) {
  if (!fs.existsSync(m.paths.rules)) throw new MockupError(`no src/rules.js in ${m.paths.dir}: put the calculations there, as pure functions in one object, const RULES = { ... }`);
  const code = assemble(hub, m, "rules.js");
  let rules;
  try { rules = vm.runInNewContext(code + "\n;typeof RULES === 'undefined' ? undefined : RULES", {}, { timeout: 5000, filename: "rules.js" }); }
  catch (e) { throw new MockupError(`src/rules.js does not run on its own: ${e.message}`); }
  if (!rules || typeof rules !== "object") throw new MockupError("src/rules.js defines no RULES object: write const RULES = { <name>: function, ... }");
  return rules;
}

// Run each live check's fixture through RULES. ok when every live check has a fixture, and
// every fixture gives its expect.
export function checkMockup(hub, name) {
  const m = readMockup(hub, name);
  const rules = loadRules(hub, m);
  const results = [], missing = [];
  for (const c of m.checks.filter(live)) {
    if (!fs.existsSync(path.join(m.paths.fixtures, `${c.id}.json`))) { missing.push(c.id); continue; }
    let f;
    try { f = readFixture(m, c.id); } catch (e) { results.push({ id: c.id, check: c.text, ok: false, error: e.message }); continue; }
    if (typeof rules[f.call] !== "function") { results.push({ id: c.id, check: c.text, ok: false, error: `RULES has no function "${f.call}"; it has: ${Object.keys(rules).filter(k => typeof rules[k] === "function").join(", ") || "none"}` }); continue; }
    let got;
    try { got = JSON.parse(JSON.stringify(rules[f.call](...f.args)) ?? "null"); }
    catch (e) { results.push({ id: c.id, check: c.text, ok: false, error: `${f.call} threw: ${e.message}` }); continue; }
    const ok = close(got, f.expect, f.tolerance ?? 0.005);
    results.push({ id: c.id, check: c.text, ok, call: f.call, ...(ok ? {} : { got, expect: f.expect }) });
  }
  const failed = results.filter(r => !r.ok).map(r => r.id);
  return {
    ok: !failed.length && !missing.length,
    name,
    passed: results.filter(r => r.ok).map(r => r.id),
    failed,
    missing,
    results: results.filter(r => !r.ok),
    next: [
      ...missing.map(id => `Write ${path.join(m.paths.fixtures, id + ".json")}: ${FIXTURE_SHAPE}.`),
      ...(failed.length ? [`A failed check is a rule that changed or a fixture that is wrong. Tell the developer which, with got and expect. A changed rule goes into the next round as (replaces C…).`] : []),
      ...(missing.length ? [`alper mockup check ${name}`] : []),
    ],
  };
}
