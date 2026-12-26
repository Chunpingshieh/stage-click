// Practice mode in one headless Chrome tab: the List and Song tabs, start from a bar, loop, and Edit.
// Run: node test/practicetest.mjs [app folder]   (needs Node 22+, Python and Chrome)
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { connect, sleep } from "./cdp.mjs";

const ROOT = process.argv[2] || fileURLToPath(new URL("..", import.meta.url));
const PORT = 8124, DBG = 9334;
const URL_ = `http://localhost:${PORT}/`;

const server = spawn("python", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [
  "--headless=new", `--remote-debugging-port=${DBG}`, `--user-data-dir=${process.env.TEMP}/sc-chrome-${Date.now()}`,
  "--autoplay-policy=no-user-gesture-required", "--window-size=390,844", "about:blank",
], { stdio: "ignore" });

let failed = 0;
const check = (ok, what, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${what}${detail ? ": " + detail : ""}`); if (!ok) failed++; };

try {
  await sleep(2500);
  const cdp = await connect(DBG);
  const T = await cdp.tab(URL_, true);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, T.sessionId);
  const example = JSON.stringify(await (await fetch(URL_ + "example-setlist.json")).json());
  await T.eval(`localStorage.setItem("sc.settings", JSON.stringify({mode:"practice", volume:80})); localStorage.setItem("sc.setlist", ${JSON.stringify(example)}); localStorage.setItem("sc.current", "0"); true`);
  await T.go(URL_);
  const js = (code) => T.eval(code);
  const click = (id) => js(`document.getElementById(${JSON.stringify(id)}).click(); true`);
  const text = (id) => js(`document.getElementById(${JSON.stringify(id)}).textContent`);
  const listTop = () => js(`Math.round(document.getElementById("list").getBoundingClientRect().top)`);
  const tapSong = (i) => js(`document.querySelectorAll("#list li")[${i}].click(); true`);
  const tapBar = (n) => js(`document.querySelector('#bars .grid button[data-bar="${n}"]').click(); true`);
  const barLabel = (n) => js(`{ const b = document.querySelector('#bars .grid button[data-bar="${n}"]'); b.querySelector("b").textContent + "|" + b.querySelector("small").textContent + "|" + b.querySelector("small").className }`);
  const tapSection = (name) => js(`[...document.querySelectorAll("#bars h3")].find((h) => h.firstChild.textContent === ${JSON.stringify(name)}).click(); true`);
  const playing = () => js(`document.body.classList.contains("playing")`);
  const saved = () => js(`JSON.parse(localStorage.getItem("sc.lists"))[JSON.parse(localStorage.getItem("sc.list"))].songs`);

  // the Song page: tap the current song in the list (or, already there, leave Edit); ‹ List goes back
  const songBtn = () => js(`document.body.classList.contains("songview") ? document.body.classList.contains("editing") && document.getElementById("editDone").click() : document.querySelector("#list li.on").click(); true`);
  const back = () => click("backBtn");
  // Edit: ✎ (bottom right) to go in, ✓ Done to come out
  const setView = async (v) => { const editing = await js(`document.body.classList.contains("editing")`); if ((v === "edit") !== editing) await click(v === "edit" ? "fab" : "editDone"); };
  const pick = () => text("pInfo");
  const setTool = (t) => js(`document.querySelector('#toolSeg [data-tool="${t}"]').click(); true`);
  const parts = async () => (await saved())[2].parts;
  const undo = () => click("undo");

  // ---- 1. the song list stays in place for every song; the top bar has only List, Song and ⚙
  const steadyTop = await listTop();
  await click("pNext"); await click("pNext");
  check((await listTop()) === steadyTop, "the list does not move for a map song", `${steadyTop} → ${await listTop()}`);
  check((await js(`[...document.querySelectorAll("header button")].filter((b) => b.offsetParent).map((b) => b.textContent).join(" ")`)) === "Example ▾ ⚙", "the List page's top bar: the list's name and ⚙");
  check((await text("pName")) === "Changing song" && (await text("pIc")) === "▶" && (await pick()) === "", "the play row: ▶ and the song, nothing more");

  // ---- 2. song view, Play: picking a bar does not play
  await songBtn();
  check(await js(`document.body.classList.contains("songview") && !document.body.classList.contains("editing")`), "the Song tab shows the song, out of Edit");
  check((await js(`[...document.querySelectorAll("header button")].filter((b) => b.offsetParent).map((b) => b.textContent).join(" ")`)) === "‹ List 100% ⚙", "the Song page's top bar: ‹ List, Speed, ⚙");
  // Speed: 80% plays every bpm at 80%, the song stays as it is; leaving the song sets it back to 100%
  await click("speedBtn"); await js(`document.querySelectorAll("#speedPicks button")[2].click(); true`); await click("speedDone");
  check((await pick()) === "Speed 80%" && (await js(`[...document.querySelectorAll("#bars h3 small")].map((e) => e.textContent).join(", ")`)) === "80 bpm, 112 bpm, 112→136, 136 bpm, 96 bpm" && (await saved())[2].parts[0].bpm === 100, "Speed 80%: the bpm shows at 80%, the song is not changed", await pick());
  await back(); await songBtn();
  check((await text("speedBtn")) === "100%" && (await pick()) === "", "leaving the song sets the speed back to 100%");
  check((await js(`document.querySelectorAll("#bars .grid button").length`)) === 25, "it shows all 25 bars");
  await tapBar(5);
  check((await pick()) === "From bar 5 · Verse" && !(await playing()), "tap a bar: start there, nothing plays", await pick());
  await tapSection("Speed up");
  check((await pick()) === "From bar 13 · Speed up", "tap a section name: start at its first bar", await pick());
  const nameTop = await js(`Math.round(document.getElementById("pName").getBoundingClientRect().top)`);
  await click("pPlay"); await sleep(2500);
  check((await playing()) && /Speed up · bar 1[34]/.test(await text("info")), "Start plays from bar 13", await text("info"));
  check((await text("pIc")) === "■" && (await pick()) === "" && (await js(`Math.round(document.getElementById("pName").getBoundingClientRect().top)`)) === nameTop, "playing: ■, no pick line, the name does not move");
  const beats = new Set();
  for (let i = 0; i < 12; i++) { beats.add(await text("pPrev")); await sleep(90); }
  check([...beats].every((b) => /^[1-4]$/.test(b)) && beats.size > 1, "‹ shows the beat while playing", [...beats].join(" "));
  await click("pPlay");
  check((await text("pPrev")) === "‹", "stopped: ‹ again");

  // ---- 3. loop one bar (bar 12 has 2 beats, so it repeats fast): tap it, again (blue), then the last bar
  await tapBar(12);
  check((await pick()) === "From bar 12 · Verse", "tap bar 12: start there");
  await tapBar(12);
  check((await pick()).includes("tap the last bar") && (await js(`document.querySelector('#bars [data-bar="12"]').className`)) === "wait", "tap it again: a loop starts there, it asks for the last bar", await pick());
  await tapBar(12);
  check((await pick()) === "⟳ Loop bar 12", "a loop of one bar", await pick());
  await click("pPlay");
  const seen = new Set();
  for (let i = 0; i < 20; i++) { await sleep(200); seen.add((await text("info")).replace(/ · \d+ bpm$/, "")); }
  check(await playing() && seen.has("Verse · bar 12") && [...seen].every((s) => s === "Count-in" || s === "Verse · bar 12"), "the loop plays bar 12 again and again", [...seen].join(" / "));
  check(await js(`document.querySelector("#bars .now")?.dataset.bar === "12"`), "the bar playing now is framed");
  await click("pPlay");
  await tapSection("Intro");
  check((await pick()) === "", "with a loop, a tap ends it", await pick());
  await tapSection("Intro");
  check((await pick()) === "⟳ Loop bars 1–4", "tap the orange section name again: loop the whole section", await pick());

  // ---- 4. back to the list; another song resets the pick
  await back();
  check(!(await js(`document.body.classList.contains("songview")`)) && (await pick()) === "⟳ Loop bars 1–4", "on the List tab, the play button shows the loop", await pick());
  await tapSong(0); await tapSong(2);
  check((await pick()) === "", "another song: the pick goes back to the start", await pick());

  // ---- 4b. Edit → Lines: 4 bars to a line; tap a bar to start a line there, again to join back
  await songBtn(); await setView("edit");
  check(await js(`document.body.classList.contains("editing") && !document.getElementById("tools").hidden && document.getElementById("fab").offsetParent === null`), "✎ opens Edit with the tools; Done takes the ✎ corner");
  const rows = () => js(`{ const h = [...document.querySelectorAll("#bars h3")].find((h) => h.firstChild.textContent === "Verse"); const r = []; for (let e = h.nextElementSibling; e && e.classList.contains("grid"); e = e.nextElementSibling) r.push(e.children.length); r.join(" ") }`);
  check((await rows()) === "4 4", "Verse (8 bars) shows 2 lines of 4", await rows());
  check((await barLabel(12)) === "2|12|", "a bar shows its beats, then its number", await barLabel(12));
  await setTool("lines");
  await tapBar(7);
  check((await rows()) === "2 2 4" && (await parts())[1].lines === "2 2 4", "a new line at bar 3 of the section, saved at once", await rows());
  check((await text("toolHint")).startsWith("Tap a bar: a new line"), "the tool row says what a tap does", await text("toolHint"));
  await tapBar(9);
  check((await rows()) === "2 6", "tap a line start: it joins back", await rows());
  await undo();
  check((await rows()) === "2 2 4", "↶ takes the last change back", await rows());
  await undo();
  check((await rows()) === "4 4" && (await parts())[1].lines === undefined, "↶ again: back to 4 a line, lines removed", JSON.stringify((await parts())[1]));
  check(await js(`document.getElementById("undo").disabled`), "nothing left to take back: ↶ is greyed out");

  // ---- 4c. Edit → Tags: a brush with a text and a color; tap bars to put it on, again to take it off
  await setTool("tags");
  const brush = (t, color) => js(`{ const i = document.getElementById("brushText"); i.value = ${JSON.stringify(t)}; i.dispatchEvent(new Event("input")); document.querySelector('#brushColors [data-color="${color}"]').click(); } true`);
  await brush("🥁 fill", "purple");
  await tapBar(12);
  check(JSON.stringify((await parts())[1].tags) === '{"8":{"text":"🥁 fill","color":"purple"}}', "a tag with its color, by bar number in the section", JSON.stringify((await parts())[1].tags));
  check((await barLabel(12)) === "2|🥁 fill|tag purple", "the tag shows in place of the bar number", await barLabel(12));
  check((await js(`getComputedStyle(document.querySelector('#bars [data-bar="12"] .tag')).backgroundColor`)) === "rgb(181, 123, 255)", "the tag shows in its color");
  check((await js(`[...document.querySelectorAll("#chips button")].map((b) => b.textContent + "/" + b.className).join()`)) === "🥁 fill/purple", "the song's tags show as chips");
  await tapBar(12);
  check((await parts())[1].tags === undefined, "tap it again: the tag is gone");
  await brush("vox in", "white");
  await tapBar(16);
  check(JSON.stringify((await parts())[2].tags) === '{"4":"vox in"}', "a white tag is a plain text", JSON.stringify((await parts())[2].tags));
  await js(`document.querySelector("#chips button").click(); true`);
  check((await js(`document.getElementById("brushText").value`)) === "vox in", "a chip puts its tag on the brush");

  // ---- 4d. Edit → Bars: change, copy, delete, move bars and parts, rename, bpm
  await setTool("bars");
  const toolsH = await js(`document.getElementById("tools").offsetHeight`);
  check((await js(`[...document.querySelectorAll("#bars h3.parthead")].length`)) === 5 && (await js(`document.getElementById("barTools").hidden`)), "each part has a head; the bar tools wait for a bar");
  await tapBar(12);
  check((await text("barLabel")) === "Bar 12" && (await text("beatsVal")) === "2", "tap a bar: the tools show it", await text("barLabel"));
  check((await js(`document.getElementById("tools").offsetHeight`)) === toolsH, "the tool row keeps its height", `${toolsH}`);
  const toolTop = await js(`Math.round(document.querySelector('#bars [data-bar="1"]').getBoundingClientRect().top)`);
  await click("beatsUp");
  check((await parts())[1].bars === "4x7 3", "+ adds a beat", (await parts())[1].bars);
  check((await js(`Math.round(document.querySelector('#bars [data-bar="1"]').getBoundingClientRect().top)`)) === toolTop, "the bars do not move");
  await click("restUp");
  await click("copyBar");
  check((await parts())[1].bars === "4x7 3 r1 3" && (await text("barLabel")) === "Bar 13", "rest after a bar, then copy: the copy is picked", (await parts())[1].bars);
  await click("delBar");
  check((await parts())[1].bars === "4x7 3 r1" && (await parts())[2].tags?.["4"] === "vox in", "delete a bar; other tags stay on their bars", JSON.stringify((await parts()).slice(1, 3)));
  await undo(); await undo(); await undo(); await undo();
  check((await parts())[1].bars === "4x7 2", "↶ four times: the bars as they were", (await parts())[1].bars);
  // a tag moves with its bar: bar 16 (vox in) to the front of Speed up, by mouse
  const center = (sel) => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width]; })()`);
  const mouse = (type, x, y) => cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 }, T.sessionId);
  const mouseDrag = async (from, to, dx = 0) => {
    await js(`document.querySelector(${JSON.stringify(to)}).scrollIntoView({block: "center"}); true`);
    const [x0, y0] = await center(from), [x1, y1, w] = await center(to);
    await mouse("mousePressed", x0, y0);
    for (let k = 1; k <= 5; k++) { await mouse("mouseMoved", x0 + ((x1 + dx * w - x0) * k) / 5, y0 + ((y1 - y0) * k) / 5); await sleep(30); }
    await mouse("mouseReleased", x1 + dx * w, y1);
    await sleep(100);
  };
  await mouseDrag('#bars [data-bar="16"]', '#bars [data-bar="13"]', -0.3);
  check(JSON.stringify((await parts())[2].tags) === '{"1":"vox in"}', "drag a bar: its tag moves with it", JSON.stringify((await parts())[2]));
  await mouseDrag('#bars [data-bar="13"]', '#bars [data-bar="12"]', 0.3);
  const p12 = (await parts()).slice(1, 3).map((p) => p.bars + " " + JSON.stringify(p.tags ?? null)).join(" | ");
  check(p12 === '4x7 2 4 {"9":"vox in"} | 4x3 null', "drag a bar into the part before: tag and bar go there", p12);
  await undo(); await undo();
  // a finger: hold, then drag. The last bar of Ending to the front of Odd bars
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] }, T.sessionId);
  await js(`document.querySelector('#bars [data-bar="25"]').scrollIntoView({block: "center"}); true`);
  const [fx, fy] = await center('#bars [data-bar="25"]'), [gx, gy, gw] = await center('#bars [data-bar="17"]');
  await touch("touchStart", fx, fy); await sleep(450);
  for (let k = 1; k <= 6; k++) { await touch("touchMove", fx + ((gx - 0.3 * gw - fx) * k) / 6, fy + ((gy - fy) * k) / 6); await sleep(30); }
  await touch("touchEnd"); await sleep(150);
  check((await parts())[3].bars === "4 7x4 5 6" && (await parts())[4].bars === "4 r4 4 r4", "hold and drag with a finger moves a bar", (await parts()).slice(3).map((p) => p.bars).join(" | "));
  await undo();
  // a quick swipe scrolls and moves nothing
  const before = JSON.stringify(await parts());
  await touch("touchStart", gx, gy); await touch("touchMove", gx, gy - 60); await touch("touchMove", gx, gy - 120); await touch("touchEnd"); await sleep(100);
  check(JSON.stringify(await parts()) === before, "a quick swipe moves no bar");
  // a part: drag Ending's ☰ above Intro
  await js(`document.getElementById("scroller").scrollTop = 0; true`);
  const handle = (name) => `[data-part="${["Intro", "Verse", "Speed up", "Odd bars", "Ending"].indexOf(name)}"].handle`;
  await mouseDrag(`#bars ${handle("Ending")}`, '#bars h3.parthead[data-part="3"]');
  check((await parts()).map((p) => p.name).join() === "Intro,Verse,Speed up,Ending,Odd bars", "drag ☰: the part moves", (await parts()).map((p) => p.name).join());
  await undo();
  // rename, and the bpm panel
  await js(`document.querySelector('#bars h3.parthead[data-part="2"] .tapme').click(); true`);
  await js(`{ const i = document.querySelector("#bars h3 input"); i.value = "Ramp"; i.blur(); } true`);
  check((await parts())[2].name === "Ramp", "tap a name to rename the part", (await parts())[2].name);
  await js(`document.querySelector('#bars h3.parthead[data-part="4"] small.tapme').click(); true`);
  const field = (k, v) => js(`{ const i = document.querySelector('#bars .panel input[data-k="${k}"]'); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event("change")); } true`);
  await field("bpm", "126");
  await field("to", "999");
  check((await parts())[4].bpm === 126 && (await parts())[4].to === undefined, "the bpm panel sets the bpm and refuses a wrong one", JSON.stringify((await parts())[4]));
  await js(`[...document.querySelectorAll("#bars .panel button")].find((b) => b.textContent === "Delete part").click(); true`);
  check((await parts()).length === 4, "Delete part is in the bpm panel");
  await undo();
  check((await parts()).length === 5 && (await parts())[4].name === "Ending", "↶ brings the part back");
  // no name: the part joins the section before; its tags go there too
  await js(`document.querySelector('#bars h3.parthead[data-part="2"] .tapme').click(); true`);
  await js(`{ const i = document.querySelector("#bars h3 input"); i.value = ""; i.blur(); } true`);
  const v2 = await parts();
  check(v2[2].name === undefined && JSON.stringify(v2[1].tags) === '{"12":"vox in"}' && v2[2].tags === undefined, "no name: the part joins Verse, with its tag", JSON.stringify(v2.slice(1, 3)));
  await setView("play");
  check((await js(`[...document.querySelectorAll("#bars h3")].map((h) => h.firstChild.textContent).join()`)) === "Intro,Verse,Odd bars,Ending", "Play shows one section for both");
  await setView("edit");
  check(await js(`document.getElementById("undo").disabled === false`), "Play and back keeps the steps");
  for (let i = 0; i < 8 && !(await js(`document.getElementById("undo").disabled`)); i++) await undo();
  await back();
  check(JSON.stringify((await saved())[2]) === JSON.stringify(JSON.parse(example).songs[2]), "↶ until greyed out: the song is as it was", JSON.stringify((await saved())[2]));

  // ---- 5. count-in, one per song: the Count-in sheet
  await songBtn(); await setView("edit");
  const songRow = () => js(`document.querySelector("#bars .songrow button").textContent`);
  check((await songRow()) === "Count-in1 × 4 beats", "the song's own count-in shows on top", await songRow());
  await js(`document.querySelector("#bars .songrow button").click(); true`);
  const ciVals = () => js(`document.getElementById("ciBarsVal").textContent + "×" + document.getElementById("ciBeatsVal").textContent`);
  check(await js(`document.getElementById("ciSheet").open`) && (await ciVals()) === "1×4" && !(await js(`document.querySelector("#ciSheet input:not([type=checkbox])")`)), "the sheet: bars and beats with − and +, no field to type in", await ciVals());
  await click("ciBarsDown");
  check((await saved())[2].countIn === 0 && (await text("ciSays")) === "No count-in.", "− to 0 bars saves 0");
  await click("ciBarsUp"); await click("ciBarsUp");
  check((await saved())[2].countIn === 2 && (await text("ciSays")) === "Plays 4 + 4 clicks.", "2 bars as long as the first bar saves 2");
  await click("ciBarsDown");
  check(!("countIn" in (await saved())[2]), "1 bar is the same as none set");
  await click("ciBeatsDown"); await click("ciBarsUp");
  check((await saved())[2].countIn === "3 3", "other beats are saved as bars", (await saved())[2].countIn);
  const first = (song) => js(`(async () => { const { clicks } = await import("/song.js"); const c = clicks(${JSON.stringify(song)}); let n = 0; for (const x of c) { if (!x.countIn) break; n++; } return n; })()`);
  check((await first({ name: "a", bpm: 120, beats: 3 })) === 3 && (await first({ name: "a", bpm: 120, beats: 3, countIn: 0 })) === 0 && (await first({ name: "a", bpm: 120, beats: 3, countIn: 2 })) === 6 && (await first({ name: "a", parts: [{ bpm: 120, bars: "5" }], countIn: "3 3" })) === 6, "count-in clicks: none set 1 bar, 0, 2 bars, bars typed");
  await click("ciBarsDown"); await click("ciBeatsUp");
  check((await saved())[2].countIn === undefined, "back to 1 bar of 4: none set", (await saved())[2].countIn);
  await click("ciDone");

  // ---- 5b. count-in at a tempo jump (beta): over the end of Odd bars (170 bpm), into Ending (120 bpm)
  await setTool("bars");
  await js(`document.querySelector('#bars h3.parthead[data-part="4"] small.tapme').click(); true`);
  check((await js(`document.querySelector('#bars .panel').textContent`)).includes("Speed up/down to (gradual)"), "the ramp field says what it does");
  await js(`document.querySelector('#bars .panel .cistep [aria-label="More bars"]').click(); true`);
  const ending = (await parts())[4];
  check(JSON.stringify(Object.keys(ending)) === '["name","bpm","bars","countIn"]' && ending.countIn === "4", "the part's count-in is saved after its bars", JSON.stringify(ending));
  check((await js(`document.querySelector('#bars h3.parthead[data-part="4"] .ci').className`)) === "ci off", "the chip shows it, dim while the switch is off");
  // bar 21 (5 beats) and bar 22 (6 beats) at 170, then Ending at bar 23
  const listen = async () => {
    await setView("play"); await tapBar(21); await click("pPlay");
    const heard = [];
    for (let i = 0; i < 60; i++) { heard.push(await js(`document.getElementById("info").textContent + "|" + document.querySelectorAll("#dots i").length + "|" + (document.querySelector("#info .countinto") ? 1 : 0)`)); await sleep(100); }
    await click("pPlay"); await setView("edit");
    return heard;
  };
  let heard = await listen();
  check(heard.some((h) => h.startsWith("Ending")) && !heard.some((h) => h.includes("Count-in 120")), "switch off: no count-in at the jump", [...new Set(heard)].join(" / "));
  const jump = (on) => js(`{ document.querySelector("#bars .songrow button").click(); const c = document.getElementById("jumpCountIns"); c.checked = ${on}; c.dispatchEvent(new Event("change")); document.getElementById("ciDone").click(); } true`);
  await jump(true);
  check(JSON.parse(await js(`localStorage.getItem("sc.settings")`)).jumpCountIns === true, "the switch is in the Count-in sheet, saved in this phone's settings");
  heard = await listen();
  const during = heard.filter((h) => h.includes("Count-in 120"));
  check(during.length > 0 && during.every((h) => h.startsWith("Odd bars · bar 22 · 170 bpm · Count-in 120|6|1")), "switch on: the old bar shows, with the count-in in blue", [...new Set(heard)].join(" / "));
  check(heard.some((h) => h.startsWith("Ending · bar 23 · 120 bpm|4|0")), "then the new part plays as before");
  await jump(false);
  await back();

  // ---- 6a. a steady song: the same tiles in and out of Edit; with no accent every click is the same
  await tapSong(0);
  await songBtn();
  const tiles = () => js(`[...document.querySelectorAll("#bars .tile")].map((t) => (t.querySelector("b, input").value ?? t.querySelector("b").textContent) + " " + t.querySelector("small").textContent).join(" | ") + " | " + document.querySelector("#bars .acc").textContent`);
  check((await tiles()) === "120 bpm | 4 beats per bar | Accent on beat 1On" && !(await js(`document.querySelector("#bars .acc input")`)), "a steady song: bpm and beats as tiles, accent as a plain On", await tiles());
  await setView("edit");
  check((await js(`document.getElementById("tools").hidden`)), "a steady song has no bar tools");
  check(await js(`document.querySelectorAll("#bars .tile input").length === 2 && !!document.querySelector("#bars .acc input.sw") && getComputedStyle(document.querySelector("#bars .tile button")).visibility === "visible"`), "in Edit the same tiles, with − +, and a switch for the accent");
  await js(`{ const c = document.querySelector("#bars .acc input"); c.checked = false; c.dispatchEvent(new Event("change")); } true`);
  check(JSON.stringify((await saved())[0]) === '{"name":"Steady song","bpm":120,"beats":4,"accent":false}', "accent off saves accent: false", JSON.stringify((await saved())[0]));
  await back();
  await click("pPlay");
  const looks = [];
  for (let i = 0; i < 30; i++) { looks.push(await js(`[...document.querySelectorAll("#dots i")].map((d) => d.className).join(",") + "|" + document.getElementById("info").textContent + "|" + document.getElementById("pPrev").textContent`)); await sleep(70); }
  await click("pPlay");
  check(looks.some((l) => l.endsWith("|•")) && looks.every((l) => l.endsWith("|•") || l.endsWith("|‹")), "no accent: ‹ shows a dot, not a beat number", [...new Set(looks.map((l) => l.split("|")[2]))].join(" / "));
  const dots = looks.map((l) => l.split("|")[0]);
  check(dots.every((d) => !d.includes(",") && !d.includes("accent")), "one dot, never an accent", [...new Set(dots)].join(" / "));
  check(dots.some((d) => d.includes("on")) && dots.some((d) => !d.includes("on")), "the dot blinks", [...new Set(dots)].join(" / "));
  check(looks.some((l) => l.includes("|120 bpm|")) && !looks.some((l) => l.includes("bar")), "no bar number while it plays", [...new Set(looks.map((l) => l.split("|")[1]))].join(" / "));
  await songBtn(); await setView("edit");
  const num = (k, v) => js(`{ const i = [...document.querySelectorAll("#bars .tile input")][${k}]; i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event("change")); } true`);
  check((await js(`[...document.querySelectorAll("#bars .tile input")].map((i) => i.inputMode).join()`)) === "decimal,numeric", "typing bpm or beats opens the number pad, not letters");
  await num(1, "3.5");
  await num(0, "132");
  const press = (label) => js(`{ const b = document.querySelector('#bars .tile [aria-label="${label}"]'); b.dispatchEvent(new PointerEvent("pointerdown", { isPrimary: true, button: 0, bubbles: true })); b.dispatchEvent(new PointerEvent("pointerup", { isPrimary: true, button: 0, bubbles: true })); } true`);
  await press("More bpm"); await press("More bpm"); await press("Less bpm");
  await js(`{ const c = document.querySelector("#bars .acc input"); c.checked = true; c.dispatchEvent(new Event("change")); } true`);
  check(JSON.stringify((await saved())[0]) === '{"name":"Steady song","bpm":133,"beats":4}', "bpm typed and − +; a wrong beats is refused; accent back on", JSON.stringify((await saved())[0]));
  await js(`document.querySelector("#bars .songrow button").click(); true`);
  check(await js(`document.getElementById("ciBeatsRow").hidden && document.getElementById("jumpRow").hidden`), "a steady song's count-in: bars only, in its own beats");
  await click("ciBarsUp");
  check(await js(`document.getElementById("ciBarsUp").disabled`), "up to 2 bars");
  await click("ciDone");
  check((await saved())[0].countIn === 2, "a steady song keeps its own count-in");

  // ---- 6. the Song sheet: name, steady → tempo map, delete
  const songSheet = () => js(`document.querySelectorAll("#bars .songrow button")[1].click(); true`);
  await songSheet();
  await js(`{ const i = document.getElementById("songName"); i.value = "  "; i.dispatchEvent(new Event("change")); } true`);
  check((await saved())[0].name === "Steady song" && (await js(`document.getElementById("songName").value`)) === "Steady song", "a song needs a name");
  await js(`document.querySelector('#songType [data-type="map"]').click(); true`);
  const s0 = (await saved())[0];
  check(JSON.stringify(s0) === '{"name":"Steady song","countIn":2,"parts":[{"name":"Part 1","bpm":133,"bars":"4x8"}]}', "Steady → Tempo map gives one part of 8 bars", JSON.stringify(s0));
  check(!(await js(`document.getElementById("songUp")`)), "no Move up / down in the Song sheet: the list's Edit moves songs");
  await click("songDone");
  await undo();
  check(JSON.stringify((await saved())[0]) === '{"name":"Steady song","bpm":133,"beats":4,"countIn":2}', "↶ makes it steady again", JSON.stringify((await saved())[0]));
  await back();
  check(await js(`document.getElementById("fab").offsetParent === null && document.getElementById("add").offsetParent !== null`), "List tab: no ✎, + Add song at the end");
  await click("add");
  check(await js(`document.body.classList.contains("editing") && document.getElementById("songSheet").open`) && (await text("pName")) === "New song", "+ Song opens the new song in the Song tab's Edit, with its Song sheet");
  await js(`window.confirm = () => true; document.getElementById("songDelete").click(); true`);
  check((await saved()).length === 3 && !(await js(`document.body.classList.contains("songview")`)), "Delete song goes back to the list");

  // ---- 7. files only: no link any more. Open file is in the Lists sheet.
  check((await js(`!document.getElementById("link") && !document.getElementById("update") && document.getElementById("open").closest("dialog").id`)) === "listsSheet", "Open file is in the Lists sheet, no link");
  check((await js(`document.getElementById("vol").closest("dialog")?.id`)) === "settings", "the volume is in Settings");
  check(!(await js(`document.getElementById("countIn")`)), "Settings has no count-in: each song has its own");

  // ---- 8. a long set list on a phone screen: the top stays, the list and the bars scroll on their own
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, T.sessionId);
  const sec = (n, bpm, bars) => ({ name: "S" + n, bpm, bars });
  const long = { name: "Long map", parts: [1, 2, 3, 4, 5, 6, 7].map((n) => sec(n, 120, "4x8")).concat([sec(8, 600, "4x2"), sec(9, 600, "4x8"), sec(10, 600, "4x8"), sec(11, 600, "4x8"), sec(12, 600, "4x8"), sec(13, 600, "4x8")]) };
  const many = { songs: [long, ...Array.from({ length: 29 }, (_, i) => ({ name: `Song ${i + 2}`, bpm: 100 + i, beats: 4 }))] };
  await js(`localStorage.setItem("sc.lists", ${JSON.stringify(JSON.stringify([{ title: "Long", ...many }]))}); localStorage.setItem("sc.list", "0"); localStorage.setItem("sc.current", "0"); true`);
  await T.go(URL_);
  const top = (sel) => js(`Math.round(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().top)`);
  const playTop = await top("#pPlay");
  await js(`document.getElementById("scroller").scrollTop = 600; true`);
  check((await top("#pPlay")) === playTop && (await js(`document.getElementById("scroller").scrollTop`)) > 0 && (await js(`scrollY`)) === 0, "only the list scrolls; Start stays in place");
  const inView = (sel) => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(), b = document.getElementById("scroller").getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; })()`);
  await js(`document.getElementById("scroller").scrollTop = 0; true`);
  for (let i = 0; i < 24; i++) await click("pNext");
  check(await inView("#list li.on"), "› scrolls the list to the current song", await text("pName"));
  for (let i = 0; i < 24; i++) await click("pPrev");
  await songBtn();
  await tapBar(57);
  await back(); await songBtn();
  const headTop = (name) => js(`(() => { const h = [...document.querySelectorAll("#bars h3")].find((h) => h.firstChild.textContent === ${JSON.stringify(name)}); return Math.round(h.getBoundingClientRect().top - document.getElementById("scroller").getBoundingClientRect().top) + 0; })()`);
  check(Math.abs(await headTop("S8")) <= 2, "the song view opens at the picked section", `S8 at ${await headTop("S8")} px`);
  await click("pPlay"); await sleep(2800);
  check(Math.abs(await headTop("S9")) <= 2, "while playing, a new section scrolls to the top", `S9 at ${await headTop("S9")} px, ${await text("info")}`);
  await click("pPlay");

  check((await js(`JSON.parse(localStorage.getItem("sc.log")).filter((l) => l.includes("error")).join(" / ")`)) === "", "no errors in the log");
} catch (e) {
  console.log("FAIL", e.message); failed++;
} finally {
  chrome.kill(); server.kill();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
