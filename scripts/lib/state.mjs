// The state reader. It reads the hub's .local/ files and git, and builds one
// state object. Both /alper:status (text) and the dashboard (HTML) render
// this one object, so the two always show the same data.

import fs from "node:fs";
import path from "node:path";
import { readConfig, readProfiles, readLocalRepos, listSpecIds, hubPaths, specPaths } from "./hub.mjs";
import { loadSpec, LIMITS, PHASES, msRepos } from "./plan.mjs";
import { readReview, readFollowUps } from "./ops.mjs";
import { sections, readDoc } from "./frontmatter.mjs";
import { commitFacts, isRepo, head as gitHead, currentBranch, git as runGit } from "./git.mjs";
import { readCostFile, budgetLimits } from "./cost.mjs";
import { listHandoffs } from "./handoff.mjs";
import { knowledgeState } from "./knowledge.mjs";
import { brainstormStats } from "./brainstorm.mjs";

const asList = v => (Array.isArray(v) ? v : []);

// The cost that alper cost last measured, in short. null when it never ran.
function shortCost(c) {
  if (!c || !c.canMeasure) return null;
  return {
    usd: c.total.usd, planningUsd: c.planning.usd, buildUsd: c.build.usd, activeMinutes: c.total.activeMinutes, measuredAt: c.measuredAt, provider: c.provider,
    milestones: Object.fromEntries(Object.entries(c.milestones || {}).map(([k, m]) => [k, { usd: m.total.usd, activeMinutes: m.total.activeMinutes }])),
  };
}

const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function newestMtime(dir) {
  let best = 0;
  if (!fs.existsSync(dir)) return best;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "dashboard") continue;
    const p = path.join(dir, e.name);
    best = Math.max(best, e.isDirectory() ? newestMtime(p) : fs.statSync(p).mtimeMs);
  }
  return best;
}

export const stamp = ms => {
  if (!ms) return "—";
  const d = new Date(ms), p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

function readAcceptance(dir) {
  if (!fs.existsSync(dir)) return { kind: null, summary: "not written yet", files: [] };
  const files = fs.readdirSync(dir).filter(f => fs.statSync(path.join(dir, f)).isFile()).sort();
  const out = { kind: null, summary: "", files: [] };
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    if (f === "check.md") {
      const { data, body } = readDoc(path.join(dir, f));
      out.kind = data.kind || null;
      out.summary = data.kind === "e2e" ? `e2e · ${data.repo ? data.repo + ": " : ""}${data.command || ""}`
        : data.kind === "script" ? `script · ${data.command || data.file || ""}`
        : data.kind === "unverified" ? `unverified · ${data.reason || ""}` : "";
      out.files.unshift({ name: f, text: body.trim(), markdown: true });
    } else out.files.push({ name: f, text: text.replace(/\s+$/, "") });
  }
  if (!out.summary) out.summary = files.length ? files.join(", ") : "not written yet";
  return out;
}

function protoLinks(sp) {
  const links = [];
  if (fs.existsSync(sp.prototypes)) {
    for (const name of fs.readdirSync(sp.prototypes).sort()) {
      const v = path.join(sp.prototypes, name, "verdict.md");
      if (!fs.existsSync(v)) continue;
      const { data, body } = readDoc(v);
      const verdict = (sections(body).find(s => s.title.toLowerCase() === "verdict") || {}).text || "";
      const file = data.where !== "repo" && data.final ? path.join(sp.prototypes, name, String(data.final)) : null;
      links.push({ kind: `prototype · ${data.branch || "ui"}`, label: name, question: data.question || "", verdict: verdict.split("\n")[0], branch: data.where === "repo" ? `${data.repo || ""} ${data.protoBranch || ""}`.trim() : "", file: file && fs.existsSync(file) ? file : v, verdictFile: v });
    }
  }
  return links;
}

// A section is empty when only template hints were in it: comments (sections() drops them)
// or a table with a header and no rows.
const emptySection = text => {
  const lines = text.split("\n").filter(l => l.trim());
  return !lines.length || (lines.length <= 2 && lines.every(l => /^\s*\|/.test(l)));
};

// The brainstorm record, for the dashboard's Brainstorm view. null when the spec has none.
function readBrainstorm(hub, file) {
  if (!fs.existsSync(file)) return null;
  const { data, body } = readDoc(file);
  const secs = sections(body).filter(x => x.title && !emptySection(x.text)).map(x => ({ id: "b-" + slug(x.title), title: x.title, md: x.text }));
  return {
    file: path.relative(hub, file).replace(/\\/g, "/"),
    phase: data.phase || null,
    started: data.started ? String(data.started) : null,
    greenfield: typeof data.greenfield === "boolean" ? data.greenfield : null,
    whatConfirmed: data.whatConfirmed === true,
    sections: secs,
    stats: brainstormStats(secs),
  };
}

// The hub's ADRs, from the fixed format of templates/adr.md:
// "# <number>. <title>" and "Date: <d> · Status: <s> · Spec: <id>".
function readAdrs(hub, dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => /\.md$/i.test(f) && !/^readme\.md$/i.test(f)).sort().map(f => {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    const head = (text.match(/^#\s+(.+)$/m) || [])[1] || f.replace(/\.md$/i, "");
    const field = k => ((text.match(new RegExp(`(?:^|·)\\s*${k}:\\s*([^·\\n]+)`, "im")) || [])[1] || "").trim() || null;
    return { file: path.relative(hub, path.join(dir, f)).replace(/\\/g, "/"), title: head.trim(), date: field("Date"), status: field("Status"), spec: field("Spec") };
  });
}

// The glossary: its markdown and the number of rows in its table of terms.
function readGlossary(hub, file) {
  if (!fs.existsSync(file)) return null;
  const md = fs.readFileSync(file, "utf8").replace(/^# .*\n?/, "").trim();
  const rows = md.split("\n").filter(l => /^\s*\|/.test(l)).length;
  return { file: path.relative(hub, file).replace(/\\/g, "/"), md, terms: Math.max(0, rows - 2) };
}

// Where a repo's working copy is: its branch and its last commit. null when git cannot read it.
function repoGit(dir) {
  const r = runGit(dir, ["log", "-1", "--format=%h%x09%cI%x09%s"], { allowFail: true });
  if (!r.ok) return null;
  const [sha, date, ...subject] = r.out.split("\t");
  return { branch: currentBranch(dir) || null, sha: sha || null, date: date || null, subject: subject.join("\t") || null };
}

export function specState(spec) {
  if (spec.milestones.some(m => m.stopReason)) return "stopped";
  if (spec.milestones.length && spec.milestones.every(m => m.phase === "done")) return "done";
  if (spec.stage !== "approved") return "planning";
  return spec.milestones.some(m => m.phase !== "pending") ? "running" : "approved";
}

export function readState(hub, { git = true } = {}) {
  const config = readConfig(hub);
  const profiles = readProfiles(hub);
  const local = readLocalRepos(hub);
  const hp = hubPaths(hub);
  const repoDir = name => (local[name] ? path.resolve(hub, local[name]) : null);
  const gitOk = {};
  const canGit = name => git && (gitOk[name] ??= !!repoDir(name) && fs.existsSync(repoDir(name)) && isRepo(repoDir(name)));

  // The commits of all tickets and squashes, read with one batch for each repo, not with
  // git processes for each ticket: the dashboard server reads the state on each refresh.
  const loaded = listSpecIds(hub).map(id => [id, loadSpec(hub, id)]);
  const asked = {};
  const ask = (repo, sha) => { if (sha && canGit(repo)) (asked[repo] ??= []).push(sha); };
  for (const [, s] of loaded) for (const m of s.milestones) {
    for (const [r, sha] of Object.entries(m.squash || {})) ask(r, sha);
    for (const t of m.tickets) ask(t.repo, t.commit);
  }
  const facts = Object.fromEntries(Object.entries(asked).map(([r, shas]) => [r, commitFacts(repoDir(r), shas)]));
  const factOf = (repo, sha) => (sha && facts[repo]?.get(sha)) || null;
  const heads = Object.create(null);

  const specs = loaded.map(([id, s]) => {
    const sp = specPaths(hub, id);
    return {
      id,
      title: s.title || id,
      key: s.key,
      stage: s.stage,
      state: specState(s),
      bases: s.bases,
      branch: `sdd/${id}/spec`,
      file: path.relative(hub, sp.spec).replace(/\\/g, "/"),
      followUps: readFollowUps(sp.followUps),
      handoffs: pendingHandoffs(hub, id),
      cost: shortCost(readCostFile(hub, id)),
      doc: s.exists
        ? sections(s.body)
          .map(x => ({ id: "s-" + slug(x.title || "intro"), title: x.title, md: x.title ? x.text : x.text.replace(/^# .*\n?/, "").trim() }))
          .filter(x => x.title || x.md)
        : null,
      brainstorm: readBrainstorm(hub, sp.brainstorm),
      // Paths from the hub root. The dashboard server serves them under /h/<id>/f/.
      links: protoLinks(sp).map(l => ({ ...l, file: path.relative(hub, l.file).replace(/\\/g, "/"), verdictFile: l.verdictFile && path.relative(hub, l.verdictFile).replace(/\\/g, "/") })),
      milestones: s.milestones.map(m => ({
        id: m.id,
        title: m.title || m.id,
        phase: PHASES.includes(m.phase) ? m.phase : "pending",
        goal: m.goal,
        judgeRounds: m.judgeRounds,
        acceptanceFixRounds: m.acceptanceFixRounds,
        verified: m.verified,
        squash: m.squash || {},
        // The paths that each squash commit touched, with their changed lines, by repo. The live view in the dashboard draws them.
        squashChurn: Object.fromEntries(Object.entries(m.squash || {}).map(([r, sha]) => [r, factOf(r, sha)?.churn || {}])),
        stopReason: m.stopReason,
        unblocks: asList(m.data.unblocks),
        branch: `sdd/${id}/${m.id}`,
        repos: msRepos(m),
        file: path.relative(hub, m.file).replace(/\\/g, "/"),
        sections: sections(m.body).filter(x => x.title).map(x => ({ title: x.title, md: x.text })),
        acceptance: readAcceptance(m.paths.acceptance),
        review: readReview(m.paths.review),
        tickets: m.tickets.map(t => {
          // After a squash, ticket commits live only on deleted branches. git may prune them; that is fine.
          const f = factOf(t.repo, t.commit);
          let ok = t.commit && canGit(t.repo) ? !!f : null;
          if (ok === false && m.phase === "done") ok = null;
          const churn = ok ? f.churn : {};
          return {
            id: t.id,
            repo: t.repo,
            title: t.title || t.id,
            kind: t.kind,
            status: t.status,
            attempts: t.attempts,
            commit: t.commit,
            commitOk: ok,
            commitMessage: ok ? f.message : null,
            files: Object.keys(churn),
            churn,
            stash: t.stash,
            stopReason: t.stopReason,
            unblocks: asList(t.data.unblocks),
            blockedBy: t.blockedBy,
            seam: t.seam,
            criteria: t.criteria,
            file: path.relative(hub, t.file).replace(/\\/g, "/"),
            sections: sections(t.body).filter(x => x.title).map(x => ({ title: x.title, md: x.text })),
          };
        }),
      })),
    };
  });

  return {
    hub: {
      name: config.product || path.basename(hub),
      path: hub,
      updated: stamp(newestMtime(hp.specs)),
      refresh: Number(config.dashboard.refresh) || 10,
      ceiling: config.ceiling,
      limits: LIMITS,
      budget: budgetLimits(config),
      // The Hub view: the hub's own settings and documents.
      keyPattern: config.keyPattern || "",
      keyFormat: config.keyFormat,
      maxParallelTracks: config.maxParallelTracks,
      models: config.models,
      adrs: readAdrs(hub, hp.adr),
      glossary: readGlossary(hub, hp.glossary),
    },
    repos: Object.values(profiles).map(p => ({
      name: p.name, path: local[p.name] || null, remote: p.remote, testMode: p.testMode,
      architecture: p.architecture, commitPrefix: p.commitPrefix, checks: p.checks,
      found: !!repoDir(p.name) && fs.existsSync(repoDir(p.name)),
      git: canGit(p.name) ? repoGit(repoDir(p.name)) : null,
    })),
    handoffs: pendingHandoffs(hub, null),
    specs,
    // The behavior that /alper:knowledge inferred from the code: the dashboard's Knowledge view.
    // Each feature asks for its repo's head: one git call for each repo, not for each feature.
    knowledge: knowledgeState(hp.knowledge, { head: name => (name in heads ? heads[name] : (heads[name] = canGit(name) ? gitHead(repoDir(name)) : null)) }),
  };
}

// Pending handoffs (not consumed), newest first. Status shows them so a side task is not lost.
function pendingHandoffs(hub, specId) {
  return listHandoffs(hub, { spec: specId }).filter(h => h.spec === specId)
    .map(h => ({ name: h.name, created: h.created, focus: h.focus, from: h.from, file: path.relative(hub, h.file).replace(/\\/g, "/") }));
}

// ------------------------------------------------------------- text output

export const GLYPH = { todo: "[ ]", "in-progress": "[~]", done: "[x]", blocked: "[!]" };
export const STATE_LABEL = { stopped: "STOPPED", running: "RUNNING", done: "DONE", planning: "PLANNING", approved: "APPROVED" };

export function counts(spec) {
  const all = spec.milestones.flatMap(m => m.tickets);
  return {
    tickets: all.length,
    done: all.filter(t => t.status === "done").length,
    inProgress: all.filter(t => t.status === "in-progress").length,
    blocked: all.filter(t => t.status === "blocked").length,
    todo: all.filter(t => t.status === "todo").length,
    milestones: spec.milestones.length,
    squashed: spec.milestones.filter(m => m.phase === "done").length,
    stops: spec.milestones.filter(m => m.stopReason).length,
    unverified: spec.milestones.filter(m => m.verified === "unverified").length,
    followUps: spec.followUps.length,
  };
}

export function statusText(state, specId) {
  const L = [];
  const specs = specId ? state.specs.filter(s => s.id === specId) : state.specs;
  L.push(`ALPER · ${state.hub.name} · last write ${state.hub.updated}`);
  const hl = h => `  handoff ${h.name}${h.from ? ` (from ${h.from})` : ""}${h.focus ? `: ${h.focus}` : ""} · ${h.file}`;
  if (!specId && state.handoffs?.length) L.push("", "Pending handoffs (pick up with /alper:handoff pickup):", ...state.handoffs.map(hl));
  if (!specs.length) { L.push("", "No specs. Run /alper:brainstorm."); return L.join("\n"); }
  for (const s of specs) {
    const c = counts(s);
    L.push("", `${s.id}  ${s.title}  [${STATE_LABEL[s.state]}]`);
    L.push(`  key ${s.key || "—"} · branch ${s.branch} · bases ${Object.entries(s.bases).map(([r, b]) => `${r}→${b}`).join(" ") || "—"}`);
    for (const m of s.milestones.filter(m => m.stopReason)) {
      const t = m.tickets.find(x => x.id === m.stopReason.ticket);
      L.push(`  STOP · brake ${m.stopReason.brake} · ${m.id}${m.stopReason.ticket ? ` · ${m.stopReason.ticket}${t ? ` (${t.repo})` : ""}` : ""}: ${String(m.stopReason.text).split("\n")[0]}`);
    }
    L.push(`  tickets ${c.done}/${c.tickets} done · milestones squashed ${c.squashed}/${c.milestones} · stops ${c.stops} · unverified ${c.unverified} · follow-ups ${c.followUps}`);
    for (const h of s.handoffs || []) L.push(hl(h));
    if (s.cost) L.push(`  cost $${s.cost.usd.toFixed(2)} (planning $${s.cost.planningUsd.toFixed(2)} · build $${s.cost.buildUsd.toFixed(2)}) · measured ${s.cost.measuredAt.slice(0, 16).replace("T", " ")} · run alper cost ${s.id} to measure again`);
    for (const m of s.milestones) {
      const g = m.stopReason ? "[!]" : m.phase === "done" ? "[x]" : m.phase === "pending" ? "[ ]" : "[~]";
      L.push("", `  ${m.id} ${g} ${m.phase}${m.stopReason ? " (stopped)" : ""} · ${m.title}`);
      const sq = Object.entries(m.squash).map(([r, x]) => `${r} ${String(x).slice(0, 7)}`).join(" ");
      const mc = s.cost && s.cost.milestones[m.id];
      L.push(`       judge rounds ${m.judgeRounds}/${state.hub.limits.judgeRounds} · acceptance fix ${m.acceptanceFixRounds}/${state.hub.limits.acceptanceFixRounds} · verified ${m.verified || "—"} · squash ${sq || "—"}${mc ? ` · cost $${mc.usd.toFixed(2)}` : ""}${m.unblocks.length ? ` · unblocked ${m.unblocks.length}x` : ""}`);
      L.push(`       acceptance: ${m.acceptance.summary}`);
      for (const t of m.tickets) {
        const sha = t.commit ? String(t.commit).slice(0, 7) + (t.commitOk === false ? " (missing in repo)" : "") : "";
        const by = t.blockedBy.length ? ` ← ${t.blockedBy.join(", ")}` : "";
        L.push(`       ${GLYPH[t.status] || "[?]"} ${t.id} ${t.repo.padEnd(8)} ${t.status.padEnd(11)} ${t.attempts}/${state.hub.limits.attempts}  ${t.title}${by}${sha ? "  " + sha : ""}`);
        if (t.stopReason) L.push(...String(t.stopReason).split("\n").slice(0, 4).map(x => `             ${x}`));
        if (t.stash) L.push(`             stash: ${t.stash}`);
        if (t.unblocks.length) L.push(`             unblocked ${t.unblocks.length}x · last: ${t.unblocks[t.unblocks.length - 1].reason}`);
      }
      const open = m.review.filter(f => !f.verdict).length;
      if (m.review.length) L.push(`       review: ${m.review.length} findings · fix ${m.review.filter(f => f.verdict === "fix").length} · defer ${m.review.filter(f => f.verdict === "defer").length} · reject ${m.review.filter(f => f.verdict === "reject").length}${open ? ` · no verdict ${open}` : ""}`);
    }
  }
  return L.join("\n");
}
