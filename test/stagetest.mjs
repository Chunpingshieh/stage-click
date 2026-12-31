// Stage in headless Chrome: Prev and Next while a song plays, and the sideways layout.
// Each screen shape runs in its own Chrome, all at the same time.
// Run: node test/stagetest.mjs [app folder] [screenshot folder]   (needs Node 22+, Python and Chrome)
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { connect, sleep } from "./cdp.mjs";

const ROOT = process.argv[2] || fileURLToPath(new URL("..", import.meta.url));
const SHOTS = process.argv[3];
const PORT = 8127, DBG = 9337;
const URL_ = `http://localhost:${PORT}/`;

const server = spawn("python", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
let failed = 0;

const map = (name) => ({ name, parts: [{ name: "Intro", bpm: 100, bars: "4" }, { name: "Odd bars", bpm: 170, bars: "9x4" }] });
const songs = [
  { name: "Steady A", bpm: 120, beats: 4 }, { name: "Steady B", bpm: 200, beats: 3 }, map("Map C"),
  { name: "A song with a very long name that never ends (live version)", bpm: 90, beats: 9 }, map("Map E"),
];

async function run([name, w, h, screen], nth) {
  const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [
    "--headless=new", `--remote-debugging-port=${DBG + nth}`, `--user-data-dir=${process.env.TEMP}/sc-chrome-${Date.now()}-${nth}`,
    "--autoplay-policy=no-user-gesture-required", "--window-size=390,844", "about:blank",
  ], { stdio: "ignore" });
  const out = [`-- ${name}`];
  const check = (ok, what, detail = "") => { out.push(`${ok ? "PASS" : "FAIL"} ${what}${detail ? ": " + detail : ""}`); if (!ok) failed++; };
  try {
    await sleep(2500);
    const cdp = await connect(DBG + nth);
    const T = await cdp.tab(URL_, true);
    const js = (code) => T.eval(code);
    const size = (width, height) => cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true }, T.sessionId);
    const load = async (screen) => {
      await js(`localStorage.setItem("sc.settings", JSON.stringify({mode:"stage", volume:80, screen:"${screen}"})); localStorage.setItem("sc.lists", ${JSON.stringify(JSON.stringify([{ title: "Test", songs }]))}); localStorage.setItem("sc.list", "0"); localStorage.setItem("sc.current", "0"); true`);
      await T.go(URL_);
    };
    const boxOf = (id) => js(`{ const r = document.getElementById("${id}").getBoundingClientRect(); ({ x: r.left, y: r.top, w: r.width, h: r.height }) }`);
    // a real finger: down and up in the middle of the button
    const tap = async (id) => {
      const r = await boxOf(id);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: r.x + r.w / 2, y: r.y + r.h / 2 }] }, T.sessionId);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }, T.sessionId);
    };
    const state = () => js(`document.getElementById("title").textContent.slice(0, 8) + (document.body.classList.contains("playing") ? " plays" : " stopped")`);
    const info = () => js(`document.getElementById("info").textContent`);
    const shot = async (name) => { if (SHOTS) writeFileSync(`${SHOTS}/${name}.png`, Buffer.from((await cdp.send("Page.captureScreenshot", {}, T.sessionId)).data, "base64")); };
    const is = async (want, what) => { const s = await state(); check(s === want, what, s); };

    await size(w, h); await load(screen);
    await tap("next"); await sleep(200);
    await is("Steady B stopped", "stopped: Next only picks the song");
    await tap("prev"); await sleep(200);
    await tap("play"); await sleep(1000);
    await is("Steady A plays", "Start");
    await tap("next"); await sleep(500);
    await is("Steady B plays", "to a steady song: it starts right away");
    check((await info()).startsWith("Count-in") && (await info()).includes("200"), "with its count-in", await info());
    await shot(`${name}-playing`);
    await tap("next"); await sleep(300);
    await is("Map C stopped", "to a map song: the click stops and waits for Start");
    check((await info()).startsWith("Tempo map"), "the map song's own info shows", await info());
    await tap("play"); await sleep(600);
    await is("Map C plays", "Start plays the map song");
    const places = async () => JSON.stringify([await boxOf("prev"), await boxOf("play"), await boxOf("next")]);
    const before = await places();
    await sleep(5500);   // into the part with 9 beats
    check((await info()).includes("Odd bars") && (await places()) === before, "the buttons stay in place while the song plays", await info());
    await shot(`${name}-9beats`);
    await tap("next"); await sleep(400);
    await is("A song w plays", "from a map song to a steady song: it starts right away");
    await shot(`${name}-long`);
    await tap("prev"); await sleep(300);
    await is("Map C stopped", "Prev to a map song: stops");
    // two quick taps over a steady song to a map song: ends stopped on the map song
    await tap("prev"); await tap("prev"); await sleep(300);
    await is("Steady A stopped", "stopped: two quick Prev taps");
    await tap("play"); await sleep(500);
    await tap("next"); await tap("next"); await sleep(600);
    await is("Map C stopped", "two quick Next taps end on the map song, stopped");
    await tap("next"); await tap("next"); await sleep(200);
    check(await js(`document.getElementById("next").disabled && !document.getElementById("prev").disabled`), "Next is off at the last song");
    await shot(`${name}-last`);
    if (name !== "upright") {
      const [p, s] = [await boxOf("prev"), await boxOf("play")];
      check(p.w * p.h > 40000 && s.w * s.h > p.w * p.h, "Prev is big, Start/Stop is bigger", `${Math.round(p.w)}×${Math.round(p.h)}, ${Math.round(s.w)}×${Math.round(s.h)}`);
    }
    await js(`localStorage.setItem("sc.lists", "[]"); true`); await T.go(URL_);
    check(await js(`{ const r = document.getElementById("emptyLoad").getBoundingClientRect(); document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.id === "emptyLoad" }`), "with no lists, Open set list file can be tapped");
    await shot(`${name}-empty`);
    cdp.close();
  } catch (e) { out.push(`FAIL ${e.stack}`); failed++; }
  finally { chrome.kill(); console.log(out.join("\n")); }
}
await Promise.all([["upright", 390, 844, "vertical"], ["sideways", 844, 390, "vertical"], ["turned", 390, 844, "landscape"], ["small-sideways", 667, 375, "vertical"]].map(run));
server.kill();
console.log(failed ? `${failed} FAILED` : "ALL PASSED");
process.exit(failed ? 1 : 0);
