#!/usr/bin/env node
// The dashboard server: one local process that serves the dashboard of many hubs, one hub
// at a time. Start and stop it with `alper dashboard up` and `alper dashboard down`.
//
//   /                  the list of hubs (with one hub: that hub's page)
//   /hubs.json         the list of hubs, for the page's hub picker
//   /h/<id>/           the hub's dashboard
//   /h/<id>/state.js   the hub's state, which the open page loads again on each refresh
//   /h/<id>/f/<path>   a file of a spec's prototypes/ folder, which the page links to
//
// Each request reads the hub fresh from its files and git (the state reader). The server
// writes nothing to a hub. It listens on 127.0.0.1 only, and refuses a request whose Host
// is not this server, so a web page cannot read a hub through DNS rebinding.
//
// node server/server.mjs --home <dir> [--port N]

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { readState, stamp } from "../scripts/lib/state.mjs";
import { buildPage, staleJs, MERMAID } from "../scripts/lib/dashboard.mjs";
import { esc } from "../scripts/lib/markdown.mjs";
import { CONFIG_FILE, SPECS_DIR } from "../scripts/lib/hub.mjs";
import { readHubs, files, writeJson, ROOT, pluginVersion, DEFAULT_PORT, PORT_TRIES } from "./control.mjs";

const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const home = path.resolve(arg("home") || ".");
const firstPort = arg("port") === undefined ? DEFAULT_PORT : Number(arg("port"));
const log = msg => process.stdout.write(`${stamp(Date.now())} ${msg}\n`);

const HTML = "text/html; charset=utf-8", JS = "text/javascript; charset=utf-8", JSON_T = "application/json; charset=utf-8", TEXT = "text/plain; charset=utf-8";
function send(res, code, type, body, headers = {}) {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers });
  res.end(body);
}

function hubsPage(hubs) {
  const rows = hubs.map(h => {
    const found = fs.existsSync(path.join(h.path, CONFIG_FILE));
    return `<li><a href="/h/${encodeURIComponent(h.id)}/">${esc(h.name)}</a><span class="p">${esc(h.path)}</span>${found ? "" : `<span class="x">not found</span>`}</li>`;
  }).join("");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Alper · hubs</title>
<style>
  body { font: 14px/1.5 ui-sans-serif, system-ui, sans-serif; color: #1d1d1b; background: #f6f5f1; margin: 0; padding: 48px; }
  h1 { font-size: 12px; letter-spacing: .28em; font-weight: 600; margin: 0 0 24px; }
  ul { list-style: none; padding: 0; margin: 0; max-width: 760px; }
  li { display: flex; gap: 16px; align-items: baseline; padding: 10px 0; border-bottom: 1px solid #dddbd3; }
  a { color: inherit; font-weight: 600; }
  .p { font: 12px ui-monospace, monospace; color: #77756e; }
  .x { font-size: 12px; color: #b3412c; }
  .none { color: #77756e; }
</style></head><body>
<h1>ALPER · HUBS</h1>
${hubs.length ? `<ul>${rows}</ul>` : `<p class="none">No hub yet. Run /alper:dashboard inside a hub.</p>`}
</body></html>`;
}

function errorPage(hub, e) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Alper · ${esc(hub.name)}</title></head>
<body style="font:14px/1.5 system-ui,sans-serif;padding:48px"><p><a href="/">All hubs</a></p>
<h1 style="font-size:16px">The dashboard of ${esc(hub.name)} could not be read</h1>
<p style="font-family:monospace">${esc(hub.path)}</p><pre>${esc(e && e.message || e)}</pre></body></html>`;
}

// The state reader gives an empty hub for a folder that is gone. Here that would read as
// "no specs", so a hub with no config is an error: the hub moved, or it is deleted.
function read(hub) {
  if (!fs.existsSync(path.join(hub.path, CONFIG_FILE))) throw new Error(`No ${CONFIG_FILE} in ${hub.path}. The hub moved or is deleted: run /alper:dashboard in it again, or forget it.`);
  return buildPage(readState(hub.path));
}

// A prototype file: only under <hub>/.local/specs/<spec>/prototypes/, never outside it.
const TYPES = { ".html": HTML, ".htm": HTML, ".css": "text/css; charset=utf-8", ".js": JS, ".mjs": JS, ".json": JSON_T, ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
function protoFile(hub, rel) {
  const specs = path.resolve(hub.path, SPECS_DIR);
  const inSpecs = path.relative(specs, path.resolve(hub.path, rel));
  const parts = inSpecs.split(path.sep);
  if (path.isAbsolute(inSpecs) || parts[0] === ".." || parts.length < 3 || parts[1] !== "prototypes") return null;
  const file = path.join(specs, inSpecs);
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
}

let allowedHosts = new Set();

function handle(req, res) {
  if (!allowedHosts.has(req.headers.host)) return send(res, 403, TEXT, "This server answers only on 127.0.0.1 and localhost.\n");
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, TEXT, "Read only.\n", { allow: "GET, HEAD" });
  let p;
  try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { return send(res, 400, TEXT, "Bad path.\n"); }
  const hubs = readHubs(home);

  if (p === "/" || p === "/index.html") {
    if (hubs.length === 1) return send(res, 302, TEXT, "", { location: `/h/${encodeURIComponent(hubs[0].id)}/` });
    return send(res, 200, HTML, hubsPage(hubs));
  }
  if (p === "/hubs.json") return send(res, 200, JSON_T, JSON.stringify(hubs.map(h => ({ id: h.id, name: h.name, path: h.path, found: fs.existsSync(path.join(h.path, CONFIG_FILE)) }))));
  if (p === "/health") return send(res, 200, JSON_T, JSON.stringify({ ok: true, pid: process.pid, root: ROOT, version: pluginVersion() }));

  const m = p.match(/^\/h\/([^/]+)(\/.*)?$/);
  const hub = m && hubs.find(h => h.id === m[1]);
  if (!hub) return send(res, 404, TEXT, "No such hub. See / for the list.\n");
  const rest = m[2];
  if (rest && rest.startsWith("/f/")) {
    const file = protoFile(hub, rest.slice(3));
    if (!file) return send(res, 404, TEXT, "Not found.\n");
    // A sandbox gives the file its own origin, so a prototype's script cannot read the hubs.
    const type = TYPES[path.extname(file).toLowerCase()] || TEXT;
    return send(res, 200, type, req.method === "HEAD" ? "" : fs.readFileSync(file), { "content-security-policy": "sandbox allow-scripts allow-forms allow-popups" });
  }
  if (rest === undefined) return send(res, 301, TEXT, "", { location: `/h/${encodeURIComponent(hub.id)}/` });
  if (rest === "/" || rest === "/index.html") {
    try { return send(res, 200, HTML, read(hub).html); } catch (e) { log(`${hub.id}: ${e.message}`); return send(res, 500, HTML, errorPage(hub, e)); }
  }
  if (rest === "/state.js") {
    // A read that fails keeps the open page on its last state, with a stale mark.
    try { return send(res, 200, JS, read(hub).js); } catch (e) { log(`${hub.id}: ${e.message}`); return send(res, 200, JS, staleJs({ at: stamp(Date.now()), error: String(e.message).slice(0, 300) })); }
  }
  if (rest === "/mermaid.min.js") {
    if (!fs.existsSync(MERMAID)) return send(res, 404, TEXT, "mermaid is missing from the plugin.\n");
    res.writeHead(200, { "content-type": JS, "cache-control": "max-age=3600", "x-content-type-options": "nosniff" });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(MERMAID).pipe(res);
  }
  return send(res, 404, TEXT, "Not found.\n");
}

const server = http.createServer((req, res) => {
  try { handle(req, res); } catch (e) { log(`error: ${e.stack || e}`); if (!res.headersSent) send(res, 500, TEXT, "Server error.\n"); else res.end(); }
});

function cleanup() {
  const f = files(home).server;
  try { if (JSON.parse(fs.readFileSync(f, "utf8")).pid === process.pid) fs.rmSync(f, { force: true }); } catch { /* no file */ }
}
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { cleanup(); process.exit(0); });

function listen(port, triesLeft) {
  server.once("error", e => {
    if (e.code === "EADDRINUSE" && port !== 0 && triesLeft > 0) return listen(port + 1, triesLeft - 1);
    log(`cannot listen on ${port}: ${e.message}`);
    process.exit(1);
  });
  server.listen(port, "127.0.0.1", () => {
    server.removeAllListeners("error");
    server.on("error", e => log(`error: ${e.message}`));
    const bound = server.address().port;
    allowedHosts = new Set([`127.0.0.1:${bound}`, `localhost:${bound}`]);
    const url = `http://127.0.0.1:${bound}`;
    writeJson(files(home).server, { pid: process.pid, port: bound, url, root: ROOT, version: pluginVersion(), started: stamp(Date.now()) });
    log(`serving ${url} (pid ${process.pid})`);
  });
}

if (!Number.isInteger(firstPort) || firstPort < 0 || firstPort > 65535) { log(`bad port: ${arg("port")}`); process.exit(2); }
listen(firstPort, PORT_TRIES);
