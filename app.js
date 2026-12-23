import { bars, clicks, formatBackup, formatBars, formatSetlist, isSteady, lineLengths, noAccent, parseBars, readSetlistFile, sections, TAG_COLORS, tagOf } from "./song.js";
import { Player } from "./player.js";
import { Band } from "./band.js";
import { drawQR, scanQR, isScanning, stopScan } from "./qr.js";

const $ = (id) => document.getElementById(id);

// The button acts the moment the finger lands (a click waits for the lift).
// The screen may change under the finger, so the tap that comes with the lift is ignored.
// When ready() is false, the button waits for the lift instead: the phone turns the sound on only from a full tap.
let skipClick = false;
document.addEventListener("pointerdown", () => { skipClick = false; }, true);
document.addEventListener("click", (e) => { if (skipClick) { skipClick = false; e.stopPropagation(); e.preventDefault(); } }, true);
function onDown(el, action, ready = () => true) {
  el.style.touchAction = "manipulation";   // two quick taps are two taps, not a zoom
  el.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0 || el.disabled || !ready()) return;
    e.preventDefault();   // no mouse events after it, so nothing under the finger gets focus
    skipClick = true;
    action();
  });
  el.addEventListener("click", action);   // a tap that waited for the lift
}

const player = new Player();
const band = new Band();
let leaderSong = null;     // follower: the song the leader shows or plays
let lastStart = null;      // leader: the start message of the song playing now

// ---- saved on this phone
const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem("sc." + key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem("sc." + key, JSON.stringify(value)); } catch {}
  },
};
// Several set lists, each {title, songs}. The picked one plays on Stage and shows in Practice.
// Before there were lists, the phone kept one set list ("setlist"): it becomes the first list.
let lists = store.get("lists", null);
if (!lists) {
  const old = store.get("setlist", null);
  lists = old ? [{ ...old, title: old.title || "Set list" }] : [];
  if (old) store.set("lists", lists);
}
let listAt = Math.min(store.get("list", 0), Math.max(0, lists.length - 1));
let settings = { mode: "stage", jumpCountIns: false, volume: 80, bandCode: "", bandRole: "", ...store.get("settings", {}) };
let current = store.get("current", 0);
const setlist = () => lists[listAt] || null;
const songs = () => (setlist() ? setlist().songs : []);
const following = () => band.role === "follower";
const song = () => (following() ? leaderSong : songs()[current]);
const saveAll = () => { store.set("lists", lists); store.set("list", listAt); store.set("settings", settings); store.set("current", current); };
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
// For Settings: the version this screen was loaded from. Asked once at start,
// because a newer version can be saved later without the screen running it.
// The live app and the preview copy in next/ share one site, so each keeps to its own saved files.
const FAMILY = location.pathname.includes("/next/") ? "stage-click-next-" : "stage-click-v";
const screenVersion = !navigator.serviceWorker?.controller ? Promise.resolve("from the internet")
  : fetch("sw-version").then((r) => (r.ok ? r.text() : "older than v6")).catch(() => "unknown");

function toast(text, ms = 3500) {
  const t = $("toast");
  t.textContent = text; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), ms);
}

const onStage = () => settings.mode === "stage";

// Practice: the song view (Song). It has two modes:
//   Play: pick the bar Start plays from, or a range of bars to loop. The pick goes back to the
//         start when the song changes.
//   Edit: change the song. Every change saves at once; ↶ takes it back (see track()).
let view = null;            // null: the song list; "play" or "edit": the song view of the current song
let pick = { song: null, from: 1, loopTo: null, waiting: false };   // waiting: loop has its first bar, needs the last
function picked() {
  const s = songs()[current];
  if (pick.song !== s) pick = { song: s, from: 1, loopTo: null, waiting: false };
  return pick;
}
// "From bar 5 · Verse", "Loop bars 9–14", or "" when Start plays the whole song.
function pickText(s) {
  const p = picked();
  if (onStage() || isSteady(s) || (p.from === 1 && p.loopTo === null)) return "";
  if (p.loopTo !== null) return p.loopTo === p.from ? `Loop bar ${p.from}` : `Loop bars ${p.from}–${p.loopTo}`;
  const name = sectionName(s, bars(s)[p.from - 1].part);
  return `From bar ${p.from}` + (name ? ` · ${name}` : "");
}
const summary = (s) => (isSteady(s) ? `${s.bpm} bpm · ${noAccent(s) ? "no accent" : `${s.beats} beats`}` : `Tempo map · starts at ${s.parts[0].bpm} bpm`);

// A small way to make screen parts: h("button", {class: "x", onclick: f}, "text", child, ...)
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on") || k === "value" || k === "checked") e[k] = v;
    else if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  return e;
}

// ---- screen
function render() {
  renderBand();
  if (following()) return renderFollower();
  const has = songs().length > 0;
  if (current >= songs().length) current = Math.max(0, songs().length - 1);
  if (view && (!has || onStage())) closeSong();
  if (listEdit && (!has || onStage() || view)) listEdit = null;
  document.body.classList.toggle("practice", settings.mode === "practice");
  document.body.classList.toggle("playing", player.playing);
  document.body.classList.toggle("songview", !!view);
  document.body.classList.toggle("editing", view === "edit");
  document.body.classList.toggle("listedit", !!listEdit);
  for (const b of document.querySelectorAll(".modes button")) b.classList.toggle("on", b.dataset.mode === settings.mode);
  $("now").hidden = !has; $("list").hidden = !has; $("empty").hidden = lists.length > 0;
  $("listbar").hidden = !lists.length; $("noSongs").hidden = has || !lists.length;
  if (lists.length) $("listName").textContent = setlist().title;
  $("listBtn").disabled = player.playing;
  $("listEditBtn").disabled = player.playing || !has;
  $("vol").value = settings.volume;
  $("play").textContent = player.playing ? "Stop" : "Start";
  $("play").classList.toggle("stop", player.playing);
  $("prev").disabled = player.playing || current === 0;
  $("next").disabled = player.playing || current >= songs().length - 1;
  $("add").disabled = player.playing;
  if (!has) return;

  const s = song();
  track(s);
  shareSong(s);
  $("pos").textContent = `${current + 1} / ${songs().length}`;
  $("title").textContent = s.name;
  const p = picked(), text = view === "edit" ? "" : pickText(s);
  $("info").className = text && p.loopTo !== null ? "loop" : text && !player.playing ? "pick" : "";
  if (!player.playing) { $("info").textContent = view === "edit" ? editHint(s) : text || summary(s); drawDots(null); }
  const upNext = (label, i) => (i < songs().length ? `${label}: ${i + 1}. ${songs()[i].name}` : "");
  $("next1").textContent = upNext("Next", current + 1) || "Last song";
  $("next2").textContent = upNext("Then", current + 2);

  if (listEdit) renderListEdit();
  else {
    listKey = "";
    $("list").replaceChildren(...songs().map((x, i) => {
      const li = document.createElement("li");
      li.className = i === current ? "on" : "";
      li.innerHTML = `<span class="n">${i + 1}</span><span class="name"></span><span class="meta"></span>`;
      li.querySelector(".name").textContent = x.name;
      li.querySelector(".meta").textContent = isSteady(x) ? `${x.bpm} · ${x.beats}` : "map";
      li.onclick = () => { if (!player.playing) { current = i; saveAll(); render(); } };
      return li;
    }));
  }

  if (view) renderSong(s);
  autoScroll();
}

function openSong() {
  view = "play"; undoSteps = []; seen = ""; barsKey = ""; sel = 0; panel = -1; renaming = -1;
  render();
}
function closeSong() {
  view = null; undoSteps = []; seen = ""; barsKey = "";
  for (const d of ["ciSheet", "songSheet"]) if ($(d).open) $(d).close();
}
onDown($("songBtn"), openSong);
onDown($("songBack"), () => { closeSong(); render(); });
for (const b of $("viewSeg").children) onDown(b, () => { view = b.dataset.view; sel = 0; panel = -1; renaming = -1; render(); });

// Undo: each change of the song (in Edit) keeps the song as it was before, up to 50 steps.
// A change saves at once. The steps are gone when the song view closes.
let undoSteps = [], seen = "";
function track(s) {
  const now = JSON.stringify(s);
  if (view === "edit" && seen && now !== seen) {
    undoSteps.push(seen);
    if (undoSteps.length > 50) undoSteps.shift();
    saveAll();
  }
  seen = now;
}
$("undo").onclick = () => {
  if (!undoSteps.length) return;
  const old = song(), back = JSON.parse(undoSteps.pop());
  songs()[current] = back;
  if (pick.song === old) pick.song = back;
  seen = JSON.stringify(back); sel = 0; panel = -1; renaming = -1;
  saveAll(); render();
};

// Edit: the tools, and what a tap on a bar does
let tool = "lines";                       // lines, tags or bars
let brush = { text: "", color: "white" }; // Tags: the tag a tap puts on
let sel = 0;                              // Bars: the bar picked (0: none)
let panel = -1;                           // Bars: the part whose bpm panel is open
let renaming = -1;                        // Bars: the part whose name is being typed
function editHint(s) {
  if (isSteady(s)) return summary(s);
  if (tool === "lines") return "Tap a bar: a new line starts there. Again: joins back.";
  if (tool === "tags") return "Tap bars to put the tag on. Again: takes it off.";
  return sel ? "Beats · rest after it · copy · delete" : "Tap a bar to change it. Hold and drag a bar or ☰ to move.";
}
for (const b of $("toolSeg").children) onDown(b, () => { tool = b.dataset.tool; sel = 0; panel = -1; renaming = -1; render(); });

let chipsKey = "";
function renderTools(s) {
  for (const b of $("toolSeg").children) b.classList.toggle("on", b.dataset.tool === tool);
  $("brush").hidden = $("chips").hidden = tool !== "tags";
  $("barTools").hidden = tool !== "bars";
  if (tool === "tags") {
    for (const b of $("brushColors").children) b.setAttribute("aria-pressed", b.dataset.color === brush.color);
    // the tags the song has, to pick one again with a tap
    const used = new Map();
    for (const p of s.parts) for (const v of Object.values(p.tags || {})) { const t = tagOf(v); used.set(`${t.color}|${t.text}`, t); }
    const key = JSON.stringify([...used.keys()]);
    if (key !== chipsKey) {
      chipsKey = key;
      $("chips").replaceChildren(...[...used.values()].map((t) => h("button", { class: t.color, onclick: () => { brush = { ...t }; $("brushText").value = t.text; render(); } }, t.text)));
    }
  }
  if (tool === "bars") {
    const b = sel ? bars(s)[sel - 1] : null;
    $("barLabel").textContent = b ? `Bar ${sel}` : "No bar";
    $("beatsVal").textContent = b ? b.beats : "–";
    $("restVal").textContent = b ? `r${b.rest}` : "r–";
    for (const id of ["beatsDown", "beatsUp", "restDown", "restUp", "copyBar", "delBar"]) $(id).disabled = !b;
  }
}
$("brushText").oninput = (e) => { brush.text = e.target.value; };
$("brushColors").append(...TAG_COLORS.map((color) => h("button", { class: color, "data-color": color, "aria-label": color, onclick: () => { brush.color = color; render(); } })));

// The song view below the tools: the bars (or, in Edit, the song's settings and the bars).
// Built again only when something in it changes, so a tap or a drag is never cut off.
let barsKey = "", scrollEnd = false;
function renderSong(s) {
  const p = picked(), loop = p.loopTo !== null, edit = view === "edit";
  for (const b of $("viewSeg").children) b.classList.toggle("on", b.dataset.view === view);
  $("undo").disabled = !undoSteps.length;
  $("loopSwitch").hidden = edit || isSteady(s);
  $("loop").checked = loop;
  $("loopHint").textContent = !loop ? "" : p.waiting ? "tap the last bar" : p.loopTo === p.from ? "tap the first bar, then the last" : "";
  $("tools").hidden = isSteady(s);
  if (sel > (isSteady(s) ? 0 : bars(s).length)) sel = 0;
  if (edit && !isSteady(s)) renderTools(s);
  const key = JSON.stringify([s, view, tool, sel, panel, renaming, p.from, p.loopTo, settings.jumpCountIns]);
  if (key === barsKey) return;
  barsKey = key;
  const out = [];
  if (edit) {
    out.push(h("div", { class: "row songrow" },
      h("button", { onclick: () => openSheet("ciSheet") }, "Count-in", h("span", {}, countInText(s))),
      h("button", { onclick: () => openSheet("songSheet") }, "Song", h("span", {}, "name, type, delete"))));
  }
  if (isSteady(s)) out.push(edit ? steadyCard(s) : h("p", { class: "note" }, "A steady song has no bars to pick. Start plays until you stop."));
  else out.push(...grids(s));
  if (edit && !isSteady(s) && tool === "bars") out.push(h("button", { id: "addPart", class: "wide", onclick: addPart }, "+ Add part"));
  $("bars").replaceChildren(...out);
  nowBar = 0;
  const input = $("bars").querySelector("h3 input");
  if (input) { input.focus(); input.select(); }
  if (scrollEnd) { scrollEnd = false; $("scroller").scrollTop = $("scroller").scrollHeight; }
}

// The bars by section, one row per line; a long line gets narrower bars (up to 8 in a row).
// In Edit → Bars each part gets its own head, with its name and bpm to tap.
let barButtons = [];
function grids(s) {
  const p = picked(), loop = p.loopTo !== null, edit = view === "edit", barTool = edit && tool === "bars";
  barButtons = []; sectionOf = []; sectionHeads = [];
  const out = [];
  sections(s).forEach((g, gi) => {
    const head = s.parts[g.head], tags = head.tags || {}, first = g.bars[0].bar, last = g.bars.at(-1).bar;
    const starts = lineStarts(head, g.bars.length);
    if (!barTool) {
      const on = !edit && !loop && p.from >= first && p.from <= last;
      sectionHeads[gi] = h("h3", { class: on ? "on" : null, onclick: () => { if (!edit) choose(first, last); } },
        h("span", {}, head.name || "Start"), h("span", {}, countInChip(head, g.head), h("small", {}, bpmText(head))));
      out.push(sectionHeads[gi]);
    }
    let k = 0;
    for (const len of lineLengths(head.lines, g.bars.length)) {
      let grid = null;
      for (const b of g.bars.slice(k, k + len)) {
        const n = b.bar - first + 1, tag = tagOf(tags[n]);
        if (barTool && (b.bar === first || b.part !== g.bars[n - 2].part)) {
          const ph = partHead(s, b.part);
          if (b.bar === first) sectionHeads[gi] = ph[0];
          out.push(...ph); grid = null;
        }
        if (!grid) { grid = h("div", { class: "grid", style: `grid-template-columns: repeat(${Math.min(Math.max(4, len), 8)}, 1fr)` }); out.push(grid); }
        const btn = h("button", { "data-bar": b.bar, "data-drag": barTool ? "bar" : null, onclick: () => tapBar(s, g, b, n) },
          h("b", {}, b.beats), h("small", { class: tag.text ? `tag ${tag.color}` : null }, tag.text || b.bar),
          b.rest ? h("span", { class: "rest" }, `r${b.rest}`) : null,
          edit && tool === "lines" && n > 1 && starts.includes(n) ? h("span", { class: "nl" }, "⏎") : null);
        btn.className = edit ? (barTool && sel === b.bar ? "sel" : "") : loop ? (b.bar >= p.from && b.bar <= p.loopTo ? "in" : "") : b.bar === p.from ? "start" : "";
        barButtons[b.bar] = btn;
        sectionOf[b.bar] = gi;
        grid.append(btn);
      }
      k += len;
    }
  });
  return out;
}
const bpmText = (p) => (p.to === undefined ? `${p.bpm} bpm` : `${p.bpm}→${p.to}`);
// a part's count-in over the part before (beta); dim while this phone's switch is off
const countInChip = (p, j) => (j > 0 && p.countIn !== undefined ? h("span", { class: settings.jumpCountIns ? "ci" : "ci off" }, `⏱ ${p.countIn}`) : null);

// Edit → Bars: a part's head. ☰ to drag, the name to rename, the bpm for its panel.
function partHead(s, j) {
  const p = s.parts[j];
  const name = renaming === j
    ? h("input", { value: p.name ?? "", placeholder: "Part name", autocomplete: "off", onblur: (e) => renamePart(j, e.target.value.trim()), onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } })
    : h("span", { class: p.name ? "tapme" : "tapme noname", onclick: () => { renaming = j; render(); } }, p.name || (j === 0 ? "Start" : "no name"));
  const head = h("h3", { class: "parthead", "data-part": j },
    h("span", {}, h("span", { class: "handle", "data-drag": "part", "data-part": j }, "☰"), name),
    h("span", {}, countInChip(p, j), h("small", { class: "tapme", onclick: () => { panel = panel === j ? -1 : j; render(); } }, bpmText(p))));
  if (panel !== j) return [head];
  const field = (label, k, attrs) => h("label", {}, label, h("input", { value: p[k] ?? "", "data-k": k, autocomplete: "off", ...attrs, onchange: (e) => setPart(j, k, e.target.value.trim()) }));
  return [head, h("div", { class: "panel" },
    h("div", { class: "two" },
      field("bpm", "bpm", { type: "number", inputmode: "decimal" }),
      field("Speed change to", "to", { type: "number", inputmode: "decimal", placeholder: "none" })),
    j > 0 ? field(["Count-in over the part before ", h("span", { class: "beta" }, "beta")], "countIn", { placeholder: "none, or like 4", autocapitalize: "off", spellcheck: "false" }) : null,
    h("div", { class: "row" },
      h("button", { class: "danger", onclick: () => deletePart(j) }, "Delete part"),
      h("button", { onclick: () => { panel = -1; render(); } }, "Done")))];
}

// A steady song in Edit: bpm, beats, accent
function steadyCard(s) {
  const num = (label, k, min, max, whole) => h("label", {}, label, h("input", { type: "number", inputmode: whole ? "numeric" : "decimal", value: s[k],
    onchange: (e) => {
      const v = Number(e.target.value);
      if (!e.target.value.trim() || !(v >= min && v <= max) || (whole && !Number.isInteger(v))) { toast(`${label}: a ${whole ? "whole " : ""}number from ${min} to ${max}`); e.target.value = s[k]; return; }
      s[k] = v; render();
    } }));
  return h("div", { class: "card" },
    h("div", { class: "two" }, num("bpm", "bpm", 20, 600), num("Beats per bar", "beats", 1, 32, true)),
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: s.accent === false, onchange: (e) => { if (e.target.checked) s.accent = false; else delete s.accent; render(); } }), "No accent"),
    h("p", { class: "small" }, "Every click sounds the same, count-in too. Beats per bar still sets the count-in length."));
}

function choose(from, to) {
  if (player.playing) return;
  const p = picked();
  if (p.loopTo === null) p.from = from;
  else if (to !== from) { p.from = from; p.loopTo = to; p.waiting = false; }        // a section
  else if (p.waiting) { p.loopTo = Math.max(p.from, from); p.from = Math.min(p.from, from); p.waiting = false; }
  else { p.from = p.loopTo = from; p.waiting = true; }
  render();
}

// A tap on a bar. Play: pick it. Lines: a new line starts there, or joins back.
// Tags: put the brush's tag on, or take it off. Bars: pick it for the bar tools.
// Lines and tags are kept on the section's first part, with bar numbers counted inside the section.
function tapBar(s, g, b, n) {
  if (justDragged) return;
  if (view === "play") return choose(b.bar, b.bar);
  if (tool === "bars") { sel = sel === b.bar ? 0 : b.bar; return render(); }
  const head = s.parts[g.head], count = g.bars.length;
  if (tool === "lines") {
    if (n === 1) return toast("A section always starts a new line");
    const starts = lineStarts(head, count).filter((x) => x !== n);
    if (!lineStarts(head, count).includes(n)) starts.push(n);
    setLines(head, starts.sort((x, y) => x - y), count);
  } else {
    const t = tagOf((head.tags || {})[n]), text = brush.text.trim();
    head.tags = { ...head.tags };
    if (!text || (t.text === text && t.color === brush.color)) delete head.tags[n];
    else head.tags[n] = brush.color === "white" ? text : { text, color: brush.color };
    if (!Object.keys(head.tags).length) delete head.tags;
  }
  s.parts[g.head] = tidy(head);
  render();
}
function lineStarts(head, count) {
  const starts = [];
  let at = 1;
  for (const len of lineLengths(head.lines, count)) { starts.push(at); at += len; }
  return starts;
}
function setLines(head, starts, count) {
  const lines = starts.map((x, i) => (starts[i + 1] ?? count + 1) - x).join(" ");
  if (lines === lineLengths("", count).join(" ")) delete head.lines;   // the same as 4 to a line
  else head.lines = lines;
}
// a part's keys in the usual order, so the saved file stays easy to read
const PART_KEYS = ["name", "bpm", "to", "bars", "countIn", "lines", "tags"];
const tidy = (p) => Object.fromEntries(PART_KEYS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));

// Edit → Bars works on the song as one list of bars: {part, beats, rest, tag, nl}, so a tag moves
// with its bar. nl: the bar starts a line (null: its section has no "lines", so 4 to a line).
// implode() writes the list back as the file has it: bars per part, tags and lines per section.
function explode(s) {
  const list = [];
  for (const g of sections(s)) {
    const head = s.parts[g.head], starts = head.lines === undefined ? null : lineStarts(head, g.bars.length);
    g.bars.forEach((b, i) => list.push({ part: b.part, beats: b.beats, rest: b.rest, tag: (head.tags || {})[i + 1], nl: starts && starts.includes(i + 1) }));
  }
  return list;
}
function implode(s, list) {
  for (const [j, p] of s.parts.entries()) { p.bars = formatBars(list.filter((b) => b.part === j)); delete p.lines; delete p.tags; }
  for (const g of sections(s)) {
    const mine = list.filter((b) => g.parts.includes(b.part)), head = s.parts[g.head];
    const tags = Object.fromEntries(mine.flatMap((b, i) => (b.tag === undefined ? [] : [[i + 1, b.tag]])));
    if (Object.keys(tags).length) head.tags = tags;
    if (mine.some((b) => b.nl !== null)) setLines(head, mine.flatMap((b, i) => (i === 0 || b.nl ? [i + 1] : [])), mine.length);
  }
  s.parts = s.parts.map(tidy);
}
// Changes the song's bars and parts: fn(list, song) changes them; false: no change.
function editBars(fn) {
  const s = song(), list = explode(s);
  if (fn(list, s) === false) return;
  implode(s, list);
  render();
}
const onlyBar = (list, i) => list.filter((b) => b.part === list[i].part).length === 1;
const ONLY_BAR = "A part needs a bar. To remove the part, tap its bpm, then Delete part.";
function stepBar(key, by) {
  editBars((list) => { const b = list[sel - 1]; b[key] = Math.min(32, Math.max(key === "beats" ? 1 : 0, b[key] + by)); });
}
onDown($("beatsDown"), () => stepBar("beats", -1));
onDown($("beatsUp"), () => stepBar("beats", 1));
onDown($("restDown"), () => stepBar("rest", -1));
onDown($("restUp"), () => stepBar("rest", 1));
onDown($("copyBar"), () => editBars((list) => {
  const b = list[sel - 1];
  list.splice(sel, 0, { part: b.part, beats: b.beats, rest: 0, tag: undefined, nl: b.nl === null ? null : false });
  sel++;
}));
onDown($("delBar"), () => editBars((list) => {
  if (onlyBar(list, sel - 1)) return toast(ONLY_BAR), false;
  list.splice(sel - 1, 1);
  sel = 0;
}));
function moveBar(from, to, after) {
  editBars((list) => {
    const src = list[from - 1], dst = list[to - 1];
    if (from === to) return false;
    if (src.part !== dst.part && onlyBar(list, from - 1)) return toast(ONLY_BAR), false;
    list.splice(from - 1, 1);
    let at = to - 1 + (after ? 1 : 0);
    if (at > from - 1) at--;
    list.splice(at, 0, { ...src, part: dst.part, nl: dst.nl === null ? null : false });
    sel = at + 1;
  });
}
function movePart(from, to) {
  editBars((list, s) => {
    const at = to > from ? to - 1 : to;
    if (at === from) return false;
    const order = s.parts.map((_, j) => j);
    order.splice(at, 0, order.splice(from, 1)[0]);
    const parts = s.parts, now = [];
    order.forEach((old, k) => { now[old] = k; });
    s.parts = order.map((old) => parts[old]);
    for (const b of list) b.part = now[b.part];
    list.sort((x, y) => x.part - y.part);
    sel = 0; panel = -1;
  });
}
function deletePart(j) {
  if (song().parts.length === 1) return toast("A song needs a part");
  editBars((list, s) => {
    s.parts.splice(j, 1);
    const keep = list.filter((b) => b.part !== j);
    for (const b of keep) if (b.part > j) b.part--;
    list.splice(0, list.length, ...keep);
    sel = 0; panel = -1;
  });
  toast("Part deleted. ↶ brings it back.");
}
// A name makes the part a section of its own; no name joins it to the section before.
function renamePart(j, name) {
  if (renaming !== j) return;
  renaming = -1;
  editBars((list, s) => { if (name) s.parts[j].name = name; else delete s.parts[j].name; });
}
function setPart(j, k, v) {
  const s = song(), p = s.parts[j];
  if (k === "countIn") {
    if (!v) delete p.countIn;
    else try { parseBars(v); p.countIn = v; } catch (e) { toast(`Count-in: ${e.message}`); }
  } else if (k === "to" && !v) delete p.to;
  else if (!v || !(Number(v) >= 20 && Number(v) <= 600)) toast("bpm must be a number from 20 to 600");
  else p[k] = Number(v);
  s.parts[j] = tidy(p);
  barsKey = "";   // also when nothing changed: the field shows the value again
  render();
}
function addPart() {
  const s = song(), last = s.parts.at(-1);
  s.parts.push({ name: `Part ${s.parts.length + 1}`, bpm: last.to ?? last.bpm, bars: "4x4" });
  renaming = s.parts.length - 1; panel = -1; sel = 0; scrollEnd = true;
  render();
}

// A tap outside a field ends typing there, so its change is kept before the screen changes.
// (The iPhone keeps typing in a field when a button is tapped.)
document.addEventListener("pointerdown", (e) => {
  const a = document.activeElement;
  if (a && a.tagName === "INPUT" && a !== e.target && $("bars").contains(a)) a.blur();
}, true);

// Edit → Bars: hold a bar or a part's ☰ for a moment, then drag it. A quick swipe scrolls as usual.
const DRAG_HOLD_MS = 300;
let drag = null, justDragged = false;
$("bars").addEventListener("pointerdown", (e) => {
  const el = view === "edit" && tool === "bars" && e.isPrimary && e.target.closest("[data-drag]");
  if (!el) return;
  drag = { el, x: e.clientX, y: e.clientY, mouse: e.pointerType === "mouse", on: false, target: null };
  drag.timer = setTimeout(startDrag, DRAG_HOLD_MS);
});
$("bars").addEventListener("contextmenu", (e) => { if (view === "edit") e.preventDefault(); });
function startDrag() {
  const d = drag;
  if (!d || d.on) return;
  d.on = true;
  d.el.classList.add("dragging");
  const what = d.el.dataset.drag === "bar" ? d.el.querySelector("b").textContent : song().parts[d.el.dataset.part].name || "Part";
  d.ghost = h("div", { id: "ghost" }, what);
  document.body.append(d.ghost);
  d.scroll = setInterval(edgeScroll, 30);
  dragTo(d.x, d.y);
}
function dragTo(x, y) {
  const d = drag;
  d.x = x; d.y = y;
  d.ghost.style.left = `${x}px`; d.ghost.style.top = `${y}px`;
  for (const m of document.querySelectorAll(".dropbefore, .dropafter, .dropabove")) m.classList.remove("dropbefore", "dropafter", "dropabove");
  d.target = null;
  if (d.el.dataset.drag === "bar") {
    const b = document.elementFromPoint(x, y)?.closest("[data-drag='bar']");
    if (!b) return;
    const r = b.getBoundingClientRect(), after = x > r.left + r.width / 2;
    b.classList.add(after ? "dropafter" : "dropbefore");
    d.target = { bar: Number(b.dataset.bar), after };
  } else {
    // between the parts: before the first part whose middle is below the finger
    const heads = [...$("bars").querySelectorAll("h3.parthead")];
    const tops = heads.map((x) => x.getBoundingClientRect().top).concat($("addPart").getBoundingClientRect().top);
    let at = 0;
    while (at < heads.length && y > (tops[at] + tops[at + 1]) / 2) at++;
    (heads[at] || $("addPart")).classList.add("dropabove");
    d.target = { part: at };
  }
}
// near the top or the bottom of the list, it scrolls by itself
function edgeScroll() {
  const sc = $("scroller"), r = sc.getBoundingClientRect();
  const by = drag.y < r.top + 50 ? -12 : drag.y > r.bottom - 50 ? 12 : 0;
  if (by) { sc.scrollTop += by; dragTo(drag.x, drag.y); }
}
function endDrag() {
  const d = drag;
  if (!d) return null;
  drag = null;
  clearTimeout(d.timer); clearInterval(d.scroll);
  if (d.ghost) d.ghost.remove();
  for (const m of document.querySelectorAll(".dragging, .dropbefore, .dropafter, .dropabove")) m.classList.remove("dragging", "dropbefore", "dropafter", "dropabove");
  return d;
}
document.addEventListener("pointermove", (e) => {
  const d = drag;
  if (!d || !e.isPrimary) return;
  if (!d.on) {
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) return;
    if (!d.mouse) return void endDrag();   // a finger that moves at once scrolls
    startDrag();
  }
  dragTo(e.clientX, e.clientY);
});
// while dragging, the finger moves the bar, not the list
document.addEventListener("touchmove", (e) => { if ((drag && drag.on) || songDrag) e.preventDefault(); }, { passive: false });
document.addEventListener("pointerup", () => {
  const d = endDrag();
  if (!d || !d.on) return;
  justDragged = true; setTimeout(() => { justDragged = false; }, 50);
  const t = d.target;
  if (t && "bar" in t) moveBar(Number(d.el.dataset.bar), t.bar, t.after);
  if (t && "part" in t) movePart(Number(d.el.dataset.part), t.part);
});
document.addEventListener("pointercancel", endDrag);

// Auto scroll: the list shows the current song when the song changes, the song view shows the
// picked section when it opens and each new section while a song plays.
// Only then, so it never pulls the list from under a finger.
let sectionOf = [], sectionHeads = [], shownSection = -1, scrollKey = "";
function scrollToShow(el, top, smooth) {
  const sc = $("scroller");
  if (!el || !sc.clientHeight) return;
  const r = el.getBoundingClientRect(), box = sc.getBoundingClientRect();
  if (!top && r.top >= box.top && r.bottom <= box.bottom) return;   // already in view
  const by = top ? r.top - box.top : r.top - box.top - (box.height - r.height) / 2;
  sc.scrollTo({ top: sc.scrollTop + by, behavior: smooth ? "smooth" : "auto" });
}
function autoScroll() {
  const key = `${settings.mode}|${!!view}|${current}|${songs().length}`;
  if (key === scrollKey) return;
  scrollKey = key;
  if (view) {
    shownSection = sectionOf[picked().from];
    scrollToShow(sectionHeads[shownSection], true);
  } else {
    scrollToShow($("list").querySelector("li.on"), false);
  }
}
$("loop").onchange = (e) => {
  const p = picked();
  if (e.target.checked) p.loopTo = p.from;      // a loop of the start bar, until you tap the first and the last bar
  else { p.loopTo = null; p.waiting = false; }
  render();
};

// Follower: show the leader's song; the leader starts and stops it.
function renderFollower() {
  const s = leaderSong;
  document.body.classList.toggle("practice", settings.mode === "practice");
  document.body.classList.toggle("playing", player.playing);
  document.body.classList.remove("songview", "editing");
  for (const b of document.querySelectorAll(".modes button")) b.classList.toggle("on", b.dataset.mode === settings.mode);
  $("now").hidden = false;
  $("info").className = "";
  $("vol").value = settings.volume;
  $("pos").textContent = "Following the leader";
  $("title").textContent = s ? s.name : "Waiting for the leader";
  if (!player.playing) { $("info").textContent = s ? summary(s) : ""; drawDots(null); }
}

let dotsKey = "", blinkClick = null, blinkAt = 0;
// plain (no accent): one dot that blinks on every click, since the bar can shift
function drawDots(click, plain = false) {
  const d = $("dots");
  const key = click ? `${plain ? 1 : click.beats}|${click.countIn}|${plain}` : "";
  if (key !== dotsKey) {
    dotsKey = key;
    d.replaceChildren(...Array.from({ length: click ? (plain ? 1 : click.beats) : 0 }, (_, i) => {
      const dot = document.createElement("i");
      if (i === 0 && !plain) dot.className = "accent";
      return dot;
    }));
    d.classList.toggle("countin", !!(click && click.countIn));
  }
  if (!click) return;
  if (plain) {
    if (click !== blinkClick) { blinkClick = click; blinkAt = performance.now(); }
    d.firstChild.classList.toggle("on", performance.now() - blinkAt < 120);
  } else [...d.children].forEach((dot, i) => dot.classList.toggle("on", i === click.beat));
}

// name of the section a part belongs to (the last named part at or before it)
function sectionName(s, part) {
  if (isSteady(s)) return "";
  for (let j = part; j >= 0; j--) if (s.parts[j].name) return s.parts[j].name;
  return "";
}

let nowBar = 0;   // the bar framed in the song view
function frame() {
  if (player.playing) {
    const c = player.current();
    if (c) {
      const s = song();
      const plain = noAccent(s);
      const where = c.countIn ? "Count-in" : plain ? "" : [sectionName(s, c.part), `bar ${c.bar}`].filter(Boolean).join(" · ");
      const text = [where, `${Math.round(c.bpm)} bpm`].filter(Boolean).join(" · ");
      $("info").textContent = text;
      if (c.countInTo) {
        // during a count-in to the next part: its bpm in blue
        const to = document.createElement("span");
        to.className = "countinto";
        to.textContent = ` · Count-in ${Math.round(c.countInTo)}`;
        $("info").append(to);
      }
      drawDots(c, plain);
    }
    if (c && view && !c.countIn && sectionOf[c.bar] !== shownSection) {
      shownSection = sectionOf[c.bar];
      scrollToShow(sectionHeads[shownSection], true, true);
    }
    const bar = c && view ? c.bar : 0;
    if (bar !== nowBar) {
      if (barButtons[nowBar]) barButtons[nowBar].classList.remove("now");
      if (barButtons[bar]) barButtons[bar].classList.add("now");
      nowBar = bar;
    }
  }
  requestAnimationFrame(frame);
}

// ---- play
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && (player.playing || band.role)) keepAwake(true);
});

async function play() {
  try { await player.init(); } catch (e) { toast("Could not start audio: " + e.message); return; }
  const s = song();
  // on stage a song always plays whole; in practice from the bar or the loop picked in the song view
  const p = onStage() ? { from: 1, loopTo: null } : picked();
  p.waiting = false;
  const opts = { from: p.from, loopTo: p.loopTo };
  const ended = () => {
    // the song ended: on stage, get the next song ready
    lastStart = null;
    if (onStage() && current < songs().length - 1) current++;
    saveAll(); keepAwake(!!band.role); render();
  };
  if (band.role === "leader") {
    // start a little later, so the followers get the message in time
    // (also with no follower yet: one that links during the song joins in)
    const at = band.now() + 400;
    lastStart = { k: "start", song: s, ...opts, at };
    log(`start "${s.name}" from bar ${opts.from}${opts.loopTo ? `, loop to ${opts.loopTo}` : ""} at ${at.toFixed(0)}, ${band.openPeers().length} linked`);
    band.send(lastStart);
    player.start(clicks(s, { ...opts, jumpCountIns: settings.jumpCountIns }), ended, () => at);
  } else {
    player.start(clicks(s, { ...opts, jumpCountIns: settings.jumpCountIns }), ended);
  }
  keepAwake(true);
  render();
}
function stop() {
  player.stop();
  if (band.role === "leader") { log("stop"); lastStart = null; band.send({ k: "stop" }); }
  keepAwake(!!band.role);
  render();
}

// Runs action once a finger stays on el for HOLD_MS, so a stray hit does nothing.
const HOLD_MS = 1000;
function onHold(el, action) {
  let timer = null;
  const cancel = () => { clearTimeout(timer); el.classList.remove("holding"); };
  el.addEventListener("pointerdown", () => {
    el.classList.add("holding");
    timer = setTimeout(() => { cancel(); action(); }, HOLD_MS);
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) el.addEventListener(type, cancel);
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}

// While the sound is off, Start waits for the lift: only a full tap turns the sound on.
onDown($("play"), () => (player.playing ? stop() : play()), () => player.playing || player.running);
// The line under the top bar opens the Band screen: the link details, and the QR codes with no internet.
$("bandBar").onclick = () => { if (!soundOff()) openBand(); };

// The phone can turn the sound off by itself (another app, a call, the camera), and a
// follower gets its Start from the leader, not from a tap. So any tap turns it back on.
const soundOff = () => !!band.role && !!player.ctx && !player.running;
for (const type of ["touchend", "click"]) {
  document.addEventListener(type, () => {
    if (!player.ctx || player.running) return;
    log("tap: turn sound on");
    player.init().catch(() => {});
    if (band.role) keepAwake(true);
  }, true);
}
player.onState = () => { log(`sound ${player.ctx.state}`); render(); };
player.log = log;
onDown($("prev"), () => { current--; saveAll(); render(); });
onDown($("next"), () => { current++; saveAll(); render(); });
$("vol").oninput = (e) => { settings.volume = Number(e.target.value); player.setVolume(settings.volume / 100); saveAll(); };
player.setVolume(settings.volume / 100);
// Band mode is for practice only: on stage the click comes from the PA. Stage turns it off.
const setMode = (mode) => { settings.mode = mode; saveAll(); if (mode === "stage" && band.role) leaveBand(); render(); };
for (const b of document.querySelectorAll(".modes button")) onDown(b, () => setMode(b.dataset.mode));
onHold($("toPractice"), () => setMode("practice"));

// ---- set list files
// Open file adds the file's lists (one list, or a backup of many). A list with the same name is replaced, after asking.
function addLists(data, from, fallbackTitle) {
  const incoming = readSetlistFile(data, fallbackTitle);
  let last = -1;
  for (const l of incoming) {
    const at = lists.findIndex((x) => x.title === l.title);
    if (at < 0) { lists.push(l); last = lists.length - 1; continue; }
    if (!confirm(`Replace your list "${l.title}" (${countText(lists[at])}) with the one in ${from} (${countText(l)})?`)) continue;
    lists[at] = l; last = at;
  }
  if (last < 0) return;
  listAt = last; current = 0; saveAll(); render();
  toast(incoming.length === 1 ? `Opened "${incoming[0].title}": ${countText(incoming[0])}` : `Opened ${incoming.length} lists`);
}
const countText = (l) => `${l.songs.length} song${l.songs.length === 1 ? "" : "s"}`;
const pickFile = () => $("file").click();
$("file").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  try { addLists(JSON.parse(await f.text()), `"${f.name}"`, f.name.replace(/\.json$/i, "")); } catch (err) { toast("This file can't be used.\n" + err.message, 8000); }
};
async function loadExample() {
  try { addLists(await (await fetch("example-setlist.json")).json(), "the example", "Example"); } catch (err) { toast(err.message); }
}
// Opens the share sheet: Save to Files, AirDrop, LINE, … (a download where there is no share sheet)
async function shareFile(text, name) {
  const file = new File([text], name, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch {}
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const fileName = (title) => (title.replace(/[\\/:*?"<>|]/g, "-").trim() || "setlist") + ".json";
$("emptyLoad").onclick = pickFile;
$("emptyExample").onclick = loadExample;

// ---- lists: the Lists sheet, a list's ⋯ menu, and the list's Edit
// A tap outside a sheet (on its backdrop) closes it.
for (const id of ["listsSheet", "listMenu", "copySheet"]) {
  const d = $(id);
  d.addEventListener("click", (e) => {
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  });
}
function openDialog(id) {
  $(id).showModal();
  document.activeElement.blur();   // open with nothing selected
}
const copyOf = (x) => JSON.parse(JSON.stringify(x));
function askName(question, name) {
  const v = prompt(question, name);
  return v === null ? null : v.trim() || name;
}

function renderLists() {
  $("lists").replaceChildren(...lists.map((l, i) => h("li", { class: i === listAt ? "on" : "", onclick: () => pickList(i) },
    h("span", { class: "name" }, l.title),
    h("span", { class: "meta" }, countText(l)),
    h("button", { class: "more", "aria-label": "More", onclick: (e) => { e.stopPropagation(); openListMenu(i); } }, "⋯"))));
}
function pickList(i) {
  if (player.playing) return;
  if (i !== listAt) { listAt = i; current = 0; saveAll(); }
  $("listsSheet").close(); render();
}
$("listBtn").onclick = () => { if (!player.playing) { renderLists(); openDialog("listsSheet"); } };
$("newList").onclick = () => {
  const title = askName("Name of the new list", "New list");
  if (title === null) return;
  lists.push({ title, songs: [] });
  pickList(lists.length - 1);
};
$("open").onclick = () => { $("listsSheet").close(); pickFile(); };
$("backup").onclick = () => {
  if (!lists.length) return toast("No lists to back up");
  shareFile(formatBackup(lists), `stage-click-backup-${new Date().toISOString().slice(0, 10)}.json`);
};

let menuAt = 0;   // the list the ⋯ menu is for
function openListMenu(i) {
  menuAt = i;
  $("menuTitle").textContent = lists[i].title;
  openDialog("listMenu");
}
$("shareList").onclick = () => { const l = lists[menuAt]; shareFile(formatSetlist(l), fileName(l.title)); };
$("renameList").onclick = () => {
  const title = askName("Name of the list", lists[menuAt].title);
  if (title === null) return;
  lists[menuAt].title = title; saveAll();
  $("menuTitle").textContent = title; renderLists(); render();
};
$("copyList").onclick = () => {
  const l = copyOf(lists[menuAt]);
  l.title += " copy";
  lists.push(l); saveAll();
  $("listMenu").close(); renderLists();
  toast(`Made "${l.title}"`);
};
$("deleteList").onclick = () => {
  const l = lists[menuAt];
  if (!confirm(`Delete the list "${l.title}" (${countText(l)})?`)) return;
  lists.splice(menuAt, 1);
  if (listAt > menuAt) listAt--;
  else if (listAt === menuAt) { listAt = Math.max(0, Math.min(listAt, lists.length - 1)); current = 0; }
  saveAll();
  $("listMenu").close(); renderLists(); render();
  if (!lists.length) $("listsSheet").close();
};

// The list's Edit. listEdit holds the ticked songs. The rows are made again only when the order or
// the ticks change, so a name being typed stays in place.
let listEdit = null, listKey = "";
const songIds = new WeakMap();
let lastSongId = 0;
const idOf = (s) => songIds.get(s) ?? (songIds.set(s, ++lastSongId), lastSongId);
function renderListEdit() {
  const ticked = songs().filter((s) => listEdit.has(s));
  for (const s of listEdit) if (!ticked.includes(s)) listEdit.delete(s);
  $("listEditTitle").textContent = `Edit: ${setlist().title}`;
  $("copySongs").textContent = `⧉ Copy to…${ticked.length ? ` (${ticked.length})` : ""}`;
  $("delSongs").textContent = `🗑 Delete${ticked.length ? ` (${ticked.length})` : ""}`;
  $("copySongs").disabled = $("delSongs").disabled = !ticked.length;
  const key = listAt + ":" + songs().map((s) => idOf(s) + (listEdit.has(s) ? "x" : "")).join(" ");
  if (key === listKey) return;
  listKey = key;
  $("list").replaceChildren(...songs().map((x) => h("li", { class: "edit" + (listEdit.has(x) ? " ticked" : "") },
    h("button", { class: "tick", "aria-label": "Tick", onclick: () => { listEdit.has(x) ? listEdit.delete(x) : listEdit.add(x); render(); } }),
    h("input", {
      value: x.name, autocomplete: "off", enterkeyhint: "done",
      onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); },
      onchange: (e) => {
        const name = e.target.value.trim();
        if (name) x.name = name; else toast("A song needs a name");
        e.target.value = x.name;
        saveAll(); render();
      },
    }),
    h("span", { class: "grip", "aria-label": "Drag to move" }, "☰"))));
}
$("listEditBtn").onclick = () => { if (!player.playing && songs().length) { listEdit = new Set(); $("scroller").scrollTop = 0; render(); } };
$("listDone").onclick = () => { document.activeElement.blur(); listEdit = null; render(); };
// After songs move or go, the song that was current stays current (or the one in its place).
function keepCurrent(cur) {
  const at = songs().indexOf(cur);
  current = at >= 0 ? at : Math.max(0, Math.min(current, songs().length - 1));
}
$("delSongs").onclick = () => {
  const n = listEdit.size;
  if (!n || !confirm(`Delete ${n === 1 ? `"${[...listEdit][0].name}"` : `${n} songs`}?`)) return;
  // the current song, or when it goes, the next one that stays (or the one before)
  const old = songs(), stays = (s) => !listEdit.has(s);
  const cur = old.slice(current).find(stays) ?? old.slice(0, current).reverse().find(stays);
  setlist().songs = old.filter(stays);
  listEdit.clear(); keepCurrent(cur); saveAll(); render();
};
$("copySongs").onclick = () => {
  const n = listEdit.size;
  if (!n) return;
  $("copyTitle").textContent = `Copy ${n === 1 ? "1 song" : `${n} songs`} to`;
  const to = (l) => {
    l.songs.push(...songs().filter((s) => listEdit.has(s)).map(copyOf));
    listEdit.clear(); saveAll();
    $("copySheet").close(); render();
    toast(`Copied ${n === 1 ? "1 song" : `${n} songs`} to "${l.title}"`);
  };
  $("copyTargets").replaceChildren(
    ...lists.filter((l) => l !== setlist()).map((l) => h("li", { onclick: () => to(l) }, h("span", { class: "name" }, l.title), h("span", { class: "meta" }, countText(l)))),
    h("li", { onclick: () => {
      const title = askName("Name of the new list", "New list");
      if (title === null) return;
      const l = { title, songs: [] };
      lists.push(l); to(l);
    } }, h("span", { class: "name" }, "+ New list")));
  openDialog("copySheet");
};

// Drag ☰ to move a song. The row follows the finger; an orange line shows where it lands.
let songDrag = null;
$("list").addEventListener("pointerdown", (e) => {
  const grip = listEdit && e.isPrimary && e.target.closest(".grip");
  if (!grip) return;
  e.preventDefault();
  document.activeElement.blur();
  const li = grip.closest("li");
  songDrag = { li, from: [...$("list").children].indexOf(li), y0: e.clientY, y: e.clientY, top0: $("scroller").scrollTop, to: null };
  li.classList.add("lift");
  songDrag.scroll = setInterval(() => {
    const sc = $("scroller"), r = sc.getBoundingClientRect();
    const by = songDrag.y < r.top + 50 ? -10 : songDrag.y > r.bottom - 50 ? 10 : 0;
    if (by) { sc.scrollTop += by; songDragTo(songDrag.y); }
  }, 30);
});
function songDragTo(y) {
  const d = songDrag;
  d.y = y;
  d.li.style.transform = `translateY(${y - d.y0 + $("scroller").scrollTop - d.top0}px)`;
  const rows = [...$("list").children];
  for (const r of rows) r.classList.remove("dropabove", "dropbelow");
  let at = 0;   // before the first row whose middle is below the finger
  while (at < rows.length && (rows[at] === d.li || (() => { const r = rows[at].getBoundingClientRect(); return y > r.top + r.height / 2; })())) at++;
  // the row is dragged, so its own place does not count; skip a row it is over
  d.to = at;
  if (at === d.from || at === d.from + 1) return;
  if (at < rows.length) rows[at].classList.add("dropabove"); else rows[rows.length - 1].classList.add("dropbelow");
}
function endSongDrag(drop) {
  const d = songDrag;
  if (!d) return;
  songDrag = null;
  clearInterval(d.scroll);
  d.li.classList.remove("lift"); d.li.style.transform = "";
  for (const r of $("list").children) r.classList.remove("dropabove", "dropbelow");
  if (!drop || d.to === null || d.to === d.from || d.to === d.from + 1) return;
  const cur = songs()[current], list = songs();
  const [s] = list.splice(d.from, 1);
  list.splice(d.to > d.from ? d.to - 1 : d.to, 0, s);
  keepCurrent(cur); saveAll(); render();
}
document.addEventListener("pointermove", (e) => { if (songDrag && e.isPrimary) songDragTo(e.clientY); });
document.addEventListener("pointerup", () => endSongDrag(true));
document.addEventListener("pointercancel", () => endSongDrag(false));

// ---- settings
async function openSettings() {
  $("vol").value = settings.volume;
  $("bandCode").value = settings.bandCode;
  renderRole();
  $("settings").showModal();
  document.activeElement.blur();   // open with nothing selected
  const keys = "caches" in window ? (await caches.keys()).filter((k) => k.startsWith(FAMILY)) : [];
  const ready = navigator.serviceWorker && navigator.serviceWorker.controller && keys.length;
  $("offline").textContent = ready ? "✓ Ready to work offline" : "Not ready for offline yet. Open the app once more while online.";
  const running = await screenVersion;
  const versions = `Screen runs: ${running} · Saved: ${keys.join(" ") || "none"}`;
  $("versions").textContent = versions;
  // Update app shows only when there is something newer than what the screen runs.
  $("updateApp").hidden = true;
  let note = "";
  const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
  try { if (reg) { await reg.update(); note = " · Up to date"; } } catch {}   // offline: can't check
  const newer = (reg && (reg.installing || reg.waiting)) || (keys.length && !keys.includes(running));
  if (newer) note = " · A new version is ready";
  $("versions").textContent = versions + note;
  $("updateApp").hidden = !newer;
  $("updateApp").disabled = player.playing;
}
// Gets a new version if there is one, then reloads, so the screen runs the newest saved files.
async function updateApp() {
  if (player.playing) return;
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (!reg) throw new Error("This browser has not saved the app yet.");
    $("updateApp").textContent = "Updating…";
    await reg.update();
    const sw = reg.installing || reg.waiting;
    if (sw) {
      await new Promise((ok, fail) => {
        const check = () => {
          if (sw.state === "activated") ok();
          if (sw.state === "redundant") fail(new Error("The download stopped. Try again."));
        };
        sw.onstatechange = check; check();
      });
    }
    location.reload();
  } catch (err) {
    $("updateApp").textContent = "Update app";
    toast("Could not update the app. Are you online?\n" + err.message, 8000);
  }
}
onDown($("settingsBtn"), openSettings);
$("updateApp").onclick = updateApp;
$("example").onclick = () => { $("settings").close(); loadExample(); };
$("settingsClose").onclick = () => $("settings").close();

// ---- band: several phones play one click together (see band.js)
// ---- log: what happened, kept on the phone (last 2000 lines). Save log shares it as a text file.
let logLines = [];
try { logLines = JSON.parse(localStorage.getItem("sc.log")) || []; } catch {}
function log(text) {
  const d = new Date();
  logLines.push(`${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, "0")} ${text}`);
  if (logLines.length > 2000) logLines.splice(0, logLines.length - 2000);
  try { localStorage.setItem("sc.log", JSON.stringify(logLines)); } catch {}
}
window.addEventListener("error", (e) => log(`error: ${e.message} (${e.filename}:${e.lineno})`));
window.addEventListener("unhandledrejection", (e) => log(`error: ${e.reason && e.reason.message || e.reason}`));

const LOOSE_MS = 6;        // above this, players hear the phones apart (hotspot: ±3 ms, same Wi-Fi: ±5 ms, different networks: ±10 ms or more)
let sharedSong = "";
// Leader: show the selected song on the followers' screens.
function shareSong(s) {
  if (band.role !== "leader") return;
  const json = JSON.stringify(s || null);
  if (json !== sharedSong) { sharedSong = json; band.send({ k: "song", song: s || null }); }
}

band.onJoin = (peer) => {
  // a new or returning follower: tell it what is on now
  band.send({ k: "song", song: song() || null }, peer);
  band.send(lastStart && player.playing ? lastStart : { k: "stop" }, peer);
};

// Follower: a start that came before this link measured the clock waits for it.
// (Started with a wrong clock, the click would skip ahead and stay silent for a long time.)
let waitingStart = null;
function followStart(m) {
  if (band.err === null) { waitingStart = m; log("start waits for the clock"); return; }
  waitingStart = null;
  leaderSong = m.song;
  log(`start "${m.song.name}" from bar ${m.from}${m.loopTo ? `, loop to ${m.loopTo}` : ""} at ${m.at.toFixed(0)} (offset ${band.offset.toFixed(1)} ±${band.err}, sound ${player.ctx && player.ctx.state})`);
  player.init().catch(() => {});      // wake the audio if the phone paused it
  // part count-ins only add clicks, so each phone follows its own switch
  player.start(clicks(m.song, { from: m.from, loopTo: m.loopTo, jumpCountIns: settings.jumpCountIns }), () => render(), () => m.at - band.offset);
  render();
}

band.onMessage = (m) => {
  if (m.k === "song") { leaderSong = m.song; render(); }
  else if (m.k === "start") { leaderSong = m.song; followStart(m); }
  else if (m.k === "stop" || m.k === "bye") { log(`got ${m.k}`); waitingStart = null; player.stop(); if (m.k === "bye") leaderSong = null; render(); }
  // "lost": the link dropped. Keep clicking: the song goes on, and the link comes back by itself.
};

band.onChange = () => { if (waitingStart && band.err !== null) followStart(waitingStart); render(); };
band.log = log;
log(`open ${location.pathname} · ${navigator.userAgent.replace(/^.*?\(|\).*$/g, "")}`);
document.addEventListener("visibilitychange", () => log(`screen ${document.visibilityState}`));
// every 5 s in a band: the clock and audio numbers
setInterval(() => { if (band.role) log(details().replace("\n", " | ") + (player.playing ? " | playing" : "")); }, 5000);

function renderBand() {
  const bar = $("bandBar");
  bar.hidden = !band.role;
  document.body.classList.toggle("following", following());
  $("bandBtn").textContent = band.role === "leader" ? "Band ★" : band.role ? "Band ●" : "Band";
  $("bandBtn").classList.toggle("on", !!band.role);
  let text = "", ok = false;
  if (band.role === "leader") {
    const peers = band.openPeers();
    const errs = peers.map((p) => p.err).filter((e) => e !== null);
    ok = peers.length > 0;
    const worst = errs.length ? Math.ceil(Math.max(...errs)) : null;
    text = ok
      ? `Leading · ${peers.length} phone${peers.length > 1 ? "s" : ""} linked` + (worst !== null ? ` · ±${worst} ms` : "")
      : "Leading · no phones linked yet";
    if (worst !== null && worst > LOOSE_MS) { ok = false; text += " · loose: all on the same Wi‑Fi"; }
  } else if (band.role === "follower") {
    ok = band.linked;
    text = ok ? `Following · in sync ±${band.err === null ? "…" : Math.ceil(band.err)} ms` : "Following · looking for the leader…";
    if (ok && band.err !== null && band.err > LOOSE_MS) { ok = false; text = `Following · ±${Math.ceil(band.err)} ms · loose: join the leader's Wi‑Fi`; }
    else if (!ok && band.offline) text = "Following · no internet: tap here to scan codes";
    else if (band.stuck) text = "Following · can't link: join the leader's Wi‑Fi";
  }
  if (soundOff()) { ok = false; text = "🔇 Sound is off: tap anywhere"; }
  bar.className = ok ? "ok" : "warn";
  bar.textContent = text;
  if ($("band").open) renderBandDialog(text);
}

function renderBandDialog(text) {
  $("bandDetails").textContent = band.role ? details() : "";
  // QR codes only when there is no internet: with internet the phones link by themselves.
  const scanning = !!band.role && band.offline && !(band.role === "follower" && band.linked);
  let help = "";
  if (scanning && band.role === "leader") help = band.code ? "Let that phone scan this code." : "No internet. Tap Scan code and scan a follower's code.";
  if (scanning && band.role === "follower") help = band.code ? "No internet.\n1. The leader scans this code.\n2. Tap Scan code and scan the leader's code." : "Making a code…";
  $("bandState").textContent = band.role ? [text, help].filter(Boolean).join("\n") : "";
  const showQR = scanning && !!band.code && !isScanning();
  $("qr").hidden = !showQR;
  if (showQR && $("qr").dataset.code !== band.code) { drawQR($("qr"), band.code); $("qr").dataset.code = band.code; }
  $("scan").hidden = !scanning;
  $("scan").textContent = isScanning() ? "Cancel scan" : "Scan code";
}

// Numbers to compare between phones when the clicks sound apart (for a screenshot).
function details() {
  const ms = (s) => (s * 1000).toFixed(1);
  const parts = [`clock ${band.role === "follower" ? band.offset.toFixed(1) : "leader"} · ±${band.err === null ? "-" : band.err.toFixed(1)}`];
  const c = player.ctx;
  if (c) {
    const ts = c.getOutputTimestamp ? c.getOutputTimestamp() : null;
    const m = player.maps;
    parts.push(`audio ${c.state} ${c.sampleRate} · ${ts && ts.performanceTime > 0 ? "ts lag " + ms(c.currentTime - ts.contextTime) : "est"}`
      + ` · gap ${player.gap == null ? "-" : ms(player.gap)}`
      + ` · out ${ms(c.outputLatency || 0)}/${ms(c.baseLatency || 0)} · spread ${m.length ? ms(Math.max(...m) - Math.min(...m)) : "-"}`);
  }
  return parts.join("\n");
}

function openBand() {
  $("bandError").textContent = "";
  $("band").showModal();
  document.activeElement.blur();
  render();
}

// The Band button: one tap turns band mode on (and the sound, since it is a tap), the next tap turns it off.
// The band code and this phone's role are set once in Settings.
async function toggleBand() {
  if (band.role) return leaveBand();
  if (!settings.bandCode || !settings.bandRole) {
    openSettings();
    $("bandSetup").scrollIntoView();
    toast("Set the band code and this phone's role first");
    return;
  }
  try { await player.init(); } catch (e) { toast("Could not start audio: " + e.message); return; }
  player.stop();
  leaderSong = null; lastStart = null; sharedSong = ""; waitingStart = null;
  keepAwake(true);
  if (settings.bandRole === "leader") await band.lead(settings.bandCode);
  else await band.follow(settings.bandCode);
}
function leaveBand() {
  waitingStart = null;
  stopScan();
  if (following()) player.stop();
  band.leave();
  leaderSong = null; lastStart = null;
  keepAwake(player.playing);
  if ($("band").open) $("band").close();
  render();
}

function renderRole() {
  for (const b of $("bandRole").children) b.classList.toggle("on", b.dataset.role === settings.bandRole);
}
// Joining turns the sound on, so while it is off, Band waits for the lift. Leaving never waits.
onDown($("bandBtn"), toggleBand, () => !!band.role || player.running);
$("bandClose").onclick = () => { stopScan(); $("band").close(); };
$("bandCode").onchange = (e) => { settings.bandCode = e.target.value.trim(); saveAll(); };
for (const b of $("bandRole").children) {
  b.onclick = () => {
    if (band.role && band.role !== b.dataset.role) leaveBand();   // a new role takes effect on the next Band tap
    settings.bandRole = b.dataset.role; saveAll(); renderRole();
  };
}
$("saveLog").onclick = async () => {
  const d = new Date(), pad = (n) => String(n).padStart(2, "0");
  const name = `stage-click-log-${band.role || "solo"}-${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.txt`;
  const file = new File([logLines.join("\n") + "\n"], name, { type: "text/plain" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  } catch (e) { if (e.name === "AbortError") return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file); a.download = name; a.click();
};
$("scan").onclick = async () => {
  if (isScanning()) { stopScan(); return; }
  $("bandError").textContent = "";
  const scanned = scanQR($("cam"));
  render();
  try {
    const code = await scanned;
    if (code) await band.useCode(code);
  } catch (e) {
    $("bandError").textContent = e.message;
  }
  render();
};

// ---- song view, Edit: the Count-in and Song sheets. A change saves at once, like the rest of Edit.
function openSheet(id) {
  if (id === "ciSheet") renderCountIn(); else renderSongSheet();
  $(id).showModal();
  document.activeElement.blur();   // open with nothing selected
}

// Count-in: none, 1 or 2 bars as long as the first bar, or bars typed (tempo map only).
// None set in the file means 1 bar, so 1 bar leaves the file without "countIn".
function countInText(s) {
  const v = s.countIn ?? 1;
  return typeof v === "string" ? `Bars ${v}` : ["None", "1 bar", "2 bars"][v];
}
function renderCountIn() {
  const s = song(), v = s.countIn ?? 1, typed = typeof v === "string";
  for (const b of $("ciSeg").children) {
    b.classList.toggle("on", b.dataset.ci === (typed ? "bars" : String(v)));
    b.hidden = b.dataset.ci === "bars" && isSteady(s);
  }
  $("ciBarsRow").hidden = !typed;
  if (typed) $("ciBars").value = v;
  $("jumpRow").hidden = isSteady(s);
  $("jumpCountIns").checked = settings.jumpCountIns;
}
for (const b of $("ciSeg").children) {
  b.onclick = () => {
    const s = song();
    if (b.dataset.ci === "bars") { if (typeof s.countIn !== "string") s.countIn = String(bars(s)[0].beats); }
    else if (b.dataset.ci === "1") delete s.countIn;
    else s.countIn = Number(b.dataset.ci);
    renderCountIn(); render();
  };
}
$("ciBars").onchange = (e) => {
  const v = e.target.value.trim();
  try { parseBars(v); song().countIn = v; } catch (err) { toast(`Count-in: ${err.message}`); }
  renderCountIn(); render();
};
$("jumpCountIns").onchange = (e) => { settings.jumpCountIns = e.target.checked; saveAll(); render(); };
$("ciDone").onclick = () => $("ciSheet").close();

// Song: name, steady or tempo map, delete
function renderSongSheet() {
  const s = song();
  $("songName").value = s.name;
  for (const b of $("songType").children) b.classList.toggle("on", (b.dataset.type === "steady") === isSteady(s));
}
$("songName").onchange = (e) => {
  const name = e.target.value.trim();
  if (name) song().name = name; else toast("A song needs a name");
  renderSongSheet(); render();
};
// Steady ⇄ Tempo map. A steady song becomes one part of 8 bars; a map becomes its first bpm and bar.
for (const b of $("songType").children) {
  b.onclick = () => {
    const s = song(), toSteady = b.dataset.type === "steady";
    if (toSteady === isSteady(s)) return;
    const countIn = typeof s.countIn === "number" ? { countIn: s.countIn } : {};
    songs()[current] = toSteady
      ? { name: s.name, bpm: s.parts[0].bpm, beats: bars(s)[0].beats, ...countIn }
      : { name: s.name, ...countIn, parts: [{ name: "Part 1", bpm: s.bpm, bars: `${s.beats}x8` }] };
    sel = 0; panel = -1; renaming = -1;
    renderSongSheet(); render();
  };
}
$("songDelete").onclick = () => {
  if (!confirm(`Delete "${song().name}"?`)) return;
  songs().splice(current, 1);
  current = Math.min(current, songs().length - 1);
  closeSong(); saveAll(); render();
};
$("songDone").onclick = () => $("songSheet").close();

// + Add song: a steady song after the current one, opened in Edit with its Song sheet
$("add").onclick = () => {
  if (!lists.length) { lists.push({ title: "Set list", songs: [] }); listAt = 0; }
  songs().splice(current + 1, 0, { name: "New song", bpm: 120, beats: 4 });
  if (songs().length > 1) current++;
  saveAll();
  openSong(); view = "edit"; render();
  openSheet("songSheet");
};

render();
requestAnimationFrame(frame);
