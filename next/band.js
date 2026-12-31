// Band: several phones play one click together.
// - The leader's phone starts and stops songs. Follower phones play what the leader starts.
// - Link: a WebRTC data channel, straight between phones. On the same Wi-Fi
//   (best: the leader's Personal Hotspot) it is fastest; with internet it can also
//   cross networks (room Wi-Fi, 4G) with the help of a public STUN server.
//   No server carries the clicks.
// - To open a link, the phones swap a short code. With internet, the relay passes it
//   (no taps). With no internet for 6 s (or no band code), the leader scans the
//   follower's QR code and the follower scans the leader's answer.
// - Clock: a follower pings the leader 10 times a second to learn
//   "leader clock − my clock". Times sent between phones are on the leader's clock.

import { Relay } from "./relay.js";

const now = () => performance.now();          // ms, this phone's clock
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const newId = () => Math.random().toString(36).slice(2, 8);

// ---- codes: a WebRTC offer or answer, cut down to fit a small QR code
// Only what the other phone needs: ICE name and password, the DTLS fingerprint and
// role, the addresses, and the follower's id. An address is "ip port" on this
// network, or "s ip port" on the internet (found with STUN).
export function pack(desc, id) {
  const sdp = desc.sdp;
  const get = (k) => { const m = sdp.match(new RegExp(`^a=${k}:(.*)$`, "m")); return m ? m[1].trim() : ""; };
  const [algo, fp] = get("fingerprint").split(" ");
  if (algo.toLowerCase() !== "sha-256") throw new Error(`Fingerprint is ${algo}, expected sha-256`);
  const fp64 = btoa(String.fromCharCode(...fp.split(":").map((h) => parseInt(h, 16))));
  const cands = [...sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ (host|srflx)/gim)]
    .map((m) => (m[3] === "host" ? `${m[1]} ${m[2]}` : `s ${m[1]} ${m[2]}`));
  return [desc.type === "offer" ? "O" : "A", get("ice-ufrag"), get("ice-pwd"), fp64, get("setup"), cands.join(","), id].join("|");
}

export function unpack(code) {
  const [kind, ufrag, pwd, fp64, setup, cands, id] = code.trim().split("|");
  if (!["O", "A"].includes(kind) || !id) throw new Error("This is not a Stage Click band code");
  const fp = [...atob(fp64)].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()).join(":");
  const sdp = [
    "v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0", "a=msid-semantic: WMS",
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0",
    `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, "a=ice-options:trickle",
    `a=fingerprint:sha-256 ${fp}`, `a=setup:${setup}`, "a=mid:0", "a=sctp-port:5000", "a=max-message-size:262144",
    ...cands.split(",").filter(Boolean).map((c, i) => {
      const parts = c.split(" ");
      if (parts[0] === "s") return `a=candidate:${i + 1} 1 udp ${1677729535 - i} ${parts[1]} ${parts[2]} typ srflx raddr 0.0.0.0 rport 0`;
      return `a=candidate:${i + 1} 1 udp ${2113937151 - i} ${parts[0]} ${parts[1]} typ host`;
    }),
    "a=end-of-candidates", "",
  ].join("\r\n");
  return { type: kind === "O" ? "offer" : "answer", sdp, id, ufrag };
}

// STUN: a public server that tells a phone its internet address, so phones on
// different networks can find each other. With no internet it is skipped.
// Log how the link goes: "host" is straight over this Wi-Fi, "srflx" is over the internet.
async function route(pc, log) {
  try {
    const stats = await pc.getStats();
    for (const s of stats.values()) {
      if (s.type !== "candidate-pair" || !s.nominated || s.state !== "succeeded") continue;
      const local = stats.get(s.localCandidateId), remote = stats.get(s.remoteCandidateId);
      log(`route ${local && local.candidateType} → ${remote && remote.candidateType}, rtt ${s.currentRoundTripTime != null ? (s.currentRoundTripTime * 1000).toFixed(0) + " ms" : "?"}`);
    }
  } catch {}
}

const newLink = () => new RTCPeerConnection({ iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }] });

async function waitForAddresses(pc) {
  if (pc.iceGatheringState === "complete") return;
  await new Promise((ok) => {
    const t = setTimeout(ok, 3000);
    pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); ok(); } });
  });
}

// The relay topic: made from the band code, so the code itself is not sent.
async function topicFor(code) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("stage-click band " + code));
  return "stage-click/" + [...new Uint8Array(hash)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class Band {
  role = null;            // "leader", "follower" or null
  relayUp = false;        // the relay is reachable (internet)
  offline = false;        // no internet for 6 s, or no band code: link by scanning codes
  code = "";              // my code to show as a QR: follower = offer, leader = last answer
  onChange = () => {};    // something on the band screen changed
  onMessage = () => {};   // follower: a message from the leader
  onJoin = () => {};      // leader: a follower linked (gets the peer)

  // leader
  peers = new Map();      // follower id → {pc, dc, ufrag, err}

  // follower
  id = null; pc = null; dc = null;
  pings = [];             // last 10 s: {at, rtt, off}
  sent = 0;               // pings sent on this link
  offset = 0;             // leader clock − my clock, ms
  err = null;             // clock error, ± ms (null: no link yet)
  offerAt = 0;            // when this phone started looking for the leader
  log = () => {};         // the app sets this: one line of what happened

  // ---- shared
  // Looking for the leader for 20 s or more: probably not on a network that links.
  get stuck() { return this.role === "follower" && !this.linked && this.offerAt > 0 && now() - this.offerAt > 20000; }

  // Now on the leader's clock, in ms.
  now() { return now() + (this.role === "follower" ? this.offset : 0); }

  get linked() { return this.role === "follower" ? !!(this.dc && this.dc.readyState === "open") : this.openPeers().length > 0; }

  async startRelay(bandCode) {
    if (!bandCode) { this.offline = true; return; }
    const topic = await topicFor(bandCode);
    if (!this.role) return;
    this.waitForRelay();
    this.relay = new Relay(topic, (text) => {
      let m; try { m = JSON.parse(text); } catch { return; }
      this.onRelay(m);
    }, (up) => {
      if (up !== this.relayUp) this.log(up ? "relay up" : "relay down");
      this.relayUp = up;
      if (up) { this.offline = false; clearTimeout(this.offlineTimer); this.onRelayUp(); } else this.waitForRelay();
      this.onChange();
    });
  }

  // No relay for 6 s: the phones need the QR codes.
  waitForRelay() {
    clearTimeout(this.offlineTimer);
    this.offlineTimer = setTimeout(() => {
      if (this.relayUp || !this.role) return;
      this.log("no internet: link by scanning codes");
      this.offline = true;
      this.onChange();
    }, 6000);
  }

  leave() {
    if (this.role) this.log("leave band");
    if (this.role === "leader") {
      this.send({ k: "bye" });
      for (const p of this.peers.values()) p.pc.close();
      this.peers.clear();
    }
    if (this.pc) this.pc.close();
    clearInterval(this.pingTimer); clearTimeout(this.retry);
    if (this.relay) this.relay.close();
    this.relay = null; this.relayUp = false; this.offline = false;
    clearTimeout(this.slowTimer); clearTimeout(this.offlineTimer);
    this.role = null; this.pc = this.dc = null; this.code = ""; this.err = null; this.offerAt = 0;
    this.onChange();
  }

  onRelay(m) {
    if (this.role === "leader" && m.k === "offer") this.accept(m.code).catch(() => {});
    if (this.role === "follower") {
      if (m.k === "lead" && !this.linked && this.code) this.relay.send(JSON.stringify({ k: "offer", code: this.code }));
      if (m.k === "answer" && m.code.endsWith("|" + this.id)) this.useAnswer(m.code).catch(() => {});
    }
  }

  onRelayUp() {
    if (this.role === "leader") this.relay.send(JSON.stringify({ k: "lead" }));
    if (this.role === "follower" && !this.linked && this.code) this.relay.send(JSON.stringify({ k: "offer", code: this.code }));
  }

  // A scanned QR code: the leader scans a follower's offer, a follower scans the leader's answer.
  async useCode(code) {
    const d = unpack(code);
    if (this.role === "leader") {
      if (d.type !== "offer") throw new Error("This is a leader's code. Scan a follower's code.");
      await this.accept(code);
    } else {
      if (d.type !== "answer") throw new Error("This is a follower's code. Scan the leader's code.");
      if (d.id !== this.id) throw new Error("This code was made for another phone. Ask the leader to scan your code again.");
      await this.useAnswer(code);
    }
  }

  // ---- leader
  async lead(bandCode) {
    this.leave();
    this.log("start band");
    this.role = "leader";
    this.onChange();
    await this.startRelay(bandCode);
  }

  openPeers() { return [...this.peers.values()].filter((p) => p.dc && p.dc.readyState === "open"); }

  // A follower's offer, from the relay or a scan: answer it.
  async accept(code) {
    const d = unpack(code);
    const old = this.peers.get(d.id);
    if (old && old.ufrag === d.ufrag) return;            // the same offer again
    if (old) old.pc.close();
    const pc = newLink();
    const peer = { id: d.id, pc, dc: null, ufrag: d.ufrag, err: null };
    this.peers.set(d.id, peer);
    this.log(`offer from ${d.id}: answering`);
    const drop = () => { if (this.peers.get(d.id) === peer) { this.log(`${d.id} dropped`); this.peers.delete(d.id); this.onChange(); } };
    pc.onconnectionstatechange = () => { this.log(`${d.id} link ${pc.connectionState}`); if (["failed", "closed"].includes(pc.connectionState)) drop(); };
    pc.ondatachannel = (e) => {
      peer.dc = e.channel;
      peer.dc.onopen = () => { this.log(`${d.id} linked`); route(pc, this.log); if (this.code.endsWith("|" + d.id)) this.code = ""; this.onJoin(peer); this.onChange(); };
      peer.dc.onclose = drop;
      peer.dc.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.k === "ping") peer.dc.send(JSON.stringify({ k: "pong", t1: m.t1, t2: now() }));
        if (m.k === "state") { peer.err = m.err; this.onChange(); }
      };
    };
    await pc.setRemoteDescription(d);
    await pc.setLocalDescription(await pc.createAnswer());
    await waitForAddresses(pc);
    const answer = pack(pc.localDescription, d.id);
    if (this.relay) this.relay.send(JSON.stringify({ k: "answer", code: answer }));
    this.code = answer;                                   // shown as a QR for the follower to scan
    this.onChange();
  }

  // Leader: send to every linked follower, or to one.
  send(m, peer = null) {
    const text = JSON.stringify(m);
    for (const p of peer ? [peer] : this.openPeers()) { try { p.dc.send(text); } catch {} }
  }

  // ---- follower
  async follow(bandCode) {
    this.leave();
    this.log("join band");
    this.role = "follower";
    this.onChange();
    await this.startRelay(bandCode);
    await this.offer();
  }

  // Make a new link and its code; the relay passes it, and it shows as a QR.
  async offer() {
    if (this.role !== "follower") return;
    if (this.pc) this.pc.close();
    clearInterval(this.pingTimer);
    this.id = newId(); this.pings = []; this.sent = 0; this.err = null;
    this.log(`new link ${this.id}`);
    if (!this.offerAt) this.offerAt = now();
    clearTimeout(this.slowTimer);
    // Not linked after 20 s: show "can't link", and with internet try again with fresh
    // addresses (the phone may have moved to the hotspot). With no internet the QR stays.
    this.slowTimer = setTimeout(() => { if (this.relayUp) this.offer(); this.onChange(); }, 20000);
    const pc = newLink();
    this.pc = pc;
    const dc = pc.createDataChannel("band");
    this.dc = dc;
    const lost = () => {
      if (this.pc !== pc) return;
      this.log(`link lost (${pc.connectionState}, channel ${dc.readyState})`);
      clearInterval(this.pingTimer);
      this.err = null;
      this.onMessage({ k: "lost" });
      this.onChange();
      clearTimeout(this.retry);
      this.retry = setTimeout(() => this.offer(), 1000);  // try again by itself
    };
    pc.onconnectionstatechange = () => { this.log(`link ${pc.connectionState}`); if (pc.connectionState === "failed") lost(); };
    dc.onopen = () => {
      this.log("linked to the leader"); route(pc, this.log);
      this.code = ""; this.offerAt = 0; clearTimeout(this.slowTimer);
      this.pingTimer = setInterval(() => this.ping(), 100);
      this.onChange();
    };
    dc.onclose = lost;
    dc.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.k === "pong") this.addPing(m);
      else this.onMessage(m);
    };
    await pc.setLocalDescription(await pc.createOffer());
    await waitForAddresses(pc);
    if (this.pc !== pc) return;
    this.code = pack(pc.localDescription, this.id);
    if (this.relay) this.relay.send(JSON.stringify({ k: "offer", code: this.code }));
    this.onChange();
  }

  async useAnswer(code) {
    if (!this.pc || this.pc.signalingState !== "have-local-offer") return;   // already have one
    await this.pc.setRemoteDescription(unpack(code));
  }

  ping() {
    if (this.dc.readyState !== "open") return;
    this.dc.send(JSON.stringify({ k: "ping", t1: now() }));
    // once a second, tell the leader how well this phone is in sync, and update the screen
    if (++this.sent % 10 === 0 && this.err !== null) {
      this.dc.send(JSON.stringify({ k: "state", err: this.err }));
      this.onChange();
    }
  }

  // Clock offset from one ping: the leader read its clock (t2) about halfway
  // between my send (t1) and my receive (t3). The error is at most rtt / 2,
  // so the pings with the shortest round trip are the most exact.
  addPing({ t1, t2 }) {
    const t3 = now();
    this.pings.push({ at: t3, rtt: t3 - t1, off: t2 - (t1 + t3) / 2 });
    if (this.pings.length > 100) this.pings.shift();      // the last 10 s
    const best = [...this.pings].sort((a, b) => a.rtt - b.rtt).slice(0, Math.max(3, this.pings.length >> 2));
    const before = this.offset;
    this.offset = median(best.map((p) => p.off));
    const first = this.err === null;
    if (!first && Math.abs(this.offset - before) > 5) this.log(`clock jumped ${(this.offset - before).toFixed(1)} ms`);
    this.err = Math.round(best[0].rtt / 2 * 10) / 10;
    if (first) { this.log(`clock: offset ${this.offset.toFixed(1)} ms ±${this.err}`); this.onChange(); }
  }
}
