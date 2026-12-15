// The event log of the live view. It keeps the events in localStorage, one list for each
// spec, and asks the ball to show them.
import { diffSnap, snap } from "./events.js";
import { ORB } from "./orb.js";
import { HUB, LIM, SPECS } from "./store.js";
import { $, esc } from "./util.js";

export const LIVE = (() => {
  const key = k => `alper.${k}:${HUB.path}`;
  // The log lives in localStorage, one list for each spec, so it stays when the tab closes.
  // The "last seen" state is in localStorage too: two open tabs then do not log one event twice.
  const LOG_MAX = 100, logPrefix = `alper.log:${HUB.path}:`;
  const readLog = id => { try { const l = JSON.parse(localStorage.getItem(logPrefix + id) || "[]"); return Array.isArray(l) ? l : []; } catch (e) { return []; } };
  // A spec that is not in the hub any more (archived or deleted) loses its log.
  function sanitize() {
    const ids = new Set(SPECS.map(s => s.id));
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(logPrefix) && !ids.has(k.slice(logPrefix.length))) localStorage.removeItem(k);
    }
  }
  const hms = t => {
    const d = new Date(t), p = n => String(n).padStart(2, "0");
    const day = d.toDateString() === new Date().toDateString() ? "" : `${p(d.getMonth() + 1)}-${p(d.getDate())} `;
    return `${day}${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };
  // The log of the spec on the ball.
  function paint(fresh = 0) {
    const cur = ORB.spec(), log = cur ? readLog(cur) : [];
    $("log-n").textContent = log.length ? String(log.length) : "";
    $("log").innerHTML = log.length ? log.map((e, i) => `<li class="${e.big ? "big" : ""} ${i < fresh ? "new" : ""}" data-i="${i}" title="${esc(e.text)}">
      <span class="d" style="background:${esc(e.col)}"></span><span class="tm">${hms(e.at)}</span>
      <span>${esc(e.text)}</span></li>`).join("")
      : `<li class="none">No events yet. Events show here while a build runs.</li>`;
    $("log").querySelectorAll("[data-i]").forEach(li => li.onclick = () => ORB.focus(log[li.dataset.i].id));
  }
  // The difference from the state that the page saw last. Stores the new state as "last seen".
  function diff(next) {
    let a = null; try { a = JSON.parse(localStorage.getItem(key("snap")) || "null"); } catch (e) {}
    const b = snap(next);
    try { localStorage.setItem(key("snap"), JSON.stringify(b)); } catch (e) {}
    return a ? diffSnap(a, b, { attempts: LIM.attempts }) : [];
  }
  function emit(events, initial) {
    sanitize();
    const at = Date.now(), bySpec = {};
    for (const e of events) (bySpec[e.spec] ||= []).push(e);
    for (const [id, list] of Object.entries(bySpec)) {
      const log = [...list.slice().reverse().map(e => ({ at, ...e })), ...readLog(id)].slice(0, LOG_MAX);
      try { localStorage.setItem(logPrefix + id, JSON.stringify(log)); } catch (e) {}
    }
    paint((bySpec[ORB.spec()] || []).length);
    ORB.emit(events.filter(e => e.spec === ORB.spec()), initial);
  }
  // Another tab wrote the log: show it here too.
  window.addEventListener("storage", e => { if (e.key && e.key.startsWith(logPrefix)) paint(); });
  return { diff, emit, paint };
})();
