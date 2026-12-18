// The dashboard server: one local process serves the dashboard of many hubs, one hub at a
// time, from fresh state on each request. `alper dashboard up|down|status|forget` controls it.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { makeProduct, makeSpec, alper } from "./fixture.mjs";
import { extractState } from "../scripts/lib/dashboard.mjs";
import * as D from "../server/control.mjs";

const ok = r => { assert.equal(r.code, 0, r.err || r.out); return r; };

// A raw request, so the test can send any Host header and method.
function get(url, { method = "GET", host } = {}) {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: host ? { host } : {} }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", c => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("dashboard server: serves many hubs, one page each, read only, and stops", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "alper-home-"));
  const was = process.env.ALPER_HOME;
  process.env.ALPER_HOME = home;
  const dhome = D.homeDir();
  assert.equal(dhome, path.join(home, "dashboard"));
  const a = makeProduct(), b = makeProduct();
  const gone = fs.mkdtempSync(path.join(os.tmpdir(), "alper-gone-"));
  try {
    makeSpec(a);
    let st = ok(alper(a.hub, "dashboard", "status")).json;
    assert.equal(st.running, false);
    assert.deepEqual(st.hubs, []);

    // An older version wrote the page into the hub: up removes that copy.
    fs.mkdirSync(path.join(a.hub, ".local", "dashboard"), { recursive: true });
    fs.writeFileSync(path.join(a.hub, ".local", "dashboard", "index.html"), "OLD");
    const upA = ok(alper(a.hub, "dashboard", "up", "--port", "0")).json;
    assert.equal(upA.server.started, true);
    assert.equal(upA.removedOld, true);
    assert.ok(!fs.existsSync(path.join(a.hub, ".local", "dashboard")));
    assert.equal(upA.hubs, 1);
    assert.match(upA.url, /^http:\/\/127\.0\.0\.1:\d+\/h\/[\w-]+\/$/);
    assert.ok(upA.next);
    const upB = ok(alper(b.hub, "dashboard", "up", "--port", "0")).json;
    assert.equal(upB.server.started, false, "a second hub joins the running server");
    assert.equal(upB.server.pid, upA.server.pid);
    assert.equal(upB.hubs, 2);
    assert.notEqual(upB.hub.id, upA.hub.id, "two hubs with one name get two ids");
    const again = ok(alper(a.hub, "dashboard", "up")).json;
    assert.equal(again.hub.id, upA.hub.id, "a hub on the list keeps its id");
    assert.equal(again.hubs, 2);
    const base = upA.url.replace(/\/h\/.*$/, "");

    // The list, and each hub's page from fresh state.
    const list = await get(`${base}/`);
    assert.equal(list.status, 200);
    for (const u of [upA, upB]) assert.ok(list.body.includes(`/h/${u.hub.id}/`));
    // The hub page: always the list, even with one hub, and it marks the hub the logo came from.
    const hp = await get(`${base}/hubs/?from=${upB.hub.id}`);
    assert.equal(hp.status, 200);
    for (const u of [upA, upB]) assert.ok(hp.body.includes(`/h/${u.hub.id}/`));
    assert.match(hp.body, new RegExp(`<li class="here"><a href="/h/${upB.hub.id}/">`), "the hub the developer came from is marked");
    assert.equal((await get(`${base}/hubs`)).status, 301);
    assert.match((await get(upA.url)).body, /<a class="brand" id="brand" href="\/hubs\/"/, "the logo opens the hub page");
    const hubs = JSON.parse((await get(`${base}/hubs.json`)).body);
    assert.deepEqual(hubs.map(h => h.id), [upA.hub.id, upB.hub.id]);
    const page = await get(upA.url);
    assert.equal(page.status, 200);
    assert.match(page.headers["content-type"], /text\/html/);
    const state = extractState(page.body);
    assert.equal(state.specs.length, 1, "hub A has its one spec");
    assert.equal(extractState((await get(upB.url)).body).specs.length, 0, "hub B has none");
    const js = await get(`${upA.url}state.js`);
    assert.match(js.body, /^window\.__alperNext && window\.__alperNext\(/);
    assert.equal(js.headers["cache-control"], "no-store");
    // The page's state tag: the same tag gets a short "no change"; another tag, the state.
    const tag = page.body.match(/\n  tag: "([0-9a-f]{16})",\n/)[1];
    assert.ok(js.body.trimEnd().endsWith(`"${tag}");`), "state.js carries the tag of its state");
    assert.equal((await get(`${upA.url}state.js?t=${tag}&n=1`)).body, "window.__alperSame && window.__alperSame();\n");
    assert.match((await get(`${upA.url}state.js?t=0000000000000000&n=1`)).body, /^window\.__alperNext/);
    // The page's own CSS and ES modules, the same for every hub. Nothing else under /ui/.
    const mod = await get(`${base}/ui/js/main.js`);
    assert.equal(mod.status, 200);
    assert.match(mod.headers["content-type"], /^text\/javascript/);
    assert.match(mod.body, /^import /m);
    assert.match((await get(`${base}/ui/dashboard.css`)).headers["content-type"], /^text\/css/);
    assert.equal((await get(`${base}/ui/template.html`)).status, 404);
    assert.equal((await get(`${base}/ui/%2e%2e/lib/state.mjs`)).status, 404, "no path out of the page's folder");
    assert.equal((await get(`${base}/ui/js/none.js`)).status, 404);
    // A part that a view loads when it opens: a ticket's sections, with the tag the state has.
    const sp = state.specs[0], m0 = sp.milestones[0], t0 = m0.tickets[0];
    const doc = await get(`${upA.url}doc.json?k=${encodeURIComponent(`t/${sp.id}/${m0.id}/${t0.id}`)}`);
    assert.equal(doc.status, 200);
    assert.match(doc.headers["content-type"], /application\/json/);
    const dj = JSON.parse(doc.body);
    assert.equal(dj.tag, t0.sectionsTag);
    assert.ok(dj.data.length && dj.data.every(x => typeof x.html === "string"));
    assert.equal((await get(`${upA.url}doc.json?k=nope`)).status, 404);
    assert.equal((await get(`${upA.url}doc.json?k=__proto__`)).status, 404, "only the part keys");
    assert.equal((await get(upA.url.replace(/\/$/, ""))).status, 301);
    assert.equal((await get(`${upA.url}mermaid.min.js`, { method: "HEAD" })).status, 200);

    // A mockup file: served in a sandbox, and only from a mockup's folder.
    const sid = fs.readdirSync(path.join(a.hub, ".local", "specs"))[0];
    const pdir = path.join(a.hub, ".local", "mockups", "pay");
    fs.mkdirSync(pdir, { recursive: true });
    fs.writeFileSync(path.join(pdir, "mockup.html"), "<p>round 3</p>");
    const mk = await get(`${upA.url}f/.local/mockups/pay/mockup.html`);
    assert.equal(mk.status, 200);
    assert.equal(mk.body, "<p>round 3</p>");
    assert.match(mk.headers["content-type"], /^text.html/);
    assert.match(mk.headers["content-security-policy"], /^sandbox /, "the mockup gets its own origin");
    assert.equal((await get(`${upA.url}f/alper.yaml`)).status, 404, "a hub file outside the mockups");
    assert.equal((await get(`${upA.url}f/.local/specs/${sid}/spec.md`)).status, 404, "a spec file outside the mockups");
    assert.equal((await get(`${upA.url}f/.local/mockups/mockup.html`)).status, 404, "a file must be in a mockup's folder");
    assert.equal((await get(`${upA.url}f/.local/mockups/pay/..%2F..%2F..%2Falper.yaml`)).status, 404, "dots cannot climb out");

    // A change to the hub shows on the next request, with no render.
    makeSpec(a, { key: "FUNC-9" });
    assert.equal(extractState((await get(upA.url)).body).specs.length, 2);

    // Read only, and only for this machine's names.
    assert.equal((await get(upA.url, { method: "POST" })).status, 405);
    assert.equal((await get(upA.url, { host: "evil.example" })).status, 403);
    assert.equal((await get(`${base}/h/nope/`)).status, 404);
    assert.equal((await get(`${base}/h/${upA.hub.id}/../../hubs.json`)).status, 200, "the URL parser resolves dots before the routes; nothing reads a file by path");

    // A hub that cannot be read: its state.js says stale, so an open page keeps its last state.
    const g = D.addHub(dhome, gone).entry;
    fs.rmSync(gone, { recursive: true, force: true });
    const stale = await get(`${base}/h/${g.id}/state.js`);
    assert.equal(stale.status, 200);
    assert.match(stale.body, /^window\.__alperStale && window\.__alperStale\(\{"at":/);
    assert.equal((await get(`${base}/h/${g.id}/`)).status, 500);
    st = ok(alper(a.hub, "dashboard", "status")).json;
    assert.equal(st.running, true);
    assert.equal(st.hubs.find(h => h.id === g.id).found, false);

    // Plain `dashboard` gives the hub's url when the server serves it.
    assert.equal(ok(alper(a.hub, "dashboard")).json.url, upA.url);

    // Forget: by id or by path. With one hub left, / goes to it.
    assert.equal(ok(alper(a.hub, "dashboard", "forget", g.id)).json.removed.id, g.id);
    assert.equal(ok(alper(b.hub, "dashboard", "forget")).json.removed.id, upB.hub.id);
    assert.equal(alper(b.hub, "dashboard", "forget").code, 1, "a hub that is not on the list");
    const one = await get(`${base}/`);
    assert.equal(one.status, 302);
    assert.equal(one.headers.location, `/h/${upA.hub.id}/`);

    // A server that runs other code than the code on disk restarts on the next up.
    const sf = D.files(dhome).server;
    assert.equal(JSON.parse(fs.readFileSync(sf, "utf8")).code, D.codeHash(), "the server records the hash of the code it loaded");
    const oldPid = JSON.parse(fs.readFileSync(sf, "utf8")).pid;
    fs.writeFileSync(sf, JSON.stringify({ ...JSON.parse(fs.readFileSync(sf, "utf8")), code: "old" }));
    const re = ok(alper(a.hub, "dashboard", "up")).json;
    assert.equal(re.server.restarted, true);
    assert.notEqual(re.server.pid, oldPid);
    assert.equal(D.alive(oldPid), false);
    assert.equal(ok(alper(a.hub, "dashboard", "up")).json.server.restarted, false, "same code: no restart");

    const down = ok(alper(a.hub, "dashboard", "down")).json;
    assert.equal(down.stopped, true);
    assert.equal(down.hubs, 1, "down keeps the list");
    assert.equal(D.alive(down.pid), false);
    assert.equal(ok(alper(a.hub, "dashboard", "status")).json.running, false);
    assert.equal(ok(alper(a.hub, "dashboard", "down")).json.stopped, false);
    assert.equal(ok(alper(a.hub, "dashboard")).json.url, null, "no server: no url");
    await assert.rejects(get(upA.url));
  } finally {
    try { D.down(dhome); } catch { /* stopped */ }
    if (was === undefined) delete process.env.ALPER_HOME; else process.env.ALPER_HOME = was;
    a.cleanup(); b.cleanup();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dashboard server: a bad port or an unknown subcommand is a usage error, and starts nothing", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "alper-home-"));
  const was = process.env.ALPER_HOME;
  process.env.ALPER_HOME = home;
  try {
    assert.equal(alper(home, "dashboard", "up", "--port", "x").code, 2);
    assert.equal(alper(home, "dashboard", "up", "--port", "70000").code, 2);
    assert.equal(alper(home, "dashboard", "nope").code, 2);
    assert.equal(D.serverInfo(D.homeDir()), null);
    assert.deepEqual(D.readHubs(D.homeDir()), []);
  } finally {
    if (was === undefined) delete process.env.ALPER_HOME; else process.env.ALPER_HOME = was;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// Two ports that are free now: the test listens on port 0, then lets go.
async function freePorts(n) {
  const servers = await Promise.all(Array.from({ length: n }, () => new Promise(r => { const s = http.createServer(); s.listen(0, "127.0.0.1", () => r(s)); })));
  const ports = servers.map(s => s.address().port);
  await Promise.all(servers.map(s => new Promise(r => s.close(r))));
  return ports;
}

test("dashboard server: --port is saved for later starts, and moves a running server", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "alper-home-"));
  const was = process.env.ALPER_HOME;
  process.env.ALPER_HOME = home;
  const dhome = D.homeDir();
  const fx = makeProduct();
  try {
    const [p1, p2] = await freePorts(2);
    assert.equal(ok(alper(fx.hub, "dashboard", "status")).json.savedPort, D.DEFAULT_PORT);
    const first = ok(alper(fx.hub, "dashboard", "up", "--port", String(p1))).json;
    assert.equal(first.server.port, p1);
    assert.equal(first.server.savedPort, p1);
    assert.equal(first.server.moved, false);
    const same = ok(alper(fx.hub, "dashboard", "up")).json;
    assert.equal(same.server.started, false, "no port: the running server stays");
    assert.equal(same.server.port, p1);

    const moved = ok(alper(fx.hub, "dashboard", "up", "--port", String(p2))).json;
    assert.equal(moved.server.moved, true);
    assert.equal(moved.server.started, true);
    assert.equal(moved.server.port, p2);
    assert.ok(moved.url.includes(`:${p2}/`));
    assert.equal(D.alive(first.server.pid), false, "the old process stopped");
    assert.equal((await get(moved.url)).status, 200);
    await assert.rejects(get(first.url));

    ok(alper(fx.hub, "dashboard", "down"));
    const back = ok(alper(fx.hub, "dashboard", "up")).json;
    assert.equal(back.server.port, p2, "the next start uses the saved port");
    assert.deepEqual(D.readSettings(dhome), { port: p2 });
    assert.equal(alper(fx.hub, "dashboard", "up", "--port", "x").code, 2);
    assert.deepEqual(D.readSettings(dhome), { port: p2 }, "a bad port saves nothing");
  } finally {
    try { D.down(dhome); } catch { /* stopped */ }
    if (was === undefined) delete process.env.ALPER_HOME; else process.env.ALPER_HOME = was;
    fx.cleanup();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("dashboard server: the code hash changes with the server's code, and only with it", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "alper-code-"));
  try {
    fs.mkdirSync(path.join(root, "server"), { recursive: true });
    fs.mkdirSync(path.join(root, "scripts", "lib", "providers"), { recursive: true });
    fs.writeFileSync(path.join(root, "server", "server.mjs"), "a\n");
    fs.writeFileSync(path.join(root, "scripts", "lib", "providers", "x.mjs"), "b\n");
    const h = D.codeHash(root);
    assert.match(h, /^[0-9a-f]{16}$/);
    fs.writeFileSync(path.join(root, "server", "server.mjs"), "a\r\n");
    assert.equal(D.codeHash(root), h, "line ends do not count");
    fs.writeFileSync(path.join(root, "scripts", "lib", "notes.md"), "c");
    assert.equal(D.codeHash(root), h, "only .mjs files count");
    fs.writeFileSync(path.join(root, "scripts", "lib", "providers", "x.mjs"), "b2\n");
    assert.notEqual(D.codeHash(root), h, "a file in a subfolder counts");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
