// The Hub view: the hub's repos, specs, settings, and documents.
import { modeKey } from "./route.js";
import { HANDOFFS, HUB, REPOS, SPECS } from "./store.js";
import { $, SPEC_STATE, esc, glyph, specNum, usd, when } from "./util.js";
import { specRepos } from "./workshop.js";

export function renderHub() {
  const el = $("hb"), top = el.scrollTop;
  const all = SPECS.flatMap(s => s.milestones.flatMap(m => m.tickets));
  const nT = k => all.filter(t => t.status === k).length;
  const costed = SPECS.filter(s => s.cost);
  const totalUsd = costed.reduce((a, s) => a + s.cost.usd, 0);
  const specRepos = s => [...new Set([...Object.keys(s.bases || {}), ...s.milestones.flatMap(m => m.tickets.map(t => t.repo))])];
  const remote = u => String(u || "").replace(/^(\w+:\/\/)[^@/]+@/, "$1");
  const dash = v => v === null || v === undefined || v === "" ? `<span class="faint">—</span>` : `<span class="mono">${esc(v)}</span>`;
  const tile = (lb, v, sub) => `<div class="tile"><span class="lb">${lb}</span><div class="v">${v}</div><div class="sub">${sub}</div></div>`;
  const states = Object.entries(SPEC_STATE).map(([k, v]) => [v.label.toLowerCase(), SPECS.filter(s => s.state === k).length]).filter(([, n]) => n);
  const missing = REPOS.filter(r => !r.found).length;
  const specChip = id => `<button class="chip" data-hubspec="${esc(id)}" title="${esc(id)}">${esc(specNum(id))}</button>`;

  let h = `<div class="doc">
    <div class="doc-kind"><span class="lb">Hub</span></div>
    <h1>${esc(HUB.name)}</h1>
    <div class="meta"><span>path <b>${esc(HUB.path)}</b></span><span>last write <b>${esc(HUB.updated)}</b></span></div>
    <div class="tiles">
      ${tile("Repos", REPOS.length, missing ? `<span class="warn">${missing} not on this machine</span>` : REPOS.length ? "all on this machine" : "none registered")}
      ${tile("Specs", SPECS.length, states.map(([k, n]) => `${n} ${k}`).join(" · ") || "none yet")}
      ${tile("Tickets", `${nT("done")}<small>/${all.length}</small>`, `done${nT("blocked") ? ` · <span class="warn">${nT("blocked")} blocked</span>` : ""}${nT("in-progress") ? ` · ${nT("in-progress")} in progress` : ""}`)}
      ${tile("Cost", costed.length ? usd(totalUsd) : "—", costed.length ? `measured on ${costed.length} of ${SPECS.length} specs` : "not measured")}
      ${tile("Handoffs", HANDOFFS.length, HANDOFFS.length ? "pending" : "none pending")}
    </div>`;

  h += `<h2>Repos <span class="n">${REPOS.length}</span></h2>`;
  h += REPOS.length ? `<div class="repos">${REPOS.map(r => {
    const g = r.git, ch = r.checks || {}, sp = SPECS.filter(s => specRepos(s).includes(r.name));
    return `<div class="repo">
      <div class="repo-h"><b>${esc(r.name)}</b>${g && g.branch ? `<span class="br" title="Checked-out branch">${esc(g.branch)}</span>` : ""}</div>
      <div class="repo-b">
        ${r.architecture ? `<div class="arch">${esc(r.architecture)}</div>` : ""}
        <div class="kv">
          <span>Local</span><span>${r.path ? `<span class="mono">${esc(r.path)}</span>${r.found ? "" : ` <span class="warn">· not found</span>`}` : `<span class="warn">no local path · run /alper:setup</span>`}</span>
          <span>Remote</span><span>${dash(remote(r.remote))}</span>
          <span>Last commit</span><span>${g && g.sha ? `<span class="mono faint">${esc(g.sha)}</span> ${esc(g.subject || "")} <span class="faint">· ${esc(when(g.date))}</span>` : `<span class="faint">—</span>`}</span>
        </div>
        <div class="kv">
          <span>Types</span><span>${dash(ch.types)}</span>
          <span>Lint</span><span>${dash(ch.lint)}</span>
          <span>Tests</span><span>${dash(ch.tests)}</span>
          <span>Test mode</span><span>${dash(r.testMode)}</span>
          <span>Prefix</span><span>${dash(r.commitPrefix)}</span>
        </div>
        <div class="kv">
          <span>Specs</span><span class="chips">${sp.length ? sp.map(s => specChip(s.id)).join("") : `<span class="faint">none</span>`}</span>
        </div>
      </div></div>`;
  }).join("")}</div>` : `<div class="empty">No repos registered. Run <span class="mono">/alper:setup</span>.</div>`;

  h += `<h2>Specs <span class="n">${SPECS.length}</span></h2>`;
  h += SPECS.length ? `<div class="tbl"><table><thead><tr><th>Spec</th><th>State</th><th>Tickets</th><th>Milestones</th><th>Repos</th><th>Cost</th></tr></thead><tbody>${SPECS.map(s => {
    const st = SPEC_STATE[s.state] || SPEC_STATE.planning, tk = s.milestones.flatMap(m => m.tickets);
    return `<tr class="click" data-hubspec="${esc(s.id)}">
      <td><span class="mono">${esc(specNum(s.id))}</span> ${esc(s.title)}<div class="sub mono">${esc(s.id)}</div></td>
      <td><span class="st-cell">${glyph(st.g)}${st.label}</span></td>
      <td class="mono">${tk.filter(t => t.status === "done").length}/${tk.length}</td>
      <td class="mono">${s.milestones.filter(m => m.phase === "done").length}/${s.milestones.length}</td>
      <td class="mono">${esc(specRepos(s).join(" ")) || "—"}</td>
      <td class="mono">${s.cost ? usd(s.cost.usd) : "—"}</td></tr>`;
  }).join("")}</tbody></table></div>` : `<div class="empty">No specs yet. Run <span class="mono">/alper:brainstorm</span>.</div>`;

  const B = HUB.budget || {}, L = HUB.limits || {}, models = Object.entries(HUB.models || {});
  const set = (lb, v) => `<div><span class="lb">${lb}</span><b>${v === null || v === undefined || v === "" ? "—" : esc(v)}</b></div>`;
  h += `<h2>Settings <span class="n">alper.yaml</span></h2><div class="settings">
    ${set("Key pattern", HUB.keyPattern || "any")}
    ${set("Key format", HUB.keyFormat)}
    ${set("Tickets per milestone", HUB.ceiling)}
    ${set("Parallel tracks", HUB.maxParallelTracks)}
    ${set("Budget · spec", B.specUsd != null ? "$" + B.specUsd : null)}
    ${set("Budget · milestone", [B.milestoneUsd != null ? "$" + B.milestoneUsd : "", B.milestoneMinutes != null ? B.milestoneMinutes + " min" : ""].filter(Boolean).join(" · "))}
    ${set("Brakes", `${L.attempts} attempts · ${L.judgeRounds} judge rounds · ${L.acceptanceFixRounds} acceptance fix`)}
    ${set("Refresh", HUB.refresh + "s")}
    ${models.length ? set("Models", models.map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · ")) : ""}
  </div>`;

  const adrs = HUB.adrs || [];
  h += `<h2>Decisions <span class="n">${adrs.length} ADR</span></h2>`;
  h += adrs.length ? `<div class="tbl"><table><thead><tr><th>Decision</th><th>Status</th><th>Date</th><th>Spec</th></tr></thead><tbody>${adrs.map(a => `<tr>
      <td>${esc(a.title)}<div class="sub mono">${esc(a.file)}</div></td>
      <td class="mono">${esc(a.status || "—")}</td><td class="mono">${esc(a.date || "—")}</td>
      <td>${a.spec && SPECS.some(s => s.id === a.spec) ? specChip(a.spec) : `<span class="mono">${esc(a.spec || "—")}</span>`}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty">No ADRs in <span class="mono">docs/adr/</span>.</div>`;

  if (HANDOFFS.length) h += `<h2>Pending handoffs <span class="n">${HANDOFFS.length}</span></h2><div class="tbl"><table><tbody>${HANDOFFS.map(x => `<tr>
      <td><span class="mono">${esc(x.name)}</span>${x.focus ? `<div class="sub">${esc(x.focus)}</div>` : ""}</td>
      <td class="mono faint">${esc(x.file)}</td></tr>`).join("")}</tbody></table></div>`;

  const gl = HUB.glossary;
  h += `<h2>Glossary <span class="n">${gl ? gl.terms + " terms" : ""}</span></h2>`;
  h += gl && gl.terms ? `<div class="md wide gl">${gl.html || `<pre class="code">${esc(gl.md)}</pre>`}</div>` : `<div class="empty">No terms in <span class="mono">GLOSSARY.md</span> yet.</div>`;
  h += `</div>`;

  $("hb-in").innerHTML = h;
  el.scrollTop = top;
  document.querySelectorAll("#hb [data-hubspec]").forEach(b => b.onclick = () => {
    sessionStorage.setItem(modeKey("hub"), location.hash);
    location.hash = "#" + b.dataset.hubspec;
  });
}
