import { bars, clicks, formatBackup, formatBars, formatSetlist, isSteady, lineLengths, noAccent, parseBars, readSetlistFile, sections, TAG_COLORS, tagOf } from "./song.js";
import { Player } from "./player.js";
import { Band } from "./band.js";
import { drawQR, scanQR, isScanning, stopScan } from "./qr.js";

const $ = (id) => document.getElementById(id);
// iPhone shows the pressed look (:active in style.css) on a touch only when the page listens for touches.
document.addEventListener("touchstart", () => {}, { passive: true });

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

// Practice has two pages: List and Song.
//   List: tap a song to open its Song page (‹ List goes back). The list's Edit is under the list name → ⋯.
//   Song: tap a bar to start there; tap it again, then the last bar, for a loop. The pick goes
//         back to the start when the song changes.
//   Edit (Song, ✎ at the bottom right): change the song. Every change saves at once; ↶ takes it back (see track()).
let view = null;            // null: the List tab; "play" or "edit": the Song tab, out of or in Edit
// Speed (Song tab): plays the song slower or faster, for practice. The song itself stays as it is.
// Back to 100% when you leave the song (List, ‹ ›, Stage); a song that plays keeps its speed until it stops.
// Stage always plays 100%.
let speed = 100;            // percent
const SPEEDS = [60, 70, 80, 90, 100];
const speedNow = () => (onStage() ? 100 : speed);
const resetSpeed = () => { if (!player.playing) speed = 100; };
// The song as it plays at this speed: every bpm times the speed, rounded to whole bpm.
function atSpeed(s) {
  const f = speedNow() / 100;
  if (!s || f === 1) return s;
  const x = (bpm) => Math.max(20, Math.round(bpm * f));
  if (isSteady(s)) return { ...s, bpm: x(s.bpm) };
  return { ...s, parts: s.parts.map((p) => (p.to === undefined ? { ...p, bpm: x(p.bpm) } : { ...p, bpm: x(p.bpm), to: x(p.to) })) };
}
let pick = { song: null, from: 1, loopTo: null, waiting: false };   // waiting: a loop has its first bar, needs the last
function picked() {
  const s = songs()[current];
  if (pick.song !== s) pick = { song: s, from: 1, loopTo: null, waiting: false };
  return pick;
}
// "From bar 5 · Verse", "⟳ Loop bars 9–14", or "" when Start plays the whole song.
function pickText(s) {
  const p = picked();
  if (onStage() || isSteady(s) || (p.from === 1 && p.loopTo === null && !p.waiting)) return "";
  if (p.waiting) return `⟳ Loop from ${p.from} · tap the last bar`;
  if (p.loopTo !== null) return p.loopTo === p.from ? `⟳ Loop bar ${p.from}` : `⟳ Loop bars ${p.from}–${p.loopTo}`;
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

// ---- screen: Vertical or Landscape (Settings → Screen)
// Landscape: the sideways layout (html.land). iPhone can't lock a web app sideways, so with the
// phone upright (rotation lock on) the page draws itself turned 90° clockwise (html.turned):
// hold the phone with its top to the left. Vertical: the app turns with the phone, as before.
const sideways = matchMedia("(orientation: landscape) and (max-height: 500px)");
const upright = matchMedia("(orientation: portrait)");
function layout() {
  const land = settings.screen === "landscape", el = document.documentElement.classList;
  el.toggle("turned", land && upright.matches);
  el.toggle("land", land || sideways.matches);
  for (const b of $("screenSeg").children) b.classList.toggle("on", b.dataset.screen === (land ? "landscape" : "vertical"));
  barsKey = "";
}
for (const m of [sideways, upright]) m.addEventListener("change", () => { layout(); render(); });
// Fingers and boxes come in screen coordinates; on a turned page these give the page's own,
// so up is up for the player. phys() goes back, for elementFromPoint.
const turned = () => document.documentElement.classList.contains("turned");
const pt = (e) => (turned() ? { x: e.clientY, y: innerWidth - e.clientX } : { x: e.clientX, y: e.clientY });
const phys = (x, y) => (turned() ? [innerWidth - y, x] : [x, y]);
function box(el) {
  const r = el.getBoundingClientRect();
  if (!turned()) return r;
  return { left: r.top, right: r.bottom, top: innerWidth - r.right, bottom: innerWidth - r.left, width: r.height, height: r.width };
}

function render() {
  renderBand();
  if (following()) return renderFollower();
  const has = songs().length > 0;
  if (current >= songs().length) current = Math.max(0, songs().length - 1);
  if (view && (!has || onStage())) closeSong();
  if (listEdit && (!lists.length || onStage() || view)) listEdit = null;
  const body = document.body.classList;
  body.toggle("practice", settings.mode === "practice");
  body.toggle("playing", player.playing);
  body.toggle("songview", !!view);
  body.toggle("editing", view === "edit");
  body.toggle("listedit", !!listEdit);
  body.toggle("anyedit", view === "edit" || !!listEdit);
  $("now").hidden = !has; $("prow").hidden = !has; $("list").hidden = !has; $("empty").hidden = lists.length > 0;
  $("noSongs").hidden = has || !lists.length;
  if (lists.length) $("listName").textContent = setlist().title;
  $("listBtn").disabled = $("add").disabled = player.playing;
  $("listBtn").hidden = !lists.length;
  $("add").hidden = !lists.length || !!listEdit;
  $("fab").hidden = !view;
  $("fab").disabled = player.playing;
  $("speedBtn").textContent = `${speedNow()}%`;
  $("speedBtn").classList.toggle("slow", speedNow() !== 100);
  $("speedBtn").disabled = player.playing;
  $("vol").value = settings.volume;
  $("play").textContent = player.playing ? "Stop" : "Start";
  $("play").classList.toggle("stop", player.playing);
  $("prev").disabled = current === 0;
  $("next").disabled = current >= songs().length - 1;
  renderPlayRow();
  if (listEdit) renderListEdit();
  if (!has) { $("list").replaceChildren(); return; }

  const s = song();
  track(s);
  shareSong(atSpeed(s));
  $("pos").textContent = `${current + 1} / ${songs().length}`;
  $("title").textContent = s.name;
  if (!player.playing) { $("info").textContent = summary(s); drawDots(null); }
  const upNext = (label, i) => (i < songs().length ? `${label}: ${i + 1}. ${songs()[i].name}` : "");
  $("next1").textContent = upNext("Next", current + 1) || "Last song";
  $("next2").textContent = upNext("Then", current + 2);
  const numbered = (i) => (songs()[i] ? `${i + 1}. ${songs()[i].name}` : "");
  $("prevName").textContent = numbered(current - 1);
  $("nextName").textContent = numbered(current + 1);

  if (!listEdit) {
    listKey = "";
    $("list").replaceChildren(...songs().map((x, i) => {
      const li = document.createElement("li");
      li.className = i === current ? "on" : "";
      li.innerHTML = `<span class="n">${i + 1}</span><span class="name"></span><span class="meta"></span><span class="go">›</span>`;
      li.querySelector(".name").textContent = x.name;
      li.querySelector(".meta").textContent = isSteady(x) ? `${x.bpm} · ${x.beats}` : "map";
      // A tap opens the song. While a song plays, only the playing song opens.
      li.onclick = () => {
        if (player.playing && i !== current) return;
        current = i; saveAll(); openSong();
      };
      return li;
    }));
  }

  if (view) renderSong(s);
  autoScroll();
}

// Practice: ‹ ▶ song ›. The pick line ("From bar 9", "⟳ Loop") shows only while stopped.
// While a song plays, frame() flashes the button on each click and shows the beat in ‹.
function renderPlayRow() {
  const s = song();
  $("pIc").textContent = player.playing ? "■" : "▶";
  $("pName").textContent = s ? s.name : "";
  $("pInfo").innerHTML = "";
  const text = s && !player.playing && !following() ? [pickText(s), speedNow() !== 100 ? `Speed ${speedNow()}%` : ""].filter(Boolean).join(" · ") : "";
  if (text) $("pInfo").append(h("b", {}, text));
  $("pPlay").classList.toggle("stop", player.playing);
  $("pPlay").classList.remove("follow");
  if (!player.playing) {
    $("pPlay").classList.remove("run", "flash", "countin");
    $("pPrev").className = "pn leader-only"; $("pPrev").textContent = "‹";
  }
  $("pPrev").disabled = !player.playing && current === 0;
  $("pNext").disabled = player.playing || current >= songs().length - 1;
}

function openSong() {
  view = "play"; undoSteps = []; seen = ""; barsKey = ""; sel = 0; panel = -1; renaming = -1; resetSpeed();
  render();
}
function closeSong() {
  view = null; undoSteps = []; seen = ""; barsKey = ""; resetSpeed();
  for (const d of ["ciSheet", "songSheet", "speedSheet"]) if ($(d).open) $(d).close();
}
// ‹ List: back to the list, also from Edit. The song keeps its pick.
onDown($("backBtn"), () => {
  document.activeElement.blur();
  closeSong(); render();
});
// ✎ (Song tab) edits the song; ✓ Done (in the same corner) ends it.
onDown($("fab"), () => {
  if (player.playing || !view) return;
  view = "edit"; sel = 0; panel = -1; renaming = -1;
  render();
});

// Speed: −5 / +5, or a quick pick. Not while a song plays: the new speed plays from the next Start.
const MIN_SPEED = 50, MAX_SPEED = 120;
function setSpeed(v) { speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, v)); renderSpeed(); render(); }
function renderSpeed() {
  const s = song(), x = atSpeed(s);
  $("speedVal").textContent = `${speed}%`;
  $("speedBpm").textContent = !s ? "" : isSteady(s) ? `${s.bpm} → ${x.bpm} bpm` : `starts at ${s.parts[0].bpm} → ${x.parts[0].bpm} bpm`;
  $("speedDown").disabled = speed <= MIN_SPEED;
  $("speedUp").disabled = speed >= MAX_SPEED;
  $("speedPicks").replaceChildren(...SPEEDS.map((v) => h("button", { class: v === speed ? "on" : null, onclick: () => setSpeed(v) }, `${v}`)));
}
// A tap opens the Speed sheet; hold and slide changes it at once, 1% a step.
onSlide($("speedBtn"), {
  get: () => speed, min: MIN_SPEED, max: MAX_SPEED, ready: () => !player.playing && !!view,
  change: (v) => { speed = v; render(); }, done: () => render(),
  tap: () => { renderSpeed(); openDialog("speedSheet"); },
});
// The big number in the sheet slides the same way.
onSlide($("speedDrag"), {
  get: () => speed, min: MIN_SPEED, max: MAX_SPEED,
  change: (v) => { speed = v; renderSpeed(); }, done: () => render(), tap: () => {},
});
$("speedDown").onclick = () => setSpeed(speed - 5);
$("speedUp").onclick = () => setSpeed(speed + 5);
$("speedDone").onclick = () => $("speedSheet").close();
$("editDone").onclick = () => {
  document.activeElement.blur();
  if (view) { view = "play"; sel = 0; panel = -1; renaming = -1; }
  listEdit = null;
  render();
};

// Undo: each change of the song (in Edit) keeps the song as it was before, up to 50 steps.
// A change saves at once. The steps are gone when the song view closes.
let undoSteps = [], seen = "", seenAt = "";
function track(s) {
  const now = JSON.stringify(s), at = `${listAt}:${current}`;
  if (at !== seenAt) { undoSteps = []; seen = ""; seenAt = at; }   // ‹ › picked another song: its own steps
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
for (const b of $("toolSeg").children) onDown(b, () => { tool = b.dataset.tool; sel = 0; panel = -1; renaming = -1; render(); });

let chipsKey = "";
function renderTools(s) {
  for (const b of $("toolSeg").children) b.classList.toggle("on", b.dataset.tool === tool);
  // one row for every tool: what a tap does, the tag to put on, or the picked bar's tools
  $("brush").hidden = $("chips").hidden = tool !== "tags";
  $("barTools").hidden = tool !== "bars" || !sel;
  $("toolHint").hidden = tool === "tags" || (tool === "bars" && !!sel);
  $("toolHint").textContent = tool === "lines" ? "Tap a bar: a new line starts there. Again: joins back." : "Tap a bar to change it. Hold and drag a bar or ☰ to move.";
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
  $("undo").disabled = !undoSteps.length;
  $("tools").hidden = isSteady(s);
  if (sel > (isSteady(s) ? 0 : bars(s).length)) sel = 0;
  if (edit && !isSteady(s)) renderTools(s);
  else $("chips").hidden = true;
  const key = JSON.stringify([s, view, tool, sel, panel, renaming, p.from, p.loopTo, p.waiting, settings.jumpCountIns, speedNow()]);
  if (key === barsKey) return;
  barsKey = key;
  // out of Edit, the bpm shows at the picked speed, in blue when it is not 100%
  $("bars").classList.toggle("slow", !edit && speedNow() !== 100);
  const out = [];
  if (edit) {
    out.push(h("div", { class: "row songrow" },
      h("button", { onclick: () => openSheet("ciSheet") }, "Count-in", h("span", {}, countInText(s))),
      h("button", { onclick: () => openSheet("songSheet") }, "Song", h("span", {}, "name, type, delete"))));
  }
  if (isSteady(s)) out.push(...steadyCard(edit ? s : atSpeed(s), edit));
  else {
    if (!edit) {
      const hint = p.waiting ? "Now tap the last bar of the loop." : loop ? "Tap any bar to end the loop." : "Tap a bar: start there. Tap it again: loop.";
      out.push(h("p", { class: p.waiting || loop ? "hintline loop" : "hintline" }, hint));
    }
    out.push(...grids(s));
  }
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
  const p = picked(), loop = p.loopTo !== null, edit = view === "edit", barTool = edit && tool === "bars", shown = atSpeed(s);
  barButtons = []; sectionOf = []; sectionHeads = [];
  const out = [];
  sections(s).forEach((g, gi) => {
    const head = s.parts[g.head], tags = head.tags || {}, first = g.bars[0].bar, last = g.bars.at(-1).bar;
    const starts = lineStarts(head, g.bars.length);
    if (!barTool) {
      // orange: Start plays from here, so a tap now loops the section. Blue: in the loop.
      const cls = edit ? null : loop ? (first >= p.from && last <= p.loopTo ? "in" : null) : !p.waiting && p.from === first ? "on" : null;
      sectionHeads[gi] = h("h3", { class: cls, onclick: () => { if (!edit) choose(first, last, true); } },
        h("span", {}, head.name || "Start"), h("span", {}, countInChip(head, g.head), h("small", {}, bpmText(edit ? head : shown.parts[g.head]))));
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
        if (!grid) {
          const cols = Math.min(Math.max(4, len), 8);
          grid = h("div", { class: "grid", "data-cols": cols, style: `grid-template-columns: repeat(${cols}, 1fr)` });
          out.push(grid);
        }
        const btn = h("button", { "data-bar": b.bar, "data-drag": barTool ? "bar" : null, onclick: () => tapBar(s, g, b, n) },
          h("b", {}, b.beats), h("small", { class: tag.text ? `tag ${tag.color}` : null }, tag.text || b.bar),
          b.rest ? h("span", { class: "rest" }, `r${b.rest}`) : null,
          edit && tool === "lines" && n > 1 && starts.includes(n) ? h("span", { class: "nl" }, "⏎") : null);
        btn.className = edit ? (barTool && sel === b.bar ? "sel" : "")
          : loop ? (b.bar >= p.from && b.bar <= p.loopTo ? "in" : "")
          : b.bar === p.from ? (p.waiting ? "wait" : "start") : "";
        barButtons[b.bar] = btn;
        sectionOf[b.bar] = gi;
        grid.append(btn);
      }
      k += len;
    }
  });
  return pairLines(out);
}

// Landscape: two short lines (4 bars or fewer) share a row, with a line between them.
// A longer line has the row to itself, 8 bars wide, so every bar is about the same size.
function pairLines(out) {
  if (!document.documentElement.classList.contains("land")) return out;
  const rows = [];
  for (const e of out) {
    if (!e.classList.contains("grid")) rows.push(e);
    else if (e.dataset.cols > 4) { e.classList.add("long"); rows.push(e); }
    else if (rows.at(-1)?.classList.contains("half")) { rows.at(-1).classList.replace("half", "two"); rows.at(-1).append(e); }
    else rows.push(h("div", { class: "pair half" }, e));
  }
  return rows;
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
  const field = (label, k, attrs) => {
    const input = h("input", { value: p[k] ?? "", "data-k": k, autocomplete: "off", ...attrs, onchange: (e) => setPart(j, k, e.target.value.trim()) });
    // bpm and "to": hold and slide to change, tap to type ("to" with none starts from the bpm)
    onSlide(input, { get: () => Number(input.value) || p.bpm, min: 20, max: 600, change: (v) => { input.value = v; }, done: (v) => setPart(j, k, String(v)), tap: typeIn(input) });
    return h("label", {}, label, input);
  };
  return [head, h("div", { class: "panel" },
    h("div", { class: "two" },
      field("bpm", "bpm", { type: "number", inputmode: "decimal" }),
      field("Speed up/down to (gradual)", "to", { type: "number", inputmode: "decimal", placeholder: "none" })),
    j > 0 ? partCountIn(s, j) : null,
    h("div", { class: "row" },
      h("button", { class: "danger", onclick: () => deletePart(j) }, "Delete part"),
      h("button", { onclick: () => { panel = -1; render(); } }, "Done")))];
}

// A part's count-in over the part before (beta): bars × beats with − and +, no keyboard.
// Bars set in a file that differ (like "3 4") show as they are, until − or + changes them.
function partCountIn(s, j) {
  const p = s.parts[j], own = bars(s).find((b) => b.part === j).beats;
  const c = countInParts(p.countIn, own, 0);
  const set = (n, beats) => {
    if (n) p.countIn = Array(n).fill(beats).join(" "); else delete p.countIn;
    s.parts[j] = tidy(p); barsKey = ""; render();
  };
  const step = (label, val, down, up) => h("span", { class: "step" },
    h("button", { "aria-label": `Fewer ${label}`, onclick: down }, "−"), h("span", {}, val), h("button", { "aria-label": `More ${label}`, onclick: up }, "+"));
  return h("label", {}, "Count-in over the part before ", h("span", { class: "beta" }, "beta"),
    h("div", { class: "cistep" },
      step("bars", c.n, () => set(Math.max(0, c.n - 1), c.beats), () => set(Math.min(8, c.n + 1), c.beats)), "bars ×",
      step("beats", c.beats, () => set(c.n || 1, Math.max(1, c.beats - 1)), () => set(c.n || 1, Math.min(32, c.beats + 1))), "beats",
      c.mixed ? h("span", { class: "small" }, `now ${p.countIn}`) : null));
}
// A count-in as bars × beats: {n, beats, mixed}. none: what "no count-in set" means.
function countInParts(v, beats, none) {
  if (v === undefined) v = none;
  if (typeof v === "number") return { n: v, beats, mixed: false };
  const list = parseBars(v);
  return { n: list.length, beats: list[0].beats, mixed: list.some((b) => b.beats !== list[0].beats || b.rest) };
}

// A steady song: bpm, beats and accent. The same tiles outside Edit and in Edit, where − and +
// show (hold to go on) and a tap on the number types it.
function steadyCard(s, edit) {
  const tile = (label, k, min, max, whole) => {
    const val = edit
      ? h("input", { inputmode: whole ? "numeric" : "decimal", value: s[k], autocomplete: "off", "aria-label": label,
        onchange: (e) => {
          const v = Number(e.target.value);
          if (!e.target.value.trim() || !(v >= min && v <= max) || (whole && !Number.isInteger(v))) { toast(`${label}: a ${whole ? "whole " : ""}number from ${min} to ${max}`); e.target.value = s[k]; return; }
          s[k] = v; render();
        } })
      : h("b", {}, s[k]);
    const bump = (by) => { s[k] = Math.min(max, Math.max(min, Math.round(s[k]) + by)); if (edit) val.value = s[k]; };
    // bpm: hold and slide to change it, tap to type it
    if (edit && k === "bpm") onSlide(val, { get: () => s.bpm, min, max, change: (v) => { s.bpm = v; val.value = v; }, done: () => render(), tap: typeIn(val) });
    const step = (by) => { const b = h("button", { "aria-label": `${by < 0 ? "Less" : "More"} ${label}` }, by < 0 ? "−" : "+"); onRepeat(b, () => bump(by)); return b; };
    return h("div", { class: "tile" }, h("div", { class: "v" }, step(-1), val, step(1)), h("small", {}, label));
  };
  return [
    h("div", { class: "steady" }, tile("bpm", "bpm", 20, 600), tile("beats per bar", "beats", 1, 32, true)),
    h("div", { class: "acc" }, h("span", {}, "Accent on beat 1"),
      edit ? h("input", { type: "checkbox", class: "sw", "aria-label": "Accent on beat 1", checked: s.accent !== false, onchange: (e) => { if (e.target.checked) delete s.accent; else s.accent = false; render(); } })
        : h("span", { class: "val" }, s.accent === false ? "Off" : "On")),
    edit ? h("p", { class: "small" }, "Off: every click sounds the same, count-in too. Beats per bar still sets the count-in length.") : null,
  ].filter(Boolean);
}
// Hold a number and slide: one step per SLIDE_PX, right for more, left for less.
// A tap with no slide runs tap() (a field: type the number). change(v) runs on each step,
// done(v) on the lift after a slide, so a slide is one change (one ↶ step).
const SLIDE_PX = 6;
function onSlide(el, { get, change, done, tap, min, max, ready = () => true }) {
  el.style.touchAction = "none";
  el.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0 || el.disabled || !ready()) return;
    e.preventDefault();   // no focus yet: a slide must not open the keyboard
    skipClick = true;
    const x0 = pt(e).x, v0 = get();
    let moved = false, last = v0;
    el.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const dx = pt(ev).x - x0;
      if (!moved && Math.abs(dx) < SLIDE_PX) return;
      if (!moved) { moved = true; el.classList.add("sliding"); }
      const v = Math.min(max, Math.max(min, Math.round(v0 + dx / SLIDE_PX)));
      if (v !== last) { last = v; change(v); }
    };
    const end = (ev) => {
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end);
      el.classList.remove("sliding");
      if (moved) done(last); else if (ev.type === "pointerup") tap();
    };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  });
  el.addEventListener("click", () => { if (!el.disabled && ready()) tap(); });   // a tap without pointer events (a click after one is skipped)
}
const typeIn = (input) => () => { input.focus(); input.select(); };

// − and +: one step on touch, then more while the finger stays. The screen is made again on lift.
function onRepeat(el, step) {
  let timer = null;
  const end = () => { if (timer === null) return; clearTimeout(timer); clearInterval(timer); timer = null; render(); };
  el.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    step();
    timer = setTimeout(() => { timer = setInterval(step, 70); }, 400);
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) el.addEventListener(type, end);
}

// Song tab: a tap on a bar (first = last) or a section name (its first and last bar).
// Tap: Start plays from there (orange). Tap the orange one again: a loop starts there (blue),
// and the next tap is its last bar (a section name loops at once). With a loop, a tap ends it.
function choose(first, last, section = false) {
  if (player.playing) return;
  const p = picked();
  if (p.loopTo !== null) { p.loopTo = null; p.from = first; }
  else if (p.waiting) { p.loopTo = Math.max(p.from, last); p.from = Math.min(p.from, first); p.waiting = false; }
  else if (p.from === first) { if (section) p.loopTo = last; else p.waiting = true; }
  else p.from = first;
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
  drag = { el, ...pt(e), mouse: e.pointerType === "mouse", on: false, target: null };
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
    const b = document.elementFromPoint(...phys(x, y))?.closest("[data-drag='bar']");
    if (!b) return;
    const r = box(b), after = x > r.left + r.width / 2;
    b.classList.add(after ? "dropafter" : "dropbefore");
    d.target = { bar: Number(b.dataset.bar), after };
  } else {
    // between the parts: before the first part whose middle is below the finger
    const heads = [...$("bars").querySelectorAll("h3.parthead")];
    const tops = heads.map((x) => box(x).top).concat(box($("addPart")).top);
    let at = 0;
    while (at < heads.length && y > (tops[at] + tops[at + 1]) / 2) at++;
    (heads[at] || $("addPart")).classList.add("dropabove");
    d.target = { part: at };
  }
}
// near the top or the bottom of the list, it scrolls by itself
function edgeScroll() {
  const sc = $("scroller"), r = box(sc);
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
    const p = pt(e);
    if (Math.hypot(p.x - d.x, p.y - d.y) < 8) return;
    if (!d.mouse) return void endDrag();   // a finger that moves at once scrolls
    startDrag();
  }
  const p = pt(e);
  dragTo(p.x, p.y);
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
  const r = box(el), b = box(sc);
  if (!top && r.top >= b.top && r.bottom <= b.bottom) return;   // already in view
  const by = top ? r.top - b.top : r.top - b.top - (b.height - r.height) / 2;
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

// Follower: show the leader's song; the leader starts and stops it.
function renderFollower() {
  const s = leaderSong;
  document.body.classList.toggle("practice", settings.mode === "practice");
  document.body.classList.toggle("playing", player.playing);
  document.body.classList.remove("songview", "editing", "listedit", "anyedit");
  $("now").hidden = false; $("prow").hidden = false;
  // the play row shows the leader's song; only the leader starts and stops it
  $("pIc").textContent = player.playing ? "■" : "";
  $("pName").textContent = s ? s.name : "Waiting for the leader";
  $("pInfo").replaceChildren();
  $("pPlay").classList.toggle("stop", player.playing);
  $("pPlay").classList.toggle("follow", !player.playing);
  if (!player.playing) $("pPlay").classList.remove("run", "flash", "countin");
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

// Practice, while a song plays: the play button flashes on each click (orange, blue in a
// count-in), and ‹ (no use while playing) shows the beat: 1 2 3 4, or a dot for a song with no accent.
let flashClick = null, flashAt = 0;
function beatFlash(c, plain) {
  flashClick = c; flashAt = performance.now();
  const accent = c.accent && !c.countIn, pp = $("pPlay").classList;
  pp.add("run", "flash"); pp.toggle("countin", !!c.countIn);
  if (following()) return;
  $("pPrev").className = "pn leader-only beat" + (accent ? " accent" : "") + (c.countIn ? " countin" : "");
  $("pPrev").textContent = plain ? "•" : c.beat + 1;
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
      if (c !== flashClick) beatFlash(c, plain);
    }
    if (flashClick && performance.now() - flashAt > 110) $("pPlay").classList.remove("flash");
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
  // Start leaves Edit
  document.activeElement.blur();
  if (view === "edit") { view = "play"; sel = 0; panel = -1; renaming = -1; }
  listEdit = null;
  // the song at the picked speed (practice only); followers get it the same, so the band plays slow together
  const s = atSpeed(song());
  // on stage a song always plays whole; in practice from the bar or the loop picked in the song view
  const p = onStage() ? { from: 1, loopTo: null } : picked();
  p.waiting = false;
  const opts = { from: p.from, loopTo: p.loopTo };
  const at100 = speedNow() === 100 ? "" : ` at ${speedNow()}% speed`;
  const ended = () => {
    // the song ended: on stage, get the next song ready
    lastStart = null;
    if (onStage() && current < songs().length - 1) current++;
    if (!view) resetSpeed();
    saveAll(); keepAwake(!!band.role); render();
  };
  if (band.role === "leader") {
    // start a little later, so the followers get the message in time
    // (also with no follower yet: one that links during the song joins in)
    const at = band.now() + 400;
    lastStart = { k: "start", song: s, ...opts, at };
    log(`start "${s.name}"${at100} from bar ${opts.from}${opts.loopTo ? `, loop to ${opts.loopTo}` : ""} at ${at.toFixed(0)}, ${band.openPeers().length} linked`);
    band.send(lastStart);
    player.start(clicks(s, { ...opts, jumpCountIns: settings.jumpCountIns }), ended, () => at);
  } else {
    log(`start "${s.name}"${at100} from bar ${opts.from}${opts.loopTo ? `, loop to ${opts.loopTo}` : ""}`);
    player.start(clicks(s, { ...opts, jumpCountIns: settings.jumpCountIns }), ended);
  }
  keepAwake(true);
  render();
}
function stop() {
  player.stop();
  log("stop");
  if (band.role === "leader") { lastStart = null; band.send({ k: "stop" }); }
  if (!view) resetSpeed();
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
onDown($("pPlay"), () => { if (!following()) player.playing ? stop() : play(); }, () => player.playing || player.running);
// The line under the top bar opens the Band screen: the link details, and the QR codes with no internet.
$("bandBar").onclick = () => { if (!soundOff()) openBand(); };

// The phone can turn the sound off by itself (another app, a call, the camera), and a
// follower gets its Start from the leader, not from a tap. So any tap turns it back on.
// The first tap after the screen was hidden makes new audio, even when the sound looks on (see Player.wake).
const soundOff = () => !!band.role && !!player.ctx && !player.running;
for (const type of ["touchend", "click"]) {
  document.addEventListener(type, () => {
    if (!player.ctx || (player.running && !player.away)) return;
    log("tap: turn sound on");
    player.init().catch(() => {});
    if (band.role) keepAwake(true);
  }, true);
}
player.onState = () => {
  const session = navigator.audioSession ? `, audio session ${navigator.audioSession.state}` : "";
  log(`sound ${player.ctx.state}${player.stuck ? " (stuck)" : ""}, ${player.ctx.sampleRate} Hz${session}`);
  render();
};
player.log = log;
// Prev and Next on Stage, also while a song plays: a steady song starts right away,
// a song with a tempo map stops the click and waits for Start.
function switchSong(by) {
  const to = songs()[current + by];
  if (!to) return;
  const startNow = player.playing && isSteady(to);
  if (player.playing && !startNow) stop();
  current += by; saveAll();
  if (startNow) play(); else render();
}
// While a song plays with the sound off, they wait for the lift, like Start.
const canSwitch = () => !player.playing || player.running;
onDown($("prev"), () => switchSong(-1), canSwitch);
onDown($("next"), () => switchSong(1), canSwitch);
// ‹ › in Practice: the next song, on either tab and in Edit. While a song plays, ‹ shows the beat.
const stepSong = (by) => {
  if (player.playing || !songs()[current + by]) return;
  document.activeElement.blur();
  current += by; sel = 0; panel = -1; renaming = -1; speed = 100; saveAll(); render();
};
onDown($("pPrev"), () => stepSong(-1));
onDown($("pNext"), () => stepSong(1));
for (const b of $("screenSeg").children) b.onclick = () => { settings.screen = b.dataset.screen; saveAll(); layout(); render(); };
$("vol").oninput = (e) => { settings.volume = Number(e.target.value); player.setVolume(settings.volume / 100); saveAll(); };
player.setVolume(settings.volume / 100);
// Band mode is for practice only: on stage the click comes from the PA. Stage turns it off.
const setMode = (mode) => { settings.mode = mode; saveAll(); if (mode === "stage" && band.role) leaveBand(); render(); };
$("toStage").onclick = () => { $("settings").close(); setMode("stage"); };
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
for (const id of ["listsSheet", "listMenu", "copySheet", "speedSheet"]) {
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

// ⋯ → Move, copy, delete songs: opens that list in its Edit (tick, copy, delete, drag ☰). ✓ Done ends it.
$("editSongs").onclick = () => {
  if (player.playing) return;
  if (menuAt !== listAt) { listAt = menuAt; current = 0; }
  $("listMenu").close(); $("listsSheet").close();
  listEdit = new Set(); $("scroller").scrollTop = 0;
  saveAll(); render();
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
  songDrag = { li, from: [...$("list").children].indexOf(li), y0: pt(e).y, y: pt(e).y, top0: $("scroller").scrollTop, to: null };
  li.classList.add("lift");
  songDrag.scroll = setInterval(() => {
    const sc = $("scroller"), r = box(sc);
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
  while (at < rows.length && (rows[at] === d.li || (() => { const r = box(rows[at]); return y > r.top + r.height / 2; })())) at++;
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
document.addEventListener("pointermove", (e) => { if (songDrag && e.isPrimary) songDragTo(pt(e).y); });
document.addEventListener("pointerup", () => endSongDrag(true));
document.addEventListener("pointercancel", () => endSongDrag(false));

// ---- settings
async function openSettings() {
  $("vol").value = settings.volume;
  $("bandCode").value = settings.bandCode;
  $("bandOn").checked = !!band.role;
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
  band.send({ k: "song", song: atSpeed(song()) || null }, peer);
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
// which version ran: an old one can stay on the phone after a release
screenVersion.then((v) => log(`version: ${v}`));
document.addEventListener("visibilitychange", () => log(`screen ${document.visibilityState}`));
// every 5 s in a band: the clock and audio numbers
setInterval(() => { if (band.role) log(details().replace("\n", " | ") + (player.playing ? " | playing" : "")); }, 5000);

function renderBand() {
  const bar = $("bandBar");
  bar.hidden = !band.role;
  document.body.classList.toggle("following", following());
  $("bandOn").checked = !!band.role;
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

// Settings → Band: on turns band mode on (and the sound, since it is a tap), off turns it off.
// The band code and this phone's role are set once, below the switch.
async function toggleBand() {
  if (band.role) return leaveBand();
  if (!settings.bandCode || !settings.bandRole) {
    $("bandOn").checked = false;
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
// Joining turns the sound on; a tap on the switch is a full tap, so the phone allows it.
$("bandOn").onchange = toggleBand;
$("bandClose").onclick = () => { stopScan(); $("band").close(); };
$("bandCode").onchange = (e) => { settings.bandCode = e.target.value.trim(); saveAll(); };
for (const b of $("bandRole").children) {
  b.onclick = () => {
    if (band.role && band.role !== b.dataset.role) leaveBand();   // a new role takes effect when Band is turned on again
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

// Count-in: bars × beats, with − and +, no keyboard. None set in the file means 1 bar as long as
// the first bar. 0–2 bars as long as the first bar stay a number in the file (they follow that bar);
// other counts or beats (tempo map only) are written as bars, like "4 4 4". Bars set in a file
// that differ (like "3 4") show as they are, until − or + changes them.
const firstBeats = (s) => (isSteady(s) ? s.beats : bars(s)[0].beats);
function countInText(s) {
  const c = countInParts(s.countIn, firstBeats(s), 1);
  return c.mixed ? `Bars ${s.countIn}` : c.n === 0 ? "None" : `${c.n} × ${c.beats} beats`;
}
function renderCountIn() {
  const s = song(), c = countInParts(s.countIn, firstBeats(s), 1);
  $("ciBarsVal").textContent = c.n;
  $("ciBeatsVal").textContent = c.beats;
  $("ciBeatsRow").hidden = isSteady(s);   // a steady song counts in its own beats
  $("ciBarsDown").disabled = c.n === 0;
  $("ciBarsUp").disabled = c.n >= (isSteady(s) ? 2 : 8);
  $("ciBeatsDown").disabled = c.beats <= 1;
  $("ciBeatsUp").disabled = c.beats >= 32;
  $("ciSays").textContent = c.mixed ? `Now: bars ${s.countIn}, set in a file. − or + makes them all the same.`
    : c.n === 0 ? "No count-in." : `Plays ${Array(c.n).fill(c.beats).join(" + ")} clicks.`;
  $("jumpRow").hidden = isSteady(s);
  $("jumpCountIns").checked = settings.jumpCountIns;
}
function setCountIn(n, beats) {
  const s = song();
  if (n === 1 && beats === firstBeats(s)) delete s.countIn;
  else if (n <= 2 && beats === firstBeats(s)) s.countIn = n;
  else s.countIn = Array(n).fill(beats).join(" ");
  renderCountIn(); render();
}
const ciNow = () => countInParts(song().countIn, firstBeats(song()), 1);
$("ciBarsDown").onclick = () => { const c = ciNow(); setCountIn(Math.max(0, c.n - 1), c.beats); };
$("ciBarsUp").onclick = () => { const c = ciNow(); setCountIn(c.n + 1, c.beats); };
$("ciBeatsDown").onclick = () => { const c = ciNow(); setCountIn(c.n || 1, Math.max(1, c.beats - 1)); };
$("ciBeatsUp").onclick = () => { const c = ciNow(); setCountIn(c.n || 1, Math.min(32, c.beats + 1)); };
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

// List tab → + Add song: a steady song after the current one, opened in the Song tab's Edit with its Song sheet
$("add").onclick = () => {
  if (player.playing) return;
  document.activeElement.blur();
  if (!lists.length) { lists.push({ title: "Set list", songs: [] }); listAt = 0; }
  songs().splice(current + 1, 0, { name: "New song", bpm: 120, beats: 4 });
  if (songs().length > 1) current++;
  listEdit = null;
  saveAll();
  openSong(); view = "edit"; render();
  openSheet("songSheet");
};

layout();
render();
requestAnimationFrame(frame);
