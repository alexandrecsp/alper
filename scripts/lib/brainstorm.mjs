// The brainstorm record (templates/brainstorm.md), read for the dashboard and for status.

// One question line of the brainstorm record, by the template in templates/brainstorm.md:
// "Q1 [<category>] <title> · Options: A <option>; B <option> · Recommended: B · Answer: B · Prereq: none".
// Any part after the title may be missing. Returns null when the line is not a question:
// the caller then shows it as plain markdown.
export function parseRoundLine(text) {
  const parts = String(text ?? "").trim().split(/\s+·\s+/);
  const head = parts.shift().match(/^\*{0,2}Q(\d+)\*{0,2}\s*(?:\[([^\]]+)\])?\s*[-:–]?\s*(.*)$/);
  if (!head) return null;
  const q = { n: Number(head[1]), category: head[2] ? head[2].trim() : null, title: head[3].trim(), tags: [], options: [], recommended: null, flip: null, answer: null, prereq: null, extra: [], notes: [] };
  q.title = q.title.replace(/\s*\(((?:What|How|Mockup|Prototype|multi|several|keystone|assumed|only if)[^()]*)\)/gi, (_, t) => { q.tags.push(t.trim()); return ""; }).trim();
  for (const p of parts) {
    const kv = p.match(/^(Options?|Recommended|Recommendation|Flip|Answer|Prereq(?:uisite)?)\s*:\s*([^]*)$/i);
    if (!kv) { q.extra.push(p); continue; }
    const key = kv[1].toLowerCase(), val = kv[2].trim();
    if (key === "flip") q.flip = val;
    else if (key.startsWith("option")) q.options = val.split(/;\s*(?=\*{0,2}[A-Z]\*{0,2}(?:\s|\s?[-–:)]))/).map(o => o.trim().match(/^\*{0,2}([A-Z])\*{0,2}\s*[-–:)]?\s*([^]*)$/)).filter(Boolean).map(m => ({ letter: m[1], text: m[2].trim() }));
    else if (key.startsWith("recommend")) q.recommended = val;
    else if (key === "answer") q.answer = val;
    else q.prereq = /^(none|—|-)?$/i.test(val) ? null : val;
  }
  return q;
}

// A reply that is still missing.
export const isOpen = a => a == null || /^(|—|-|\?|tbd|open|pending)$/i.test(a.trim());

// The open items in a section: one per list item, or one for plain text.
const countItems = text => { const n = (text.match(/^\s*([-*+]|\d+[.)])\s+\S/gm) || []).length; return n || (text.trim() ? 1 : 0); };

// The counts the Brainstorm view shows: rounds (each "###" heading in Rounds), questions,
// questions with no answer, and items in Open questions. sections: [{ title, md }].
export function brainstormStats(sections) {
  const st = { rounds: 0, questions: 0, openAnswers: 0, openQuestions: 0 };
  for (const s of sections) {
    const title = s.title.toLowerCase();
    if (title === "open questions") st.openQuestions = countItems(s.md);
    if (title !== "rounds") continue;
    for (const line of s.md.split("\n")) {
      if (/^#{2,5}\s+\S/.test(line)) st.rounds++;
      const li = line.match(/^[-*+]\s+(.*)$/);
      const q = li && parseRoundLine(li[1]);
      if (q) { st.questions++; if (isOpen(q.answer)) st.openAnswers++; }
    }
  }
  return st;
}
