// The ticket graph: lanes are repos, columns are dependency depth.
import { go } from "./route.js";
import { $, allTickets, esc, glyph, stOf } from "./util.js";

export function drawGraph(spec, tickets, sel, doc) {
  const el = $("graph");
  if (!el || !tickets.length) return;
  const CW = 214, CH = 64, GX = 64, GY = 12, LANE_W = 92, PAD = 18;
  const byId = Object.fromEntries(tickets.map(t => [t.id, t]));
  const msOf = id => allTickets(spec).find(x => x.t.id === id).m;
  const depth = {};
  const d = t => depth[t.id] ?? (depth[t.id] = t.blockedBy.filter(b => byId[b]).reduce((a, b) => Math.max(a, d(byId[b]) + 1), 0));
  tickets.forEach(d);
  const order = [...Object.keys(spec.bases || {}), ...tickets.map(t => t.repo)];
  const repos = [...new Set(order)].filter(r => tickets.some(t => t.repo === r));
  const cols = Math.max(...tickets.map(t => depth[t.id])) + 1;
  const pos = {}; let y = 0; const lanes = [];
  repos.forEach(r => {
    const count = {}; let maxStack = 1;
    tickets.filter(t => t.repo === r).forEach(t => {
      const c = depth[t.id]; const k = count[c] = (count[c] || 0) + 1; maxStack = Math.max(maxStack, k);
      pos[t.id] = { x: LANE_W + PAD + c * (CW + GX), y: y + PAD + (k - 1) * (CH + GY) };
    });
    const hgt = PAD * 2 + maxStack * CH + (maxStack - 1) * GY;
    lanes.push({ r, y, h: hgt }); y += hgt;
  });
  const W = LANE_W + PAD * 2 + cols * CW + (cols - 1) * GX, H = y;
  el.style.width = W + "px"; el.style.height = H + "px";
  const related = new Set();
  if (sel) { related.add(sel.id); sel.blockedBy.forEach(b => related.add(b)); tickets.filter(t => t.blockedBy.includes(sel.id)).forEach(t => related.add(t.id)); }

  let html = lanes.map(l => `<div class="lane" style="top:${l.y}px;height:${l.h}px"><div class="lane-name"><div class="mono">${esc(l.r)}</div><div class="base">${esc((spec.bases || {})[l.r] || "")}</div></div></div>`).join("");
  let paths = "";
  tickets.forEach(t => t.blockedBy.filter(b => byId[b]).forEach(b => {
    const a = pos[b], z = pos[t.id];
    const x1 = a.x + CW, y1 = a.y + CH / 2, x2 = z.x - 6, y2 = z.y + CH / 2, mx = (x1 + x2) / 2;
    const hot = sel && (sel.id === t.id || sel.id === b);
    paths += `<path data-a="${b}" data-b="${t.id}" class="edge ${hot ? "hot" : sel ? "cold" : ""}" d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" marker-end="url(#arr${hot ? "h" : ""})"/>`;
  }));
  html += `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>
      <marker id="arr" viewBox="0 0 6 6" refX="1" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#6e6556"/></marker>
      <marker id="arrh" viewBox="0 0 6 6" refX="1" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#ece6da"/></marker>
    </defs>${paths}</svg>`;
  html += tickets.map(t => {
    const s = stOf(t.status), p = pos[t.id];
    const cls = ["card", sel && t.id === sel.id ? "sel" : "", t.status === "blocked" ? "blocked" : "", sel && !related.has(t.id) ? "dim" : ""].join(" ");
    return `<button class="${cls}" data-card="${t.id}" style="left:${p.x}px;top:${p.y}px;--c:${s.c}" title="${esc(t.title)}">
      <div class="row"><span class="id">${t.id}</span><span class="st">${glyph(s.g)}${s.label}</span></div>
      <div class="ti">${esc(t.title)}</div></button>`;
  }).join("");
  el.innerHTML = html;

  const paint = id => el.querySelectorAll(".edge").forEach(e => {
    const on = !!id && (e.dataset.a === id || e.dataset.b === id);
    e.classList.toggle("hot", on); e.classList.toggle("cold", !!id && !on);
    e.setAttribute("marker-end", on ? "url(#arrh)" : "url(#arr)");
  });
  el.querySelectorAll("[data-card]").forEach(c => {
    const id = c.dataset.card;
    c.onclick = () => go(spec, msOf(id), byId[id], "ticket");
    c.onmouseenter = () => paint(id);
    c.onmouseleave = () => paint(sel && sel.id);
  });
}
