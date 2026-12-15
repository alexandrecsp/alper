// The dashboard page's own files: the template loads its CSS and ES modules from /ui/, each
// import names a file and an export that exist, and the pure modules (events, 3D, helpers)
// give the right results with no browser.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { UI_DIR, uiFile, buildPage } from "../scripts/lib/dashboard.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const JS_DIR = path.join(UI_DIR, "js");
const load = name => import(pathToFileURL(path.join(JS_DIR, name)).href);
const modules = () => fs.readdirSync(JS_DIR).filter(f => f.endsWith(".js")).sort();
const source = name => fs.readFileSync(path.join(JS_DIR, name), "utf8");

// The names that a module exports: export function x, export const a = ..., b = ..., export let a, b.
function exportsOf(src) {
  const out = new Set();
  for (const m of src.matchAll(/^export (?:async )?function\s+([\w$]+)/gm)) out.add(m[1]);
  for (const m of src.matchAll(/^export (?:const|let) ([^\n]*)/gm)) {
    let depth = 0, cur = "", first = true;
    const names = [];
    for (const ch of m[1]) {
      if ("([{".includes(ch)) depth++;
      else if (")]}".includes(ch)) depth--;
      else if (ch === "," && depth === 0) { names.push(cur); cur = ""; continue; }
      cur += ch;
    }
    names.push(cur);
    for (const part of names) {
      const n = part.trim().match(/^([\w$]+)/);
      if (n && (first || /^[\w$]+\s*(=|$|;)/.test(part.trim()))) out.add(n[1]);
      first = false;
    }
  }
  return out;
}

test("dashboard ui: the template loads the CSS and the main module from /ui/, and both exist", () => {
  const tpl = fs.readFileSync(path.join(UI_DIR, "template.html"), "utf8");
  const refs = [...tpl.matchAll(/(?:href|src)="\/ui\/([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(refs.sort(), ["dashboard.css", "js/main.js"]);
  for (const r of refs) assert.ok(uiFile(r), `${r} is served`);
  assert.match(tpl, /<script type="module" src="\/ui\/js\/main\.js"><\/script>/);
  assert.ok(!/<style>/.test(tpl), "the CSS lives in dashboard.css");
});

test("dashboard ui: each import names a module that exists and a name that it exports", () => {
  const bad = [];
  for (const f of modules()) {
    for (const m of source(f).matchAll(/^import \{ ([^}]+) \} from "\.\/([\w.-]+)";$/gm)) {
      const [, names, target] = m;
      if (!fs.existsSync(path.join(JS_DIR, target))) { bad.push(`${f}: no ${target}`); continue; }
      const ex = exportsOf(source(target));
      for (const n of names.split(",").map(s => s.trim())) if (!ex.has(n)) bad.push(`${f}: ${target} does not export ${n}`);
    }
    assert.ok(!/^import .* from "(?!\.\/)/m.test(source(f)), `${f} imports only the page's own modules`);
  }
  assert.deepEqual(bad, []);
});

test("dashboard ui: each module is reached from main.js", () => {
  const seen = new Set(), todo = ["main.js"];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const m of source(f).matchAll(/from "\.\/([\w.-]+)"/g)) todo.push(m[1]);
  }
  assert.deepEqual(modules().filter(f => !seen.has(f)), [], "a module that main.js never reaches is dead code");
});

test("dashboard ui: /ui/ serves only .js and .css files under the page's folder", () => {
  assert.ok(uiFile("js/main.js"));
  assert.ok(uiFile("dashboard.css"));
  assert.equal(uiFile("template.html"), null, "the template is served as the hub's page, not as a file");
  assert.equal(uiFile("../lib/state.mjs"), null);
  assert.equal(uiFile("js/../../lib/dashboard.mjs"), null);
  assert.equal(uiFile("../../package.json"), null);
  assert.equal(uiFile(path.join(ROOT, "scripts/dashboard/js/main.js")), uiFile("js/main.js"), "an absolute path inside the folder is the same file");
  assert.equal(uiFile(path.join(ROOT, "server/server.mjs")), null);
  assert.equal(uiFile("js/none.js"), null);
});

test("dashboard ui: the page embeds the state and its tag for the modules to read", () => {
  const state = { hub: { name: "h <x>", limits: {}, refresh: 10, path: "/h", updated: "now" }, specs: [], repos: [], handoffs: [] };
  const page = buildPage(state);
  const m = page.html.match(/window\.__ALPER = \{\n  tag: "([0-9a-f]{16})",\n  state: (.*)\n\};/);
  assert.ok(m, "the boot script holds the tag and the state");
  assert.equal(m[1], page.tag);
  assert.equal(JSON.parse(m[2]).hub.name, "h <x>");
  assert.ok(!m[2].includes("<"), "the embedded state cannot close the script tag");
});

test("dashboard ui: util formats money, dates, spec numbers, and escapes HTML", async () => {
  const u = await load("util.js");
  assert.equal(u.esc(`<a href="x">&</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
  assert.equal(u.esc(null), "");
  assert.equal(u.usd(3.456), "$3.46");
  assert.equal(u.when("2026-12-14T16:29:19Z"), "2026-12-14 16:29");
  assert.equal(u.when(null), "");
  assert.equal(u.specNum("008-contrato-hex"), "008");
  assert.equal(u.specNum("draft"), "draft");
  assert.equal(u.short("6152a4d2abcdef"), "6152a4d");
  assert.equal(u.msGlyph({ phase: "pending" }), "todo");
  assert.equal(u.msGlyph({ phase: "building" }), "run");
  assert.equal(u.msGlyph({ phase: "done" }), "done");
  assert.equal(u.msGlyph({ phase: "done", stopReason: {} }), "blk", "a stop wins over the phase");
  assert.equal(u.stOf("nope"), u.STATUS.todo);
  const spec = { milestones: [{ id: "M1", tickets: [{ id: "T1" }, { id: "T2" }] }, { id: "M2", tickets: [{ id: "T3" }] }] };
  assert.deepEqual(u.allTickets(spec).map(x => `${x.m.id}/${x.t.id}`), ["M1/T1", "M1/T2", "M2/T3"]);
});

test("dashboard ui: 3D rotations keep length, turn the right way, and hashv is stable", async () => {
  const g = await load("math3d.js");
  const near = (a, b, msg) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${msg}: ${a} vs ${b}`));
  const quarter = g.qaxis([0, 0, 1], Math.PI / 2);
  near(g.qrot(quarter, [1, 0, 0]), [0, 1, 0], "a quarter turn around z takes x to y");
  near(g.qrot(g.qfromto([1, 0, 0], [0, 0, 1]), [1, 0, 0]), [0, 0, 1], "qfromto turns u onto v");
  near(g.qrot(g.qfromto([1, 0, 0], [-1, 0, 0]), [1, 0, 0]), [-1, 0, 0], "opposite vectors still turn");
  const v = [0.3, -1.2, 2];
  assert.ok(Math.abs(g.len(g.qrot(quarter, v)) - g.len(v)) < 1e-9, "a rotation keeps length");
  near(g.norm([0, 3, 4]), [0, 0.6, 0.8], "norm");
  near(g.norm([0, 0, 0]), [0, 0, 0], "norm of zero stays zero");
  const id = [0, 0, 0, 1];
  near(g.slerp(id, quarter, 0), id, "slerp at 0");
  near(g.slerp(id, quarter, 1), quarter, "slerp at 1");
  near(g.qrot(g.slerp(id, quarter, 0.5), [1, 0, 0]), [Math.SQRT1_2, Math.SQRT1_2, 0], "slerp halfway is half the turn");
  assert.equal(g.ease(0), 0); assert.equal(g.ease(1), 1); assert.equal(g.ease(0.5), 0.5);
  assert.equal(g.clamp1(3), 1); assert.equal(g.clamp1(-3), -1);
  assert.deepEqual(g.hashv("T012"), g.hashv("T012"), "the same id gets the same place on each refresh");
  assert.notDeepEqual(g.hashv("T012").v, g.hashv("T013").v);
  assert.ok(Math.abs(g.len(g.hashv("M004").v) - 1) < 1e-9, "the direction is a unit vector");
});

// A small state in the shape the state reader gives, with the fields that snap reads.
function state({ phase = "building", status = "todo", attempts = 0, files = [], review = [], followUps = [], stop = null, specState = "running" } = {}) {
  return { specs: [{
    id: "001-x", state: specState, followUpsHtml: followUps,
    milestones: [{ id: "M001", phase, stopReason: stop, verified: "", branch: "sdd/001-x/M001", acceptance: { files: [] }, review,
      tickets: [{ id: "T001", status, attempts, commit: status === "done" ? "abcdef1234" : null, files, repo: "api" }] }],
  }] };
}

test("dashboard ui: events say what changed between two states, in words", async () => {
  const { snap, diffSnap } = await load("events.js");
  const { OC } = await load("colors.js");
  const diff = (a, b) => diffSnap(snap(a), snap(b), { attempts: 3 }).map(e => e.text);

  assert.deepEqual(diff(state(), state()), [], "no change, no event");
  assert.deepEqual(diff(state(), state({ status: "in-progress" })), ["T001 · started in api"]);
  assert.deepEqual(diff(state({ status: "in-progress" }), state({ status: "in-progress", attempts: 2 })), ["T001 · attempt 2/3"], "the attempt limit comes from the argument");
  assert.deepEqual(diff(state(), state({ status: "done" })), ["T001 · done · abcdef1"]);
  assert.deepEqual(diff(state(), state({ files: ["a.ts", "b.ts"] })), ["T001 · touched 2 files"]);
  assert.deepEqual(diff(state({ phase: "pending" }), state({ phase: "building" })), ["M001 · branch sdd/001-x/M001", "M001 · building"]);
  assert.deepEqual(diff(state({ phase: "squashing" }), state({ phase: "done" })), ["M001 · milestone done, squashed"]);
  assert.deepEqual(diff(state(), state({ review: [{ id: "F1", axis: "spec" }] })), ["M001 · F1 · spec finding"]);
  assert.deepEqual(diff(state({ review: [{ id: "F1", axis: "spec" }] }), state({ review: [{ id: "F1", axis: "spec", verdict: "defer" }] })), ["M001 · F1 · judge: defer"]);
  assert.deepEqual(diff(state(), state({ followUps: [{ source: "M001 · F1" }] })), ["follow-up from M001 · F1"]);
  assert.deepEqual(diff({ specs: [] }, state()), ["new spec"]);

  const stop = diffSnap(snap(state()), snap(state({ status: "blocked", stop: { brake: 4, text: "needs a decision | about x\nmore", ticket: "T001" } })), { attempts: 3 });
  assert.deepEqual(stop.map(e => [e.text, e.big, e.col]), [
    ["STOP · brake 4 · M001 · T001 · needs a decision / about x", true, OC.stop],
    ["T001 · blocked in api", true, OC.stop],
  ], "a stop and a blocked ticket are big events in the stop color, with the first line of the reason");
  assert.equal(stop[0].id, "t:M001/T001", "a stop on a ticket points at the ticket");
});
