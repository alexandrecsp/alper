// Cost: what a spec cost to build, an estimate for a new spec, and the budget (brake 7).
// The numbers come from the provider's own usage records (see providers/). A provider
// that cannot read its usage cannot measure, and then brake 7 is off.

import fs from "node:fs";
import path from "node:path";
import { readConfig, listSpecIds, resolveSpecId, specPaths } from "./hub.mjs";
import { loadSpec, allTickets } from "./plan.mjs";
import { getProvider } from "./providers/index.mjs";

// $ for each 1M tokens. A cache write costs 1.25x input (5-minute cache) or 2x input (1-hour cache).
// API list prices; override or add a model with `prices:` in alper.yaml.
export const DEFAULT_PRICES = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};

const IDLE_MS = 5 * 60 * 1000; // a gap longer than this between messages is idle time, not active time
const COST_FILE = "cost.json";

const modelKey = m => String(m).replace(/\[.*\]$/, "");

// Returns the $ of one message, or null when the model has no price.
export function priceOf(model, u, prices = DEFAULT_PRICES) {
  const p = prices[modelKey(model)];
  if (!p) return null;
  const write = u.cache_creation_input_tokens || 0;
  const w1h = Math.min(write, u.cache_creation?.ephemeral_1h_input_tokens || 0);
  return ((u.input_tokens || 0) * p.input + (u.output_tokens || 0) * p.output + (u.cache_read_input_tokens || 0) * p.cacheRead
    + (write - w1h) * p.input * 1.25 + w1h * p.input * 2) / 1e6;
}

// --------------------------------------------------------------- buckets

const bucket = () => ({ usd: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0, times: [] });

function add(b, msg, usd) {
  const u = msg.usage;
  b.usd += usd || 0;
  b.input += u.input_tokens || 0;
  b.output += u.output_tokens || 0;
  b.cacheRead += u.cache_read_input_tokens || 0;
  b.cacheWrite += u.cache_creation_input_tokens || 0;
  b.messages++;
  b.times.push(msg.at);
}

// Active minutes: the gaps between messages, without gaps longer than IDLE_MS.
export function activeMinutes(times) {
  const t = [...times].sort((a, b) => a - b);
  let ms = 0;
  for (let i = 1; i < t.length; i++) { const gap = t[i] - t[i - 1]; if (gap <= IDLE_MS) ms += gap; }
  return ms / 60000;
}

function done(b) {
  const { times, ...rest } = b;
  return { ...rest, usd: Math.round(rest.usd * 1e4) / 1e4, activeMinutes: Math.round(activeMinutes(times) * 10) / 10 };
}

const doneMap = m => Object.fromEntries(Object.entries(m).map(([k, b]) => [k, done(b)]));

// ------------------------------------------------------------ attribution

const PLANNING = ["brainstorm", "spec", "prototype"];

// The spec that one command segment worked on, or null.
function segmentSpec(hub, seg) {
  if (seg.command === "build" || PLANNING.includes(seg.command)) {
    const tok = seg.args.split(/\s+/)[0];
    if (tok && !tok.startsWith("--")) { try { return resolveSpecId(hub, tok); } catch {} }
    // /alper:brainstorm takes free text, and creates the spec during the segment.
    return seg.mentions[0] || null;
  }
  return null;
}

// The milestone windows, from the phase changes that the CLI records in each milestone file.
function windows(spec) {
  const out = [];
  for (const m of spec.milestones) {
    const log = (Array.isArray(m.data.phases) ? m.data.phases : []).map(p => ({ phase: p.phase, at: Date.parse(p.at) })).filter(p => !Number.isNaN(p.at)).sort((a, b) => a.at - b.at);
    if (!log.length) continue;
    const spans = log.map((p, i) => ({ phase: p.phase, from: p.at, to: i + 1 < log.length ? log[i + 1].at : p.phase === "done" ? p.at : Infinity }));
    out.push({ id: m.id, from: log[0].at, to: spans[spans.length - 1].to, spans });
  }
  return out;
}

function place(wins, at, segFrom, segTo) {
  for (const w of wins) for (const s of w.spans) if (at >= s.from && at < s.to) return { ms: w.id, phase: s.phase };
  // Outside every window, in the same command segment: the orchestrator's work before
  // the first phase change (resume, branches) or after the last one (the report).
  const before = wins.filter(w => w.to <= at && w.to >= segFrom).pop();
  if (before) return { ms: before.id, phase: "end" };
  const after = wins.find(w => w.from > at && w.from < segTo);
  if (after) return { ms: after.id, phase: "start" };
  return null;
}

// ------------------------------------------------------------------ cost

// Measure one spec from the provider's records. Never throws on missing records.
export function specCost(hub, specId, { env = process.env } = {}) {
  const config = readConfig(hub);
  const provider = getProvider(config, env);
  const base = { spec: specId, provider: provider.name, measuredAt: new Date().toISOString() };
  if (!provider.canMeasure) return { ...base, canMeasure: false, reason: provider.reason };
  const read = provider.sessions(hub, listSpecIds(hub));
  if (!read.ok) return { ...base, canMeasure: false, reason: read.reason };

  const prices = { ...DEFAULT_PRICES, ...(config.prices || {}) };
  const spec = loadSpec(hub, specId);
  const wins = windows(spec);
  const total = bucket(), planning = bucket(), build = bucket(), unattributed = bucket();
  const models = {}, agents = {}, milestones = {};
  const unknown = new Set();
  let sessions = 0;

  for (const s of read.sessions) {
    const segs = s.segments.map((g, i) => ({ ...g, to: i + 1 < s.segments.length ? s.segments[i + 1].start : Infinity, spec: segmentSpec(hub, g) }));
    let touched = false;
    for (const msg of s.messages) {
      const seg = segs.filter(g => g.start <= msg.at).pop();
      if (!seg || seg.spec !== specId) continue;
      touched = true;
      const usd = priceOf(msg.model, msg.usage, prices);
      if (usd === null) unknown.add(modelKey(msg.model));
      add(total, msg, usd);
      add(models[modelKey(msg.model)] ??= bucket(), msg, usd);
      add(agents[msg.agent] ??= bucket(), msg, usd);
      if (seg.command !== "build") { add(planning, msg, usd); continue; }
      add(build, msg, usd);
      const at = place(wins, msg.at, seg.start, seg.to);
      if (!at) { add(unattributed, msg, usd); continue; }
      const m = milestones[at.ms] ??= { total: bucket(), phases: {}, agents: {} };
      add(m.total, msg, usd);
      add(m.phases[at.phase] ??= bucket(), msg, usd);
      add(m.agents[msg.agent] ??= bucket(), msg, usd);
    }
    if (touched) sessions++;
  }

  return {
    ...base,
    canMeasure: true,
    logs: read.dir,
    sessions,
    total: done(total),
    planning: done(planning),
    build: done(build),
    milestones: Object.fromEntries(Object.entries(milestones).sort().map(([k, m]) => [k, { total: done(m.total), phases: doneMap(m.phases), agents: doneMap(m.agents) }])),
    unattributed: done(unattributed),
    models: doneMap(models),
    agents: doneMap(agents),
    unknownModels: [...unknown],
  };
}

export const costFile = (hub, specId) => path.join(specPaths(hub, specId).dir, COST_FILE);

export function readCostFile(hub, specId) {
  try { return JSON.parse(fs.readFileSync(costFile(hub, specId), "utf8")); } catch { return null; }
}

// Measure, and keep the result in the spec folder for status, the dashboard, and estimates.
// With no records for the spec, the last result stays: Claude Code deletes old session logs,
// so cost.json is the lasting history.
export function measure(hub, specId, opts) {
  const c = specCost(hub, specId, opts);
  if (c.canMeasure && c.sessions > 0) fs.writeFileSync(costFile(hub, specId), JSON.stringify(c, null, 2) + "\n");
  else if (c.canMeasure && readCostFile(hub, specId)) return { ...readCostFile(hub, specId), kept: "no records now; this is the last measured cost" };
  return c;
}

// -------------------------------------------------------------- estimate

// An estimate for the build of a spec, from the build cost of each ticket in the hub's
// other measured specs. No history: no estimate. Planning is not included.
export function estimate(hub, specId) {
  const tickets = allTickets(loadSpec(hub, specId)).length;
  const history = listSpecIds(hub).filter(id => id !== specId).map(id => {
    const c = readCostFile(hub, id);
    const built = allTickets(loadSpec(hub, id)).filter(t => t.status === "done").length;
    if (!c || !c.canMeasure || !c.build?.usd || !built) return null;
    return { spec: id, tickets: built, buildUsd: c.build.usd, perTicket: Math.round(c.build.usd / built * 100) / 100 };
  }).filter(Boolean);
  if (!history.length) return { spec: specId, tickets, history, note: "No history yet. Run alper cost on a built spec in this hub first." };
  const per = history.map(h => h.perTicket).sort((a, b) => a - b);
  const median = per.length % 2 ? per[(per.length - 1) / 2] : (per[per.length / 2 - 1] + per[per.length / 2]) / 2;
  const r = n => Math.round(n * 100) / 100;
  return {
    spec: specId, tickets, history,
    perTicket: { low: per[0], median: r(median), high: per[per.length - 1] },
    usd: { low: r(per[0] * tickets), median: r(median * tickets), high: r(per[per.length - 1] * tickets) },
    note: "Build only. Planning (brainstorm, prototypes, spec) is not included.",
  };
}

// ---------------------------------------------------------------- budget

const num = v => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

export function budgetLimits(config) {
  const b = config.budget || {};
  return { milestoneUsd: num(b.milestone?.usd), milestoneMinutes: num(b.milestone?.activeMinutes), specUsd: num(b.spec?.usd) };
}

// Brake 7. { on: false, reason } when no budget is set or the provider cannot measure.
// Otherwise { on: true, over, reasons, used, limits }. `extra` adds to this milestone's
// budget for the check only (unblock --budget checks before it writes).
export function budgetStatus(hub, specId, msId, { extra = {}, env } = {}) {
  const L = budgetLimits(readConfig(hub));
  if (Object.values(L).every(v => v === null)) return { on: false, reason: "no budget in alper.yaml" };
  const c = measure(hub, specId, { env });
  if (!c.canMeasure) return { on: false, reason: `${c.reason}; brake 7 is off`, warning: true };
  const spec = loadSpec(hub, specId);
  const extraOf = m => m?.data?.budgetExtra || {};
  const ms = spec.milestones.find(m => m.id === msId);
  const msExtra = { usd: (extraOf(ms).usd || 0) + (extra.usd || 0), minutes: (extraOf(ms).minutes || 0) + (extra.minutes || 0) };
  const specExtra = spec.milestones.reduce((a, m) => a + (extraOf(m).usd || 0), 0) + (extra.usd || 0);
  const mc = c.milestones[msId]?.total || { usd: 0, activeMinutes: 0 };
  const used = { milestoneUsd: mc.usd, milestoneMinutes: mc.activeMinutes, specUsd: c.total.usd };
  const limits = {
    milestoneUsd: L.milestoneUsd === null ? null : L.milestoneUsd + msExtra.usd,
    milestoneMinutes: L.milestoneMinutes === null ? null : L.milestoneMinutes + msExtra.minutes,
    specUsd: L.specUsd === null ? null : L.specUsd + specExtra,
  };
  const reasons = [];
  const $ = n => `$${n.toFixed(2)}`;
  if (limits.milestoneUsd !== null && used.milestoneUsd > limits.milestoneUsd) reasons.push(`${msId} cost ${$(used.milestoneUsd)}; its budget is ${$(limits.milestoneUsd)}`);
  if (limits.milestoneMinutes !== null && used.milestoneMinutes > limits.milestoneMinutes) reasons.push(`${msId} ran ${used.milestoneMinutes} active minutes; its budget is ${limits.milestoneMinutes}`);
  if (limits.specUsd !== null && used.specUsd > limits.specUsd) reasons.push(`${specId} cost ${$(used.specUsd)}; its budget is ${$(limits.specUsd)}`);
  return { on: true, over: reasons.length > 0, reasons, used, limits };
}

// ------------------------------------------------------------------ text

export function costText(c) {
  if (!c.canMeasure) return `Cost of ${c.spec}: not available (${c.reason}).`;
  const $ = n => `$${n.toFixed(2)}`;
  const line = (label, b) => `${label.padEnd(14)} ${$(b.usd).padStart(8)}  ${String(b.activeMinutes).padStart(6)} min  ${b.messages} messages`;
  const L = [`Cost of ${c.spec} · ${c.provider} · ${c.sessions} sessions · measured ${c.measuredAt.slice(0, 16).replace("T", " ")}`, ""];
  L.push(line("total", c.total), line("  planning", c.planning), line("  build", c.build));
  for (const [id, m] of Object.entries(c.milestones)) {
    L.push(line(`    ${id}`, m.total));
    L.push(`${" ".repeat(19)}${Object.entries(m.phases).map(([p, b]) => `${p} ${$(b.usd)}`).join(" · ")}`);
  }
  if (c.unattributed.messages) L.push(line("    no milestone", c.unattributed), `${" ".repeat(19)}(build work outside the recorded phase times; milestones built before Alper recorded them land here)`);
  L.push("", "By model:", ...Object.entries(c.models).map(([k, b]) => `  ${k.padEnd(20)} ${$(b.usd).padStart(8)}  out ${Math.round(b.output / 1000)}k  cache read ${(b.cacheRead / 1e6).toFixed(1)}M`));
  L.push("", "By agent:", ...Object.entries(c.agents).sort((a, b) => b[1].usd - a[1].usd).map(([k, b]) => `  ${k.padEnd(28)} ${$(b.usd).padStart(8)}`));
  if (c.unknownModels.length) L.push("", `No price for: ${c.unknownModels.join(", ")}. Add them under prices: in alper.yaml; their tokens count, their $ do not.`);
  L.push("", "API list prices. On a subscription plan, this is what the API would charge, not what you pay.");
  return L.join("\n");
}
