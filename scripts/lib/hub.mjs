import fs from "node:fs";
import path from "node:path";
import { parseYaml, stringifyYaml } from "./yaml.mjs";

// ------------------------------------------------------------------ layout
// The hub layout lives here, and only here. To move specs out of .local/,
// change SPECS_DIR.

export const CONFIG_FILE = "alper.yaml";
export const PROFILES_DIR = "repos";
export const GLOSSARY_FILE = "GLOSSARY.md";
export const ADR_DIR = "docs/adr";
export const LOCAL_DIR = ".local";
export const LOCAL_REPOS_FILE = ".local/repos.yaml";
export const SPECS_DIR = ".local/specs";
export const OLD_DASHBOARD_DIR = ".local/dashboard"; // the page that older versions wrote; `dashboard up` removes it
export const ARCHIVE_DIR = ".local/archive";
export const HANDOFFS_DIR = ".local/handoffs"; // handoffs not about one spec; a spec's own go in its folder, under handoffs/
export const PRS_DIR = ".local/prs"; // PR bodies that /alper:pull-request wrote; deleted once the PR is open
export const REPORTS_DIR = ".local/reports"; // HTML documents that `alper html build` wrote for a person to read
export const KNOWLEDGE_DIR = "knowledge"; // versioned: the ontology (<context>.yaml files and contexts.yaml), shared with the team

export const DEFAULTS = {
  product: "",
  keyPattern: "",
  keyFormat: "{key}: {subject}",
  ceiling: 6,
  maxParallelTracks: 3,
  roundCap: 7,
  models: {},
  dashboard: { refresh: 10 },
};

export function specPaths(hub, specId) {
  const dir = path.join(hub, SPECS_DIR, specId);
  return {
    dir,
    spec: path.join(dir, "spec.md"),
    brainstorm: path.join(dir, "brainstorm.md"),
    followUps: path.join(dir, "follow-ups.md"),
    prototypes: path.join(dir, "prototypes"),
    milestones: path.join(dir, "milestones"),
    handoffs: path.join(dir, "handoffs"),
  };
}

export function milestonePaths(hub, specId, msId) {
  const dir = path.join(specPaths(hub, specId).milestones, msId);
  return {
    dir,
    milestone: path.join(dir, "milestone.md"),
    acceptance: path.join(dir, "acceptance"),
    review: path.join(dir, "review.md"),
    tickets: path.join(dir, "tickets"),
  };
}

export const ticketPath = (hub, specId, msId, tId) => path.join(milestonePaths(hub, specId, msId).tickets, `${tId}.md`);

export function hubPaths(hub) {
  return {
    hub,
    config: path.join(hub, CONFIG_FILE),
    profiles: path.join(hub, PROFILES_DIR),
    glossary: path.join(hub, GLOSSARY_FILE),
    adr: path.join(hub, ADR_DIR),
    local: path.join(hub, LOCAL_DIR),
    localRepos: path.join(hub, LOCAL_REPOS_FILE),
    specs: path.join(hub, SPECS_DIR),
    handoffs: path.join(hub, HANDOFFS_DIR),
    prs: path.join(hub, PRS_DIR),
    reports: path.join(hub, REPORTS_DIR),
    knowledge: path.join(hub, KNOWLEDGE_DIR),
  };
}

// ------------------------------------------------------------------- find

export class HubError extends Error {}

export function findHub(start = process.cwd()) {
  if (process.env.ALPER_HUB) return path.resolve(process.env.ALPER_HUB);
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, CONFIG_FILE))) return dir;
    const up = path.dirname(dir);
    if (up === dir) throw new HubError(`No ${CONFIG_FILE} found from ${start} upward. Run /alper:setup, or pass --hub <path>.`);
    dir = up;
  }
}

// ----------------------------------------------------------------- config

export function readConfig(hub) {
  const file = path.join(hub, CONFIG_FILE);
  const raw = fs.existsSync(file) ? parseYaml(fs.readFileSync(file, "utf8")) || {} : {};
  return { ...DEFAULTS, ...raw, models: raw.models || {}, dashboard: { ...DEFAULTS.dashboard, ...(raw.dashboard || {}) } };
}

export function readProfiles(hub) {
  const dir = path.join(hub, PROFILES_DIR);
  if (!fs.existsSync(dir)) return {};
  const out = {};
  for (const f of fs.readdirSync(dir).filter(f => /\.ya?ml$/.test(f)).sort()) {
    const p = parseYaml(fs.readFileSync(path.join(dir, f), "utf8")) || {};
    const name = p.name || f.replace(/\.ya?ml$/, "");
    out[name] = normalizeProfile({ ...p, name });
  }
  return out;
}

export function normalizeProfile(p) {
  return {
    name: p.name,
    remote: p.remote || "",
    checks: { types: null, lint: null, tests: null, ...(p.checks || {}) },
    testMode: p.testMode || "default",
    architecture: p.architecture || "",
    commitPrefix: p.commitPrefix || "",
    commitTypes: p.commitTypes || ["feat", "fix", "refactor", "test", "docs", "chore", "build", "ci", "perf", "style"],
    adrDir: p.adrDir || "docs/adr",
    theme: p.theme || null,
  };
}

export function readLocalRepos(hub) {
  const file = path.join(hub, LOCAL_REPOS_FILE);
  return fs.existsSync(file) ? parseYaml(fs.readFileSync(file, "utf8")) || {} : {};
}

export function writeLocalRepos(hub, map) {
  const file = path.join(hub, LOCAL_REPOS_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, stringifyYaml(map));
}

export function repoPath(hub, repo) {
  const p = readLocalRepos(hub)[repo];
  if (!p) throw new HubError(`Repo "${repo}" has no local path in ${LOCAL_REPOS_FILE}. Run /alper:setup.`);
  return path.resolve(hub, p);
}

export function loadHub(start) {
  const hub = findHub(start);
  return { hub, config: readConfig(hub), profiles: readProfiles(hub), local: readLocalRepos(hub) };
}

// ------------------------------------------------------------------ IDs

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,10}[a-z0-9])?$/;
export const SPEC_ID_RE = /^(\d{3})-([a-z0-9](?:[a-z0-9-]{0,10}[a-z0-9])?)$/;

export function checkSlug(slug) {
  const errors = [];
  if (!slug) errors.push("slug is empty");
  else {
    if (slug.length > 12) errors.push(`slug "${slug}" has ${slug.length} characters; the limit is 12`);
    if (!/^[a-z0-9-]+$/.test(slug)) errors.push(`slug "${slug}" may use only a-z, 0-9, and -`);
    if (/^-|-$/.test(slug)) errors.push(`slug "${slug}" may not start or end with -`);
  }
  return errors;
}

export function listSpecIds(hub) {
  const dir = path.join(hub, SPECS_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(d => SPEC_ID_RE.test(d) && fs.statSync(path.join(dir, d)).isDirectory()).sort();
}

// Archived specs keep their numbers, so a new spec never reuses an archived ID.
export function listArchivedIds(hub) {
  const dir = path.join(hub, ARCHIVE_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(d => SPEC_ID_RE.test(d)).sort();
}

export function nextSpecId(hub, slug) {
  const errors = checkSlug(slug);
  if (errors.length) throw new HubError(errors.join("; "));
  const nums = [...listSpecIds(hub), ...listArchivedIds(hub)].map(id => Number(id.slice(0, 3)));
  const n = nums.length ? Math.max(...nums) + 1 : 1;
  if (n > 999) throw new HubError("no free spec number left (999 used)");
  return String(n).padStart(3, "0") + "-" + slug;
}

export function resolveSpecId(hub, ref) {
  const ids = listSpecIds(hub);
  if (!ref) {
    if (ids.length === 1) return ids[0];
    throw new HubError(ids.length ? `Name a spec: ${ids.join(", ")}` : "The hub has no specs yet.");
  }
  if (ids.includes(ref)) return ref;
  const hit = ids.filter(id => id.startsWith(ref + "-") || id.slice(4) === ref);
  if (hit.length === 1) return hit[0];
  throw new HubError(`No spec "${ref}". Specs: ${ids.join(", ") || "none"}`);
}
