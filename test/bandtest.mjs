// Two headless Chrome tabs on this PC, each with its own storage like two phones:
// one leads, one follows. Checks the band end to end, over the real public relay.
// Run: node test/bandtest.mjs [app folder]   (needs Node 22+, Python and Chrome)
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { connect, sleep } from "./cdp.mjs";

const ROOT = process.argv[2] || fileURLToPath(new URL("..", import.meta.url));
const PORT = 8123, DBG = 9333;
const URL_ = `http://localhost:${PORT}/`;
const extraFlags = process.argv.slice(3);

const server = spawn("python", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [
  "--headless=new", `--remote-debugging-port=${DBG}`,
  `--user-data-dir=${process.env.TEMP}/sc-chrome-${Date.now()}`,
  "--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
  ...extraFlags, "about:blank",
], { stdio: "ignore" });

let failed = 0;
const check = (ok, what, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${what}${detail ? ": " + detail : ""}`); if (!ok) failed++; };
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(200); }
  return null;
}

try {
  await sleep(2500);
  const cdp = await connect(DBG);
  const A = await cdp.tab(URL_, true), B = await cdp.tab(URL_, true);
  const code = "test-" + Math.random().toString(36).slice(2, 8);
  const example = JSON.stringify(await (await fetch(URL_ + "example-setlist.json")).json());
  // set once in Settings: the band code and this phone's role
  const settings = (bandCode, bandRole) => `localStorage.setItem("sc.settings", JSON.stringify({mode:"practice", volume:80, link:"", bandCode:${JSON.stringify(bandCode)}, bandRole:${JSON.stringify(bandRole)}})); true`;
  await A.eval(settings(code, "leader") + `; localStorage.setItem("sc.setlist", ${JSON.stringify(example)}); localStorage.setItem("sc.current", "0"); true`);
  await B.eval(settings(code, "follower"));
  for (const t of [A, B]) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `{ const C = window.AudioContext; window.__ctxs = []; window.AudioContext = class extends C { constructor(o) { super(o); window.__ctxs.push(this); } }; }` }, t.sessionId);
  await A.go(URL_); await B.go(URL_);
  const errs = (t) => t.eval(`document.getElementById("bandError")?.textContent || ""`);
  const bar = (t) => t.eval(`document.getElementById("bandBar").hidden ? "(hidden)" : document.getElementById("bandBar").textContent`);
  const click = (t, id) => t.eval(`document.getElementById(${JSON.stringify(id)}).click(); true`);
  const shown = (t, id) => t.eval(`!document.getElementById(${JSON.stringify(id)}).hidden`);
  const playing = (t) => t.eval(`document.body.classList.contains("playing")`);
  // Settings → Band: the switch
  const bandOn = (t) => t.eval(`document.getElementById("bandOn").checked`);
  // waits for the page to load, since the switch works only once app.js runs
  const bandTap = async (t) => { await until(() => t.eval(`document.readyState === "complete"`)); return t.eval(`document.getElementById("bandOn").click(); true`); };

  // ---- 1. Band on (Settings) on each phone: link through the relay, by band code
  await bandTap(A); await bandTap(B);
  const linked = await until(async () => (await bar(A)).includes("1 phone linked") && (await bar(B)).includes("in sync ±") && !(await bar(B)).includes("…"), 20000);
  check(!!linked, "one tap on Band links", `leader "${await bar(A)}" · follower "${await bar(B)}"`);
  check((await bandOn(A)) && (await bandOn(B)), "the Band switch shows band mode on");
  check((await B.eval(`document.getElementById("title").textContent`)) === (await A.eval(`document.getElementById("title").textContent`)), "follower shows the leader's song", await B.eval(`document.getElementById("title").textContent`));
  check((await B.eval(`document.getElementById("pName").textContent`)) === (await A.eval(`document.getElementById("pName").textContent`)), "the follower's play row shows the leader's song");
  check(await B.eval(`getComputedStyle(document.getElementById("play")).display === "none" && getComputedStyle(document.getElementById("pPrev")).display === "none" && document.getElementById("pPlay").classList.contains("follow")`), "follower has no Start, ‹ or ›");
  await click(A, "bandBar"); await click(B, "bandBar");
  await sleep(300);
  check((await A.eval(`document.getElementById("band").open`)) && !(await shown(A, "qr")) && !(await shown(A, "scan")) && !(await shown(B, "qr")) && !(await shown(B, "scan")), "the line opens the Band screen; with internet no QR code or Scan button");
  await click(A, "bandClose"); await click(B, "bandClose");

  // ---- 2. start and stop
  await click(A, "pPlay");
  await sleep(1500);
  check(await playing(B), "follower plays after leader Start", await B.eval(`document.getElementById("info").textContent`));
  await click(A, "pPlay");
  await sleep(600);
  check(!(await playing(B)), "follower stops after leader Stop");
  await click(A, "pNext");
  await sleep(600);
  check((await B.eval(`document.getElementById("title").textContent`)) === (await A.eval(`document.getElementById("title").textContent`)), "follower follows Next", await B.eval(`document.getElementById("title").textContent`));

  // ---- 2b. the phone turns the follower's sound off: the line says so, and a tap turns it on
  await click(A, "pPlay"); await sleep(800);
  await B.eval(`(async () => { for (const c of window.__ctxs || []) await c.suspend(); return true; })()`);
  await sleep(400);
  const offText = await bar(B);
  check(offText.includes("Sound is off"), "follower shows when the sound is off", offText);
  await B.eval(`document.body.click(); true`);
  const backOn = await until(async () => !(await bar(B)).includes("Sound is off"), 5000);
  check(!!backOn, "a tap turns the sound back on", await bar(B));
  await click(A, "pPlay"); await sleep(400);

  // ---- 3. the app opens again during a song: band mode is off; one tap on Band and it clicks along
  await click(A, "pPlay");
  await sleep(800);
  await B.go(URL_);
  await sleep(1000);
  check((await bar(B)) === "(hidden)" && !(await bandOn(B)), "reopened app starts with band mode off", await bar(B));
  await bandTap(B);
  const joined = await until(async () => playing(B), 20000);
  check(!!joined, "Band tap during a song: follower plays mid-song", `follower "${await bar(B)}"`);
  await click(A, "pPlay");
  const logB = await B.eval(`JSON.parse(localStorage.getItem("sc.log"))`);
  const has = (re) => logB.some((l) => re.test(l));
  check(has(/linked to the leader/) && has(/route \S+ → \S+/) && has(/start "/), "follower log has link, route and start", logB.filter((l) => /route|start|clock/.test(l)).slice(-4).join(" / "));

  // ---- 3b. a second tap on Band turns band mode off
  await bandTap(B);
  await sleep(500);
  check((await bar(B)) === "(hidden)" && !(await bandOn(B)) && !(await B.eval(`document.body.classList.contains("following")`)), "second Band tap turns band mode off", await bar(B));

  // ---- 3c. Stage turns band mode off
  await bandTap(B);
  await until(async () => (await bar(B)).includes("in sync ±"), 20000);
  await click(B, "toStage");
  await sleep(500);
  check((await bar(B)) === "(hidden)" && !(await bandOn(B)), "Stage turns band mode off", await bar(B));
  await B.eval(`document.getElementById("toPractice").dispatchEvent(new PointerEvent("pointerdown")); true`); await sleep(1200);

  // ---- 3d. no role set yet: Band stays off and says why
  await B.eval(settings(code, "") + `; true`);
  await B.go(URL_);
  await bandTap(B);
  await sleep(300);
  check(!(await bandOn(B)) && (await B.eval(`document.getElementById("toast").textContent`)).includes("role"), "Band with no role stays off and asks for the role");
  await B.eval(`document.querySelector('#bandRole [data-role="follower"]').click(); true`);
  check((await B.eval(`JSON.parse(localStorage.getItem("sc.settings")).bandRole`)) === "follower", "the role is saved from Settings");
  await click(B, "settingsClose");

  // ---- 3e. no internet: after 6 s the line says to scan codes, and the Band screen shows the QR code
  await cdp.send("Network.enable", {}, B.sessionId);
  await cdp.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, B.sessionId);
  await bandTap(B);
  await sleep(3000);
  const early = await bar(B);
  const cut = await until(async () => (await bar(B)).includes("no internet"), 10000);
  check(!early.includes("no internet") && !!cut, "no internet for 6 s: the line says to scan codes", `${early} → ${await bar(B)}`);
  await click(B, "bandBar");
  const qrUp = await until(async () => (await shown(B, "qr")) && (await shown(B, "scan")), 10000);
  check(!!qrUp, "no internet: the Band screen shows the QR code and Scan button", await B.eval(`document.getElementById("bandState").textContent`));
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, B.sessionId);
  const back = await until(async () => (await bar(B)).includes("in sync ±"), 25000);
  check(!!back && !(await shown(B, "qr")), "internet back: links by itself, QR code gone", await bar(B));
  await click(B, "bandClose");
  await bandTap(B); await bandTap(A);

  // ---- 4. timing: the same click lands at the same moment on both tabs
  const imp = `const { Band } = await import("/band.js"); const { Player } = await import("/player.js");`;
  const code2 = code + "-t";
  await A.eval(`(async () => { ${imp} window.b = new Band(); window.p = new Player(); await p.init(); await b.lead(${JSON.stringify(code2)}); return true; })()`);
  await B.eval(`(async () => { ${imp} window.b = new Band(); window.p = new Player(); await p.init(); await b.follow(${JSON.stringify(code2)}); return true; })()`);
  await until(async () => B.eval(`b.linked && b.pings.length > 30`), 20000);
  const at = await A.eval(`b.now() + 500`);
  const song = `{name:"t", bpm: 120, beats: 4, countIn: 0}`;
  await B.eval(`(async () => { const { clicks } = await import("/song.js"); p.start(clicks(${song}), null, () => ${at} - b.offset); return true; })()`);
  await A.eval(`(async () => { const { clicks } = await import("/song.js"); p.start(clicks(${song}), null, () => ${at}); return true; })()`);
  await sleep(1500);
  // first scheduled click, as a wall-clock moment heard: audio time → performance time → + timeOrigin
  const heard = `(() => { const m = [...p.maps].sort((x, y) => x - y)[p.maps.length >> 1]; return p.queue.map((q) => (q.at - m) * 1000 + performance.timeOrigin); })()`;
  const ha = await A.eval(heard), hb = await B.eval(heard);
  const diffs = ha.slice(-4).map((t) => Math.min(...hb.map((u) => Math.abs(u - t))));
  check(diffs.length > 0 && Math.max(...diffs) < 3, "both tabs schedule the same clicks within 3 ms", `${diffs.map((d) => d.toFixed(2)).join(", ")} ms · follower says ±${await B.eval("b.err")} ms`);
  await A.eval(`p.stop(); b.leave(); true`); await B.eval(`p.stop(); b.leave(); true`);

  // ---- 5. QR path: no band code, codes swapped by hand
  await A.eval(`(async () => { window.q = new b.constructor(); await q.lead(""); return true; })()`);
  await B.eval(`(async () => { window.q = new b.constructor(); await q.follow(""); return true; })()`);
  const fcode = await until(async () => B.eval(`q.code`));
  let wrong = await A.eval(`q.useCode("A|x|y|AAAA|active||abc").then(() => "no error", (e) => e.message)`);
  check(wrong.includes("Scan a follower"), "leader refuses a leader code", wrong);
  await A.eval(`q.useCode(${JSON.stringify(fcode)}).then(() => true)`);
  const lcode = await until(async () => A.eval(`q.code`));
  await B.eval(`q.useCode(${JSON.stringify(lcode)}).then(() => true)`);
  const qrLinked = await until(async () => B.eval(`q.linked && q.err !== null`));
  check(!!qrLinked, "link by scanned codes, no relay", `code ${fcode.length} chars, ±${await B.eval("q.err")} ms`);

  check(/(^|[|,])s \S+ \d+/.test(fcode), "code has an internet address from STUN", fcode.split("|")[5]);
  const keepId = await B.eval(`q.id`);
  await sleep(23000);
  check(await B.eval(`q.linked && q.id === ${JSON.stringify(keepId)}`), "link stays up past the 20 s retry timer");

  // ---- 6. the leader goes away: the follower notices and makes a new code by itself
  const oldId = await B.eval(`q.id`);
  await A.eval(`q.leave(); true`);
  const retried = await until(async () => B.eval(`!q.linked && q.id !== ${JSON.stringify(oldId)} && !!q.code`), 20000);
  check(!!retried, "follower makes a new code after the leader leaves");

  cdp.close();
} catch (e) {
  console.log("ERROR", e.stack || e.message); failed++;
} finally {
  chrome.kill(); server.kill();
  console.log(failed ? `${failed} failed` : "all passed");
  process.exit(failed ? 1 : 0);
}
