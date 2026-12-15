// Pure helpers and the status tables that every view uses. No DOM access at load.

/* "pending" comes before "building" and has no segment in the track. */
export const PHASES = ["building", "accepting", "reviewing", "judging", "fixing", "squashing", "done"];

export const STATUS = {
  todo:          { g: "todo", c: "var(--todo)", label: "Todo" },
  "in-progress": { g: "run",  c: "var(--run)",  label: "In progress" },
  done:          { g: "done", c: "var(--done)", label: "Done" },
  blocked:       { g: "blk",  c: "var(--stop)", label: "Blocked" }
};
export const stOf = s => STATUS[s] || STATUS.todo;
export const SPEC_STATE = {
  stopped:  { g: "blk",  label: "Stopped" },
  running:  { g: "run",  label: "Running" },
  done:     { g: "done", label: "Done" },
  approved: { g: "todo", label: "Approved" },
  planning: { g: "todo", label: "Planning" }
};
export const msGlyph = m => m.stopReason ? "blk" : m.phase === "done" ? "done" : m.phase !== "pending" ? "run" : "todo";
export const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const glyph = g => `<span class="g ${g}" aria-hidden="true"></span>`;
export const $ = id => document.getElementById(id);
export const short = sha => sha ? String(sha).slice(0, 7) : "";
export const specNum = id => (String(id).match(/^\d+/) || [id])[0];
export const usd = n => "$" + Number(n).toFixed(2);
export const when = iso => String(iso || "").slice(0, 16).replace("T", " ");
export const allTickets = spec => spec.milestones.flatMap(m => m.tickets.map(t => ({ t, m })));
