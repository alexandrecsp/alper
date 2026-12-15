// The documents of the Workshop: spec, brainstorm record, follow-ups, milestone details,
// and ticket. Large parts load from doc.json when a view shows them.
import { HUB, LIM } from "./store.js";
import { $, STATUS, esc, glyph, msGlyph, short, stOf } from "./util.js";
import { render, specRepoGroups, stopBanner } from "./workshop.js";

/* ---------------- Spec document ---------------- */
export function specDoc({ spec }) {
  if (!spec.doc) return `<div class="doc"><div class="empty">spec.md is not written yet (stage <span class="mono">${esc(spec.stage)}</span>).${spec.brainstorm ? ` <button class="lnk" data-nav="brainstorm">Read the brainstorm</button>` : ""}</div>${linksBlock(spec)}</div>`;
  return `
  <article class="doc">
    <div class="doc-kind"><span class="lb">Spec</span><span class="lb faint">${esc(spec.file)}</span></div>
    <h1>${esc(spec.title)}</h1>
    <div class="facts">
      <div><span class="lb">Key</span><b>${esc(spec.key || "—")}</b></div>
      <div><span class="lb">Spec branch</span><b>${esc(spec.branch)}</b></div>
      <div><span class="lb">Base ← repos</span><b>${specRepoGroups(spec).groups.map(([b, rs]) => `${esc(b)} ← ${esc(rs.join(", "))}`).join("<br>") || "—"}</b></div>
      <div><span class="lb">Milestones</span><b>${spec.milestones.map(m => m.id).join("  ") || "—"}</b></div>
    </div>
    ${specToc(spec)}
    ${spec.doc.map(s => `${s.title ? `<h2 id="${esc(s.id)}">${esc(s.title)}</h2>` : ""}<div class="md">${s.html}</div>`).join("")}
    ${linksBlock(spec)}
    <h2 id="s-milestone-list">Milestones <span class="n">${spec.milestones.length}</span></h2>
    ${spec.milestones.length ? `<div class="tbl"><table><thead><tr><th>Milestone</th><th>Slice</th><th>Phase</th><th>Tickets</th></tr></thead>
      <tbody>${spec.milestones.map(m => `<tr class="click" data-msdoc="${m.id}"><td class="mono">${m.id}</td><td>${esc(m.title)}</td>
        <td><span style="display:inline-flex;align-items:center;gap:6px">${glyph(msGlyph(m))}${m.stopReason ? "stopped" : esc(m.phase)}</span></td><td class="mono">${m.tickets.length}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">No milestones yet.</div>`}
  </article>`;
}

/* ---------------- Brainstorm record ---------------- */
// The rounds are question cards (built by the renderer); the other sections are markdown.
export function brainstormDoc({ spec }) {
  const b = spec.brainstorm, st = b.stats;
  const yesNo = v => v === true ? "yes" : v === false ? "no" : "—";
  const toc = b.sections.map(s => `<button data-toc="${esc(s.id)}">${esc(s.title)}</button>`).join("");
  return `
  <article class="doc bs">
    <div class="doc-kind"><span class="lb">Brainstorm</span><span class="lb faint">${esc(b.file)}</span></div>
    <h1>${esc(spec.title)}</h1>
    <div class="facts">
      <div><span class="lb">Phase</span><b>${esc(b.phase || "—")}</b></div>
      <div><span class="lb">What confirmed</span><b>${yesNo(b.whatConfirmed)}</b></div>
      <div><span class="lb">Greenfield</span><b>${yesNo(b.greenfield)}</b></div>
      <div><span class="lb">Started</span><b>${esc(b.started || "—")}</b></div>
      <div><span class="lb">Rounds</span><b>${st.rounds}</b></div>
      <div><span class="lb">Questions</span><b>${st.questions}</b></div>
      <div><span class="lb">Without answer</span><b>${st.openAnswers}</b></div>
      <div><span class="lb">Open questions</span><b>${st.openQuestions}</b></div>
    </div>
    ${st.openQuestions ? `<div class="bs-alert" role="note">${glyph("blk")}<span>${st.openQuestions} open ${st.openQuestions === 1 ? "question" : "questions"}. <span class="mono">/alper:spec</span> needs this list empty.</span><button class="lnk" data-toc="b-open-questions">Show</button></div>` : ""}
    ${toc ? `<nav class="toc-inline" aria-label="On this page">${toc}</nav>` : ""}
    ${b.sections.map(s => `<h2 id="${esc(s.id)}">${esc(s.title)}</h2><div class="md ${s.title.toLowerCase() === "rounds" ? "wide" : ""}">${s.html}</div>`).join("") || `<div class="empty" style="margin-top:20px">The record has no content yet.</div>`}
  </article>`;
}

// "On this page": the spec's sections, at the top of the spec view.
function specToc(spec) {
  const toc = (spec.doc || []).filter(s => s.title).map(s => [s.id, s.title]);
  if (spec.links.length) toc.push(["s-links", "Prototypes"]);
  toc.push(["s-milestone-list", "Milestones"]);
  return `<nav class="toc-inline" aria-label="On this page">${toc.map(([id, l]) => `<button data-toc="${esc(id)}">${esc(l)}</button>`).join("")}</nav>`;
}

// A file in the hub (a prototype), as the server serves it: /h/<id>/f/<path from the hub root>.
const fileUrl = rel => "f/" + String(rel).split("/").map(encodeURIComponent).join("/");
function linksBlock(spec) {
  if (!spec.links.length) return "";
  return `<h2 id="s-links">Prototypes <span class="n">${spec.links.length}</span></h2>
    <ul class="links">${spec.links.map(l => `<li><span class="lb">${esc(l.kind)}</span><span>
      <a href="${esc(fileUrl(l.file))}" target="_blank" rel="noopener">${esc(l.label)}</a>
      ${l.question ? `<div class="muted">${esc(l.question)}</div>` : ""}
      ${l.branch ? `<div class="mono faint">${esc(l.branch)}</div>` : ""}
      ${l.verdict ? `<div>Verdict: ${esc(l.verdict)}</div>` : `<div class="faint">No verdict yet.</div>`}
      ${l.verdictFile && l.verdictFile !== l.file ? `<div><a class="faint" href="${esc(fileUrl(l.verdictFile))}" target="_blank" rel="noopener">verdict.md</a></div>` : ""}
    </span></li>`).join("")}</ul>`;
}

/* ---------------- Parts: loaded when a view shows them ---------------- */
/* Ticket sections and acceptance files are not in the state: the server keeps them as parts,
   and the state has a tag for each. A view asks for a part with its tag. The page fetches a
   part once for each tag, and draws again when it comes. Until then the view shows the copy
   it has, or "Loading". */
const PARTS = new Map(), PART_ASKED = new Set();
function part(key, tag) {
  const have = PARTS.get(key);
  if ((!have || have.tag !== tag) && !PART_ASKED.has(key + "@" + tag)) {
    PART_ASKED.add(key + "@" + tag);
    fetch("doc.json?k=" + encodeURIComponent(key), { cache: "no-store" })
      .then(r => r.json().then(d => { if (!r.ok) throw new Error(d.error || "HTTP " + r.status); return d; }))
      .then(d => PARTS.set(key, { tag: d.tag, data: d.data }))
      .catch(e => { if (!PARTS.get(key)?.data) PARTS.set(key, { tag, error: String(e.message || e) }); })
      .finally(() => render(false));
  }
  return have || null;
}
const partWait = p => !p ? `<div class="empty">Loading…</div>` : p.error ? `<div class="empty">Could not load: ${esc(p.error)}</div>` : "";

/* ---------------- Milestone details (inside the milestone card) ---------------- */
const MS_SKIP = ["goal", "ticket graph"];
function accFiles(spec, ms) {
  const acc = ms.acceptance, p = part(`a/${spec.id}/${ms.id}`, acc.filesTag);
  if (!p || p.error) return partWait(p);
  return p.data.map(f => `<figure class="dia"><figcaption><span class="lb mono">${esc(f.name)}</span><span class="lb faint">${esc(acc.kind || "")}</span></figcaption>
        <div class="md wide" style="padding:14px 16px">${f.html}</div></figure>`).join("");
}
export function msMore(spec, ms) {
  const acc = ms.acceptance;
  return `
  <div class="ms-more" id="ms-more">
  <article class="doc">
    <div class="doc-kind" style="margin-top:16px">${glyph(msGlyph(ms))}<span class="lb">Milestone ${ms.id}</span><span class="lb faint">${esc(ms.file)}</span></div>
    ${ms.goal ? `<p style="margin-top:10px;color:var(--ink-2)">${esc(ms.goal)}</p>` : ""}
    <div class="facts">
      <div><span class="lb">Branch</span><b>${esc(ms.branch)}</b></div>
      <div><span class="lb">Repos</span><b>${esc(ms.repos.join("  "))}</b></div>
      <div><span class="lb">Tickets</span><b>${ms.tickets.length} / ${HUB.ceiling}</b></div>
      <div><span class="lb">Phase</span><b>${ms.stopReason ? "stopped in " : ""}${esc(ms.phase)}</b></div>
    </div>
    ${ms.stopReason ? `<h2>Stop reason</h2><div class="reason">Brake ${esc(ms.stopReason.brake)} · ${esc(ms.stopReason.text)}</div>` : ""}
    ${ms.sections.filter(s => !MS_SKIP.includes(s.title.toLowerCase())).map(s => `<h2>${esc(s.title)}</h2><div class="md wide">${s.html}</div>`).join("")}
    <h2>Acceptance check files <span class="n">${acc.files.length}</span></h2>
    ${acc.files.length ? accFiles(spec, ms) + `<div class="note">Written by <span class="mono">tester</span> from the spec, before the builders finished. Lives in the hub, not in a code repo.</div>`
      : `<div class="empty">Not written yet.</div>`}
    <h2>Tickets</h2>
    <div class="tbl"><table><thead><tr><th>Ticket</th><th>Repo</th><th>Behavior</th><th>Status</th><th>Seam</th></tr></thead>
      <tbody>${ms.tickets.map(t => `<tr class="click" data-tdoc="${t.id}"><td class="mono">${t.id}</td><td class="mono">${esc(t.repo)}</td><td>${esc(t.title)}</td>
        <td><span style="display:inline-flex;align-items:center;gap:6px">${glyph(stOf(t.status).g)}${stOf(t.status).label}</span></td><td class="muted">${esc(t.seam || "—")}</td></tr>`).join("")}</tbody></table></div>
  </article>
  </div>`;
}

/* ---------------- Follow-ups (spec level) ---------------- */
export function followUpsDoc({ spec }) {
  const rows = spec.followUpsHtml || [];
  const byMs = spec.milestones.map(m => [m.id, rows.filter(r => (r.source || "").startsWith(m.id + " ")).length]).filter(x => x[1]);
  return `
  <article class="doc">
    <div class="doc-kind"><span class="lb">Follow-ups</span><span class="lb faint">${esc(spec.id)} · follow-ups.md</span></div>
    <p style="margin-top:10px;color:var(--ink-2)">Findings that the judge deferred, from every milestone of this spec. The judge never makes tickets from them.</p>
    ${byMs.length ? `<div class="facts" style="grid-template-columns:repeat(${Math.min(byMs.length + 1, 6)}, 1fr)"><div><span class="lb">Total</span><b>${rows.length}</b></div>${byMs.map(([id, n]) => `<div><span class="lb">${id}</span><b>${n}</b></div>`).join("")}</div>` : ""}
    <h2>Deferred findings <span class="n">${rows.length}</span></h2>
    ${rows.length ? `<div class="tbl ftbl"><table>
      <thead><tr><th>Source</th><th>Finding</th><th>Judge reason</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td class="mono nw">${esc(r.source || "—")}</td><td>${r.finding}</td><td class="why">${r.reason || `<span class="faint">—</span>`}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty">None.</div>`}
  </article>`;
}

/* ---------------- Ticket document ---------------- */
function ticketSections(spec, ms, t) {
  const p = part(`t/${spec.id}/${ms.id}/${t.id}`, t.sectionsTag);
  if (!p || p.error) return partWait(p);
  return p.data.map(x => `<h2>${esc(x.title)}${x.title.toLowerCase().startsWith("acceptance criteria") ? ` <span class="n">${t.criteria.filter(c => c[1]).length}/${t.criteria.length}</span>` : ""}</h2><div class="md">${x.html}</div>`).join("");
}
export function ticketDoc({ spec, ms, t }) {
  const s = stOf(t.status);
  return `
  ${t.status === "blocked" ? stopBanner(spec) : ""}
  <div class="doc-up">in milestone <button data-nav="ms-ov" class="mono">${ms.id}</button> · ${esc(ms.title)}</div>
  <article class="doc">
    <div class="doc-kind">${glyph(s.g)}<span class="lb">Ticket ${t.id} · ${esc(t.repo)}${t.kind !== "feature" ? " · " + esc(t.kind) : ""}</span><span class="lb faint">${esc(t.file)}</span></div>
    <h1>${esc(t.title)}</h1>
    <div class="facts">
      <div><span class="lb">Status</span><b>${s.label}</b></div>
      <div><span class="lb">Repo · branch</span><b>${esc(t.repo)} · ${esc(ms.branch)}</b></div>
      <div><span class="lb">Attempts</span><b style="${t.attempts >= LIM.attempts ? "color:var(--stop)" : ""}">${t.attempts} / ${LIM.attempts}</b></div>
      <div><span class="lb">Commit</span><b>${esc(short(t.commit)) || "—"}${t.commitOk === false ? ` <span class="warn">missing</span>` : ""}</b></div>
    </div>
    ${t.stopReason ? `<h2>Stop reason</h2><div class="reason">${esc(t.stopReason)}</div>` : ""}
    ${t.stash ? `<h2>Stash</h2><p class="mono" style="font-size:12.5px">${esc(t.stash)}</p>` : ""}
    ${ticketSections(spec, ms, t)}
    <h2>Dependencies</h2>
    <div class="graph-head"><div class="lb">Blocked by → this ticket → blocks</div>
      <div class="legend">${Object.values(STATUS).map(s => `<span>${glyph(s.g)}${s.label}</span>`).join("")}</div></div>
    <div class="graph-wrap"><div class="graph" id="graph"></div></div>
    <h2>Commit message</h2>
    ${commitBox(t)}
  </article>`;
}

function commitBox(t) {
  if (!t.commit) return `<div class="empty">No commit yet.</div>`;
  if (t.commitOk === false) return `<div class="commit"><div class="sha">${esc(t.commit)}</div><span class="warn">This commit is missing in the repo. Resume sets the ticket back to todo.</span></div>`;
  return `<div class="commit"><div class="sha">${esc(t.commit)}</div><div style="white-space:pre-wrap">${esc(t.commitMessage || "(repo not reachable)")}</div></div>`;
}
