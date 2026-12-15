// Events: the difference between the last state this tab saw and the new state, in words.
// Pure: snap and diffSnap take plain objects and return plain objects.
import { OC } from "./colors.js";

const line1 = s => String(s || "").split("\n")[0];
export function snap(state) {
  const o = {};
  for (const s of state.specs) {
    const x = o[s.id] = { st: s.state, fu: (s.followUpsHtml || []).map(f => f.source || ""), m: {}, t: {}, f: {} };
    for (const m of s.milestones) {
      x.m[m.id] = { ph: m.phase, stop: m.stopReason ? [m.stopReason.brake, line1(m.stopReason.text).replace(/\|/g, "/"), m.stopReason.ticket || ""].join("|") : "", ver: m.verified || "", acc: m.acceptance.files.length, br: m.branch };
      for (const t of m.tickets) x.t[m.id + "/" + t.id] = { st: t.status, at: t.attempts, c: t.commit || "", nf: (t.files || []).length, repo: t.repo };
      for (const f of m.review || []) x.f[m.id + "/" + f.id] = { v: f.verdict || "", ax: f.axis || "" };
    }
  }
  return o;
}
export function diffSnap(A, B, { attempts } = {}) {
  const ev = [];
  const E = (spec, id, text, col, big) => ev.push({ spec, id, text, col, big: !!big });
  for (const [sid, s] of Object.entries(B)) {
    const p = A[sid];
    if (!p) { E(sid, "spec", "new spec", OC.ink); continue; }
    if (p.st !== s.st && (s.st === "done" || s.st === "approved")) E(sid, "spec", `spec ${s.st}`, s.st === "done" ? OC.done : OC.ink);
    const newMs = Object.keys(s.m).filter(k => !p.m[k]);
    if (newMs.length > 3) E(sid, "spec", `${newMs.length} new milestones`, OC.todo); else newMs.forEach(k => E(sid, "m:" + k, `${k} · new milestone`, OC.todo));
    for (const [mid, m] of Object.entries(s.m)) {
      const pm = p.m[mid], id = "m:" + mid; if (!pm) continue;
      if (m.stop && m.stop !== pm.stop) { const [brake, text, tk] = m.stop.split("|"); E(sid, tk ? `t:${mid}/${tk}` : id, `STOP · brake ${brake} · ${mid}${tk ? " · " + tk : ""} · ${text}`, OC.stop, true); }
      else if (!m.stop && pm.stop) E(sid, id, `${mid} · resumed`, OC.run);
      if (m.ph !== pm.ph) {
        if (m.ph === "done") E(sid, id, `${mid} · milestone done, squashed`, OC.done, true);
        else { if (pm.ph === "pending") E(sid, "b:" + mid, `${mid} · branch ${m.br}`, OC.ver); E(sid, id, `${mid} · ${m.ph}`, OC.run); }
      }
      if (m.acc && !pm.acc) E(sid, "a:" + mid, `${mid} · acceptance check written`, OC.ink2);
      if (m.ver && m.ver !== pm.ver) E(sid, "a:" + mid, `${mid} · acceptance ${m.ver === "yes" ? "verified" : m.ver}`, m.ver === "yes" ? OC.done : OC.todo);
    }
    const newT = Object.keys(s.t).filter(k => !p.t[k]);
    if (newT.length > 3) E(sid, "spec", `${newT.length} new tickets`, OC.todo); else newT.forEach(k => E(sid, "t:" + k, `${k.split("/")[1]} · new ticket`, OC.todo));
    for (const [k, t] of Object.entries(s.t)) {
      const pt = p.t[k], id = "t:" + k, tk = k.split("/")[1]; if (!pt) continue;
      if (t.st !== pt.st) {
        if (t.st === "blocked") E(sid, id, `${tk} · blocked in ${t.repo}`, OC.stop, true);
        else if (t.st === "done") E(sid, id, `${tk} · done${t.c ? " · " + t.c.slice(0, 7) : ""}`, OC.done);
        else if (t.st === "in-progress") E(sid, id, `${tk} · started in ${t.repo}`, OC.run);
        else E(sid, id, `${tk} · ${t.st}`, OC.todo);
      } else if (t.at > pt.at) E(sid, id, `${tk} · attempt ${t.at}/${attempts}`, OC.run);
      if (t.nf > pt.nf) E(sid, id, `${tk} · touched ${t.nf} file${t.nf > 1 ? "s" : ""}`, OC.fileEdge);
    }
    for (const [k, f] of Object.entries(s.f)) {
      const pf = p.f[k], id = "x:" + k, fk = k.replace("/", " · ");
      if (!pf) E(sid, id, `${fk} · ${f.ax ? f.ax + " " : ""}finding`, OC.find);
      else if (f.v && f.v !== pf.v) E(sid, id, `${fk} · judge: ${f.v}`, f.v === "fix" ? OC.find : f.v === "defer" ? OC.follow : OC.ink3);
    }
    for (let i = p.fu.length; i < s.fu.length; i++) E(sid, "u:" + i, `follow-up from ${s.fu[i] || "review"}`, OC.follow);
  }
  return ev;
}
