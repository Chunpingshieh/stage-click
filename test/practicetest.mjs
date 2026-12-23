// Practice mode in one headless Chrome tab: the map page (start from a bar, loop) and the song editor.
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
  const example = JSON.stringify(await (await fetch(URL_ + "example-setlist.json")).json());
  await T.eval(`localStorage.setItem("sc.settings", JSON.stringify({mode:"practice", countIn:1, volume:80})); localStorage.setItem("sc.setlist", ${JSON.stringify(example)}); localStorage.setItem("sc.current", "0"); true`);
  await T.go(URL_);
  const js = (code) => T.eval(code);
  const click = (id) => js(`document.getElementById(${JSON.stringify(id)}).click(); true`);
  const text = (id) => js(`document.getElementById(${JSON.stringify(id)}).textContent`);
  const listTop = () => js(`Math.round(document.getElementById("list").getBoundingClientRect().top)`);
  const tapSong = (i) => js(`document.querySelectorAll("#list li")[${i}].click(); true`);
  const tapBar = (n) => js(`document.querySelector('#bars .grid button[data-bar="${n}"]').click(); true`);
  const barLabel = (n) => js(`{ const b = document.querySelector('#bars .grid button[data-bar="${n}"]'); b.firstChild.textContent + "|" + b.lastChild.textContent + "|" + b.lastChild.className }`);
  const tapSection = (name) => js(`[...document.querySelectorAll("#bars h3")].find((h) => h.firstChild.textContent === ${JSON.stringify(name)}).click(); true`);
  const playing = () => js(`document.body.classList.contains("playing")`);
  const saved = () => js(`JSON.parse(localStorage.getItem("sc.setlist")).songs`);

  // ---- 1. the song list stays in place for every song
  const steadyTop = await listTop();
  check(await js(`document.getElementById("mapBtn").disabled`), "Map is greyed out for a steady song");
  await tapSong(2);
  check((await listTop()) === steadyTop, "the list does not move for a map song", `${steadyTop} → ${await listTop()}`);
  check(!(await js(`document.getElementById("mapBtn").disabled`)), "Map works for a map song");

  // ---- 2. map page: picking a bar does not play
  await click("mapBtn");
  check(await js(`document.body.classList.contains("mapview")`), "Map opens the map page");
  check((await js(`document.querySelectorAll("#bars .grid button").length`)) === 25, "the map page shows all 25 bars");
  await tapBar(5);
  check((await text("info")) === "From bar 5 · Verse" && !(await playing()), "tap a bar: start there, nothing plays", await text("info"));
  await tapSection("Speed up");
  check((await text("info")) === "From bar 13 · Speed up", "tap a section name: start at its first bar", await text("info"));
  await click("play"); await sleep(2500);
  check((await playing()) && /Speed up · bar 1[34]/.test(await text("info")), "Start plays from bar 13", await text("info"));
  await click("play");

  // ---- 3. loop one bar (bar 12 has 2 beats, so it repeats fast)
  await js(`document.getElementById("loop").click(); true`);
  check((await text("loopHint")).includes("tap the first bar"), "loop on asks for the first bar");
  await tapBar(12);
  check((await text("loopHint")).includes("tap the last bar"), "then for the last bar");
  await tapBar(12);
  check((await text("info")) === "Loop bar 12", "a loop of one bar", await text("info"));
  await click("play");
  const seen = new Set();
  for (let i = 0; i < 20; i++) { await sleep(200); seen.add((await text("info")).replace(/ · \d+ bpm$/, "")); }
  check(await playing() && seen.has("Verse · bar 12") && [...seen].every((s) => s === "Count-in" || s === "Verse · bar 12"), "the loop plays bar 12 again and again", [...seen].join(" / "));
  check(await js(`document.querySelector("#bars .now")?.dataset.bar === "12"`), "the bar playing now is framed");
  await click("play");
  await tapSection("Intro");
  check((await text("info")) === "Loop bars 1–4", "tap a section name: loop the whole section", await text("info"));

  // ---- 4. back to the list; another song resets the pick
  await click("mapBack");
  check(!(await js(`document.body.classList.contains("mapview")`)) && (await text("info")) === "Loop bars 1–4", "back on the list, the line shows the loop", await text("info"));
  await tapSong(0); await tapSong(2);
  check((await text("info")).startsWith("Tempo map"), "another song: the pick goes back to the start", await text("info"));

  // ---- 4b. lines & tags: 4 bars to a line, the beats big; tap a bar to start a line or give it a tag
  await click("mapBtn");
  const rows = () => js(`{ const h = [...document.querySelectorAll("#bars h3")].find((h) => h.firstChild.textContent === "Verse"); const r = []; for (let e = h.nextElementSibling; e && e.classList.contains("grid"); e = e.nextElementSibling) r.push(e.children.length); r.join(" ") }`);
  check((await rows()) === "4 4", "Verse (8 bars) shows 2 lines of 4", await rows());
  check((await barLabel(12)) === "2|12|", "a bar shows its beats, then its number", await barLabel(12));
  const editBar = (n, line, tag) => js(`document.querySelector('#bars .grid button[data-bar="${n}"]').click(); document.getElementById("beLine").checked = ${line}; document.getElementById("beTag").value = ${JSON.stringify(tag)}; document.getElementById("beDone").click(); true`);
  await click("mapEdit");
  check((await text("mapEdit")) === "✎ Done", "Lines & tags mode is on");
  await tapBar(7);
  check((await js(`document.getElementById("barEd").open`)) && (await text("beWhere")) === "Verse, bar 3 of 8" && (await text("info")).startsWith("Tempo map"), "tap a bar: its panel opens, the start does not change", await text("beWhere"));
  check(!(await js(`document.getElementById("beLine").checked`)), "bar 3 of a section does not start a line");
  await click("beCancel");
  await editBar(7, true, "");
  await editBar(12, false, "🥁 fill");
  check((await rows()) === "2 2 4", "a new line at bar 3 of the section", await rows());
  check((await barLabel(12)) === "2|🥁 fill|tag white", "the tag shows in place of the bar number", await barLabel(12));
  let v = (await saved())[2].parts[1];
  check(v.lines === "2 2 4" && JSON.stringify(v.tags) === '{"8":"🥁 fill"}', "lines and tags are saved on the section", JSON.stringify(v));
  const pickColor = (n, color) => js(`document.querySelector('#bars .grid button[data-bar="${n}"]').click(); document.querySelector('#beColors [data-color="${color}"]').click(); document.getElementById("beDone").click(); true`);
  await pickColor(12, "purple");
  v = (await saved())[2].parts[1];
  check(JSON.stringify(v.tags) === '{"8":{"text":"🥁 fill","color":"purple"}}', "a colored tag saves its color", JSON.stringify(v.tags));
  check((await js(`getComputedStyle(document.querySelector('#bars [data-bar="12"] .tag')).backgroundColor`)) === "rgb(181, 123, 255)", "the tag shows in its color");
  await tapBar(12);
  check((await js(`document.querySelector('#beColors [aria-pressed="true"]').dataset.color`)) === "purple", "the panel opens with the tag's color");
  await click("beCancel");
  await pickColor(12, "white");
  check(JSON.stringify((await saved())[2].parts[1].tags) === '{"8":"🥁 fill"}', "white goes back to a plain text");
  await pickColor(12, "red");
  await editBar(9, false, "");
  check((await rows()) === "2 6", "turning off a line start joins two lines", await rows());
  check((await js(`getComputedStyle(document.querySelectorAll("#bars .grid")[2]).gridTemplateColumns.split(" ").length`)) === 6, "a 6-bar line has 6 columns");
  await editBar(7, false, ""); await editBar(5, true, "");
  await editBar(12, false, "");
  v = (await saved())[2].parts[1];
  check(v.lines === "8" && v.tags === undefined, "removing the tag removes tags", JSON.stringify(v));
  await editBar(9, true, "");
  v = (await saved())[2].parts[1];
  check(v.lines === undefined, "back to 4 a line: lines is removed", JSON.stringify(v));
  await editBar(16, false, "vox in"); await pickColor(16, "green");
  await click("mapEdit");
  await tapBar(5);
  check((await text("info")) === "From bar 5 · Verse" && !(await js(`document.getElementById("barEd").open`)), "after Done, a tap picks the bar again", await text("info"));
  await click("mapBack");
  await click("edit"); await click("edSave");
  check((await saved())[2].parts[2].tags?.["4"]?.color === "green", "the song editor keeps the tags and colors", JSON.stringify((await saved())[2].parts[2]));
  await tapSong(0); await tapSong(2);

  // ---- 5. edit a tempo map
  await click("edit");
  check((await js(`document.querySelectorAll("#edParts .part").length`)) === 5, "the editor shows the 5 parts");
  check((await js(`document.querySelectorAll("#edParts .what")[1].textContent`)) === "8 bars · bars 5–12", "a part shows its bar numbers");
  const type = (part, k, v) => js(`{ const i = document.querySelectorAll("#edParts .part")[${part}].querySelector('[data-k="${k}"]'); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event("input")); true }`);
  await type(3, "bars", "7x4 5 6x");
  check((await js(`document.querySelectorAll("#edParts .what")[3].textContent`)).includes('"6x" is not a bar'), "a wrong bar shows under the field");
  await click("edSave");
  check((await text("edError")).startsWith("part 4 (Odd bars)") && (await js(`document.getElementById("editor").open`)), "Save refuses a wrong map", await text("edError"));
  await type(3, "bars", "7x4 5 6");
  await type(0, "bpm", "110");
  await click("edAddPart");
  await click("edSave");
  const s2 = (await saved())[2];
  check(!(await js(`document.getElementById("editor").open`)) && s2.parts[0].bpm === 110 && s2.parts.length === 6, "Save keeps the new bpm and the new part", JSON.stringify(s2.parts[5]));
  check(JSON.stringify(Object.keys(s2)) === '["name","countIn","parts"]', "keys stay in the usual order");

  // ---- 5b. count-in at a tempo jump (beta): over the end of Odd bars (170 bpm), into Ending (120 bpm)
  await click("edit");
  check((await js(`[...document.querySelectorAll("#edParts .part")].map((p) => !!p.querySelector('[data-k="countIn"]')).join()`)) === "false,true,true,true,true,true", "every part but the first has a count-in field");
  await type(4, "countIn", "4");
  await click("edSave");
  const ending = (await saved())[2].parts[4];
  check(JSON.stringify(Object.keys(ending)) === '["name","bpm","bars","countIn"]' && ending.countIn === "4", "the part's count-in is saved after its bars", JSON.stringify(ending));
  // bar 21 (5 beats) and bar 22 (6 beats) at 170, then Ending at bar 23
  const listen = async () => {
    await click("mapBtn"); await tapBar(21); await click("play");
    const heard = [];
    for (let i = 0; i < 60; i++) { heard.push(await js(`document.getElementById("info").textContent + "|" + document.querySelectorAll("#dots i").length + "|" + (document.querySelector("#info .countinto") ? 1 : 0)`)); await sleep(100); }
    await click("play"); await click("mapBack");
    return heard;
  };
  let heard = await listen();
  check(heard.some((h) => h.startsWith("Ending")) && !heard.some((h) => h.includes("Count-in 120")), "switch off: no count-in at the jump", [...new Set(heard)].join(" / "));
  await js(`{ const c = document.getElementById("jumpCountIns"); c.checked = true; c.dispatchEvent(new Event("change")); } true`);
  check(JSON.parse(await js(`localStorage.getItem("sc.settings")`)).jumpCountIns === true, "the switch is saved in the settings");
  heard = await listen();
  const during = heard.filter((h) => h.includes("Count-in 120"));
  check(during.length > 0 && during.every((h) => h.startsWith("Odd bars · bar 22 · 170 bpm · Count-in 120|6|1")), "switch on: the old bar shows, with the count-in in blue", [...new Set(heard)].join(" / "));
  check(heard.some((h) => h.startsWith("Ending · bar 23 · 120 bpm|4|0")), "then the new part plays as before");
  await js(`{ const c = document.getElementById("jumpCountIns"); c.checked = false; c.dispatchEvent(new Event("change")); } true`);

  // ---- 6a. a steady song with no accent: every click the same, one blinking dot
  await tapSong(0);
  await click("edit");
  await js(`{ const c = document.getElementById("edNoAccent"); c.checked = true; c.dispatchEvent(new Event("change")); } true`);
  await click("edSave");
  check(JSON.stringify((await saved())[0]) === '{"name":"Steady song","bpm":120,"beats":4,"accent":false}', "No accent saves accent: false", JSON.stringify((await saved())[0]));
  check((await text("info")) === "120 bpm · no accent", "the line says no accent", await text("info"));
  await click("play");
  const looks = [];
  for (let i = 0; i < 30; i++) { looks.push(await js(`[...document.querySelectorAll("#dots i")].map((d) => d.className).join(",") + "|" + document.getElementById("info").textContent`)); await sleep(70); }
  await click("play");
  const dots = looks.map((l) => l.split("|")[0]);
  check(dots.every((d) => !d.includes(",") && !d.includes("accent")), "one dot, never an accent", [...new Set(dots)].join(" / "));
  check(dots.some((d) => d.includes("on")) && dots.some((d) => !d.includes("on")), "the dot blinks", [...new Set(dots)].join(" / "));
  check(looks.some((l) => l.endsWith("|120 bpm")) && !looks.some((l) => l.includes("bar")), "no bar number while it plays", [...new Set(looks.map((l) => l.split("|")[1]))].join(" / "));
  await click("edit");
  check(await js(`document.getElementById("edNoAccent").checked`), "the editor shows No accent on");
  await js(`{ const c = document.getElementById("edNoAccent"); c.checked = false; c.dispatchEvent(new Event("change")); } true`);
  await click("edSave");
  check(JSON.stringify((await saved())[0]) === '{"name":"Steady song","bpm":120,"beats":4}', "turning it off removes accent", JSON.stringify((await saved())[0]));

  // ---- 6. a steady song becomes a tempo map
  await tapSong(0);
  await click("edit");
  await js(`document.querySelector('#edType [data-type="map"]').click(); true`);
  await click("edSave");
  const s0 = (await saved())[0];
  check(JSON.stringify(s0) === '{"name":"Steady song","parts":[{"name":"Part 1","bpm":120,"bars":"4x8"}]}', "Steady → Tempo map gives one part of 8 bars", JSON.stringify(s0));

  // ---- 7. files only: no link any more
  check((await js(`!document.getElementById("link") && !document.getElementById("update")`)) && (await text("open")) === "Open file" && (await text("save")) === "Save file", "Open file and Save file, no link");
  check((await js(`document.getElementById("vol").closest("dialog")?.id`)) === "settings", "the volume is in Settings");

  // ---- 8. a long set list on a phone screen: the top stays, the list and the bars scroll on their own
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, T.sessionId);
  const sec = (n, bpm, bars) => ({ name: "S" + n, bpm, bars });
  const long = { name: "Long map", parts: [1, 2, 3, 4, 5, 6, 7].map((n) => sec(n, 120, "4x8")).concat([sec(8, 600, "4x2"), sec(9, 600, "4x8"), sec(10, 600, "4x8"), sec(11, 600, "4x8"), sec(12, 600, "4x8"), sec(13, 600, "4x8")]) };
  const many = { songs: [long, ...Array.from({ length: 29 }, (_, i) => ({ name: `Song ${i + 2}`, bpm: 100 + i, beats: 4 }))] };
  await js(`localStorage.setItem("sc.setlist", ${JSON.stringify(JSON.stringify(many))}); localStorage.setItem("sc.current", "0"); true`);
  await T.go(URL_);
  const top = (sel) => js(`Math.round(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().top)`);
  const playTop = await top("#play");
  await js(`document.getElementById("scroller").scrollTop = 600; true`);
  check((await top("#play")) === playTop && (await js(`document.getElementById("scroller").scrollTop`)) > 0 && (await js(`scrollY`)) === 0, "only the list scrolls; Start stays in place");
  const inView = (sel) => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(), b = document.getElementById("scroller").getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; })()`);
  await js(`document.getElementById("scroller").scrollTop = 0; true`);
  for (let i = 0; i < 24; i++) await click("next");
  check(await inView("#list li.on"), "Next scrolls the list to the current song", await text("title"));
  for (let i = 0; i < 24; i++) await click("prev");
  await click("mapBtn");
  await tapBar(57);
  await click("mapBack"); await click("mapBtn");
  const headTop = (name) => js(`(() => { const h = [...document.querySelectorAll("#bars h3")].find((h) => h.firstChild.textContent === ${JSON.stringify(name)}); return Math.round(h.getBoundingClientRect().top - document.getElementById("scroller").getBoundingClientRect().top) + 0; })()`);
  check(Math.abs(await headTop("S8")) <= 2, "the map opens at the picked section", `S8 at ${await headTop("S8")} px`);
  await click("play"); await sleep(2800);
  check(Math.abs(await headTop("S9")) <= 2, "while playing, a new section scrolls to the top", `S9 at ${await headTop("S9")} px, ${await text("info")}`);
  await click("play");

  check((await js(`JSON.parse(localStorage.getItem("sc.log")).filter((l) => l.includes("error")).join(" / ")`)) === "", "no errors in the log");
} catch (e) {
  console.log("FAIL", e.message); failed++;
} finally {
  chrome.kill(); server.kill();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
