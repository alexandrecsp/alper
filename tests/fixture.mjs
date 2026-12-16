// The fixture product: a hub and two small git repos (api, web) with known profiles.
// Each repo's test command fails while a file named FAIL exists, so tests can force brake 2.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { main } from "../scripts/alper.mjs";

export const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "alper.mjs");

export function sh(cwd, cmd, args, input) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", input, windowsHide: true });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed in ${cwd}:\n${r.stderr || r.stdout}`);
  return r.stdout.trim();
}
export const git = (cwd, ...args) => sh(cwd, "git", args);

// Run the CLI in-process. Returns { code, out, err, json }.
export function alper(hub, ...args) {
  const outW = process.stdout.write, errW = process.stderr.write;
  let out = "", err = "";
  process.stdout.write = s => { out += s; return true; };
  process.stderr.write = s => { err += s; return true; };
  let code;
  try { code = main([...args, "--hub", hub]); } finally { process.stdout.write = outW; process.stderr.write = errW; }
  let json = null;
  try { json = JSON.parse(out); } catch {}
  return { code, out: out.trim(), err: err.trim(), json };
}

// Run the CLI in-process with an input, as an agent pipes it on stdin (here through --input FILE).
export function alperIn(hub, input, ...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alper-in-"));
  const file = path.join(dir, "input");
  fs.writeFileSync(file, typeof input === "string" ? input : JSON.stringify(input));
  try { return alper(hub, ...args, "--input", file); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function makeRepo(root, name) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "--quiet", "--initial-branch=main");
  git(dir, "config", "user.email", "fixture@example.com");
  git(dir, "config", "user.name", "Fixture");
  git(dir, "config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(dir, "check.js"), "const fs=require('fs');if(fs.existsSync('FAIL')){console.error('expected status 422, received 500');process.exit(1)}console.log('ok')\n");
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, scripts: { test: "node check.js" } }, null, 2));
  fs.writeFileSync(path.join(dir, ".gitignore"), "FAIL\n");
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "-m", `${name} repo starts empty`);
  return dir;
}

export function makeProduct({ keyPattern = "^FUNC-\\d+$", keyFormat = "{key}: {subject}", webPrefix = "" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "alper-fx-"));
  const hub = path.join(root, "hub");
  fs.mkdirSync(hub);
  const api = makeRepo(root, "api");
  const web = makeRepo(root, "web");
  const r = alper(hub, "hub-init", "--product", "acme", "--key-pattern", keyPattern, "--key-format", keyFormat);
  if (r.code !== 0) throw new Error(r.err);
  for (const [name, dir] of [["api", api], ["web", web]]) {
    const a = alper(hub, "repo-add", name, "--remote", `git@example.com:acme/${name}.git`, "--path", dir);
    if (a.code !== 0) throw new Error(a.err);
  }
  fs.writeFileSync(path.join(hub, "repos", "api.yaml"), `name: api\nremote: git@example.com:acme/api.git\nchecks:\n  types: null\n  lint: null\n  tests: node check.js\ntestMode: default\narchitecture: layered\ncommitPrefix: ""\n`);
  fs.writeFileSync(path.join(hub, "repos", "web.yaml"), `name: web\nremote: git@example.com:acme/web.git\nchecks:\n  types: null\n  lint: null\n  tests: node check.js\ntestMode: default\narchitecture: component folders\ncommitPrefix: "${webPrefix}"\n`);
  return { root, hub, api, web, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

export const SPEC_BODY = `
# Customers pay with a saved card

## Problem Statement

Customers type their card on every purchase.

## Solution

Customers save a card once and pick it later.

## Diagrams

### Journey

\`\`\`mermaid
flowchart LR
  pay["Checkout"] --> save["Save the card"]:::new
\`\`\`

### Module map

\`\`\`mermaid
flowchart LR
  subgraph web
    page["Checkout page"]:::changed
  end
  subgraph api
    cards["Card store"]:::new
  end
  page --> cards
\`\`\`

## User Stories

1. As a customer, I want to save my card, so that I do not type it again.
2. As a customer, I want to pick a saved card, so that checkout is fast.

## Implementation Decisions

### Pattern picks

| Module | Repo | Pick | Reason |
|---|---|---|---|
| Card list | api | none | One query, one caller. |

## Testing Decisions

- Seam: the HTTP interface of the api.

## Out of Scope

- Wallets.

## Risks

| ID | Risk | Evidence | Warning sign | Disposition |
|---|---|---|---|---|
| R1 | The processor rejects a stored token after 90 days. | api:src/cards/processor.ts:20 | Charges with a saved card fail with "token expired". | story 2 |
| R2 | Customers do not save a card. | none in the repos: a product guess | Fewer than 5% of checkouts save a card. | accepted: the product team tracks it |
`;

// A spec with two milestones: M001 (api T001 -> web T002), M002 (api T003, web T004 <- T003).
export function makeSpec(fx, { key = "FUNC-1234", ticketsM1 } = {}) {
  const id = alper(fx.hub, "spec-new", "saved-card").json.id;
  const specFile = path.join(fx.hub, ".local", "specs", id, "spec.md");
  fs.writeFileSync(specFile, `---\nid: ${id}\ntitle: Customers pay with a saved card\nkey: ${key}\nstage: spec\nbases: { api: main, web: main }\n---\n${SPEC_BODY}`);
  const c = alper(fx.hub, "spec-confirm", id);
  if (c.code !== 0) throw new Error(c.out || c.err);
  const ms = (m, title) => {
    const r = alperIn(fx.hub, `## Goal\n\n${title} works end to end.\n\n${SHAPE}\n\n## Acceptance check\n\nA script calls the api and loads the web page.\n`, "new-milestone", id, m, "--title", title, "--stories", m === "M001" ? "1" : "2", "--check", "live", "--why", "the api and the web talk over HTTP");
    if (r.code !== 0) throw new Error(r.out || r.err);
  };
  const tk = (m, t, repo, title, blockedBy = "") => {
    const args = ["new-ticket", id, m, t, "--repo", repo, "--title", title, "--seam", "HTTP"];
    if (blockedBy) args.push("--blocked-by", blockedBy);
    const r = alperIn(fx.hub, TICKET_BODY(title), ...args);
    if (r.code !== 0) throw new Error(r.out || r.err);
    planTicket(fx, id, m, t);
  };
  ms("M001", "Customers save a card");
  (ticketsM1 || [["T001", "api", "Payment API stores a card token"], ["T002", "web", "Checkout page offers to save the card", "T001"]]).forEach(([t, r, ti, b]) => tk("M001", t, r, ti, b));
  ms("M002", "Customers pay with a saved card");
  tk("M002", "T003", "api", "Payment API charges a saved card");
  tk("M002", "T004", "web", "Checkout page pays with a saved card", "T003");
  return id;
}

// A milestone's Shape and a ticket's Tracer bullet, as the architect draws them.
export const SHAPE = "## Shape\n\n```mermaid\nflowchart LR\n  page --> cards\n```";
export const TRACER = "## Tracer bullet\n\n```mermaid\nflowchart LR\n  call[\"Request\"] --> out[\"Response\"]:::seam\n```";

// A ticket body as the architect writes it, with one criterion.
export const TICKET_BODY = title => `## What to build\n\n${title}.\n\n${TRACER}\n\n## Test seam\n\nHTTP.\n\n## Acceptance criteria\n\n- [ ] ${title}\n\n## Context\n\nThe spec.\n`;

// Write a ticket's Test plan with one row, as builder does before its first test.
export function planTicket(fx, id, m, t, clause = "the behavior works") {
  const r = alperIn(fx.hub, [{ criterion: 1, clause, seam: "HTTP", test: `${t} works`, assertion: "returns 200" }], "plan", id, m, t);
  if (r.code !== 0) throw new Error(r.out || r.err);
  return r;
}

// Make a change in a repo and stage it.
export function change(dir, file, text) {
  fs.writeFileSync(path.join(dir, file), text);
  git(dir, "add", "-A");
}
