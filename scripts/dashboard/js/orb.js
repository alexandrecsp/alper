/*
   Live view: the selected spec as a ball of nodes that turns.
   The spec is the core. Milestones and repos are hubs on the shell.
   Tickets, branches, acceptance checks, findings, and follow-ups sit
   near their milestone; files sit near their repo. The ball grows as
   the build adds commits, files, findings, and follow-ups (birth: only
   the new node travels from the core to its place), and
   a done ticket goes dim and sinks just below the shell (death).
   Events glow where they are, and the ball keeps its free spin. A stop,
   a blocked ticket, or a finished milestone also sends a wave over the
   shell. Only a click (on the ball or in the log) turns a node to the
   front. The ball turns faster when more happens (tempo).
*/
import { OC, mColor, tColor } from "./colors.js";
import { clamp1, dot, ease, hashv, len, norm, qaxis, qfromto, qmul, qnorm, qrot, sc, slerp, vadd } from "./math3d.js";
import { go, openMs } from "./route.js";
import { HUB, REPOS } from "./store.js";
import { $, esc, stOf } from "./util.js";

const plainHtml = h => { const d = document.createElement("div"); d.innerHTML = h || ""; return d.textContent.replace(/\s+/g, " ").trim(); };

export const ORB = (() => {
  const wrap = $("orb-wrap"), cv = $("orb"), cx = cv.getContext("2d"), tip = $("orb-tip");
  const REDUCE = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let W = 0, H = 0, R = 1, K = 1;
  function size() {
    const d = devicePixelRatio || 1, b = wrap.getBoundingClientRect();
    W = b.width; H = b.height; cv.width = Math.round(W * d); cv.height = Math.round(H * d); cx.setTransform(d, 0, 0, d, 0, 0);
    R = Math.min(W, H) * 0.38; K = Math.max(.7, Math.min(1.4, R / 140));
  }
  new ResizeObserver(size).observe(wrap); size();

  /* ---- the model: nodes and edges for one spec ---- */
  function model(spec) {
    const M = new Map(), E = [], seen = new Set();
    const put = (id, o) => { if (!M.has(id)) M.set(id, Object.assign({ id, dim: 1 }, o)); return id; };
    const link = (a, b, k) => { const key = a < b ? a + "|" + b : b + "|" + a; if (a !== b && M.has(a) && M.has(b) && !seen.has(key)) { seen.add(key); E.push({ a, b, k, key }); } };
    const near = (parent, id, spread) => norm(vadd(M.get(parent).dir || [0, 0, 0], sc(hashv(id).v, spread)));
    put("spec", { kind: "spec", label: spec.id, title: spec.title, col: spec.state === "stopped" ? OC.stop : spec.state === "done" ? OC.done : OC.ink, size: 5.5, dir: null, shell: 0, nav: () => go(spec, null, null, "spec") });
    const repos = [...new Set([...Object.keys(spec.bases || {}), ...spec.milestones.flatMap(m => m.tickets.map(t => t.repo))])];
    const hubs = [];
    for (let i = 0; i < Math.max(spec.milestones.length, repos.length); i++) {
      if (i < spec.milestones.length) hubs.push("m:" + spec.milestones[i].id);
      if (i < repos.length) hubs.push("r:" + repos[i]);
    }
    const hubDir = {};
    hubs.forEach((h, i) => { const y = hubs.length === 1 ? 0 : 1 - 2 * (i + .5) / hubs.length, r = Math.sqrt(1 - y * y), t = i * 2.39996 + .6; hubDir[h] = norm([r * Math.cos(t), y * .8, r * Math.sin(t)]); });
    for (const r of repos) { put("r:" + r, { kind: "repo", label: r, title: (REPOS.find(x => x.name === r) || {}).path || "repo", col: OC.ink2, size: 4, dir: hubDir["r:" + r], shell: 1, nav: null }); link("spec", "r:" + r, "spoke"); }
    // A file sits near the work that touched it (tickets, squash, findings), not near its repo:
    // one repo can hold hundreds of files, and they would all pile up on one side of the ball.
    // A file that several milestones touched sits between them. Its place is set after the loop.
    const owners = new Map();
    const putFile = (repo, p, owner, lines) => {
      const id = "f:" + repo + ":" + p;
      if (!M.has("r:" + repo)) return null;
      if (!M.has(id)) { put(id, { kind: "file", label: p.split("/").pop(), title: repo + ": " + p, col: OC.file, size: 1.6, parent: owner, dir: null, shell: 1.03 + .07 * hashv(id).j, lines: 0, nav: null }); owners.set(id, []); }
      owners.get(id).push(owner);
      const n = M.get(id); n.lines += lines || 0; n.title = `${repo}: ${p}${n.lines ? ` · ${n.lines} lines changed` : ""}`;
      return id;
    };
    const tid = {};
    for (const m of spec.milestones) {
      const mid = "m:" + m.id;
      put(mid, { kind: "milestone", label: m.id, title: `${m.title} · ${m.stopReason ? "stopped" : m.phase}`, col: mColor(m), fill: m.stopReason || m.phase === "done" ? "full" : m.phase === "pending" ? "none" : "half", size: 4.4, dir: hubDir[mid], shell: 1, nav: () => openMs(spec, m) });
      link("spec", mid, "spoke");
      if (m.phase !== "pending") {
        const b = put("b:" + m.id, { kind: "branch", label: m.branch, title: m.branch, col: OC.ver, size: 1.8, parent: mid, dir: near(mid, "b:" + m.id, .22), shell: .97, nav: () => openMs(spec, m) });
        link(b, mid, "branch"); m.repos.forEach(r => link(b, "r:" + r, "branch"));
      }
      if (m.acceptance.files.length) {
        const a = put("a:" + m.id, { kind: "acceptance", label: "acceptance", title: m.acceptance.summary, col: m.verified === "yes" ? OC.done : OC.ink2, size: 2.2, parent: mid, dir: near(mid, "a:" + m.id, .18), shell: .95, nav: () => openMs(spec, m) });
        link(a, mid, "tree");
      }
      const byTicket = new Set();
      for (const t of m.tickets) {
        const id = "t:" + m.id + "/" + t.id; tid[t.id] = id;
        const done = t.status === "done";
        put(id, { kind: "ticket", label: t.id, title: `${t.title} · ${stOf(t.status).label}`, col: tColor(t.status), fill: t.status === "todo" ? "none" : t.status === "in-progress" ? "half" : "full", size: 2.6, parent: mid, dir: near(mid, id, .5), shell: done ? .82 + .04 * hashv(id).j : .88 + .1 * hashv(id).j, dim: done ? .6 : 1, nav: () => go(spec, m, t, "ticket") });
        link(id, mid, "tree");
        // The files show where the ticket worked. With no files yet, an edge to the repo shows it.
        if (!(t.files || []).length) link(id, "r:" + t.repo, "repo");
        for (const f of t.files || []) { const fid = putFile(t.repo, f, id, (t.churn || {})[f]); if (fid) { link(id, fid, "file"); byTicket.add(fid); } }
      }
      for (const [r, churn] of Object.entries(m.squashChurn || {})) for (const [f, lines] of Object.entries(churn)) { if (byTicket.has("f:" + r + ":" + f)) continue; const fid = putFile(r, f, mid, lines); if (fid) link(mid, fid, "file"); }
      for (const f of m.review || []) {
        const id = put("x:" + m.id + "/" + f.id, { kind: "finding", label: `${m.id} · ${f.id}`, title: `${f.axis ? f.axis + " · " : ""}${f.verdict || "no verdict"} · ${String(f.text).replace(/`/g, "").slice(0, 140)}`, col: f.verdict === "reject" ? OC.ink3 : f.verdict === "defer" ? OC.follow : OC.find, size: 2, parent: mid, dir: near(mid, "x:" + m.id + "/" + f.id, .38), shell: 1.05, nav: () => go(spec, m) });
        link(id, mid, "find");
        for (const ev of String(f.text).matchAll(/([\w.-]+):([\w.\/\[\]-]+\.\w+)/g)) { const fid = putFile(ev[1], ev[2], id); if (fid) link(id, fid, "find"); }
      }
    }
    for (const m of spec.milestones) for (const t of m.tickets) for (const b of t.blockedBy) if (tid[b]) link(tid[t.id], tid[b], "dep");
    // A big cluster spreads wider, so a milestone with many files covers more of the ball
    // instead of a dense spot on one side. Its centre still marks where the work is.
    const msOf = o => o.slice(2).split("/")[0], perMs = {};
    for (const list of owners.values()) perMs[msOf(list[0])] = (perMs[msOf(list[0])] || 0) + 1;
    for (const [id, list] of owners) {
      const mean = list.reduce((a, o) => vadd(a, M.get(o).dir || [0, 0, 0]), [0, 0, 0]);
      const spread = Math.min(1.5, .35 + .13 * Math.sqrt(perMs[msOf(list[0])]));
      M.get(id).dir = norm(vadd(len(mean) > .05 ? norm(mean) : hashv(id + "~").v, sc(hashv(id).v, spread)));
    }
    (spec.followUpsHtml || []).forEach((f, i) => {
      const [ms, fx] = (f.source || "").split(" · "), xf = "x:" + ms + "/" + fx;
      const parent = M.has(xf) ? xf : M.has("m:" + ms) ? "m:" + ms : "spec";
      const id = put("u:" + i, { kind: "follow-up", label: f.source || "follow-up", title: plainHtml(f.finding).slice(0, 160), col: OC.follow, size: 1.9, parent, dir: near(parent, "u:" + i, .25), shell: 1.1, nav: () => go(spec, null, null, "followups") });
      link(id, parent, "follow");
    });
    // The stop path: the spec, each stopped milestone, its stopped or blocked tickets, and their files.
    const path = new Set();
    for (const m of spec.milestones) {
      const stuck = m.tickets.filter(t => t.status === "blocked" || (m.stopReason && m.stopReason.ticket === t.id));
      if (!m.stopReason && !stuck.length) continue;
      path.add("spec"); path.add("m:" + m.id);
      for (const t of stuck) { const id = "t:" + m.id + "/" + t.id; path.add(id); for (const e of E) if (e.k === "file" && (e.a === id || e.b === id)) path.add(e.a === id ? e.b : e.a); }
    }
    return { M, E, path };
  }

  const EK = { spoke: [OC.ver, .55], tree: [OC.tree, .65], repo: [OC.tree, .35], dep: [OC.run, .8], file: [OC.fileEdge, .7], branch: [OC.ver, .65], find: [OC.find, .7], follow: [OC.follow, .7] };
  const BORN = { spec: 0, milestone: 150, repo: 150, ticket: 450, branch: 500, acceptance: 550, file: 800, finding: 900, "follow-up": 1000 };
  const nodes = new Map(), eheat = new Map();
  const seenKey = id => `alper.orb:${HUB.path}:${id}`;
  let edges = [], adj = new Map(), specId = null, cur = null, stopPath = new Set();
  let selId = null, asked = null, selSet = new Set();
  const LINK = .5;   // links stay faint, so the nodes stand out
  const PAGE = "#0d0b09";
  let q = qaxis([1, 0, 0], .32), anim = null, hold = 0, spin = 0, act = 0, drag = null, waves = [], parts = [], hover = null, last = performance.now();

  function show(spec) {
    cur = spec; $("lv-spec").textContent = spec ? spec.id : "";
    if (!spec) { nodes.clear(); edges = []; adj = new Map(); specId = null; return; }
    const fresh = spec.id !== specId, now = performance.now(), { M, E, path } = model(spec);
    stopPath = path;
    specId = spec.id;
    // The nodes this tab drew for the spec before. After a reload or a spec switch they
    // appear at their place at once. Only a node the tab did not draw before grows from
    // the core. With no record (the first view in this tab), the whole ball grows once.
    let known = null;
    if (fresh) {
      nodes.clear(); eheat.clear(); parts = []; waves = []; anim = null; q = qaxis([1, 0, 0], .32);
      try { const ids = JSON.parse(sessionStorage.getItem(seenKey(spec.id)) || "null"); if (Array.isArray(ids)) known = new Set(ids); } catch (e) {}
    }
    for (const [id, m] of M) {
      const home = m.dir ? sc(m.dir, m.shell) : [0, 0, 0];
      let n = nodes.get(id);
      if (!n) {
        const old = known && known.has(id), intro = fresh && !known;
        n = { p: old ? home.slice() : [0, 0, 0], born: old ? -1e9 : now + (intro ? BORN[m.kind] + hashv(id).j * 400 : 0), heat: 0, t0: -1e9, ph: hashv(id).j * 7 };
        nodes.set(id, n);
      }
      Object.assign(n, m); delete n.dead;
      n.home = home;
    }
    try { sessionStorage.setItem(seenKey(spec.id), JSON.stringify([...M.keys()])); } catch (e) {}
    for (const [id, n] of nodes) if (!M.has(id) && !n.dead) n.dead = now;
    parts = parts.filter(p => { const e = edges[p.e]; const i = e ? E.findIndex(x => x.key === e.key) : -1; p.e = i; return i >= 0; });
    edges = E; adj = new Map();
    E.forEach((e, i) => { for (const k of [e.a, e.b]) { if (!adj.has(k)) adj.set(k, []); adj.get(k).push(i); } });
    if (fresh) { selId = null; asked = null; }
    selSet = reach(selId);
  }

  // The selection and what hangs from it: two steps for a milestone (its tickets, branch,
  // acceptance check, findings, then their files), one step for any other node. Not through the spec.
  function reach(id) {
    const out = new Set(); if (!id || !nodes.has(id)) return out;
    let front = [id]; out.add(id);
    for (let d = 0; d < (id.startsWith("m:") ? 2 : 1); d++) {
      const next = [];
      for (const k of front) for (const ei of adj.get(k) || []) {
        const e = edges[ei]; if (e.k === "spoke") continue;
        const o = e.a === k ? e.b : e.a; if (!out.has(o)) { out.add(o); next.push(o); }
      }
      front = next;
    }
    return out;
  }
  // From the page: turn the node to the front and highlight it. The same request twice does nothing,
  // so a refresh does not turn the ball again, and a highlight cleared on the ball stays cleared.
  function select(id) {
    if (id === asked) return;
    asked = id; setSel(id, true);
  }
  function setSel(id, turn) {
    selId = id && nodes.has(id) ? id : null; selSet = reach(selId);
    if (selId && turn && !drag) { startTurn({ id: selId, col: nodes.get(selId).col }); }
  }

  const life = (n, now) => {
    if (n.dead) return Math.max(0, 1 - (now - n.dead) / 1200);
    const t = (now - n.born) / 900; return t <= 0 ? 0 : t >= 1 ? 1 : ease(t);
  };

  /* ---- events ---- */
  function burst(ev, big) {
    const n = nodes.get(ev.id); if (!n || n.dead) return;
    const now = performance.now();
    n.heat = 1; n.ec = ev.col; n.t0 = now;
    if (big && !REDUCE && len(n.p) > .2) waves.push({ dir: norm(n.p), t0: now });
    for (const ei of adj.get(ev.id) || []) parts.push(particle(ei, ev.id, ev.col, big ? 0 : 1));
  }
  function particle(ei, from, c, hop) { const e = edges[ei]; eheat.set(e.key, Math.max(eheat.get(e.key) || 0, .3)); e.hc = c; return { e: ei, fwd: e.a === from, t: 0, c, hop }; }
  const FRONT = norm([0, .32, .95]);
  function startTurn(ev) {
    const n = nodes.get(ev.id);
    if (!n || n.dead || len(n.p) < .2) { burst(ev, true); return; }
    // The front, a little above the centre, so the node does not cover the spec at the core.
    const v = norm(qrot(q, n.p)), to = qnorm(qmul(qfromto(v, FRONT), q));
    if (REDUCE) { q = to; hold = 1.6; burst(ev, true); return; }
    anim = { from: q, to, t0: performance.now(), dur: 500 + Math.acos(clamp1(dot(v, FRONT))) * 420, ev };
  }
  // events: [{ id, col, big }]. Each event glows where it is; the ball does not turn to it.
  // A big event also sends a wave. One wave for each node: a stop and a blocked ticket often name the same ticket.
  function emit(events) {
    const waved = new Set();
    for (const e of events) {
      act += e.big ? 3 : 1;
      burst(e, e.big && !waved.has(e.id)); if (e.big) waved.add(e.id);
    }
  }

  /* ---- tempo ---- */
  let tempoLevel = -1;
  const tempoBars = [...document.querySelectorAll(".lv-tempo i")];
  function paintTempo() {
    const lv = act < 1 ? 0 : act < 4 ? 1 : act < 9 ? 2 : 3;
    if (lv === tempoLevel) return; tempoLevel = lv;
    $("lv-tempo-t").textContent = ["quiet", "steady", "busy", "rush"][lv];
    tempoBars.forEach((b, i) => b.classList.toggle("on", i <= lv));
  }

  /* ---- draw ---- */
  const proj = v => { const f = R * 3.2, s = f / (f - v[2]); return [W / 2 + v[0] * s, H / 2 - v[1] * s, v[2] / (R || 1), s]; };
  const bez = (a, c, b, t) => vadd(vadd(sc(a, (1 - t) * (1 - t)), sc(c, 2 * (1 - t) * t)), sc(b, t * t));
  const ctrlOf = (a, b) => { const m = sc(vadd(a, b), .5), lm = len(m); return lm < .05 ? m : sc(norm(m), lm + (1 - lm) * .5); };
  const MONO = getComputedStyle(document.body).getPropertyValue("--mono") || "monospace";

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    if (!W || !H) return;
    act *= Math.exp(-dt / 25); paintTempo();
    const base = !cur ? 0 : cur.state === "running" ? .035 : cur.state === "stopped" ? .01 : .02;
    const want = REDUCE || drag || hold > 0 || anim ? 0 : base + Math.min(.22, act * .02);
    spin += (want - spin) * (1 - Math.exp(-dt * 1.5));
    if (anim) {
      const t = (now - anim.t0) / anim.dur;
      if (t >= 1) { q = anim.to; const ev = anim.ev; anim = null; hold = 1.6; if (ev) burst(ev, true); }
      else q = slerp(anim.from, anim.to, ease(t));
    } else if (!drag) { hold = Math.max(0, hold - dt); }
    if (spin > 1e-4) q = qnorm(qmul(qaxis([0, 1, 0], spin * dt), q));

    // positions: ease to home, breathe, ride the shockwaves
    waves = waves.filter(w => now - w.t0 < 1700);
    const k = 1 - Math.exp(-dt * 1.8);
    for (const [id, n] of nodes) {
      n.l = life(n, now);
      if (n.dead && n.l <= 0) { nodes.delete(id); continue; }
      if (now >= n.born) { const target = n.dead ? sc(n.p, .9) : n.home; n.p = vadd(n.p, sc(vadd(target, sc(n.p, -1)), k)); }
      let r = 1 + (REDUCE ? 0 : .016 * Math.sin(now / 1300 + n.ph));
      if (len(n.p) > .1) for (const w of waves) { const a = (now - w.t0) / 1000, d = Math.acos(clamp1(dot(norm(n.p), w.dir))) - a * 2.3; r += .07 * Math.exp(-d * d / .025) * (1 - a / 1.7); }
      n.w = sc(n.p, r); n.s = proj(qrot(q, sc(n.w, R)));
      n.heat *= Math.exp(-dt * .45);
    }
    cx.clearRect(0, 0, W, H); cx.lineCap = "round";
    for (const e of edges) {
      const A = nodes.get(e.a), B = nodes.get(e.b); if (!A || !B || !A.s || !B.s) continue;
      const l = Math.min(A.l, B.l); if (l <= 0) continue;
      const C = proj(qrot(q, sc(ctrlOf(A.w, B.w), R))), dp = ((A.s[2] + B.s[2]) / 2 + 1) / 2;
      let h = eheat.get(e.key) || 0; if (h) { h *= Math.exp(-dt * .7); if (h < .02) { eheat.delete(e.key); h = 0; } else eheat.set(e.key, h); }
      const [col, a] = EK[e.k] || EK.tree, onPath = stopPath.has(e.a) && stopPath.has(e.b), onSel = selSet.has(e.a) && selSet.has(e.b);
      const focus = stopPath.size || selSet.size;
      const base = onPath ? .85 : onSel ? Math.min(1, a * 1.3) : a * LINK * (focus ? .5 : 1);
      cx.globalAlpha = Math.min(1, (base * (.25 + .75 * dp) + h * .45) * l);
      cx.strokeStyle = h > .06 && e.hc ? e.hc : onPath ? OC.stop : col; cx.lineWidth = (onPath ? 1.3 : .7 + h * 1.2) * Math.min(1.2, K);
      cx.beginPath(); cx.moveTo(A.s[0], A.s[1]); cx.quadraticCurveTo(C[0], C[1], B.s[0], B.s[1]); cx.stroke();
    }
    // pulses along edges
    const arrived = []; parts = parts.filter(p => { p.t += dt * 1.25; if (p.t >= 1) { arrived.push(p); return false; } return true; });
    for (const p of arrived) {
      const e = edges[p.e]; if (!e) continue;
      const to = p.fwd ? e.b : e.a, n = nodes.get(to); if (!n) continue;
      eheat.set(e.key, Math.max(eheat.get(e.key) || 0, .55)); e.hc = p.c;
      const h = .7 / (p.hop + 1); if (h > n.heat) { n.heat = h; n.ec = p.c; }
      if (p.hop < 1) { const o = (adj.get(to) || []).filter(x => x !== p.e); for (let i = 0; i < Math.min(2, o.length); i++) parts.push(particle(o[Math.floor(Math.random() * o.length)], to, p.c, p.hop + 1)); }
    }
    cx.globalCompositeOperation = "lighter";
    for (const p of parts) {
      const e = edges[p.e]; if (!e) continue;
      const A = nodes.get(e.a), B = nodes.get(e.b); if (!A || !B || !A.w || !B.w) continue;
      const c = ctrlOf(A.w, B.w);
      for (let i = 0; i < 6; i++) {
        const t = p.t - i * .03; if (t < 0) break;
        const P = proj(qrot(q, sc(bez(A.w, c, B.w, p.fwd ? t : 1 - t), R)));
        cx.globalAlpha = (1 - i / 6) * .6; cx.fillStyle = p.c;
        cx.beginPath(); cx.arc(P[0], P[1], Math.max(.4, (1.8 - i * .25) * P[3] * K), 0, 7); cx.fill();
      }
    }
    cx.globalCompositeOperation = "source-over";
    // nodes, back to front
    const order = [...nodes.values()].filter(n => n.s && n.l > 0).sort((a, b) => a.s[2] - b.s[2]), labels = [];
    cx.font = "10px " + MONO;
    for (const n of order) {
      const [x, y, z, s] = n.s, dp = (z + 1) / 2, r = n.size * s * K * (.4 + .6 * n.l);
      if (n.heat > .03) { cx.globalAlpha = n.heat * .3 * n.l; cx.fillStyle = n.ec; cx.beginPath(); cx.arc(x, y, r + r * 4 * n.heat, 0, 7); cx.fill(); }
      const age = (now - n.t0) / 1000;
      if (age < 1.3) { cx.globalAlpha = 1 - age / 1.3; cx.strokeStyle = n.ec; cx.lineWidth = 1.4; cx.beginPath(); cx.arc(x, y, r + age * 44 * K, 0, 7); cx.stroke(); }
      const off = (stopPath.size || selSet.size) && !stopPath.has(n.id) && !selSet.has(n.id) && n.heat < .3 ? .5 : 1;
      const alpha = (.35 + .65 * dp) * n.l * (n.heat > .3 ? 1 : n.dim) * off, col = n.heat > .3 ? n.ec : n.col;
      // A spike out from a file: its length shows the lines changed (log scale).
      if (n.lines) {
        const T = proj(qrot(q, sc(n.w, R * (1 + Math.min(.16, .022 * Math.log2(1 + n.lines))))));
        cx.globalAlpha = alpha * .5; cx.strokeStyle = stopPath.has(n.id) ? OC.stop : col; cx.lineWidth = Math.max(.6, .9 * K);
        cx.beginPath(); cx.moveTo(x, y); cx.lineTo(T[0], T[1]); cx.stroke();
      }
      // Fill shows the state: hollow = not started, a dot in a ring = running, full = done or stopped.
      cx.globalAlpha = alpha;
      if (n.fill === "none" || n.fill === "half") {
        cx.fillStyle = PAGE; cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.fill();
        cx.strokeStyle = col; cx.lineWidth = Math.max(1, r * .35); cx.beginPath(); cx.arc(x, y, r - cx.lineWidth / 2, 0, 7); cx.stroke();
        if (n.fill === "half") { cx.fillStyle = col; cx.beginPath(); cx.arc(x, y, r * .4, 0, 7); cx.fill(); }
      } else { cx.fillStyle = col; cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.fill(); }
      if (n === hover || n.id === selId) { cx.globalAlpha = n === hover ? 1 : .8 * n.l; cx.strokeStyle = OC.ink; cx.lineWidth = 1; cx.beginPath(); cx.arc(x, y, r + 4, 0, 7); cx.stroke(); }
      if ((n.kind === "milestone" || n.kind === "repo" || n.kind === "spec") && dp > .4) labels.push({ n, x: x + r + 5, y: y + 3.5, a: Math.min(1, (dp - .4) * 2.5) * n.l * .9 });
    }
    // Labels last, nearest first. A label that would cover a placed label is not drawn.
    const placed = [];
    for (const L of labels.sort((a, b) => b.n.s[2] - a.n.s[2])) {
      const w = cx.measureText(L.n.label).width, box = [L.x - 2, L.y - 10, L.x + w + 2, L.y + 3];
      if (placed.some(p => box[0] < p[2] && p[0] < box[2] && box[1] < p[3] && p[1] < box[3])) continue;
      placed.push(box);
      cx.globalAlpha = L.a; cx.fillStyle = L.n.kind === "milestone" ? L.n.col : OC.ink2;
      cx.fillText(L.n.label, L.x, L.y);
    }
    cx.globalAlpha = 1;
  }
  requestAnimationFrame(frame);

  /* ---- pointer: drag to turn, hover for a label, click to open ---- */
  function pick(mx, my) {
    let best = null, bd = 144;
    for (const n of nodes.values()) {
      if (!n.s || n.l < .5 || n.s[2] < -.3) continue;
      const d = (n.s[0] - mx) ** 2 + (n.s[1] - my) ** 2; if (d < bd) { bd = d; best = n; }
    }
    return best;
  }
  const local = e => { const b = wrap.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  wrap.addEventListener("pointerdown", e => { drag = { x: e.clientX, y: e.clientY, m: 0 }; anim = null; wrap.setPointerCapture(e.pointerId); wrap.classList.add("drag"); });
  wrap.addEventListener("pointermove", e => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.m += Math.abs(dx) + Math.abs(dy);
      q = qnorm(qmul(qaxis([0, 1, 0], dx * .006), q)); q = qnorm(qmul(qaxis([1, 0, 0], dy * .006), q));
      if (drag.m > 5) { hover = null; tip.style.display = "none"; }
      return;
    }
    const [mx, my] = local(e); hover = pick(mx, my);
    wrap.style.cursor = hover && hover.nav ? "pointer" : "";
    if (!hover) { tip.style.display = "none"; return; }
    tip.innerHTML = `<div class="k">${esc(hover.kind)}</div><div class="mono">${esc(hover.label)}</div>${hover.title && hover.title !== hover.label ? `<div class="muted">${esc(hover.title)}</div>` : ""}`;
    // Measure at the left edge, where the tip has its full width. Then place it right of the
    // cursor, or left of it when it does not fit, and always inside the ball's box.
    tip.style.left = "0px"; tip.style.top = "0px"; tip.style.display = "block";
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    const left = mx + 14 + tw <= W - 6 ? mx + 14 : mx - 14 - tw;
    tip.style.left = Math.max(6, Math.min(W - tw - 6, left)) + "px";
    tip.style.top = Math.max(6, Math.min(H - th - 6, my - th - 10)) + "px";
  });
  wrap.addEventListener("pointerleave", () => { if (!drag) { hover = null; tip.style.display = "none"; } });
  wrap.addEventListener("pointerup", e => {
    const click = drag && drag.m < 5; drag = null; hold = 1; wrap.classList.remove("drag");
    if (!click) return;
    const [mx, my] = local(e), n = pick(mx, my);
    if (!n) { setSel(null, false); return; }
    // The page will ask for the same node after the click opens its view: no second turn.
    const target = n.kind === "ticket" || n.kind === "milestone" ? n.id : null;
    if (target) asked = target;
    setSel(n.id, true); if (n.nav) n.nav();
  });

  $("orb-legend").innerHTML = [["milestone", OC.run], ["ticket", OC.todo], ["repo", OC.ink2], ["file", OC.file], ["branch", OC.ver], ["finding", OC.find], ["follow-up", OC.follow]]
    .map(([k, c]) => `<span><b style="background:${c}"></b>${k}</span>`).join("")
    + `<span><b style="background:none;border:1.5px solid ${OC.ink2}"></b>todo</span><span><b style="background:radial-gradient(${OC.ink2} 30%, transparent 32%);border:1.5px solid ${OC.ink2}"></b>running</span><span><b style="background:${OC.ink2}"></b>done</span><span><b style="background:${OC.stop}"></b>stop path</span>`;

  return { show, emit, select, spec: () => specId, focus: id => startTurn({ id, col: (nodes.get(id) || {}).col || OC.ink }) };
})();
