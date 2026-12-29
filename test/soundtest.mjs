// The sound comes back after the phone breaks it (an iPhone, back from another app), in one headless Chrome tab.
// It fakes the two ways it breaks: resume() that never ends, and a "running" sound whose clock stands still.
// Run: node test/soundtest.mjs [app folder]   (needs Node 22+, Python and Chrome)
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { connect, sleep } from "./cdp.mjs";

const ROOT = process.argv[2] || fileURLToPath(new URL("..", import.meta.url));
const PORT = 8125, DBG = 9335;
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
  const T = await cdp.tab(null, true);
  // keep every AudioContext the app makes, so the test can break it
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.ctxs = [];
    const Orig = window.AudioContext;
    window.AudioContext = class extends Orig { constructor(...a) { super(...a); window.ctxs.push(this); } };
  ` }, T.sessionId);
  await T.go(URL_);
  const list = await (await fetch(URL_ + "example-setlist.json")).json();
  list.songs[2].countIn = 0;    // the song with bars: no count-in, so bar numbers show at once
  const example = JSON.stringify(list);
  await T.eval(`localStorage.setItem("sc.settings", JSON.stringify({mode:"practice", volume:80})); localStorage.setItem("sc.setlist", ${JSON.stringify(example)}); localStorage.setItem("sc.current", "2"); localStorage.removeItem("sc.log"); true`);
  await T.go(URL_);
  const js = (code) => T.eval(code);
  const tapStart = () => js(`document.getElementById("play").click(); true`);
  const tapScreen = () => js(`document.getElementById("info").click(); true`);
  const playing = () => js(`document.body.classList.contains("playing")`);
  const bar = async () => Number(((await js(`document.getElementById("info").textContent`)).match(/bar (\d+)/) || [])[1] || 0);
  const ctxs = () => js(`window.ctxs.length`);
  const state = () => js(`window.ctxs.at(-1).state`);
  const logHas = (s) => js(`JSON.parse(localStorage.getItem("sc.log") || "[]").some((l) => l.includes(${JSON.stringify(s)}))`);

  await tapStart(); await sleep(1500);
  check(await playing() && (await bar()) >= 1, "Start plays", `bar ${await bar()}`);
  await tapStart();

  // ---- 1. back from another app: the sound is off, and resume() never ends
  await js(`{ const c = window.ctxs.at(-1); c.resume = () => new Promise(() => {}); c.suspend(); } true`);
  await sleep(300);
  await tapStart(); await sleep(1000);
  check(await playing(), "Start still starts the song when resume() hangs");
  await tapScreen(); await sleep(300);
  check((await ctxs()) === 2 && (await state()) === "running", "the next tap makes new audio, and it runs", `${await ctxs()} audio, ${await state()}`);
  const b1 = await bar(); await sleep(2500); const b2 = await bar();
  check(await playing() && b2 > b1, "the song goes on with the new audio", `bar ${b1} → ${b2}`);

  // ---- 2. the state says "running", but the audio clock stands still
  await js(`{ const c = window.ctxs.at(-1); const t = c.currentTime; Object.defineProperty(c, "currentTime", { get: () => t }); } true`);
  await sleep(1600);
  check(await logHas("sound stuck"), "a clock that stands still counts as sound off");
  await tapScreen(); await sleep(300);
  check((await ctxs()) === 3 && (await state()) === "running", "one tap makes new audio", `${await ctxs()} audio, ${await state()}`);
  const b3 = await bar(); await sleep(2500); const b4 = await bar();
  check(await playing() && b4 > b3, "the song goes on", `bar ${b3} → ${b4}`);

  // ---- 3. back on screen, the sound says "running" with a moving clock, but is silent: nothing shows it
  const screen = (hidden) => js(`Object.defineProperty(document, "hidden", { get: () => ${hidden}, configurable: true });
    Object.defineProperty(document, "visibilityState", { get: () => "${hidden ? "hidden" : "visible"}", configurable: true });
    document.dispatchEvent(new Event("visibilitychange")); true`);
  await screen(true); await sleep(300); await screen(false); await sleep(300);
  check((await ctxs()) === 3, "coming back alone makes no new audio", `${await ctxs()} audio`);
  await tapScreen(); await sleep(300);
  check((await ctxs()) === 4 && (await state()) === "running", "the first tap after the screen was hidden makes new audio", `${await ctxs()} audio, ${await state()}`);
  await tapScreen(); await sleep(300);
  check((await ctxs()) === 4, "the next tap does not", `${await ctxs()} audio`);
  const b5 = await bar(); await sleep(2500); const b6 = await bar();
  check(await playing() && b6 > b5, "the song goes on", `bar ${b5} → ${b6}`);
  await tapStart();
  await screen(true); await sleep(300);
  check((await state()) === "closed", "with no song playing, hiding the screen lets go of the sound", await state());
  await screen(false); await sleep(300);
  await tapStart(); await sleep(1500);
  check((await ctxs()) === 5 && await playing() && (await bar()) >= 1, "Start after the screen was hidden makes new audio and plays", `${await ctxs()} audio, bar ${await bar()}`);
  check(await logHas("screen was hidden: make new audio") && await logHas("start \"") && await logHas("stop"), "the log shows the new audio, Start and Stop");
  await tapStart();

  check(await logHas("version: stage-click-v"), "the log shows the app version");
  check((await js(`JSON.parse(localStorage.getItem("sc.log")).filter((l) => l.includes("error")).join(" / ")`)) === "", "no errors in the log");
} catch (e) {
  console.log("FAIL", e.message); failed++;
} finally {
  chrome.kill(); server.kill();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
