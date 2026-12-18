// Alper mockup notes. `alper mockup build` puts this script at the end of each mockup.html,
// with CFG = { mockup, key, round }. It is not one of the mockup's sources, and no harvest
// takes it. The developer draws a rectangle on the page and writes a note. Each note keeps
// the route, the element under the rectangle (a selector, its visible text, and the nearest
// data-note value), and the rectangle. The notes stay in localStorage under CFG.key. The
// main session reads them with window.alperNotes.export() in the browser, or the developer
// presses Copy and pastes them into the chat. `alper mockup notes` turns them into lines.
(function (CFG) {
  if (window.alperNotes) return;
  const pt = /^pt/i.test(document.documentElement.lang || navigator.language || "");
  const T = pt
    ? { notes: "Notas", draw: "Desenhe um retângulo sobre a parte que você quer comentar.", save: "Salvar", cancel: "Cancelar", copy: "Copiar notas", clear: "Apagar todas", close: "Fechar", placeholder: "O que está errado ou faltando aqui?", copied: "Notas copiadas. Cole no chat.", manual: "Copie o texto abaixo e cole no chat.", sure: "Clique de novo para apagar todas as notas.", none: "Sem notas.", memory: "Esta página não pode gravar notas (sandbox): elas somem ao recarregar. Abra o arquivo mockup.html direto.", other: "outra tela" }
    : { notes: "Notes", draw: "Draw a rectangle over the part that you want to comment on.", save: "Save", cancel: "Cancel", copy: "Copy notes", clear: "Delete all", close: "Close", placeholder: "What is wrong or missing here?", copied: "Notes copied. Paste them into the chat.", manual: "Copy the text below and paste it into the chat.", sure: "Click again to delete all notes.", none: "No notes.", memory: "This page cannot store notes (sandbox): a reload loses them. Open the mockup.html file directly.", other: "other screen" };

  // Storage. A sandboxed page (the dashboard serves mockups with a sandbox) has no
  // localStorage: the notes then stay in memory, and the panel says so.
  let stored = true;
  let memory = [];
  function load() {
    try { const v = JSON.parse(localStorage.getItem(CFG.key) || "[]"); return Array.isArray(v) ? v : []; }
    catch { stored = false; return memory; }
  }
  function save(list) {
    memory = list;
    try { localStorage.setItem(CFG.key, JSON.stringify(list)); } catch { stored = false; }
  }
  const route = () => location.hash || "#/";
  const clip = (s, n) => { s = String(s).replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

  // The element under the rectangle: the smallest element of the page that holds all of it.
  function selectorOf(el) {
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && e !== document.body && parts.length < 5; e = e.parentElement) {
      if (e.id) { parts.unshift("#" + CSS.escape(e.id)); break; }
      let s = e.tagName.toLowerCase();
      const cls = [...e.classList].slice(0, 2);
      if (cls.length) s += "." + cls.map(c => CSS.escape(c)).join(".");
      const same = e.parentElement ? [...e.parentElement.children].filter(c => c.tagName === e.tagName) : [];
      if (same.length > 1) s += ":nth-of-type(" + (same.indexOf(e) + 1) + ")";
      parts.unshift(s);
    }
    return parts.join(" > ") || "body";
  }
  function contextOf(r) {
    const inside = (b) => b.left >= r.x - 2 && b.top >= r.y - 2 && b.right <= r.x + r.w + 2 && b.bottom <= r.y + r.h + 2;
    const stack = document.elementsFromPoint(r.x + r.w / 2, r.y + r.h / 2).filter(e => e !== host && e !== document.documentElement);
    let el = stack[0] || document.body;
    while (el.parentElement && el !== document.body) {
      const b = el.getBoundingClientRect();
      if (b.left <= r.x + 2 && b.top <= r.y + 2 && b.right >= r.x + r.w - 2 && b.bottom >= r.y + r.h - 2) break;
      el = el.parentElement;
    }
    const text = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: n => (!n.nodeValue.trim() || host.contains(n.parentNode) || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentNode.nodeName)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    const range = document.createRange();
    for (let n = walk.nextNode(); n && text.length < 12; n = walk.nextNode()) {
      range.selectNodeContents(n);
      const b = range.getBoundingClientRect();
      if (b.width && b.height && inside(b)) text.push(clip(n.nodeValue, 80));
    }
    const about = el.closest ? el.closest("[data-note]") : null;
    return { selector: selectorOf(el), text, about: about ? about.getAttribute("data-note") : null };
  }

  // The tool lives in a shadow root, so the page's CSS cannot change it, and it cannot change the page.
  const host = document.createElement("div");
  host.setAttribute("data-alper-notes", "");
  host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    :host { all: initial; }
    * { box-sizing: border-box; font: 13px/1.4 system-ui, sans-serif; }
    .fab { position: fixed; right: 16px; bottom: 16px; pointer-events: auto; border: 0; border-radius: 18px; padding: 8px 14px; background: #1f2937; color: #fff; cursor: pointer; box-shadow: 0 2px 8px #0004; }
    .layer { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; background: #0000000d; display: none; }
    .on .layer { display: block; }
    .box { position: fixed; border: 2px solid #f59e0b; background: #f59e0b1a; pointer-events: none; }
    .box b { position: absolute; left: -2px; top: -20px; background: #f59e0b; color: #111; padding: 0 6px; border-radius: 3px; font-weight: 600; }
    .draft { border-color: #2563eb; background: #2563eb1a; }
    .panel { position: fixed; right: 16px; bottom: 60px; width: 320px; max-height: 60vh; overflow: auto; pointer-events: auto; background: #fff; color: #111; border: 1px solid #d1d5db; border-radius: 8px; padding: 10px; box-shadow: 0 4px 16px #0003; display: none; }
    .on .panel { display: block; }
    .hint { color: #4b5563; margin: 0 0 8px; }
    .warn { color: #b45309; margin: 0 0 8px; }
    ol { margin: 0 0 8px; padding-left: 0; list-style: none; }
    li { display: flex; gap: 6px; padding: 4px 0; border-top: 1px solid #eee; }
    li span { flex: 1; } li small { color: #6b7280; display: block; }
    button.x { border: 0; background: none; color: #9ca3af; cursor: pointer; padding: 0 4px; }
    .row { display: flex; gap: 6px; flex-wrap: wrap; }
    .row button, .form button { border: 1px solid #d1d5db; background: #f9fafb; border-radius: 6px; padding: 4px 10px; cursor: pointer; }
    .form { position: fixed; width: 280px; pointer-events: auto; background: #fff; border: 1px solid #2563eb; border-radius: 8px; padding: 8px; box-shadow: 0 4px 16px #0003; display: none; }
    textarea { width: 100%; min-height: 70px; resize: vertical; border: 1px solid #d1d5db; border-radius: 6px; padding: 6px; margin-bottom: 6px; }
    .msg { margin: 8px 0 0; color: #065f46; }
  </style>
  <div class="wrap">
    <div class="layer"></div>
    <div class="boxes"></div>
    <div class="panel">
      <p class="hint"></p><p class="warn" hidden></p>
      <ol></ol>
      <div class="row"><button data-a="copy"></button><button data-a="clear"></button><button data-a="close"></button></div>
      <p class="msg" hidden></p>
      <textarea class="out" hidden readonly></textarea>
    </div>
    <div class="form"><textarea></textarea><div class="row"><button data-a="save"></button><button data-a="cancel"></button></div></div>
    <button class="fab"></button>
  </div>`;
  const $ = s => root.querySelector(s);
  const wrap = $(".wrap"), layer = $(".layer"), boxes = $(".boxes"), form = $(".form"), note = $(".form textarea"), msg = $(".msg"), out = $(".out");
  $(".hint").textContent = T.draw;
  $(".warn").textContent = T.memory;
  note.placeholder = T.placeholder;
  for (const b of root.querySelectorAll("[data-a]")) b.textContent = T[b.dataset.a];

  let draft = null, start = null, armed = false;

  function render() {
    const list = load();
    $(".fab").textContent = "✎ " + T.notes + " (" + list.length + ")";
    $(".warn").hidden = stored;
    const ol = $("ol");
    ol.textContent = "";
    if (!list.length) { const li = document.createElement("li"); li.textContent = T.none; ol.append(li); }
    for (const n of list) {
      const li = document.createElement("li");
      const span = document.createElement("span");
      span.textContent = n.id + " · " + clip(n.note, 90);
      const small = document.createElement("small");
      small.textContent = n.route + (n.route === route() ? "" : " (" + T.other + ")") + (n.target.text[0] ? " · " + clip(n.target.text[0], 40) : "");
      span.append(small);
      const x = document.createElement("button");
      x.className = "x"; x.textContent = "×"; x.title = "delete";
      x.onclick = () => { save(load().filter(m => m.id !== n.id)); render(); };
      li.append(span, x);
      ol.append(li);
    }
    boxes.textContent = "";
    if (!wrap.classList.contains("on")) return;
    for (const n of list.filter(m => m.route === route())) boxes.append(box(n.rect, n.id));
    if (draft) boxes.append(box(draft, "", true));
  }
  // A rectangle is stored in page coordinates, so it stays on its part when the page scrolls.
  function box(r, label, isDraft) {
    const d = document.createElement("div");
    d.className = "box" + (isDraft ? " draft" : "");
    d.style.cssText = `left:${r.x - scrollX}px;top:${r.y - scrollY}px;width:${r.w}px;height:${r.h}px`;
    if (label) { const b = document.createElement("b"); b.textContent = label; d.append(b); }
    return d;
  }
  function open(on) {
    wrap.classList.toggle("on", on);
    if (!on) closeForm();
    msg.hidden = true; out.hidden = true; armed = false;
    render();
  }
  function closeForm() { form.style.display = "none"; draft = null; note.value = ""; render(); }

  layer.addEventListener("pointerdown", e => {
    if (form.style.display === "block") return;
    start = { x: e.clientX, y: e.clientY };
    layer.setPointerCapture(e.pointerId);
  });
  layer.addEventListener("pointermove", e => {
    if (!start) return;
    draft = { x: Math.min(start.x, e.clientX) + scrollX, y: Math.min(start.y, e.clientY) + scrollY, w: Math.abs(e.clientX - start.x), h: Math.abs(e.clientY - start.y) };
    render();
  });
  layer.addEventListener("pointerup", e => {
    if (!start) return;
    start = null;
    // A click with no drag takes the element under the pointer.
    if (!draft || draft.w < 6 || draft.h < 6) {
      layer.style.display = "none";
      const el = document.elementFromPoint(e.clientX, e.clientY);
      layer.style.display = "";
      if (!el || el === host) { draft = null; return render(); }
      const b = el.getBoundingClientRect();
      draft = { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height };
    }
    render();
    const left = Math.min(Math.max(8, draft.x - scrollX), innerWidth - 290);
    const below = draft.y - scrollY + draft.h + 8;
    form.style.left = left + "px";
    form.style.top = (below + 150 < innerHeight ? below : Math.max(8, draft.y - scrollY - 150)) + "px";
    form.style.display = "block";
    note.focus();
  });

  function saveNote() {
    const text = note.value.trim();
    if (!text || !draft) return;
    const list = load();
    const num = list.reduce((m, n) => Math.max(m, +String(n.id).slice(1) || 0), 0) + 1;
    const view = { x: draft.x - scrollX, y: draft.y - scrollY, w: draft.w, h: draft.h };
    list.push({
      id: "N" + num, round: CFG.round, route: route(), at: new Date().toISOString(), note: text,
      rect: { x: Math.round(draft.x), y: Math.round(draft.y), w: Math.round(draft.w), h: Math.round(draft.h) },
      viewport: { w: innerWidth, h: innerHeight },
      target: contextOf(view),
    });
    save(list);
    closeForm();
  }
  function exportNotes() { return { mockup: CFG.mockup, key: CFG.key, exported: new Date().toISOString(), stored, notes: load() }; }
  async function copy() {
    const text = JSON.stringify(exportNotes(), null, 2);
    out.hidden = true;
    try { await navigator.clipboard.writeText(text); msg.textContent = T.copied; }
    catch {
      out.value = text; out.hidden = false; out.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch {}
      msg.textContent = ok ? T.copied : T.manual;
    }
    msg.hidden = false;
  }

  root.addEventListener("click", e => {
    const a = e.target.dataset && e.target.dataset.a;
    if (e.target.classList.contains("fab")) return open(!wrap.classList.contains("on"));
    if (a === "save") saveNote();
    else if (a === "cancel") closeForm();
    else if (a === "close") open(false);
    else if (a === "copy") copy();
    else if (a === "clear") {
      if (!armed) { armed = true; msg.textContent = T.sure; msg.hidden = false; return; }
      save([]); open(true);
    }
  });
  note.addEventListener("keydown", e => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) saveNote();
    if (e.key === "Escape") closeForm();
    e.stopPropagation();
  });
  addEventListener("keydown", e => { if (e.key === "Escape" && wrap.classList.contains("on")) open(false); });
  addEventListener("scroll", () => wrap.classList.contains("on") && render(), { passive: true });
  addEventListener("hashchange", render);
  addEventListener("storage", e => e.key === CFG.key && render());

  window.alperNotes = { key: CFG.key, export: exportNotes, clear: () => { save([]); render(); } };
  const mount = () => { document.body.append(host); render(); };
  if (document.body) mount(); else addEventListener("DOMContentLoaded", mount);
})
