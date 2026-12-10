// PR bodies. /alper:pull-request writes the body of a pull request from any branch to any other
// branch, in one markdown file, and checks it before `gh` sends it out. A hub is optional:
//   - with a hub:    <hub>/.local/prs/<repo>--<head>.md, and the context of the spec,
//                    the repo profile, the glossary, and the ADRs
//   - without a hub: <repo>/.alper-pr-<head>.md, with that pattern in .git/info/exclude,
//                    so the file never reaches a commit
// The file is deleted once the PR is open on GitHub.

import fs from "node:fs";
import path from "node:path";
import { git, isRepo } from "./git.mjs";
import { hubPaths, specPaths, readConfig, readLocalRepos, readProfiles } from "./hub.mjs";
import { scanLines, allowList, describeFindings } from "./secrets.mjs";
import { checkMermaid, markdownItems } from "./mermaid-check.mjs";

export class PrError extends Error {}

// The sections a PR body must have, in this order. Evidence keeps the Merge Danger call
// honest: without it, the reviewer reads only what the agent claims.
export const SECTIONS = ["Summary", "Evidence", "Merge Danger"];
export const EXCLUDE_PATTERN = ".alper-pr-*.md";

export const slugOf = branch => String(branch).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "branch";

// The repo: a name the hub knows, or a path. Returns { dir, name }.
function resolveRepo(hub, ref) {
  const local = hub ? readLocalRepos(hub) : {};
  if (ref && local[ref]) return { dir: path.resolve(local[ref]), name: ref };
  const start = path.resolve(ref || ".");
  if (!fs.existsSync(start) || !isRepo(start)) throw new PrError(`${ref || start} is not a git repo${hub ? " or a repo name in this hub" : ""}`);
  const dir = path.resolve(git(start, ["rev-parse", "--show-toplevel"]).out);
  const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const name = Object.entries(local).find(([, p]) => same(p, dir))?.[0] || null;
  return { dir, name };
}

// The spec whose branch is the head branch (sdd/<spec>/spec, or a milestone branch), or null.
function specOfBranch(hub, head) {
  const m = String(head).match(/^sdd\/([^/]+)\/[^/]+$/);
  if (!m || !hub) return null;
  return fs.existsSync(specPaths(hub, m[1]).dir) ? m[1] : null;
}

const existing = p => (p && fs.existsSync(p) ? p : null);

// Where the body goes, and what the agent reads to write it.
export function prContext({ hub = null, repo = null, head }) {
  if (!head) throw new PrError("name the head branch");
  const r = resolveRepo(hub, repo);
  const slug = slugOf(head);
  let file;
  if (hub) {
    file = path.join(hubPaths(hub).prs, `${r.name || path.basename(r.dir)}--${slug}.md`);
  } else {
    file = path.join(r.dir, `.alper-pr-${slug}.md`);
    excludeLocally(r.dir);
  }
  const spec = specOfBranch(hub, head);
  const hp = hub ? hubPaths(hub) : null;
  const profile = hub && r.name && readProfiles(hub)[r.name] ? path.join(hp.profiles, `${r.name}.yaml`) : null;
  return {
    file,
    hub,
    repo: { dir: r.dir, name: r.name },
    spec: spec ? { id: spec, ...existingSpecFiles(hub, spec) } : null,
    profile: existing(profile),
    glossary: hub ? existing(hp.glossary) : null,
    adr: hub ? existing(hp.adr) : null,
    repoAdr: existing(path.join(r.dir, "docs", "adr")),
    // The hub's knowledge: the rules and ports that the diff touches come from
    // `knowledge impact --repo <name> --diff <base>...<head>`, which needs the repo's hub name.
    knowledge: hub && r.name ? existing(hp.knowledge) : null,
  };
}

function existingSpecFiles(hub, id) {
  const sp = specPaths(hub, id);
  return { spec: existing(sp.spec), brainstorm: existing(sp.brainstorm) };
}

// Add the body's file pattern to the repo's .git/info/exclude, once. That file is local:
// it is never versioned, so the repo's team sees no change.
export function excludeLocally(dir) {
  const rel = git(dir, ["rev-parse", "--git-path", "info/exclude"]).out;
  const file = path.resolve(dir, rel);
  const cur = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (cur.split(/\r?\n/).includes(EXCLUDE_PATTERN)) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, (cur && !cur.endsWith("\n") ? "\n" : "") + EXCLUDE_PATTERN + "\n");
  return true;
}

// Check a body before it leaves the machine: the sections in order, a door, a blast
// radius, and no secret. Returns { ok, problems, findings }.
export function checkBody(text, { config = null, name = "body" } = {}) {
  const body = String(text || "").replace(/\r\n?/g, "\n");
  const problems = [];
  if (!body.trim()) problems.push("the body is empty");

  const heads = [...body.matchAll(/^## +(.+?)\s*$/gm)].map(m => m[1].toLowerCase());
  const missing = SECTIONS.filter(s => !heads.includes(s.toLowerCase()));
  if (missing.length) problems.push(`the body lacks the sections: ${missing.map(s => `## ${s}`).join(", ")}`);
  else {
    const order = SECTIONS.map(s => heads.indexOf(s.toLowerCase()));
    if (order.some((v, i) => i && v < order[i - 1])) problems.push(`the sections are not in this order: ${SECTIONS.join(", ")}`);
  }

  const danger = sectionText(body, "Merge Danger");
  if (danger !== null) {
    const door = danger.match(/^\*\*Door:\*\*\s*(.*)$/im);
    if (!door) problems.push("Merge Danger lacks a **Door:** line");
    else if (!/^(one-way|two-way)\b/i.test(door[1].trim())) problems.push(`the door is "${door[1].trim()}"; write one-way or two-way`);
    const blast = danger.match(/^\*\*Blast Radius:\*\*\s*(.*)$/im);
    if (!blast) problems.push("Merge Danger lacks a **Blast Radius:** line");
    else if (!blast[1].trim() || /^<.*>$/.test(blast[1].trim())) problems.push("the blast radius is empty; name what could break");
  }

  problems.push(...checkMermaid(markdownItems(body, name)));

  const lines = body.split("\n").map((t, i) => ({ file: name, line: i + 1, text: t }));
  const findings = describeFindings(scanLines(lines, [], allowList(config)));
  return { ok: !problems.length && !findings.length, problems, findings };
}

// The text under one "## " heading, up to the next "## " heading, or null.
function sectionText(body, title) {
  const re = new RegExp(`^## +${title.replace(/ /g, " +")}\\s*$`, "im");
  const m = body.match(re);
  if (!m) return null;
  const rest = body.slice(m.index + m[0].length);
  const next = rest.search(/^## +/m);
  return next < 0 ? rest : rest.slice(0, next);
}

export function checkFile(file, { hub = null } = {}) {
  if (!fs.existsSync(file)) throw new PrError(`${file} does not exist`);
  return { file: path.resolve(file), ...checkBody(fs.readFileSync(file, "utf8"), { config: hub ? readConfig(hub) : null, name: path.basename(file) }) };
}
