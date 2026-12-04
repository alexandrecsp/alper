// A fake hub to watch the dashboard. Not a test: node --test does not pick it up.
//
// It builds a product with the test fixture (a hub and two small git repos, api and web),
// writes a spec with three milestones, and then plays a build through the real CLI, one step
// at a time. Each CLI call redraws the dashboard, so an open page shows each step live.
//
//   node tests/fake-hub.mjs [--step 3] [--wait 10] [--refresh 2] [--open] [--no-stop]
//
//   --step     seconds between steps (default 3)
//   --wait     seconds before the first step, to open the page (default 10)
//   --refresh  the page's refresh in seconds (default 2)
//   --open     open the dashboard in the default browser
//   --no-stop  end with every milestone done, with no stop
//
// The script keeps the hub. It prints the folder to delete when you are done.

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { makeProduct, makeSpec, planTicket, alper, git } from "./fixture.mjs";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf("--" + name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? Number(args[i + 1]) : def; };
const flag = name => args.includes("--" + name);
const STEP = opt("step", 3), WAIT = opt("wait", 10), REFRESH = opt("refresh", 2);

const run = (...a) => {
  const r = alper(fx.hub, ...a);
  // 3 is a brake: the stop step asks for it.
  if (r.code !== 0 && r.code !== 3) throw new Error(`alper ${a.join(" ")} failed (${r.code}):\n${r.err || r.out}`);
  return r.json;
};
const sleep = s => new Promise(res => setTimeout(res, s * 1000));

// Write files in a repo and stage them. lines: how many lines each file gets, so the
// dashboard shows spikes of different lengths. A second write to a file adds lines.
function write(repo, files) {
  const dir = fx[repo];
  for (const [file, lines] of Object.entries(files)) {
    const p = path.join(dir, file);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const old = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
    fs.writeFileSync(p, old + Array.from({ length: lines }, (_, i) => `// ${file} line ${i + 1} ${Date.now()}`).join("\n") + "\n");
  }
  git(dir, "add", "-A");
}

// ---------------------------------------------------------------- the product and the spec

console.log("Building the fake product...");
const fx = makeProduct();
const id = makeSpec(fx);

// A third milestone with five tickets, so one step can start or finish many at once.
run("new-milestone", id, "M003", "--title", "Customers manage saved cards");
const m3 = path.join(fx.hub, ".local", "specs", id, "milestones", "M003", "milestone.md");
fs.writeFileSync(m3, fs.readFileSync(m3, "utf8")
  .replace("## Goal\n", "## Goal\n\nCustomers see and delete their saved cards.\n")
  .replace("## Acceptance check\n", "## Acceptance check\n\nA script lists, deletes, and lists the cards again.\n"));
const M3 = [
  ["T005", "api", "Payment API lists saved cards"],
  ["T006", "api", "Payment API deletes a saved card"],
  ["T007", "web", "Card list page shows saved cards", "T005"],
  ["T008", "web", "Card list page deletes a card", "T006"],
  ["T009", "api", "Payment API marks expired cards"],
];
for (const [t, repo, title, by] of M3) {
  run("new-ticket", id, "M003", t, "--repo", repo, "--title", title, "--seam", "HTTP", ...(by ? ["--blocked-by", by] : []));
  planTicket(fx, id, "M003", t);
}
run("config-set", `dashboard.refresh=${REFRESH}`);
run("stage", id, "approved");
const page = run("dashboard").file;

console.log(`\nHub:       ${fx.hub}`);
console.log(`Dashboard: ${page}`);
if (flag("open")) {
  const [cmd, a] = process.platform === "win32" ? ["cmd", ["/c", "start", "", page]] : process.platform === "darwin" ? ["open", [page]] : ["xdg-open", [page]];
  spawn(cmd, a, { detached: true, stdio: "ignore" }).unref();
}
console.log(`\nThe build starts in ${WAIT}s. One step every ${STEP}s.\n`);
await sleep(WAIT);

// ---------------------------------------------------------------- the build

// The files that each ticket touches, with their line counts. store.js is shared, so it sits between tickets.
const FILES = {
  T001: ["api", { "src/cards/store.js": 40, "src/cards/token.js": 25, "test/cards.store.test.js": 60 }],
  T002: ["web", { "src/checkout/SaveCard.jsx": 55, "src/checkout/checkout.css": 12, "test/SaveCard.test.jsx": 40 }],
  T003: ["api", { "src/payments/charge.js": 70, "src/payments/gateway.js": 30, "test/charge.test.js": 80 }],
  T004: ["web", { "src/checkout/PickCard.jsx": 65, "src/checkout/Checkout.jsx": 20, "test/PickCard.test.jsx": 45 }],
  T005: ["api", { "src/cards/list.js": 35, "src/cards/store.js": 10, "test/cards.list.test.js": 50 }],
  T006: ["api", { "src/cards/delete.js": 30, "src/cards/store.js": 8, "test/cards.delete.test.js": 45 }],
  T007: ["web", { "src/cards/CardList.jsx": 60, "src/cards/cards.css": 18, "test/CardList.test.jsx": 40 }],
  T008: ["web", { "src/cards/DeleteCard.jsx": 40, "src/cards/CardList.jsx": 12, "test/DeleteCard.test.jsx": 30 }],
  T009: ["api", { "src/cards/expiry.js": 25 }],
};
const TITLE = Object.fromEntries([["T001", "Payment API stores a card token"], ["T002", "Checkout page offers to save the card"], ["T003", "Payment API charges a saved card"], ["T004", "Checkout page pays with a saved card"], ...M3.map(([t, , title]) => [t, title])]);

const start = (m, t) => run("start", id, m, t);
const finish = (m, t) => { const [repo, files] = FILES[t]; write(repo, files); run("commit", "--spec", id, "--repo", repo, "--subject", TITLE[t], "--ticket", `${m}/${t}`); };
function accept(m, text) {
  const dir = path.join(fx.hub, ".local", "specs", id, "milestones", m, "acceptance");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "check.md"), `---\nkind: script\ncommand: node acceptance.js\n---\n\n${text}\n`);
  fs.writeFileSync(path.join(dir, "acceptance.js"), "console.log('ok')\n");
}
const squash = (m, subjects) => { run("phase", id, m, "squashing"); for (const [repo, s] of Object.entries(subjects)) run("squash", id, m, repo, "--subject", s); run("finish-squash", id, m); };

const steps = [
  ["M001 starts building", () => { run("branch", id, "M001"); run("phase", id, "M001", "building"); }],
  ["T001 starts", () => start("M001", "T001")],
  ["T001 done", () => finish("M001", "T001")],
  ["T002 starts", () => start("M001", "T002")],
  ["T002 done", () => finish("M001", "T002")],
  ["M001 acceptance passes", () => { run("phase", id, "M001", "accepting"); accept("M001", "Saves a card and reads it back."); run("set-ms", id, "M001", "verified=yes"); }],
  ["M001 review: three findings", () => {
    run("phase", id, "M001", "reviewing");
    run("review", id, "M001", "add", "spec", "Saved card list shows expired cards (spec: story 3; evidence: api:src/cards/store.js:12)");
    run("review", id, "M001", "add", "standards", "Possible Primitive Obsession: token as a raw string (evidence: api:src/cards/token.js:4)");
    run("review", id, "M001", "add", "spec", "Checkout page adds a nickname field (evidence: web:src/checkout/SaveCard.jsx:30)");
  }],
  ["M001 judge: fix, defer, reject", () => {
    run("phase", id, "M001", "judging");
    run("review", id, "M001", "verdict", "F1", "fix", "Story 3 excludes expired cards");
    run("review", id, "M001", "verdict", "F2", "defer", "Real, but outside this slice");
    run("review", id, "M001", "verdict", "F3", "reject", "Story 8 asks for nicknames");
  }],
  ["M001 fix round", () => {
    run("round", id, "M001", "judge");
    write("api", { "src/cards/store.js": 6 });
    const sha = run("commit", "--spec", id, "--repo", "api", "--subject", "Saved card list hides expired cards").sha;
    run("review", id, "M001", "fixed", "F1", sha.slice(0, 7));
  }],
  ["M001 squashed: done", () => squash("M001", { api: "Payment API stores card tokens", web: "Checkout page saves a card" })],
  ["M002 starts building, T003 starts", () => { run("branch", id, "M002"); run("phase", id, "M002", "building"); start("M002", "T003"); }],
  ["T003 done, T004 starts", () => { finish("M002", "T003"); start("M002", "T004"); }],
  ["T004 done", () => finish("M002", "T004")],
  ["M002 acceptance and review", () => {
    run("phase", id, "M002", "accepting"); accept("M002", "Pays with a saved card."); run("set-ms", id, "M002", "verified=yes");
    run("phase", id, "M002", "reviewing");
    run("review", id, "M002", "add", "standards", "Possible Long Method: charge handles retries inline (evidence: api:src/payments/charge.js:20)");
  }],
  ["M002 judge: defer", () => { run("phase", id, "M002", "judging"); run("review", id, "M002", "verdict", "F1", "defer", "Retries are a later slice"); }],
  ["M002 squashed: done", () => squash("M002", { api: "Payment API charges saved cards", web: "Checkout page pays with a saved card" })],
  // Many changes in one step: this is the case that made the whole ball flash at the core.
  ["M003 starts: T005, T006, T009 start at once", () => { run("branch", id, "M003"); run("phase", id, "M003", "building"); for (const t of ["T005", "T006", "T009"]) start("M003", t); }],
  ["T005 and T006 done, T007 and T008 start", () => { finish("M003", "T005"); finish("M003", "T006"); start("M003", "T007"); start("M003", "T008"); }],
  ["T007 and T008 done", () => { finish("M003", "T007"); finish("M003", "T008"); }],
];
if (flag("no-stop")) {
  steps.push(
    ["T009 done", () => finish("M003", "T009")],
    ["M003 acceptance passes", () => { run("phase", id, "M003", "accepting"); accept("M003", "Lists and deletes cards."); run("set-ms", id, "M003", "verified=yes"); }],
    ["M003 squashed: the spec is done", () => squash("M003", { api: "Payment API lists and deletes saved cards", web: "Card list page shows and deletes cards" })],
  );
} else {
  steps.push(["T009 blocked: M003 stops (brake 2)", () => {
    write("api", FILES.T009[1]);
    run("block", id, "M003", "T009", "2", "tests fail 3/3: expected status 422, received 500");
    git(fx.api, "reset", "--quiet", "--hard");
    run("stop", id, "M003", "2", "T009 failed the check gate 3 times", "--ticket", "T009");
  }]);
}

for (const [i, [label, fn]] of steps.entries()) {
  console.log(`${String(i + 1).padStart(2)}/${steps.length}  ${label}`);
  fn();
  if (i < steps.length - 1) await sleep(STEP);
}
console.log(`\nDone. The page stays as it is. Delete the fake product when you are done:\n  ${fx.root}`);
