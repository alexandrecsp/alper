// Handoffs. A handoff is one markdown file that lets a fresh session pick up a side task
// that came up in the middle of a phase (for example a plugin fix found during a build).
// It lives in the hub's .local/, never in a commit:
//   - about a spec:       .local/specs/<spec>/handoffs/<date>-<slug>.md
//   - about anything else: .local/handoffs/<date>-<slug>.md (`from` names the spec it came from)
// A handoff is pending until a session picks it up and marks it consumed.

import fs from "node:fs";
import path from "node:path";
import { HANDOFFS_DIR, specPaths, listSpecIds, checkSlug, readConfig } from "./hub.mjs";
import { formatDoc, readDoc, updateDoc } from "./frontmatter.mjs";
import { scanLines, allowList, describeFindings } from "./secrets.mjs";

export class HandoffError extends Error {}

// The sections a handoff must have. "Assumed" keeps beliefs apart from facts: the next
// agent does not check what it reads, so a belief written as a fact becomes a false premise.
export const SECTIONS = ["Goal", "Verified", "Assumed", "Next step", "Suggested skills"];

const today = () => new Date().toISOString().slice(0, 10);

export function handoffDir(hub, specId) {
  return specId ? specPaths(hub, specId).handoffs : path.join(hub, HANDOFFS_DIR);
}

export function missingSections(body) {
  const have = new Set([...String(body).matchAll(/^## +(.+?)\s*$/gm)].map(m => m[1].toLowerCase()));
  return SECTIONS.filter(s => !have.has(s.toLowerCase()));
}

// Write a handoff. Refuses a bad slug, a missing section, or a secret, and then writes nothing.
export function writeHandoff(hub, { slug, body, spec = null, from = null, phase = null, focus = null, date = today() }) {
  const errors = checkSlug(slug);
  if (errors.length) throw new HandoffError(errors.join("; "));
  const text = String(body || "").replace(/\r\n?/g, "\n").trim();
  if (!text) throw new HandoffError("the handoff body is empty; pass it on stdin");
  const missing = missingSections(text);
  if (missing.length) throw new HandoffError(`the handoff lacks the sections: ${missing.map(s => `## ${s}`).join(", ")}`);

  const dir = handoffDir(hub, spec);
  let name = `${date}-${slug}`;
  for (let n = 2; fs.existsSync(path.join(dir, `${name}.md`)); n++) name = `${date}-${slug}-${n}`;
  const file = path.join(dir, `${name}.md`);
  const rel = path.relative(hub, file).replace(/\\/g, "/");

  const data = { created: date, spec: spec || null, from: from || null, phase: phase || null, focus: focus || null, consumed: null };
  const doc = formatDoc(data, "\n" + text + "\n");
  const findings = scanLines(doc.split("\n").map((t, i) => ({ file: rel, line: i + 1, text: t })), [], allowList(readConfig(hub)));
  if (findings.length) {
    const e = new HandoffError(`the handoff holds what looks like a secret; redact it and write again`);
    e.findings = describeFindings(findings);
    throw e;
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, doc);
  return { file, name, spec: spec || null, from: from || null };
}

// Every handoff in the hub, newest first. Archived specs are not read.
// spec: only the handoffs in that spec's folder. about: the handoffs about a spec, in its
// folder (spec) or written from it (from), wherever they are. phase: only that phase.
export function listHandoffs(hub, { spec = null, about = null, phase = null, all = false, now = Date.now() } = {}) {
  const dirs = spec ? [[spec, handoffDir(hub, spec)]] : [[null, handoffDir(hub, null)], ...listSpecIds(hub).map(id => [id, handoffDir(hub, id)])];
  const out = [];
  for (const [id, dir] of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".md"))) {
      const file = path.join(dir, f);
      const { data } = readDoc(file);
      if (!all && data.consumed) continue;
      const created = String(data.created || "");
      const t = Date.parse(created);
      out.push({
        name: f.replace(/\.md$/, ""),
        file,
        spec: id,
        from: data.from || null,
        phase: data.phase || null,
        focus: data.focus || null,
        created,
        ageDays: Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / 86400000)),
        consumed: data.consumed || null,
      });
    }
  }
  return out
    .filter(h => !about || h.spec === about || h.from === about)
    .filter(h => !phase || h.phase === phase)
    .sort((a, b) => (b.created + b.name).localeCompare(a.created + a.name));
}

// Find one handoff by its name or its file path.
export function findHandoff(hub, ref) {
  if (!ref) throw new HandoffError("name a handoff");
  const all = listHandoffs(hub, { all: true });
  const abs = path.resolve(ref);
  const hit = all.filter(h => h.file === abs || h.name === ref || h.name.startsWith(ref));
  if (hit.length === 1) return hit[0];
  if (!hit.length) throw new HandoffError(`no handoff "${ref}". Run: alper handoff list --all`);
  throw new HandoffError(`"${ref}" matches ${hit.length} handoffs: ${hit.map(h => h.name).join(", ")}`);
}

export function readHandoff(hub, ref) {
  const h = findHandoff(hub, ref);
  return { ...h, text: fs.readFileSync(h.file, "utf8") };
}

export function consumeHandoff(hub, ref, { date = today() } = {}) {
  const h = findHandoff(hub, ref);
  if (h.consumed) throw new HandoffError(`handoff ${h.name} was consumed on ${h.consumed}`);
  updateDoc(h.file, { consumed: date });
  return { ...h, consumed: date };
}

