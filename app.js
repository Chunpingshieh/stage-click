import { checkSetlist, clicks, formatSetlist, isSteady, sections } from "./song.js";
import { Player } from "./player.js";

const $ = (id) => document.getElementById(id);
const player = new Player();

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
let settings = { mode: "stage", countIn: 1, volume: 80, link: "", ...store.get("settings", {}) };
let current = store.get("current", 0);
const songs = () => (setlist ? setlist.songs : []);
const song = () => songs()[current];
const saveAll = () => { store.set("setlist", setlist); store.set("settings", settings); store.set("current", current); };
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
// For Settings: the version this screen was loaded from. Asked once at start,
// because a newer version can be saved later without the screen running it.
const screenVersion = !navigator.serviceWorker?.controller ? Promise.resolve("from the internet")
  : fetch("sw-version").then((r) => (r.ok ? r.text() : "older than v6")).catch(() => "unknown");

function toast(text, ms = 3500) {
  const t = $("toast");
  t.textContent = text; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), ms);
}

const onStage = () => settings.mode === "stage";
const summary = (s) => (isSteady(s) ? `${s.bpm} bpm · ${s.beats} beats` : `Tempo map · starts at ${s.parts[0].bpm} bpm`);

// ---- screen
function render() {
  const has = songs().length > 0;
  if (current >= songs().length) current = Math.max(0, songs().length - 1);
  document.body.classList.toggle("practice", settings.mode === "practice");
  document.body.classList.toggle("playing", player.playing);
  for (const b of document.querySelectorAll(".modes button")) b.classList.toggle("on", b.dataset.mode === settings.mode);
  $("now").hidden = !has; $("list").hidden = !has; $("empty").hidden = has;
  $("sections").hidden = !has;
  $("vol").value = settings.volume;
  $("play").textContent = player.playing ? "Stop" : "Start";
  $("play").classList.toggle("stop", player.playing);
  $("prev").disabled = player.playing || current === 0;
  $("next").disabled = player.playing || current >= songs().length - 1;
  $("edit").disabled = player.playing;
  $("add").disabled = player.playing;
  $("update").disabled = player.playing;
  if (!has) return;

  const s = song();
  $("pos").textContent = `${current + 1} / ${songs().length}`;
  $("title").textContent = s.name;
  if (!player.playing) { $("info").textContent = summary(s); drawDots(null); }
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

  $("sections").replaceChildren(...sections(s).map((sec) => {
    const b = document.createElement("button");
    b.innerHTML = `<span></span><small>${sec.bpm} bpm</small>`;
    b.firstChild.textContent = sec.name;
    b.onclick = () => play(sec.index);
    return b;
  }));
}

let dotsKey = "";
function drawDots(click) {
  const d = $("dots");
  const key = click ? `${click.beats}|${click.countIn}` : "";
  if (key !== dotsKey) {
    dotsKey = key;
    d.replaceChildren(...Array.from({ length: click ? click.beats : 0 }, (_, i) => {
      const dot = document.createElement("i");
      if (i === 0) dot.className = "accent";
      return dot;
    }));
    d.classList.toggle("countin", !!(click && click.countIn));
  }
  if (click) [...d.children].forEach((dot, i) => dot.classList.toggle("on", i === click.beat));
}

// name of the section a part belongs to (the last named part at or before it)
function sectionName(s, part) {
  if (isSteady(s)) return "";
  for (let j = part; j >= 0; j--) if (s.parts[j].name) return s.parts[j].name;
  return "";
}

function frame() {
  if (player.playing) {
    const c = player.current();
    if (c) {
      const s = song();
      const where = c.countIn ? "Count-in" : [sectionName(s, c.part), `bar ${c.bar}`].filter(Boolean).join(" · ");
      $("info").textContent = `${where} · ${Math.round(c.bpm)} bpm`;
      drawDots(c);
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
  if (document.visibilityState === "visible" && player.playing) keepAwake(true);
});

async function play(from = 0) {
  try { await player.init(); } catch (e) { toast("Could not start audio: " + e.message); return; }
  const s = song();
  player.start(clicks(s, { from, countInBars: Number(settings.countIn) }), () => {
    // the song ended: on stage, get the next song ready
    if (onStage() && current < songs().length - 1) current++;
    saveAll(); keepAwake(false); render();
  });
  keepAwake(true);
  render();
}
function stop() { player.stop(); keepAwake(false); render(); }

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

$("play").onclick = () => (player.playing ? stop() : play(0));
$("prev").onclick = () => { current--; saveAll(); render(); };
$("next").onclick = () => { current++; saveAll(); render(); };
$("vol").oninput = (e) => { settings.volume = Number(e.target.value); player.setVolume(settings.volume / 100); saveAll(); };
player.setVolume(settings.volume / 100);
const setMode = (mode) => { settings.mode = mode; saveAll(); render(); };
for (const b of document.querySelectorAll(".modes button")) b.onclick = () => setMode(b.dataset.mode);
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
// One tap: download the set list from the saved link. Keeps the selected song if it is still there.
async function updateFromLink() {
  if (!settings.link) { toast("Add the set list link in Settings (⚙) first"); return; }
  try {
    const sep = settings.link.includes("?") ? "&" : "?";
    const res = await fetch(`${settings.link}${sep}t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`The link answered ${res.status}`);
    const data = checkSetlist(JSON.parse(await res.text()));
    const name = song() && song().name;
    setlist = data;
    current = Math.max(0, songs().findIndex((s) => s.name === name));
    saveAll(); render();
    toast(`Updated: ${data.songs.length} songs`);
  } catch (err) {
    toast("Could not update. Your set list is unchanged.\n" + err.message, 8000);
  }
}
$("update").onclick = updateFromLink;
$("emptyLink").onclick = () => { openSettings(); $("link").focus(); };
$("emptyLoad").onclick = pickFile;
$("emptyExample").onclick = loadExample;

// ---- settings
async function openSettings() {
  $("countIn").value = String(settings.countIn);
  $("link").value = settings.link;
  $("settings").showModal();
  document.activeElement.blur();   // open with nothing selected
  const keys = "caches" in window ? await caches.keys() : [];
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
$("settingsBtn").onclick = openSettings;
$("updateApp").onclick = updateApp;
$("link").onchange = (e) => {
  settings.link = e.target.value.trim(); saveAll();
  if (settings.link && !setlist) updateFromLink();
};
$("countIn").onchange = (e) => { settings.countIn = Number(e.target.value); saveAll(); };
$("load").onclick = () => { $("settings").close(); pickFile(); };
$("save").onclick = saveFile;
$("example").onclick = () => { $("settings").close(); loadExample(); };
$("settingsClose").onclick = () => $("settings").close();

// ---- edit a song (practice mode)
function openEditor() {
  const s = song();
  $("edTitle").textContent = "Edit song";
  $("edName").value = s.name;
  $("edSteady").hidden = !isSteady(s);
  $("edMapNote").hidden = isSteady(s);
  if (isSteady(s)) { $("edBpm").value = s.bpm; $("edBeats").value = s.beats; }
  $("edError").textContent = "";
  $("editor").showModal();
}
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
  const s = { ...song(), name: $("edName").value.trim() };
  if (isSteady(s)) { s.bpm = Number($("edBpm").value); s.beats = Number($("edBeats").value); }
  try { checkSetlist({ songs: [s] }); } catch (e) { $("edError").textContent = e.message.replace(/^Song 1 \([^)]*\): /, ""); return; }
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
