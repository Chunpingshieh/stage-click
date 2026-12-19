// Sync test: can two iPhones on a Personal Hotspot play one click together?
// 1. Link: WebRTC data channel with no server. The phones swap codes by QR.
// 2. Clock: the follower pings the leader and works out "leader clock − my clock".
// 3. Click: the leader sends one start time on its clock; both phones play the
//    click from that time, each turning it into its own audio clock.

const $ = (id) => document.getElementById(id);
const now = () => performance.now();                // ms, this phone's clock
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const ms = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "–");

let role = null;          // "leader" or "follower"
let pc = null, dc = null, mic = null;
const started = now();
const lines = [];         // the log
const info = {};          // facts for the result
const pings = [];         // follower: last clock samples {at, rtt, off}
let offset = 0;           // leader clock − my clock, ms (always 0 on the leader)
let firstOffset = null;   // follower: offset after the first 5 s, to see the drift

function log(msg) {
  lines.push(`${((now() - started) / 1000).toFixed(1).padStart(6)}s ${msg}`);
  $("log").textContent = lines.slice(-30).join("\n");
}
window.addEventListener("error", (e) => log(`Error: ${e.message}`));
window.addEventListener("unhandledrejection", (e) => log(`Error: ${e.reason && e.reason.message || e.reason}`));

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
(navigator.serviceWorker && navigator.serviceWorker.controller ? fetch("version").then((r) => r.text()) : Promise.resolve("from the internet"))
  .then((v) => ($("version").textContent = v), () => {});

// ---------- Audio ----------

let ctx = null;
const sounds = {};
const audioMaps = [];     // last readings of "audio clock − my clock" (s)
let audioMethod = "";

async function initAudio() {
  if (ctx) return ctx.resume();
  if (navigator.audioSession) navigator.audioSession.type = "playback";   // play with the silent switch on
  ctx = new AudioContext({ latencyHint: "interactive" });
  const load = async (n) => ctx.decodeAudioData(await (await fetch(`../sounds/${n}.wav`)).arrayBuffer());
  [sounds.accent, sounds.normal] = await Promise.all([load("accent"), load("normal")]);
  await ctx.resume();
  setInterval(readAudioClock, 100);
}

// The audio clock and performance.now() run apart a little, so keep measuring.
// getOutputTimestamp says when a sample of the audio clock reaches the speaker.
function readAudioClock() {
  if (ctx.state !== "running") return;
  const ts = ctx.getOutputTimestamp && ctx.getOutputTimestamp();
  let map;
  if (ts && ts.performanceTime > 0) {
    audioMethod = "getOutputTimestamp";
    map = ts.contextTime - ts.performanceTime / 1000;
  } else {
    audioMethod = "currentTime + outputLatency";
    map = ctx.currentTime - (now() / 1000 + (ctx.outputLatency || ctx.baseLatency || 0));
  }
  audioMaps.push(map);
  if (audioMaps.length > 21) audioMaps.shift();
}

// My clock (ms) → audio clock (s): the moment it is heard.
const toAudio = (t) => t / 1000 + median(audioMaps);

function click(when, accent) {
  const src = ctx.createBufferSource();
  src.buffer = accent ? sounds.accent : sounds.normal;
  src.connect(ctx.destination);
  src.start(when);
  return src;
}

// ---------- The click ----------

let play = null;          // {at, step, n, srcs, timer}: at = first click on the leader's clock

function startClicks(at, bpm) {
  stopClicks();
  play = { at, step: 60000 / bpm, n: 0, srcs: [] };
  play.timer = setInterval(scheduleClicks, 25);
  scheduleClicks();
  log(`Click starts in ${ms(at - (now() + offset), 0)} ms at ${bpm} bpm`);
}

function scheduleClicks() {
  if (!audioMaps.length) return;
  const leaderNow = now() + offset;
  while (play.at + play.n * play.step < leaderNow + 250) {
    const when = toAudio(play.at + play.n * play.step - offset);
    if (when > ctx.currentTime) play.srcs.push(click(when, play.n % 4 === 0));
    play.n++;
  }
  play.srcs = play.srcs.slice(-20);
}

function stopClicks() {
  if (!play) return;
  clearInterval(play.timer);
  for (const s of play.srcs) { try { s.stop(); } catch {} }
  play = null;
  $("beat").textContent = "–";
  $("beat").classList.remove("accent");
}

function showBeat() {
  if (play) {
    const k = Math.floor((now() + offset - play.at) / play.step);
    $("beat").textContent = k < 0 ? "…" : `${(k % 4) + 1}`;
    $("beat").classList.toggle("accent", k >= 0 && k % 4 === 0);
  }
  requestAnimationFrame(showBeat);
}
requestAnimationFrame(showBeat);

// ---------- Codes: a WebRTC offer or answer, cut down to fit a small QR code ----------
// Only what the other phone needs: ICE name and password, the DTLS fingerprint,
// the DTLS role, and the host candidates (address and port).

function pack(desc) {
  const sdp = desc.sdp;
  const get = (k) => { const m = sdp.match(new RegExp(`^a=${k}:(.*)$`, "m")); return m ? m[1].trim() : ""; };
  const [algo, fp] = get("fingerprint").split(" ");
  if (algo.toLowerCase() !== "sha-256") throw new Error(`Fingerprint is ${algo}, expected sha-256`);
  const fp64 = btoa(String.fromCharCode(...fp.split(":").map((h) => parseInt(h, 16))));
  const cands = [...sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gim)].map((m) => `${m[1]} ${m[2]}`);
  return [desc.type === "offer" ? "O" : "A", get("ice-ufrag"), get("ice-pwd"), fp64, get("setup"), cands.join(",")].join("|");
}

function unpack(code) {
  const [kind, ufrag, pwd, fp64, setup, cands] = code.trim().split("|");
  if (!["O", "A"].includes(kind) || cands === undefined) throw new Error("This is not a sync test code");
  const fp = [...atob(fp64)].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()).join(":");
  const sdp = [
    "v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0", "a=msid-semantic: WMS",
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0",
    `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, "a=ice-options:trickle",
    `a=fingerprint:sha-256 ${fp}`, `a=setup:${setup}`, "a=mid:0", "a=sctp-port:5000", "a=max-message-size:262144",
    ...cands.split(",").filter(Boolean).map((c, i) => {
      const [addr, port] = c.split(" ");
      return `a=candidate:${i + 1} 1 udp ${2113937151 - i} ${addr} ${port} typ host`;
    }),
    "a=end-of-candidates", "",
  ].join("\r\n");
  return { type: kind === "O" ? "offer" : "answer", sdp };
}

// "2 addresses: 2 hidden (.local)" — mDNS names hide the real IP.
function describeCandidates(code) {
  const c = code.split("|")[5].split(",").filter(Boolean).map((x) => x.split(" ")[0]);
  const hidden = c.filter((a) => a.endsWith(".local")).length;
  return `${c.length} address${c.length === 1 ? "" : "es"}: ${hidden} hidden (.local), ${c.length - hidden} real${c.length - hidden ? ` (${c.filter((a) => !a.endsWith(".local")).join(", ")})` : ""}`;
}

function showCode(code) {
  info.myCode = describeCandidates(code);
  $("copyCode").onclick = () => navigator.clipboard.writeText(code).then(() => log("Code copied"));
  const qr = qrcode(0, "M");
  qr.addData(code, "Byte");
  qr.make();
  const n = qr.getModuleCount(), q = 4, cv = $("qr"), g = cv.getContext("2d");
  cv.width = cv.height = n + 2 * q;
  g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height);
  g.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect(c + q, r + q, 1, 1);
  cv.hidden = false;
  log(`My code: ${code.length} characters, QR ${n}×${n}. ${info.myCode}`);
}

// ---------- Getting the other phone's code: camera scan or paste ----------

let scanning = null;      // the camera stream while scanning

async function scanCode() {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
  scanning = stream;
  const cam = $("cam"), cv = document.createElement("canvas"), g = cv.getContext("2d", { willReadFrequently: true });
  cam.srcObject = stream; cam.hidden = false; $("qr").hidden = true;
  $("scan").textContent = "Cancel scan";
  await cam.play();
  try {
    while (scanning === stream) {
      await new Promise((r) => setTimeout(r, 100));
      if (!cam.videoWidth) continue;
      const s = Math.min(1, 720 / Math.max(cam.videoWidth, cam.videoHeight));
      cv.width = Math.round(cam.videoWidth * s); cv.height = Math.round(cam.videoHeight * s);
      g.drawImage(cam, 0, 0, cv.width, cv.height);
      const hit = jsQR(g.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: "dontInvert" });
      if (hit && hit.data) return hit.data;
    }
    return null;
  } finally {
    stream.getTracks().forEach((t) => t.stop());
    scanning = null;
    cam.hidden = true; cam.srcObject = null;
    $("scan").textContent = "Scan code";
  }
}

// Calls onCode with the other phone's code, from the camera or from a paste.
function askForCode(onCode) {
  const take = async (code) => {
    if (!code) return;
    try { await onCode(code.trim()); } catch (e) { log(`That code did not work: ${e.message}`); }
  };
  $("scan").onclick = async () => {
    if (scanning) { scanning = null; return; }        // the button says "Cancel scan"
    if (ctx) ctx.resume();
    try { await take(await scanCode()); } catch (e) { log(`Camera: ${e.message}`); }
  };
  $("paste").onclick = () => take(prompt("Paste the other phone's code"));
}

// ---------- Link ----------

async function newPeer() {
  if ($("realIp").checked) {
    // Safari shows the real IP to WebRTC only while the page may use the microphone.
    if (navigator.audioSession) navigator.audioSession.type = "auto";
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }); log("Microphone on: real IP shown"); }
    catch (e) { log(`Microphone refused: ${e.message}`); }
  }
  pc = new RTCPeerConnection({ iceServers: [] });     // no server: local network only
  pc.onconnectionstatechange = () => {
    log(`Link: ${pc.connectionState}`);
    if (pc.connectionState === "failed") {
      $("step").textContent = "No link. Reload both phones and try again with “Show real IP” on.";
      info.link = "failed";
    }
  };
}

async function waitForCandidates() {
  if (pc.iceGatheringState === "complete") return;
  await new Promise((ok) => {
    const t = setTimeout(ok, 3000);
    pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); ok(); } });
  });
}

function useChannel(channel) {
  dc = channel;
  dc.onopen = async () => {
    info.link = `open after ${ms((now() - info.pairStart) / 1000)} s`;
    log("Link open");
    if (mic) { mic.getTracks().forEach((t) => t.stop()); mic = null; if (navigator.audioSession) navigator.audioSession.type = "playback"; }
    $("pair").hidden = true;
    $("linked").hidden = false;
    $("leaderOnly").hidden = role !== "leader";
    await readLinkStats();
    if (role === "follower") setInterval(() => send({ k: "ping", t1: now() }), 100);
  };
  dc.onclose = () => { log("Link closed"); info.link = "closed"; stopClicks(); };
  dc.onmessage = (e) => onMessage(JSON.parse(e.data));
}

const send = (m) => { if (dc && dc.readyState === "open") dc.send(JSON.stringify(m)); };

// Which addresses the link really uses.
async function readLinkStats() {
  const stats = await pc.getStats();
  let pair = null;
  stats.forEach((s) => { if (s.type === "transport" && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId); });
  if (!pair) stats.forEach((s) => { if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") pair = s; });
  if (!pair) { info.path = "unknown"; return; }
  const side = (id) => { const c = stats.get(id); return c ? `${c.address || c.ip || "?"}:${c.port} (${c.candidateType})` : "?"; };
  info.path = `me ${side(pair.localCandidateId)} ↔ them ${side(pair.remoteCandidateId)}`;
  log(`Path: ${info.path}`);
}

// ---------- Messages ----------

function onMessage(m) {
  if (m.k === "ping") send({ k: "pong", t1: m.t1, t2: now() });
  else if (m.k === "pong") addPing(m);
  else if (m.k === "start") startClicks(m.at, m.bpm);
  else if (m.k === "stop") { stopClicks(); log("Click stopped"); }
}

// Clock offset from one ping: the leader read its clock (t2) about halfway
// between my send (t1) and my receive (t3). The error is at most rtt / 2,
// so the samples with the shortest round trip are the most exact.
function addPing({ t1, t2 }) {
  const t3 = now();
  pings.push({ at: t3, rtt: t3 - t1, off: t2 - (t1 + t3) / 2 });
  if (pings.length > 100) pings.shift();                   // the last 10 s
  const best = [...pings].sort((a, b) => a.rtt - b.rtt).slice(0, Math.max(3, pings.length >> 2));
  offset = median(best.map((p) => p.off));
  info.syncStart ??= t3;
  if (firstOffset === null && t3 - info.syncStart > 5000) firstOffset = { off: offset, at: t3 };
}

// ---------- Screen ----------

function showStats() {
  const out = [`Role: ${role || "not chosen"}`];
  if (info.myCode) out.push(`My code: ${info.myCode}`);
  if (info.theirCode) out.push(`Their code: ${info.theirCode}`);
  if (info.link) out.push(`Link: ${info.link}`);
  if (info.path) out.push(`Path: ${info.path}`);
  if (role === "follower" && pings.length) {
    const best = [...pings].sort((a, b) => a.rtt - b.rtt).slice(0, Math.max(3, pings.length >> 2));
    const spread = Math.max(...best.map((p) => p.off)) - Math.min(...best.map((p) => p.off));
    out.push(
      `Clock: leader − me = ${ms(offset)} ms (${pings.length} pings, last 10 s)`,
      `Round trip: best ${ms(best[0].rtt)} ms, median ${ms(median(pings.map((p) => p.rtt)))} ms`,
      `Clock error: at most ±${ms(best[0].rtt / 2)} ms, best pings spread ${ms(spread)} ms`,
    );
    const mins = firstOffset ? (now() - firstOffset.at) / 60000 : 0;
    if (mins >= 1) {                                // too noisy before a minute
      const drift = offset - firstOffset.off;
      out.push(`Clock drift: ${ms(drift)} ms in ${ms(mins)} min (${ms(drift / (mins * 60000) * 1e6, 0)} ppm)`);
    }
  }
  if (ctx) {
    out.push(`Audio: ${ctx.state}, ${ctx.sampleRate} Hz, ${audioMethod}, base latency ${ms(ctx.baseLatency * 1000)} ms, output latency ${ms((ctx.outputLatency || 0) * 1000)} ms`);
  }
  out.push(`Phone: ${navigator.userAgent}`);
  $("stats").textContent = out.join("\n");
}
setInterval(showStats, 500);

$("copyResult").onclick = () => {
  showStats();
  navigator.clipboard.writeText(`${$("stats").textContent}\n\nLog:\n${lines.join("\n")}`).then(() => log("Result copied"));
};

$("testSound").onclick = async () => {
  await initAudio();
  click(ctx.currentTime + 0.05, true);
};

// ---------- Roles ----------

// Leader: make a code, show it, then read the follower's answer code.
$("leader").onclick = async () => {
  role = "leader";
  await begin();
  await newPeer();
  useChannel(pc.createDataChannel("sync"));
  await pc.setLocalDescription(await pc.createOffer());
  await waitForCandidates();
  showCode(pack(pc.localDescription));
  $("step").textContent = "1. Follower: scan this code. 2. Then tap Scan code here and scan the follower's code.";
  askForCode(async (code) => {
    const desc = unpack(code);
    if (desc.type !== "answer") throw new Error("This is a leader code. Scan the follower's code.");
    info.theirCode = describeCandidates(code);
    log(`Their code: ${info.theirCode}`);
    await pc.setRemoteDescription(desc);
    $("qr").hidden = true;
    $("step").textContent = "Linking…";
  });
};

// Follower: read the leader's code, then show an answer code for the leader.
$("follower").onclick = async () => {
  role = "follower";
  await begin();
  $("step").textContent = "Tap Scan code and scan the leader's code.";
  askForCode(async (code) => {
    const desc = unpack(code);
    if (desc.type !== "offer") throw new Error("This is a follower code. Scan the leader's code.");
    info.theirCode = describeCandidates(code);
    log(`Their code: ${info.theirCode}`);
    await newPeer();
    pc.ondatachannel = (e) => useChannel(e.channel);
    await pc.setRemoteDescription(desc);
    await pc.setLocalDescription(await pc.createAnswer());
    await waitForCandidates();
    showCode(pack(pc.localDescription));
    $("step").textContent = "Leader: scan this code. The link opens by itself.";
    $("scan").hidden = $("paste").hidden = true;
  });
};

async function begin() {
  info.pairStart = now();
  $("start").hidden = true;
  $("pair").hidden = false;
  log(`Role: ${role}`);
  if (navigator.wakeLock) navigator.wakeLock.request("screen").catch(() => {});
  await initAudio();
}

$("play").onclick = () => {
  initAudio();
  if (play) {
    stopClicks();
    send({ k: "stop" });
    $("play").textContent = "Start"; $("play").classList.remove("stop");
    return;
  }
  const bpm = Math.min(300, Math.max(30, Number($("bpm").value) || 120));
  const at = now() + 1000;                     // leaves time for the message to arrive
  send({ k: "start", at, bpm });
  startClicks(at, bpm);
  $("play").textContent = "Stop"; $("play").classList.add("stop");
};
