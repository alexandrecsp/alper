// The Workshop view: the spec list, the spec head, the overview with its milestone and
// tickets, and the clicks inside the main panel.
import { brainstormDoc, followUpsDoc, msMore, specDoc, ticketDoc } from "./docs.js";
import { drawGraph } from "./graph.js";
import { renderHub } from "./hub.js";
import { LIVE } from "./live.js";
import { drawMermaid } from "./mermaid.js";
import { ORB } from "./orb.js";
import { msOpen, setMsOpen, setView, view } from "./prefs.js";
import { go, isHub, openMs, route } from "./route.js";
import { loadAfterReload, readScroll, writeScroll } from "./scroll.js";
import { HUB, LIM, SPECS } from "./store.js";
import { $, PHASES, SPEC_STATE, STATUS, allTickets, esc, glyph, msGlyph, short, specNum, stOf, usd, when } from "./util.js";

let lastMainKey = null;

export async function render(first) {
  $("hubname").textContent = HUB.name;
  $("updated").textContent = HUB.updated;
  if (isHub()) { renderHub(); return; }
  const r = route();
  if (!r.spec) {
    renderNav(null);
    $("main").innerHTML = `<div class="empty" style="margin-top:20px">This hub has no specs yet. Run <span class="mono">/alper:brainstorm</span>.</div>`;
    ORB.show(null);
    return;
  }
  const { spec, ms, t, doc } = r;
  const mainKey = [spec.id, doc === "spec" || !ms ? "" : ms.id, doc === "ticket" ? t.id : "", doc || "overview"].join("|");
  const before = readScroll();
  const target = first ? loadAfterReload() : {
    main: mainKey === lastMainKey ? before.main : [0, 0],
    graph: mainKey === lastMainKey ? before.graph : null
  };

  renderNav(spec);
  $("main").innerHTML = header(r) + (doc === "spec" ? specDoc(r) : doc === "brainstorm" ? brainstormDoc(r) : doc === "followups" ? followUpsDoc(r) : doc === "ticket" ? ticketDoc(r) : overview(r));
  bindMain(r);
  const was = ORB.spec();
  ORB.show(spec);
  if (!first && was !== spec.id) LIVE.paint();
  // Link the selection to the ball: a milestone picked in the hash (a tab, the path, a table row),
  // or the open ticket. With no milestone in the hash, the page picked one by itself: no highlight.
  const picked = decodeURIComponent(location.hash.slice(1)).split("/").filter(Boolean).length >= 2;
  ORB.select(doc === "ticket" && t ? "t:" + ms.id + "/" + t.id : picked && ms && !doc ? "m:" + ms.id : null);
  writeScroll(target);
  lastMainKey = mainKey;

  await drawMermaid();           // diagrams change the height, so set the scroll again
  writeScroll(target);
}

function renderNav(cur) {
  $("specs").innerHTML = SPECS.map(s => {
    const st = SPEC_STATE[s.state] || SPEC_STATE.planning;
    return `<button class="spec-item ${s === cur ? "on" : ""}" data-spec="${esc(s.id)}" title="${esc(s.id + " · " + s.title)}">
      <div class="id">${esc(specNum(s.id))}</div><div class="st">${glyph(st.g)}${st.label}</div></button>`;
  }).join("") || `<div class="faint" style="padding:0 20px">None.</div>`;
  document.querySelectorAll("[data-spec]").forEach(b => b.onclick = () => go(SPECS.find(x => x.id === b.dataset.spec)));
}

// The spec's repos grouped by base branch, with the number of tickets in each repo.
export function specRepoGroups(spec) {
  const bases = spec.bases || {}, tk = {};
  for (const m of spec.milestones) for (const t of m.tickets) tk[t.repo] = (tk[t.repo] || 0) + 1;
  const repos = [...new Set([...Object.keys(bases), ...Object.keys(tk)])].sort();
  const groups = {};
  for (const r of repos) (groups[bases[r] || "no base"] ??= []).push(r);
  return { repos, tk, groups: Object.entries(groups).sort((a, b) => b[1].length - a[1].length) };
}
export function specRepos(spec) {
  const { repos, tk, groups } = specRepoGroups(spec);
  if (!repos.length) return "";
  return `<div class="spec-repos">${groups.map(([b, rs], i) => `
    ${i === 0 ? `<span class="lb">Repos <span class="mono">${repos.length}</span></span>` : ""}
    <span class="rg-b" title="Base branch">${esc(b)}</span>
    <span class="rg-r">${rs.map(r => `<span class="rchip" title="${tk[r] || 0} tickets">${esc(r)}${tk[r] ? `<i>${tk[r]}</i>` : ""}</span>`).join("")}</span>`).join("")}
  </div>`;
}
const lvlHead = (k, id, x) => `<div class="lvl-h"><span class="k">${k}</span>${id ? `<span class="id">${id}</span>` : ""}<span class="rule"></span>${x ? `<span class="x">${x}</span>` : ""}</div>`;

function header({ spec, ms, t, doc }) {
  const path = doc === "ticket" ? `<button data-nav="ms-ov">${esc(specNum(spec.id))}</button><span>/</span><button data-nav="ms-doc">${ms.id}</button><span>/</span><b>${t.id}</b>` : "";
  return `
  <div class="spec-head">
    <h1><span class="mono" title="${esc(spec.id)}">${esc(specNum(spec.id))}</span>${esc(spec.title)}</h1>
    <div class="meta">
      <span>key <b>${esc(spec.key || "—")}</b></span>
      <span title="The spec branch has this name in every repo">branch <b>${esc(spec.branch)}</b></span>
      <span>stage <b>${esc(spec.stage)}</b></span>
    </div>
    ${specRepos(spec)}
  </div>
  <div class="viewbar">
    <button data-nav="overview" class="${!doc ? "on" : ""}">Overview</button>
    ${spec.brainstorm ? `<button data-nav="brainstorm" class="${doc === "brainstorm" ? "on" : ""}">Brainstorm${spec.brainstorm.stats.openQuestions ? ` <span class="bs-open mono" title="Open questions">${spec.brainstorm.stats.openQuestions}</span>` : ""}</button>` : ""}
    <button data-nav="spec" class="${doc === "spec" ? "on" : ""}">Spec</button>
    <button data-nav="followups" class="${doc === "followups" ? "on" : ""}">Follow-ups${spec.followUps.length ? ` <span class="faint mono">${spec.followUps.length}</span>` : ""}</button>
    <div class="path">${path}</div>
  </div>`;
}

export function stopBanner(spec) {
  const stop = spec.milestones.find(m => m.stopReason);
  if (!stop) return "";
  const sr = stop.stopReason;
  const tk = sr.ticket ? stop.tickets.find(x => x.id === sr.ticket) : null;
  return `
  <div class="stop" role="alert">
    ${glyph("blk")}
    <div class="t">Stopped · Brake ${esc(sr.brake)} · ${stop.id}${sr.ticket ? ` · ${esc(sr.ticket)} ${tk ? esc(tk.repo) : ""}` : ""} · phase ${esc(stop.phase)}</div>
    <div class="why">${esc(String(sr.text).split("\n")[0])}</div>
    <div class="next">Resolve the cause. For a ticket stop, clear <span class="mono">stopReason</span> and reset the counter in the ticket file. Then run <span class="mono">/alper:build</span> to resume.</div>
    ${tk ? `<div class="acts"><button class="btn" data-jumpdoc="${stop.id}/${tk.id}">Read ticket</button></div>` : `<div class="acts"><button class="btn" data-msjump="${stop.id}">Read milestone</button></div>`}
  </div>`;
}

/* ---------------- Overview ---------------- */
function overview({ spec, ms }) {
  const all = spec.milestones.flatMap(m => m.tickets);
  const n = k => all.filter(x => x.status === k).length;
  const done = n("done"), blocked = n("blocked"), run = n("in-progress"), todo = n("todo");
  const squashed = spec.milestones.filter(m => m.phase === "done").length;
  const stops = spec.milestones.filter(m => m.stopReason);
  const unverified = spec.milestones.filter(m => m.verified === "unverified").length;
  const segBar = parts => {
    const tot = parts.reduce((a, p) => a + p[0], 0) || 1;
    return `<div class="seg">${parts.filter(p => p[0]).map(p => `<i style="flex:${p[0] / tot};background:${p[1]}"></i>`).join("")}</div>`;
  };
  let h = stopBanner(spec);
  h += `<section class="lvl">${lvlHead("Spec", esc(specNum(spec.id)))}
  <div class="tiles">
    <div class="tile"><div class="lb">Tickets</div>
      <div><div class="v">${done}<small>/${all.length}</small></div>
      ${segBar([[done, "var(--done)"], [run, "var(--run)"], [blocked, "var(--stop)"], [todo, "var(--line-2)"]])}</div></div>
    <div class="tile"><div class="lb">Milestones squashed</div>
      <div><div class="v">${squashed}<small>/${spec.milestones.length}</small></div>
      ${segBar(spec.milestones.map(m => [1, m.phase === "done" ? "var(--done)" : m.stopReason ? "var(--stop)" : m.phase !== "pending" ? "var(--run)" : "var(--line-2)"]))}</div></div>
    <div class="tile"><div class="lb">Stops</div>
      <div class="v" style="${stops.length ? "color:var(--stop)" : ""}">${stops.length}</div>
      <div class="sub">${stops.length ? "brake " + stops.map(m => esc(m.stopReason.brake)).join(", ") : "none"}</div></div>
    <div class="tile"><div class="lb">Unverified</div>
      <div class="v">${unverified}</div><div class="sub">milestones with no automatic check</div></div>
    <div class="tile click" data-nav="followups" title="Open the follow-ups"><div class="lb">Follow-ups</div>
      <div class="v">${spec.followUps.length}</div><div class="sub">deferred by the judge</div></div>
    ${costTile(spec, segBar)}
  </div></section>`;
  if (!ms) {
    return h + `<div class="lvl"><div class="empty">No breakdown yet (stage <span class="mono">${esc(spec.stage)}</span>). Run <span class="mono">/alper:spec</span> to write the spec and its milestones.</div></div>`;
  }
  h += `<section class="lvl">${lvlHead("Milestone", ms.id, `${squashed}/${spec.milestones.length} squashed`)}
  <div class="tabs">${spec.milestones.map(m =>
    `<button class="tab ${m === ms ? "on" : ""}" data-ms="${m.id}">${glyph(msGlyph(m))}<span class="mono">${m.id}</span><span class="lb">${m.stopReason ? "stopped" : esc(m.phase)}</span></button>`
  ).join("")}</div>`;
  h += msPanel(spec, ms, true);
  h += `<div class="lvl-rail">`;
  h += `<section class="lvl">${lvlHead("Tickets", ms.id, `${ms.tickets.filter(x => x.status === "done").length}/${ms.tickets.length} done`)}${graphBlock(ms)}</section>`;
  h += `<section class="lvl">${lvlHead("Review", ms.id, `judge round ${ms.judgeRounds}/${LIM.judgeRounds}`)}${reviewBlock(ms)}</section>`;
  h += `</div></section>`;
  return h;
}

// The cost is the last one that alper cost measured (cost.json), not a live number: the tile says when.
function costTile(spec, segBar) {
  const c = spec.cost, limit = (HUB.budget || {}).specUsd;
  const tip = `API list prices. Measured by alper cost ${spec.id}; it runs at each milestone end and at the build end.`;
  if (!c) return `<div class="tile" title="${esc(tip)}"><div class="lb">Cost</div>
      <div class="v faint">—</div><div class="sub">not measured · run <span class="mono">alper cost ${esc(spec.id)}</span></div></div>`;
  const over = limit != null && c.usd > limit;
  return `<div class="tile" title="${esc(tip)}"><div class="lb">Cost</div>
      <div><div class="v" style="${over ? "color:var(--stop)" : ""}">${usd(c.usd)}${limit != null ? `<small>/${usd(limit)}</small>` : ""}</div>
      ${segBar([[c.planningUsd, "var(--ink-3)"], [c.buildUsd, "var(--run)"]])}</div>
      <div class="sub">planning ${usd(c.planningUsd)} · build ${usd(c.buildUsd)}<br><span class="faint">measured ${esc(when(c.measuredAt))}</span></div></div>`;
}

function msCost(spec, ms) {
  const c = spec.cost && spec.cost.milestones[ms.id];
  if (!c) return "";
  const limit = (HUB.budget || {}).milestoneUsd;
  const over = limit != null && c.usd > limit;
  return ` · <span style="${over ? "color:var(--stop)" : ""}" title="measured ${esc(when(spec.cost.measuredAt))} · ${c.activeMinutes} active min">${usd(c.usd)}${limit != null ? ` of ${usd(limit)}` : ""}</span>`;
}

function msPanel(spec, ms, withRead) {
  const pi = PHASES.indexOf(ms.phase);
  const bar = PHASES.map((p, i) => {
    let c = "";
    if (ms.phase === "done") c = "all";
    else if (pi >= 0 && i < pi) c = "past";
    else if (i === pi) c = "now" + (ms.stopReason ? " halt" : "");
    return `<div class="${c}" title="${p}"></div>`;
  }).join("");
  const names = pi >= 0
    ? `<span class="now">${ms.stopReason ? "stopped in " : ""}${ms.phase}</span><span class="faint mono"> · ${pi + 1}/${PHASES.length}</span>${pi < PHASES.length - 1 ? `<span class="faint"> · next ${PHASES[pi + 1]}</span>` : ""}`
    : `<span class="${ms.stopReason ? "now" : "faint"}">${ms.stopReason ? "stopped in " : ""}pending</span>`;
  const meter = (k, v, max) => `<div class="meter ${v >= max ? "limit" : ""}"><span class="k">${k}</span>
    <span class="boxes">${Array.from({ length: max }, (_, i) => `<i class="${i < v ? "on" : ""}"></i>`).join("")}</span><span class="n">${v}/${max}</span></div>`;
  const sq = Object.entries(ms.squash || {});
  const squash = sq.length
    ? sq.map(([r, s]) => `<div class="mono" style="font-size:12px"><span class="muted">${esc(r)}</span> ${esc(short(s))}</div>`).join("")
    : `<div class="faint">not squashed</div>`;
  const verified = ms.verified === "yes" ? `${glyph("done")} verified`
    : ms.verified === "unverified" ? `<span title="${esc(ms.unverifiedReason || "")}">${glyph("todo")} unverified</span>`
    : ms.verified === "review" || ms.check === "review" ? `<span class="faint">review only</span>`
    : `<span class="faint">not run</span>`;
  const [k, ...rest] = (ms.acceptance.summary || "—").split(" · ");
  const acc = rest.length
    ? `<div class="val" style="font-size:11.5px;color:var(--ink-2)">${esc(k)}</div><div class="mono" style="font-size:12px;overflow-wrap:anywhere;margin-top:2px">${esc(rest.join(" · "))}</div>`
    : `<div class="val faint">${esc(k)}</div>`;
  return `
  <div class="ms">
    <div class="ms-top">
      <div><div class="lb">${ms.id} · ${ms.tickets.length} tickets${msCost(spec, ms)}</div><h2 style="margin-top:4px">${esc(ms.title)}</h2></div>
      <div style="display:flex;align-items:center;gap:14px"><span class="mono muted" style="font-size:12px">${esc(ms.branch)}</span>
      ${withRead ? `<button class="btn" data-nav="ms-toggle" aria-expanded="${msOpen}">${msOpen ? "Hide milestone" : "Read milestone"}</button>` : ""}</div>
    </div>
    <div class="ms-grid">
      <div class="ms-cell"><div class="lb">Phase</div><div class="phases">${bar}</div><div class="phase-names">${names}</div></div>
      <div class="ms-cell"><div class="lb">Brakes</div>${meter("judge rounds", ms.judgeRounds, LIM.judgeRounds)}${meter("acceptance fix", ms.acceptanceFixRounds, LIM.acceptanceFixRounds)}</div>
      <div class="ms-cell"><div class="lb">Acceptance</div>${acc}<div class="val" style="display:flex;align-items:center;gap:8px">${verified}</div></div>
      <div class="ms-cell"><div class="lb">Squash</div><div class="val">${squash}</div></div>
    </div>
    ${withRead && msOpen ? msMore(spec, ms) : ""}
  </div>`;
}

function graphBlock(ms) {
  return `
  <div>
    <div class="graph-head">
      <div class="toggle"><button data-view="graph" class="${view === "graph" ? "on" : ""}">Graph</button><button data-view="table" class="${view === "table" ? "on" : ""}">Table</button></div>
      <div class="legend">${Object.values(STATUS).map(s => `<span>${glyph(s.g)}${s.label}</span>`).join("")}</div>
    </div>
    ${!ms.tickets.length ? `<div class="empty">No tickets.</div>` : view === "graph" ? `<div class="graph-wrap"><div class="graph" id="graph"></div></div>` : ticketTable(ms)}
  </div>`;
}

function ticketTable(ms) {
  return `<div class="tbl attached"><table>
    <thead><tr><th>Ticket</th><th>Repo</th><th>Behavior</th><th>Status</th><th>Blocked by</th><th>Attempts</th><th>Commit</th></tr></thead>
    <tbody>${ms.tickets.map(t => {
      const s = stOf(t.status);
      return `<tr class="click" data-t="${t.id}"><td class="mono">${t.id}</td><td class="mono">${esc(t.repo)}</td><td>${esc(t.title)}</td>
        <td><span style="display:inline-flex;align-items:center;gap:6px">${glyph(s.g)}${s.label}</span></td>
        <td class="mono muted">${esc(t.blockedBy.join(", ")) || "—"}</td><td class="mono">${t.attempts}/${LIM.attempts}</td><td class="mono muted">${esc(short(t.commit)) || "—"}${t.commitOk === false ? ` <span class="warn">missing</span>` : ""}</td></tr>`;
    }).join("")}</tbody></table></div>`;
}

function reviewBlock(ms) {
  if (!ms.review.length) return `<div class="empty">${ms.phase === "reviewing" ? "Reviews are running." : "No review yet. The review starts after the acceptance check passes."}</div>`;
  return `<div class="tbl ftbl"><table>
    <thead><tr><th>ID</th><th>Axis</th><th>Finding</th><th>Verdict</th><th>Reason</th><th>Fix</th></tr></thead>
    <tbody>${ms.review.map(f => `<tr class="${f.verdict ? "v-" + esc(f.verdict) : ""}"><td class="mono nw">${esc(f.id)}</td><td class="muted nw">${esc(f.axis)}</td><td>${f.html.finding}</td>
      <td class="nw">${f.verdict ? `<span class="verdict ${esc(f.verdict)}">${esc(f.verdict)}</span>` : `<span class="faint">—</span>`}</td><td class="why">${f.html.reason || `<span class="faint">—</span>`}</td><td class="mono muted nw">${esc(short(f.fix)) || "—"}</td></tr>`).join("")}
    </tbody></table></div>`;
}

function bindMain(r) {
  const { spec, ms, t, doc } = r;
  const main = $("main");
  const navs = {
    overview: () => go(spec, ms, t),
    spec: () => go(spec, ms, t, "spec"),
    brainstorm: () => go(spec, ms, t, "brainstorm"),
    followups: () => go(spec, ms, t, "followups"),
    "ms-toggle": () => { setMsOpen(!msOpen); render(); },
    "ms-doc": () => openMs(spec, ms),
    "ms-ov": () => go(spec, ms, t)
  };
  main.querySelectorAll("[data-nav]").forEach(b => b.onclick = navs[b.dataset.nav]);
  main.querySelectorAll("[data-ms]").forEach(b => b.onclick = () => go(spec, spec.milestones.find(m => m.id === b.dataset.ms)));
  // A render rebuilds the tab strip at scroll 0: scroll it so the open milestone shows.
  main.querySelectorAll(".tabs").forEach(s => {
    const on = s.querySelector(".tab.on");
    if (on && on.offsetLeft + on.offsetWidth > s.clientWidth) s.scrollLeft = on.offsetLeft - (s.clientWidth - on.offsetWidth) / 2;
  });
  main.querySelectorAll("[data-msdoc]").forEach(b => b.onclick = () => openMs(spec, spec.milestones.find(m => m.id === b.dataset.msdoc)));
  main.querySelectorAll("[data-msjump]").forEach(b => b.onclick = () => openMs(spec, spec.milestones.find(m => m.id === b.dataset.msjump)));
  main.querySelectorAll("[data-tdoc]").forEach(b => b.onclick = () => go(spec, ms, ms.tickets.find(x => x.id === b.dataset.tdoc), "ticket"));
  main.querySelectorAll("[data-view]").forEach(b => b.onclick = () => { setView(b.dataset.view); render(); });
  main.querySelectorAll("[data-jumpdoc]").forEach(b => b.onclick = () => {
    const [mid, tid] = b.dataset.jumpdoc.split("/"); const m = spec.milestones.find(x => x.id === mid);
    go(spec, m, m.tickets.find(x => x.id === tid), "ticket");
  });
  main.querySelectorAll("[data-t]").forEach(row => row.onclick = () => go(spec, ms, ms.tickets.find(x => x.id === row.dataset.t), "ticket"));
  main.querySelectorAll("[data-toc]").forEach(b => b.onclick = () => {
    const h = $(b.dataset.toc); if (h) main.scrollTop += h.getBoundingClientRect().top - main.getBoundingClientRect().top - 16;
  });
  if (!ms) return;
  if (doc === "ticket") {
    const near = new Set([...t.blockedBy, t.id, ...allTickets(spec).filter(x => x.t.blockedBy.includes(t.id)).map(x => x.t.id)]);
    drawGraph(spec, allTickets(spec).filter(x => near.has(x.t.id)).map(x => x.t), t, doc);
  } else if (view === "graph" && $("graph")) drawGraph(spec, ms.tickets, t, doc);
}
