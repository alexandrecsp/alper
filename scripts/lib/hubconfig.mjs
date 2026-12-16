// Review and change the hub's alper.yaml. Setup's review mode uses these, so a hub made
// by an older Alper learns about new options, and nobody edits alper.yaml by hand.

import fs from "node:fs";
import path from "node:path";
import { parseYaml, stringifyYaml, parseScalar } from "./yaml.mjs";
import { CONFIG_FILE, readConfig, readProfiles, readLocalRepos, listSpecIds, hubPaths } from "./hub.mjs";
import { loadSpec } from "./plan.mjs";
import { measure } from "./cost.mjs";
import { getProvider } from "./providers/index.mjs";
import { detectRepo } from "./detect.mjs";

export class ConfigError extends Error {}

// Every option of alper.yaml, with what it does. The first seven are always written by hub-init.
export const OPTIONS = {
  product: "The product name",
  keyPattern: "The commit key, a regex; empty means no key",
  keyFormat: "Where the key goes: {key} and {subject}",
  maxParallelTracks: "The most builders that run at once, each in its own repo (default 3)",
  roundCap: "The most questions in one round; alper ask moves the rest to the next round (default 7)",
  models: "A model for each agent, to override its default",
  dashboard: "Dashboard settings (refresh, in seconds)",
  provider: "The AI tool that runs Alper; empty means Claude Code when the CLI runs inside it",
  budget: "Information only, never a stop: milestone.usd, milestone.activeMinutes, spec.usd; alper budget, the frontier, and the dashboard show the cost against it",
  prices: "$ for each 1M tokens, to override or add a model",
  secrets: "The secret scan: allow, a list of path globs that alper commit and hub-commit do not scan",
};

const TEXT_OPTIONS = ["product", "keyPattern", "keyFormat", "provider"];

const readRaw = hub => {
  const file = path.join(hub, CONFIG_FILE);
  return fs.existsSync(file) ? parseYaml(fs.readFileSync(file, "utf8")) || {} : {};
};

// The package script that a check command runs ("npm run lint:check" -> "lint:check", "pnpm test" -> "test").
const scriptOf = cmd => {
  const m = String(cmd || "").match(/^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)\b/);
  return m && !["install", "exec", "dlx", "x"].includes(m[1]) ? m[1] : null;
};

const packageScripts = dir => {
  try { return JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).scripts || {}; } catch { return null; }
};

const up = (n, step = 1) => Math.ceil(n / step) * step;

// With no measured spec yet. About twice the average milestone and spec of the first real
// product that Alper built; a starting point, not a measure of this product.
export const DEFAULT_BUDGET = { milestone: { usd: 10 }, spec: { usd: 50 } };

// A budget to show the cost against. It measures each spec first, so setup needs no manual step.
// From measured specs: twice the largest milestone, and 1.5 times the largest spec (a spec
// built before Alper recorded phase times gives its average milestone). No measured spec:
// DEFAULT_BUDGET. A provider that cannot measure: no suggestion, since the budget shows nothing.
export function suggestBudget(hub, { env } = {}) {
  const provider = getProvider(readConfig(hub), env);
  if (!provider.canMeasure) return { suggestion: null, reason: `${provider.reason}; a budget shows nothing` };
  let ms = 0, spec = 0, from = 0, basis = "largest milestone";
  for (const id of listSpecIds(hub)) {
    const c = measure(hub, id, { env });
    if (!c || !c.canMeasure || !c.total?.usd) continue;
    from++;
    spec = Math.max(spec, c.total.usd);
    const per = Object.values(c.milestones || {}).map(m => m.total.usd);
    if (per.length) ms = Math.max(ms, ...per);
    else {
      const n = loadSpec(hub, id).milestones.length;
      if (n && c.build?.usd) { ms = Math.max(ms, c.build.usd / n); basis = "average milestone (no phase times)"; }
    }
  }
  if (!from) return { suggestion: { ...DEFAULT_BUDGET, from: 0, basis: "default: no measured spec in this hub yet" } };
  return { suggestion: { milestone: { usd: up(ms * 2) }, spec: { usd: up(spec * 1.5, 5) }, from, basis } };
}

// What the hub has, what it lacks, and what changed in its repos since setup.
export function reviewConfig(hub, opts = {}) {
  const raw = readRaw(hub);
  // Hub sanitization needs only the repos and the missing options: it skips the cost measure.
  const budget = opts.budget === false ? { suggestion: null, reason: "not measured (--no-budget)" } : suggestBudget(hub, opts);
  const local = readLocalRepos(hub);
  const repos = Object.values(readProfiles(hub)).map(p => {
    const dir = local[p.name] ? path.resolve(hub, local[p.name]) : null;
    if (!dir || !fs.existsSync(dir)) return { name: p.name, path: dir, checked: false, note: "no local path on this machine" };
    const det = detectRepo(dir).checks;
    const scripts = packageScripts(dir);
    const changed = [];
    for (const k of ["types", "lint", "tests"]) {
      // A check the profile lacks, which the repo now has.
      if (!p.checks[k] && det[k]) changed.push({ check: k, kind: "new", profile: null, detected: det[k] });
      // A check whose package script is gone. A different command that still runs is the developer's choice.
      const s = scriptOf(p.checks[k]);
      if (s && scripts && !(s in scripts)) changed.push({ check: k, kind: "gone", profile: p.checks[k], detected: det[k] || null });
    }
    return { name: p.name, path: dir, checked: true, changed };
  });
  // Keys that Alper no longer reads, such as ceiling. Remove each with config-set <key>=null.
  const stale = Object.keys(raw).filter(k => !OPTIONS[k]);
  // The output contract's ask: one question for each thing that changed, with its
  // recommendation and the command that applies it.
  const ask = [
    ...stale.map(k => `alper.yaml has "${k}", which Alper no longer reads. Remove it? Recommended: yes, with alper config-set ${k}=null.`),
    ...repos.flatMap(r => !r.checked
      ? [`Repo ${r.name} has no local path on this machine. Where is its clone? Then run alper repo-path ${r.name} <path>.`]
      : r.changed.map(c => c.kind === "new"
        ? `Repo ${r.name} now has a ${c.check} check (${c.detected}) that its profile lacks. Add it? Recommended: yes, with alper profile-set ${r.name} "checks.${c.check}=${c.detected}".`
        : `Repo ${r.name}'s ${c.check} check (${c.profile}) calls a package script that no longer exists. ${c.detected ? `Use ${c.detected}? Recommended: yes, with alper profile-set ${r.name} "checks.${c.check}=${c.detected}".` : `Which command replaces it? Then run alper profile-set ${r.name} "checks.${c.check}=<command>", or "checks.${c.check}=null" to remove it.`}`)),
  ];
  return {
    config: readConfig(hub),
    missing: Object.keys(OPTIONS).filter(k => !(k in raw)).map(k => ({ key: k, what: OPTIONS[k] })),
    stale,
    ask,
    suggestedBudget: budget.suggestion,
    ...(budget.reason ? { budgetNote: budget.reason } : {}),
    repos,
  };
}

// Set keys in alper.yaml: "roundCap=7", "budget.milestone.usd=10". A value of null removes the key.
// The comment lines at the top of the file stay; other comments do not survive a write.
export function setConfig(hub, pairs) {
  const file = path.join(hub, CONFIG_FILE);
  if (!fs.existsSync(file)) throw new ConfigError(`no ${CONFIG_FILE} in ${hub}; run hub-init first`);
  const text = fs.readFileSync(file, "utf8");
  const header = text.split(/\r?\n/).filter((l, i, a) => a.slice(0, i + 1).every(x => /^\s*#/.test(x))).join("\n");
  const raw = parseYaml(text) || {};
  const changed = [];
  for (const pair of pairs) {
    const i = pair.indexOf("=");
    if (i < 1) throw new ConfigError(`expected key=value, got "${pair}"`);
    const keys = pair.slice(0, i).split(".");
    const text = pair.slice(i + 1);
    // Text options take the value as written: "{key}: {subject}" is text, not a YAML map.
    const value = TEXT_OPTIONS.includes(keys[0]) && text !== "null" ? text : parseScalar(text);
    // A key that Alper no longer reads (stale) can only be removed.
    const stale = !OPTIONS[keys[0]] && keys.length === 1 && value === null && keys[0] in raw;
    if (!OPTIONS[keys[0]] && !stale) throw new ConfigError(`"${keys[0]}" is not an alper.yaml option: ${Object.keys(OPTIONS).join(", ")}`);
    if (!stale) check(keys, value);
    let node = raw;
    for (const k of keys.slice(0, -1)) node = (node[k] && typeof node[k] === "object") ? node[k] : (node[k] = {});
    const last = keys[keys.length - 1];
    if (value === null) delete node[last]; else node[last] = value;
    changed.push({ key: keys.join("."), value });
  }
  prune(raw);
  fs.writeFileSync(file, (header ? header + "\n" : "") + stringifyYaml(raw));
  return { file, changed, config: readConfig(hub) };
}

function check(keys, value) {
  const key = keys.join(".");
  if (key === "keyPattern" && value) { try { new RegExp(String(value)); } catch (e) { throw new ConfigError(`keyPattern is not a valid regex: ${e.message}`); } }
  if (key === "keyFormat" && value && !(String(value).includes("{key}") && String(value).includes("{subject}"))) throw new ConfigError("keyFormat must hold {key} and {subject}");
  if (key === "roundCap" && value !== null && !(Number.isInteger(value) && value > 0)) throw new ConfigError("roundCap must be a whole number above 0");
  if (key === "maxParallelTracks" && value !== null && !(Number.isInteger(value) && value > 0)) throw new ConfigError("maxParallelTracks must be a whole number above 0");
  if (keys[0] === "secrets") {
    if (!["secrets", "secrets.allow"].includes(key)) throw new ConfigError("secrets takes secrets.allow");
    if (key === "secrets.allow" && value !== null && !(Array.isArray(value) && value.every(v => typeof v === "string" && v))) throw new ConfigError("secrets.allow must be a list of path globs, for example [test/fixtures/**]");
  }
  if (keys[0] === "budget") {
    const ok = ["budget.milestone.usd", "budget.milestone.activeMinutes", "budget.spec.usd", "budget", "budget.milestone", "budget.spec"];
    if (!ok.includes(key)) throw new ConfigError(`budget takes ${ok.slice(0, 3).join(", ")}`);
    if (keys.length === 3 && value !== null && !(typeof value === "number" && value > 0)) throw new ConfigError(`${key} must be a number above 0`);
  }
}

// Drop maps that a removal left empty, so "budget.spec.usd=null" leaves no empty "spec:".
function prune(o) {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      prune(v);
      if (!Object.keys(v).length && k !== "models") delete o[k];
    }
  }
}

// Keys a repo profile may change through the CLI. The profile is versioned and shared,
// so agents never edit it by hand: the orchestrator records a new test command here.
export const PROFILE_KEYS = ["checks.types", "checks.lint", "checks.tests", "testMode", "architectureDoc"];

// Set keys in repos/<repo>.yaml: "checks.tests=npm test". A check of null removes the command.
// The comment lines at the top of the file stay; other comments do not survive a write.
export function setProfile(hub, repo, pairs) {
  const file = path.join(hubPaths(hub).profiles, `${repo}.yaml`);
  if (!fs.existsSync(file)) throw new ConfigError(`repo "${repo}" has no profile; run repo-add first`);
  const text = fs.readFileSync(file, "utf8");
  const header = text.split(/\r?\n/).filter((l, i, a) => a.slice(0, i + 1).every(x => /^\s*#/.test(x))).join("\n");
  const raw = parseYaml(text) || {};
  const changed = [];
  for (const pair of pairs) {
    const i = pair.indexOf("=");
    if (i < 1) throw new ConfigError(`expected key=value, got "${pair}"`);
    const key = pair.slice(0, i), text = pair.slice(i + 1).trim();
    if (!PROFILE_KEYS.includes(key)) throw new ConfigError(`"${key}" is not a profile key you can set: ${PROFILE_KEYS.join(", ")}`);
    // A command is text as written: "npm test" stays one string, "null" or empty removes it.
    const value = text === "" || text === "null" ? null : text;
    if (key === "testMode" && !["default", "no-tests"].includes(value)) throw new ConfigError("testMode must be default or no-tests");
    if (key === "testMode") raw.testMode = value;
    else if (key === "architectureDoc") {
      // A path from the repo root, with forward slashes, inside the repo.
      const doc = (value || "").replace(/\\/g, "/").replace(/^\.\//, "");
      if (doc && (doc.startsWith("/") || /^[a-z]:/i.test(doc) || doc.split("/").includes(".."))) throw new ConfigError("architectureDoc is a path from the repo root, inside the repo");
      raw.architectureDoc = doc;
    } else (raw.checks = raw.checks && typeof raw.checks === "object" ? raw.checks : {})[key.split(".")[1]] = value;
    changed.push({ key, value });
  }
  fs.writeFileSync(file, (header ? header + "\n" : "") + stringifyYaml(raw));
  return { file, changed, profile: readProfiles(hub)[repo] };
}
