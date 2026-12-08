// The dashboard server's control side: the list of hubs it serves, and up, down, and
// status for its process. The CLI (`alper dashboard up|down|status|forget`) calls it.
//
// The server is one process for the whole machine, not one for each hub. Its files live
// outside every hub and outside the plugin (a plugin update replaces the plugin folder):
//   <home>/hubs.json    the hubs it serves: [{ id, name, path, added }]
//   <home>/server.json  the running process: { pid, port, url, root, version, code, started }
//   <home>/server.log   the process's output
//   <home>/settings.json  the developer's choices: { port }
// <home> is $ALPER_HOME/dashboard, else ~/.alper/dashboard.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readConfig } from "../scripts/lib/hub.mjs";
import { stamp } from "../scripts/lib/state.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SERVER = path.join(ROOT, "server", "server.mjs");
export const DEFAULT_PORT = 7480;
// A busy port: the server tries the next ports, up to this many.
export const PORT_TRIES = 20;

export const homeDir = (env = process.env) =>
  path.join(env.ALPER_HOME ? path.resolve(env.ALPER_HOME) : path.join(os.homedir(), ".alper"), "dashboard");
export const files = home => ({ hubs: path.join(home, "hubs.json"), server: path.join(home, "server.json"), log: path.join(home, "server.log"), settings: path.join(home, "settings.json") });

export function pluginVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, ".claude-plugin", "plugin.json"), "utf8")).version || null; } catch { return null; }
}

// A hash of the code that the server process loads: the .mjs files in server/ and
// scripts/lib/. A running server whose hash differs runs old code, so `up` restarts it.
// The plugin version cannot tell this: it does not change on each code change. The
// template is not in the hash: the server reads it again on each request.
export function codeHash(root = ROOT) {
  const out = [];
  const walk = dir => {
    let names;
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of names) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) walk(p);
      else if (d.name.endsWith(".mjs")) out.push(path.relative(root, p).split(path.sep).join("/"));
    }
  };
  walk(path.join(root, "server"));
  walk(path.join(root, "scripts", "lib"));
  const h = crypto.createHash("sha256");
  for (const rel of out.sort()) h.update(`${rel}\n${fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n")}\n`);
  return h.digest("hex").slice(0, 16);
}

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

// Two spellings of one folder are one hub. Windows paths ignore case.
const samePath = (a, b) => {
  const n = p => path.resolve(p).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};

export const slug = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[^\w]+/g, "-").replace(/_/g, "-").replace(/^-+|-+$/g, "") || "hub";

// ------------------------------------------------------------------ settings

export function readSettings(home) {
  const s = readJson(files(home).settings, {});
  return s && typeof s === "object" && !Array.isArray(s) ? s : {};
}

// The port the server starts on: the saved one, else the default.
export const savedPort = home => {
  const p = readSettings(home).port;
  return Number.isInteger(p) && p >= 0 && p <= 65535 ? p : DEFAULT_PORT;
};

// ------------------------------------------------------------------ hubs

export function readHubs(home) {
  const list = readJson(files(home).hubs, []);
  return Array.isArray(list) ? list.filter(h => h && h.id && h.path) : [];
}

// Add a hub, or refresh its name when the list has it already. The id is the URL path
// (/h/<id>/), so it never changes once given.
export function addHub(home, hub) {
  const list = readHubs(home);
  let name = path.basename(hub);
  try { name = readConfig(hub).product || name; } catch { /* the page shows the read error */ }
  const had = list.find(h => samePath(h.path, hub));
  if (had) {
    if (had.name !== name) { had.name = name; writeJson(files(home).hubs, list); }
    return { entry: had, added: false };
  }
  const base = slug(name);
  let id = base;
  for (let i = 2; list.some(h => h.id === id); i++) id = `${base}-${i}`;
  const entry = { id, name, path: path.resolve(hub), added: stamp(Date.now()) };
  list.push(entry);
  writeJson(files(home).hubs, list);
  return { entry, added: true };
}

// Take a hub off the list, by id or by path. Returns the entry, or null when the list does not have it.
export function forgetHub(home, ref) {
  const list = readHubs(home);
  const i = list.findIndex(h => h.id === ref || samePath(h.path, ref));
  if (i < 0) return null;
  const [entry] = list.splice(i, 1);
  writeJson(files(home).hubs, list);
  return entry;
}

export const findHubEntry = (home, hub) => readHubs(home).find(h => samePath(h.path, hub)) || null;
export const hubUrl = (info, id) => `${info.url}/h/${encodeURIComponent(id)}/`;

// ------------------------------------------------------------------ process

export const alive = pid => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
};
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// The running server, or null. A server.json whose process is gone is removed.
export function serverInfo(home) {
  const f = files(home).server;
  const info = readJson(f, null);
  if (!info) return null;
  if (alive(info.pid)) return info;
  fs.rmSync(f, { force: true });
  return null;
}

function logTail(home) {
  try { return fs.readFileSync(files(home).log, "utf8").trim().split(/\r?\n/).slice(-5).join("\n"); } catch { return ""; }
}

// Start the server when it is not running. A server from another plugin folder, or one
// that runs other code (codeHash), stops first, so the page always comes from the plugin
// that runs the command.
// port: the developer's choice. It is saved for each later start, and a running server on
// another port moves to it. With no port, the server starts on the saved port and a running
// server stays where it is (a busy port moved it to the next free one).
// Returns the server info with { started, restarted, moved }.
export function up(home, { port } = {}) {
  if (port !== undefined) { fs.mkdirSync(home, { recursive: true }); writeJson(files(home).settings, { ...readSettings(home), port }); }
  const want = port ?? savedPort(home);
  let info = serverInfo(home), restarted = false, moved = false;
  if (info && (!samePath(info.root, ROOT) || info.code !== codeHash())) { down(home); restarted = true; info = null; }
  else if (info && port !== undefined && port !== 0 && info.port !== port) { down(home); moved = true; info = null; }
  if (info) return { ...info, started: false, restarted, moved };
  fs.mkdirSync(home, { recursive: true });
  const f = files(home);
  fs.rmSync(f.server, { force: true });
  const log = fs.openSync(f.log, "a");
  let child;
  try {
    child = spawn(process.execPath, [SERVER, "--home", home, "--port", String(want)], { detached: true, stdio: ["ignore", log, log], windowsHide: true });
    child.unref();
  } finally { fs.closeSync(log); }
  for (const until = Date.now() + 10000; Date.now() < until;) {
    const now = readJson(f.server, null);
    if (now && now.pid === child.pid) return { ...now, started: true, restarted, moved };
    if (!alive(child.pid)) break;
    sleep(50);
  }
  if (alive(child.pid)) try { process.kill(child.pid); } catch { /* gone */ }
  const tail = logTail(home);
  throw new Error(`the dashboard server did not start.${tail ? ` Its log ends with:\n${tail}` : ""}\nLog: ${f.log}`);
}

// Stop the server. Returns { stopped, pid }.
export function down(home) {
  const info = serverInfo(home);
  if (!info) return { stopped: false, pid: null };
  try { process.kill(info.pid); } catch { /* gone */ }
  for (const until = Date.now() + 5000; Date.now() < until && alive(info.pid);) sleep(50);
  if (alive(info.pid)) throw new Error(`the dashboard server (pid ${info.pid}) did not stop`);
  fs.rmSync(files(home).server, { force: true });
  return { stopped: true, pid: info.pid };
}
