import { bars, checkSetlist, clicks, formatSetlist, isSteady, lineLengths, noAccent, parseBars, TAG_COLORS, tagOf } from "./song.js";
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
let setlist = store.get("setlist", null);
let settings = { mode: "stage", countIn: 1, jumpCountIns: false, volume: 80, bandCode: "", bandRole: "", ...store.get("settings", {}) };
let current = store.get("current", 0);
const songs = () => (setlist ? setlist.songs : []);
const following = () => band.role === "follower";
const song = () => (following() ? leaderSong : songs()[current]);
const saveAll = () => { store.set("setlist", setlist); store.set("settings", settings); store.set("current", current); };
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

// Practice: the map page of a song with a tempo map. There you pick the bar Start plays
// from, or a range of bars to loop. The pick goes back to the start when the song changes.
let mapOpen = false;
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

// ---- screen
function render() {
  renderBand();
  if (following()) return renderFollower();
  const has = songs().length > 0;
  if (current >= songs().length) current = Math.max(0, songs().length - 1);
  document.body.classList.toggle("practice", settings.mode === "practice");
  document.body.classList.toggle("playing", player.playing);
  for (const b of document.querySelectorAll(".modes button")) b.classList.toggle("on", b.dataset.mode === settings.mode);
  if (mapOpen && (!has || onStage() || isSteady(song()))) mapOpen = false;
  if (!mapOpen) editingMap = false;
  document.body.classList.toggle("mapview", mapOpen);
  $("now").hidden = !has; $("list").hidden = !has; $("empty").hidden = has;
  $("vol").value = settings.volume;
  $("play").textContent = player.playing ? "Stop" : "Start";
  $("play").classList.toggle("stop", player.playing);
  $("prev").disabled = player.playing || current === 0;
  $("next").disabled = player.playing || current >= songs().length - 1;
  $("edit").disabled = player.playing;
  $("add").disabled = player.playing;
  $("open").disabled = player.playing;
  if (!has) return;

  const s = song();
  shareSong(s);
  $("pos").textContent = `${current + 1} / ${songs().length}`;
  $("title").textContent = s.name;
  const p = picked(), text = pickText(s);
  $("info").className = text && p.loopTo !== null ? "loop" : text && !player.playing ? "pick" : "";
  if (!player.playing) { $("info").textContent = text || summary(s); drawDots(null); }
  $("mapBtn").disabled = isSteady(s);
  const upNext = (label, i) => (i < songs().length ? `${label}: ${i + 1}. ${songs()[i].name}` : "");
  $("next1").textContent = upNext("Next", current + 1) || "Last song";
  $("next2").textContent = upNext("Then", current + 2);

  $("list").replaceChildren(...songs().map((x, i) => {
    const li = document.createElement("li");
    li.className = i === current ? "on" : "";
    li.innerHTML = `<span class="n">${i + 1}</span><span class="name"></span><span class="meta"></span>`;
    li.querySelector(".name").textContent = x.name;
    li.querySelector(".meta").textContent = isSteady(x) ? `${x.bpm} · ${x.beats}` : "map";
    li.onclick = () => { if (!player.playing) { current = i; saveAll(); render(); } };
    return li;
  }));

  if (mapOpen) renderMap(s);
  autoScroll();
}

// The map page: the bars of the song, by section. Tap a bar or a section name to pick.
let barButtons = [];
function renderMap(s) {
  const p = picked(), loop = p.loopTo !== null;
  $("loop").checked = loop;
  // a section starts at each named part; a part without a name belongs to the one before it
  const groups = [];
  for (const b of bars(s)) {
    const part = s.parts[b.part];
    if (!groups.length || (b.part !== groups.at(-1).part && part.name)) {
      groups.push({ part: b.part, name: part.name || "Start", bpm: part.to === undefined ? `${part.bpm} bpm` : `${part.bpm}→${part.to}`, bars: [] });
    }
    groups.at(-1).bars.push(b);
  }
  const choose = (from, to) => {
    if (player.playing) return;
    if (!loop) p.from = from;
    else if (to !== from) { p.from = from; p.loopTo = to; p.waiting = false; }        // a section
    else if (p.waiting) { p.loopTo = Math.max(p.from, from); p.from = Math.min(p.from, from); p.waiting = false; }
    else { p.from = p.loopTo = from; p.waiting = true; }
    render();
  };
  $("loopHint").textContent = !loop ? "" : p.waiting ? "tap the last bar" : p.loopTo === p.from ? "tap the first bar, then the last" : "";
  barButtons = []; sectionOf = []; sectionHeads = [];
  const out = [];
  groups.forEach((g, gi) => {
    const first = g.bars[0].bar, last = g.bars.at(-1).bar;
    const h = document.createElement("h3");
    h.innerHTML = `<span></span><small>${g.bpm}</small>`;
    h.firstChild.textContent = g.name;
    h.classList.toggle("on", !loop && p.from >= first && p.from <= last);
    h.onclick = () => { if (!editingMap) choose(first, last); };
    sectionHeads[gi] = h;
    out.push(h);
    // one row per line; a long line gets narrower bars (up to 8 in a row)
    const head = s.parts[g.part], tags = head.tags || {};
    let k = 0;
    for (const len of lineLengths(head.lines, g.bars.length)) {
      const grid = document.createElement("div");
      grid.className = "grid";
      grid.style.gridTemplateColumns = `repeat(${Math.min(Math.max(4, len), 8)}, 1fr)`;
      for (const b of g.bars.slice(k, k + len)) {
        const n = b.bar - first + 1, tag = tagOf(tags[n]);
        const btn = document.createElement("button");
        btn.dataset.bar = b.bar;
        btn.innerHTML = `<b></b><small></small>`;
        btn.firstChild.textContent = b.beats;
        btn.lastChild.textContent = tag.text || b.bar;
        if (tag.text) btn.lastChild.className = `tag ${tag.color}`;
        btn.className = loop ? (b.bar >= p.from && b.bar <= p.loopTo ? "in" : "") : b.bar === p.from ? "start" : "";
        btn.onclick = () => (editingMap ? editBar(s, g, n) : choose(b.bar, b.bar));
        barButtons[b.bar] = btn;
        sectionOf[b.bar] = gi;
        grid.append(btn);
      }
      k += len;
      out.push(grid);
    }
  });
  $("bars").replaceChildren(...out);
  $("mapEdit").textContent = editingMap ? "✎ Done" : "✎ Lines & tags";
  $("mapEdit").classList.toggle("on", editingMap);
  nowBar = 0;
}

// Lines & tags mode: tap a bar to start a new line there, or give it a tag.
// Both are kept on the section's first part, with bar numbers counted inside the section.
let editingMap = false, barEd = null;
$("mapEdit").onclick = () => { editingMap = !editingMap; render(); };
function editBar(s, g, n) {
  const head = s.parts[g.part];
  barEd = { head, n, count: g.bars.length };
  $("beTitle").textContent = `Bar ${g.bars[n - 1].bar}`;
  $("beWhere").textContent = `${g.name}, bar ${n} of ${g.bars.length}`;
  $("beLine").checked = lineStarts(head, g.bars.length).includes(n);
  $("beLine").disabled = n === 1;   // the first bar of a section always starts a line
  const tag = tagOf((head.tags || {})[n]);
  $("beTag").value = tag.text || "";
  pickColor(tag.color);
  $("barEd").showModal();
  document.activeElement.blur();
}
function pickColor(color) {
  barEd.color = color;
  for (const b of $("beColors").children) b.setAttribute("aria-pressed", b.dataset.color === color);
}
$("beColors").append(...TAG_COLORS.map((color) => {
  const b = document.createElement("button");
  b.className = color; b.dataset.color = color;
  b.setAttribute("aria-label", color);
  b.onclick = () => pickColor(color);
  return b;
}));
function lineStarts(head, count) {
  const starts = [];
  let at = 1;
  for (const len of lineLengths(head.lines, count)) { starts.push(at); at += len; }
  return starts;
}
$("beCancel").onclick = () => $("barEd").close();
$("beDone").onclick = () => {
  const { head, n, count, color } = barEd;
  let starts = lineStarts(head, count).filter((x) => x !== n);
  if ($("beLine").checked) starts.push(n);
  starts.sort((a, b) => a - b);
  const lines = starts.map((x, i) => (starts[i + 1] ?? count + 1) - x).join(" ");
  if (lines === lineLengths("", count).join(" ")) delete head.lines;   // the same as 4 to a line
  else head.lines = lines;
  const tag = $("beTag").value.trim();
  head.tags = { ...head.tags, [n]: color === "white" ? tag : { text: tag, color } };
  if (!tag) delete head.tags[n];
  if (!Object.keys(head.tags).length) delete head.tags;
  saveAll(); $("barEd").close(); render();
};

// Auto scroll: the list shows the current song when the song changes, the map shows the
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
  const key = `${settings.mode}|${mapOpen}|${current}|${songs().length}`;
  if (key === scrollKey) return;
  scrollKey = key;
  if (mapOpen) {
    shownSection = sectionOf[picked().from];
    scrollToShow(sectionHeads[shownSection], true);
  } else {
    scrollToShow($("list").querySelector("li.on"), false);
  }
}
$("mapBtn").onclick = () => { mapOpen = true; render(); };
onDown($("mapBack"), () => { mapOpen = false; render(); });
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
  document.body.classList.remove("mapview");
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

let nowBar = 0;   // the bar framed on the map page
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
    if (c && mapOpen && !c.countIn && sectionOf[c.bar] !== shownSection) {
      shownSection = sectionOf[c.bar];
      scrollToShow(sectionHeads[shownSection], true, true);
    }
    const bar = c && mapOpen ? c.bar : 0;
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
  // on stage a song always plays whole; in practice from the bar or the loop picked on the map page
  const p = onStage() ? { from: 1, loopTo: null } : picked();
  p.waiting = false;
  const opts = { from: p.from, loopTo: p.loopTo, countInBars: Number(settings.countIn) };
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

// ---- set list file
function useSetlist(data, from) {
  checkSetlist(data);
  if (setlist && songs().length && !confirm(`Replace your set list (${songs().length} songs) with ${from} (${data.songs.length} songs)?`)) return;
  setlist = data; current = 0; saveAll(); render();
  toast(`Loaded ${data.songs.length} songs`);
}
const pickFile = () => $("file").click();
$("file").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  try { useSetlist(JSON.parse(await f.text()), `"${f.name}"`); } catch (err) { toast("This file can't be used.\n" + err.message, 8000); }
};
async function loadExample() {
  try { useSetlist(await (await fetch("example-setlist.json")).json(), "the example"); } catch (err) { toast(err.message); }
}
async function saveFile() {
  if (!setlist) return toast("No set list to save");
  const file = new File([formatSetlist(setlist)], "setlist.json", { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch {}
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$("open").onclick = pickFile;
$("save").onclick = saveFile;
$("emptyLoad").onclick = pickFile;
$("emptyExample").onclick = loadExample;

// ---- settings
async function openSettings() {
  $("countIn").value = String(settings.countIn);
  $("jumpCountIns").checked = settings.jumpCountIns;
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
$("countIn").onchange = (e) => { settings.countIn = Number(e.target.value); saveAll(); };
$("jumpCountIns").onchange = (e) => { settings.jumpCountIns = e.target.checked; saveAll(); };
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
  player.start(clicks(m.song, { from: m.from, loopTo: m.loopTo, countInBars: m.countInBars, jumpCountIns: settings.jumpCountIns }), () => render(), () => m.at - band.offset);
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

// ---- edit a song (practice mode). The editor changes a copy (draft); Save puts it in the set list.
let draft = null;
function openEditor() {
  draft = structuredClone(song());
  $("edName").value = draft.name;
  $("edError").textContent = "";
  renderEditor();
  $("editor").showModal();
  document.activeElement.blur();
}
function renderEditor() {
  const steady = isSteady(draft);
  for (const b of $("edType").children) b.classList.toggle("on", (b.dataset.type === "steady") === steady);
  $("edSteady").hidden = !steady; $("edMap").hidden = steady;
  if (steady) { $("edBpm").value = draft.bpm; $("edBeats").value = draft.beats; $("edNoAccent").checked = draft.accent === false; return; }
  $("edCountIn").value = draft.countIn ?? "";
  $("edParts").replaceChildren(...draft.parts.map(partCard));
  showBarNumbers();
}
// One part of a tempo map: name, bpm, the bpm it ends at (a ramp), and its bars.
function partCard(p, j) {
  const div = document.createElement("div");
  div.className = "part";
  div.innerHTML = `<div class="top"><input data-k="name" placeholder="Name (optional)" autocomplete="off">`
    + `<button data-by="-1" aria-label="Move part up">↑</button><button data-by="1" aria-label="Move part down">↓</button><button class="danger" aria-label="Delete part">✕</button></div>`
    + `<div class="two"><label>bpm <input data-k="bpm" type="number" inputmode="decimal"></label>`
    + `<label>Ends at bpm <input data-k="to" type="number" inputmode="decimal" placeholder="same"></label></div>`
    + `<label>Bars <input data-k="bars" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="4x8"></label>`
    + (j > 0 ? `<label>Count-in over the part before <input data-k="countIn" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="none"></label>` : "")
    + `<div class="what"></div>`;
  for (const input of div.querySelectorAll("input")) {
    const k = input.dataset.k;
    input.value = p[k] ?? "";
    input.oninput = () => {
      const v = input.value.trim();
      if (!v) delete p[k];
      else p[k] = k === "bpm" || k === "to" ? Number(v) : v;
      showBarNumbers();
    };
  }
  const parts = draft.parts;
  for (const b of div.querySelectorAll("[data-by]")) {
    const to = j + Number(b.dataset.by);
    b.disabled = to < 0 || to >= parts.length;
    b.onclick = () => { [parts[j], parts[to]] = [parts[to], parts[j]]; renderEditor(); };
  }
  const del = div.querySelector(".danger");
  del.disabled = parts.length === 1;
  del.onclick = () => { parts.splice(j, 1); renderEditor(); };
  return div;
}
// Under each part's bars: how many, and their bar numbers in the song. Or what is wrong.
function showBarNumbers() {
  let n = 0;
  [...$("edParts").children].forEach((div, j) => {
    const what = div.querySelector(".what");
    try {
      if (!draft.parts[j].bars) throw new Error("Type the bars, like 4x8");
      const count = parseBars(draft.parts[j].bars).length;
      // after a wrong part the bar numbers are unknown: only the count
      what.textContent = `${count} bar${count > 1 ? "s" : ""}` + (Number.isNaN(n) ? "" : count === 1 ? ` · bar ${n + 1}` : ` · bars ${n + 1}–${n + count}`);
      what.classList.remove("bad");
      n += count;
    } catch (e) { what.textContent = e.message; what.classList.add("bad"); n = NaN; }
  });
}
$("edName").oninput = (e) => { draft.name = e.target.value; };
$("edBpm").oninput = (e) => { draft.bpm = Number(e.target.value); };
$("edBeats").oninput = (e) => { draft.beats = Number(e.target.value); };
$("edNoAccent").onchange = (e) => { if (e.target.checked) draft.accent = false; else delete draft.accent; };
$("edCountIn").oninput = (e) => { const v = e.target.value.trim(); if (v) draft.countIn = v; else delete draft.countIn; };
// Steady ⇄ Tempo map. A steady song becomes one part of 8 bars; a map becomes its first bpm and bar.
for (const b of $("edType").children) {
  b.onclick = () => {
    const toSteady = b.dataset.type === "steady";
    if (toSteady === isSteady(draft)) return;
    if (toSteady) {
      const first = draft.parts[0];
      let beats = 4;
      try { beats = parseBars(first.bars)[0].beats; } catch {}
      draft = { name: draft.name, bpm: first.bpm || 120, beats };
    } else {
      draft = { name: draft.name, parts: [{ name: "Part 1", bpm: draft.bpm || 120, bars: `${draft.beats || 4}x8` }] };
    }
    renderEditor();
  };
}
$("edAddPart").onclick = () => {
  const last = draft.parts.at(-1);
  draft.parts.push({ bpm: last.to ?? last.bpm ?? 120, bars: "4x4" });
  renderEditor();
  $("edParts").lastChild.scrollIntoView({ block: "center" });
};
function move(by) {
  const to = current + by;
  if (to < 0 || to >= songs().length) return;
  const list = songs();
  [list[current], list[to]] = [list[to], list[current]];
  current = to; saveAll(); render();
}
$("edit").onclick = openEditor;
$("edUp").onclick = () => move(-1);
$("edDown").onclick = () => move(1);
$("edCancel").onclick = () => $("editor").close();
$("edDelete").onclick = () => {
  if (!confirm(`Delete "${song().name}"?`)) return;
  songs().splice(current, 1);
  current = Math.min(current, songs().length - 1);
  saveAll(); $("editor").close(); render();
};
$("edSave").onclick = () => {
  // the keys in the usual order, so the saved file stays easy to read
  const d = draft, name = d.name.trim();
  // the first part has no count-in of its own (the song's count-in covers it)
  const part = (p, j) => ({ ...(p.name ? { name: p.name } : {}), bpm: p.bpm, ...(p.to !== undefined ? { to: p.to } : {}), bars: p.bars,
    ...(j > 0 && p.countIn !== undefined ? { countIn: p.countIn } : {}),
    ...(p.lines !== undefined ? { lines: p.lines } : {}), ...(p.tags !== undefined ? { tags: p.tags } : {}) });
  const s = isSteady(d) ? { name, bpm: d.bpm, beats: d.beats, ...(d.accent === false ? { accent: false } : {}) }
    : { name, ...(d.countIn !== undefined ? { countIn: d.countIn } : {}), parts: d.parts.map(part) };
  try { checkSetlist({ songs: [s] }); } catch (e) { $("edError").textContent = e.message.replace(/^Song 1 \([^)]*\)(: |, )/, ""); return; }
  songs()[current] = s; saveAll(); $("editor").close(); render();
};
$("add").onclick = () => {
  if (!setlist) setlist = { songs: [] };
  songs().splice(current + 1, 0, { name: "New song", bpm: 120, beats: 4 });
  if (songs().length > 1) current++;
  saveAll(); render(); openEditor();
};

render();
requestAnimationFrame(frame);
