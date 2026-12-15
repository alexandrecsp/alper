// Commit key validation and commit message rules. See skills/commit/SKILL.md.

// The subject states the new state of the software. A subject that starts with
// one of these verbs is an instruction or a task, not a state.
export const BANNED_FIRST_WORDS = [
  "add", "adds", "added", "fix", "fixes", "fixed", "update", "updates", "updated",
  "refactor", "refactors", "refactored", "change", "changes", "changed", "handle", "handles", "handled",
  "address", "addresses", "implement", "implements", "implemented", "create", "remove", "delete",
  "make", "improve", "rename", "move", "introduce", "bump", "cleanup", "clean", "wip", "tweak",
];
const DEVELOPER_SUBJECTS = ["i", "we", "my", "our", "this commit", "this pr", "this change"];
const TRAILER_RE = /^(co-authored-by|signed-off-by|reviewed-by|acked-by|change-id|refs?|closes|fixes|resolves|see-also|generated-by)\s*:/i;
// The subject is short and plain; the details go in the body, as a bullet list.
// 60 characters leave room for a key ("FUNC-1234: ") within git's usual 72.
export const MAX_SUBJECT = 60;
export const MAX_BULLETS = 6;
export const MAX_BULLET = 100;

const reEscape = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Key rules from one sample subject, for example "[FUNC-123] Login works".
// The key is the first token: letters (then letters or digits), an optional - or _, then digits.
// It may sit in [ ] or ( ). The text up to the subject must end with a space.
// The letters stay literal; the digits become \d+, or \d{n} with fixedWidth.
const SAMPLE_RE = /^(?<open>[[(]?)(?<prefix>[A-Za-z][A-Za-z0-9]*?)(?<sep>[-_]?)(?<digits>\d+)(?<close>[\])]?)(?<gap>[ \t]*[:|-]?[ \t]+)(?<subject>\S.*)$/;
const PAIRS = { "": "", "[": "]", "(": ")" };

export function deriveKeyRules(sample, { fixedWidth = false } = {}) {
  const s = String(sample || "").trim();
  const m = s.match(SAMPLE_RE);
  if (!m || PAIRS[m.groups.open] !== m.groups.close) {
    return { ok: false, errors: [`found no tracker key at the start of "${s}". Give a subject that starts with the key, for example "FUNC-123: Login works" or "[FUNC-123] Login works"`] };
  }
  const g = m.groups;
  const key = g.prefix + g.sep + g.digits;
  const digits = fixedWidth ? `\\d{${g.digits.length}}` : "\\d+";
  const keyPattern = `^${reEscape(g.prefix + g.sep)}${digits}$`;
  const keyFormat = `${g.open}{key}${g.close}${g.gap}{subject}`;
  // The rules must rebuild the sample, or they are wrong.
  const back = keyFormat.replace("{key}", key).replace("{subject}", g.subject);
  if (back !== s || !new RegExp(keyPattern).test(key)) return { ok: false, errors: [`the rules do not rebuild "${s}"`] };
  return { ok: true, key, keyPattern, keyFormat };
}

export function checkKey(config, value) {
  const pattern = config.keyPattern || "";
  if (!pattern) {
    return value ? { ok: false, errors: [`the hub has no keyPattern, so the spec takes no key (got "${value}")`] } : { ok: true, key: null };
  }
  if (!value) return { ok: false, errors: [`a commit key is required; it must match ${pattern}`] };
  let re;
  try { re = new RegExp(pattern); } catch (e) { return { ok: false, errors: [`keyPattern ${pattern} is not a valid regex: ${e.message}`] }; }
  return re.test(value) ? { ok: true, key: value } : { ok: false, errors: [`key "${value}" does not match ${pattern}`] };
}

export function checkSubject(subject) {
  const errors = [];
  const s = (subject || "").trim();
  if (!s) return ["the subject is empty"];
  if (s.includes("\n")) errors.push("the subject must be one line");
  if (s.length > MAX_SUBJECT) errors.push(`the subject has ${s.length} characters; the limit is ${MAX_SUBJECT}. Keep the main change in the subject, and move the details to the body as bullets`);
  const first = s.split(/\s+/)[0].toLowerCase().replace(/[^a-z-]/g, "");
  if (BANNED_FIRST_WORDS.includes(first)) {
    errors.push(`the subject starts with "${s.split(/\s+/)[0]}", a task verb. State the new state of the software, with a part of the software as the subject (for example "Payment API rejects amounts above the credit limit")`);
  }
  const lower = s.toLowerCase();
  if (DEVELOPER_SUBJECTS.some(d => lower === d || lower.startsWith(d + " "))) {
    errors.push("the grammatical subject must be a part of the software, never the developer");
  }
  if (/^[a-z]+(\([^)]*\))?!?:\s/.test(s)) errors.push("the subject has a prefix; the repo profile adds prefixes, not the subject");
  return errors;
}

export function checkBody(body) {
  const errors = [];
  if (!body) return errors;
  const lines = body.split("\n").map(l => l.trimEnd()).filter(l => l.trim());
  if (lines.some(l => TRAILER_RE.test(l))) errors.push("the message has a trailer; Alper commits have no trailers");
  const notBullet = lines.filter(l => !/^- \S/.test(l));
  if (notBullet.length) errors.push(`the body is a bullet list: start each line with "- " (not: "${notBullet[0]}")`);
  if (lines.length > MAX_BULLETS) errors.push(`the body has ${lines.length} bullets; the limit is ${MAX_BULLETS}`);
  const long = lines.find(l => l.length > MAX_BULLET);
  if (long) errors.push(`a bullet has ${long.length} characters; the limit is ${MAX_BULLET}: "${long.slice(0, 40)}..."`);
  return errors;
}

function prefixFor(profile, type) {
  const tpl = profile?.commitPrefix || "";
  if (!tpl) return { prefix: "", errors: [] };
  if (!tpl.includes("{type}")) return { prefix: tpl, errors: [] };
  if (!type) return { prefix: "", errors: [`repo ${profile.name} requires a commit type (${profile.commitTypes.join(", ")})`] };
  if (!profile.commitTypes.includes(type)) return { prefix: "", errors: [`type "${type}" is not one of ${profile.commitTypes.join(", ")}`] };
  return { prefix: tpl.replace("{type}", type), errors: [] };
}

export function formatMessage({ config, profile, key, subject, body, type }) {
  const errors = [];
  const k = checkKey(config, key);
  if (!k.ok) errors.push(...k.errors);
  errors.push(...checkSubject(subject), ...checkBody(body));
  const fmt = config.keyFormat || "{key}: {subject}";
  if (config.keyPattern && !(fmt.includes("{key}") && fmt.includes("{subject}"))) errors.push(`keyFormat "${fmt}" must hold {key} and {subject}`);
  const p = prefixFor(profile, type);
  errors.push(...p.errors);
  if (errors.length) return { ok: false, errors };
  const s = subject.trim();
  const core = config.keyPattern ? fmt.replace("{key}", key).replace("{subject}", s) : s;
  const message = p.prefix + core + (body && body.trim() ? "\n\n" + body.trim() : "");
  return { ok: true, message };
}

// Check a full message against the hub and repo rules. Used for audits and tests.
export function checkMessage(message, { config, profile, key }) {
  const errors = [];
  const [first, ...rest] = String(message).replace(/\r\n?/g, "\n").trim().split("\n");
  let line = first;
  const tpl = profile?.commitPrefix || "";
  if (tpl) {
    const re = new RegExp("^" + reEscape(tpl).replace(reEscape("{type}"), `(${profile.commitTypes.map(reEscape).join("|")})`));
    const m = line.match(re);
    if (!m) errors.push(`the message must start with the repo prefix "${tpl}"`);
    else line = line.slice(m[0].length);
  }
  let subject = line;
  if (config.keyPattern) {
    const fmt = config.keyFormat || "{key}: {subject}";
    const re = new RegExp("^" + reEscape(fmt).replace(reEscape("{key}"), "(?<key>.+?)").replace(reEscape("{subject}"), "(?<subject>.+)") + "$");
    const m = line.match(re);
    if (!m) errors.push(`the first line does not follow keyFormat "${fmt}"`);
    else {
      const k = checkKey(config, m.groups.key);
      if (!k.ok) errors.push(...k.errors);
      if (key && m.groups.key !== key) errors.push(`the key is "${m.groups.key}"; the spec key is "${key}"`);
      subject = m.groups.subject;
    }
  }
  errors.push(...checkSubject(subject));
  if (rest.length && rest[0].trim() !== "") errors.push("a blank line must separate the subject and the body");
  errors.push(...checkBody(rest.join("\n")));
  return { ok: errors.length === 0, errors };
}
