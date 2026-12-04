// Claude Code provider: reads the session logs that Claude Code writes for each project.
// The log format is internal to Claude Code and has no documentation. Only this module
// reads it, so a format change breaks this module and its test, and nothing else.
//
// Layout: <projects>/<encoded hub path>/<session>.jsonl, and <session>/subagents/agent-*.jsonl
// with agent-*.meta.json beside each one ({ agentType }).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Claude Code names a project folder after its path, with each character that is
// not a letter or a digit replaced by "-". The drive letter's case can differ.
export const encodeProject = p => path.resolve(p).replace(/[^A-Za-z0-9]/g, "-");

export function projectsDir(env = process.env) {
  if (env.ALPER_CLAUDE_PROJECTS) return path.resolve(env.ALPER_CLAUDE_PROJECTS);
  return path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
}

export function logDir(hub, env = process.env) {
  const root = projectsDir(env);
  if (!fs.existsSync(root)) return null;
  const want = encodeProject(hub).toLowerCase();
  const hit = fs.readdirSync(root).find(d => d.toLowerCase() === want);
  return hit ? path.join(root, hit) : null;
}

const COMMAND_RE = /<command-name>\/alper:([a-z-]+)<\/command-name>\s*<command-args>([\s\S]*?)<\/command-args>/;

const textOf = content => typeof content === "string" ? content
  : Array.isArray(content) ? content.map(b => (b && typeof b.text === "string" ? b.text : "")).join("\n") : "";

// One log file: its assistant messages (one per message ID; the log repeats a message
// once for each content block), and, for a main log, its Alper command segments.
function readLog(file, agent, specIds) {
  const byId = new Map();
  const segments = [];
  let cur = null;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    const at = e.timestamp ? Date.parse(e.timestamp) : NaN;
    if (Number.isNaN(at)) continue;
    const m = e.message;
    if (specIds && e.type === "user" && m) {
      const c = textOf(m.content).match(COMMAND_RE);
      if (c) {
        const args = c[2].trim();
        // Claude Code writes a command twice (the caveat and the prompt): one segment.
        if (!cur || cur.command !== c[1] || cur.args !== args) {
          cur = { command: c[1], args, start: at, mentions: [] };
          segments.push(cur);
        }
      }
    }
    if (specIds && cur) for (const id of specIds) if (!cur.mentions.includes(id) && line.includes(id)) cur.mentions.push(id);
    if (m && m.role === "assistant" && m.usage && m.id && m.model && m.model !== "<synthetic>") {
      const prev = byId.get(m.id);
      if (!prev || (m.usage.output_tokens || 0) >= (prev.usage.output_tokens || 0)) byId.set(m.id, { at: prev ? prev.at : at, model: m.model, usage: m.usage, agent });
    }
  }
  return { messages: [...byId.values()], segments };
}

function agentType(jsonl) {
  try { return JSON.parse(fs.readFileSync(jsonl.replace(/\.jsonl$/, ".meta.json"), "utf8")).agentType || "subagent"; } catch { return "subagent"; }
}

// Every session of the hub: { id, segments, messages }. A message has { at, model, usage, agent }.
export function readSessions(dir, specIds = []) {
  const sessions = [];
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")).sort()) {
    const id = f.slice(0, -6);
    const main = readLog(path.join(dir, f), "main", specIds);
    const messages = [...main.messages];
    const sub = path.join(dir, id, "subagents");
    if (fs.existsSync(sub)) {
      for (const s of fs.readdirSync(sub).filter(s => s.endsWith(".jsonl")).sort()) {
        const file = path.join(sub, s);
        messages.push(...readLog(file, agentType(file), null).messages);
      }
    }
    messages.sort((a, b) => a.at - b.at);
    sessions.push({ id, segments: main.segments, messages });
  }
  return sessions;
}

export function claudeCode(env = process.env) {
  return {
    name: "claude-code",
    // Returns { ok: true, dir, sessions } or { ok: false, reason }.
    sessions(hub, specIds) {
      const dir = logDir(hub, env);
      if (!dir) return { ok: false, reason: `no Claude Code session logs for this hub in ${projectsDir(env)}` };
      return { ok: true, dir, sessions: readSessions(dir, specIds) };
    },
  };
}
