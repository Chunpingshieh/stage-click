// Plays a stream of clicks with Web Audio. Clicks are scheduled a little ahead,
// so timing stays exact even when the screen is busy.

const AHEAD = 0.25;       // seconds of clicks scheduled in advance
const TICK = 25;          // ms between scheduling rounds
const COUNT_IN_PITCH = 2 ** (5 / 12);   // count-in clicks: 5 semitones higher
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

export class Player {
  ctx = null;
  buffers = {};
  gain = null;
  volume = 0.8;
  playing = false;
  queue = [];             // scheduled clicks not yet shown: {at, click, source}
  shown = null;           // the click heard last
  maps = [];              // last readings of "audio clock − performance clock", s
  onState = null;         // runs when the sound turns on or off
  log = () => {};         // the app sets this: one line of what happened

  stuck = false;          // the state says "running", but the audio clock stands still
  wokeAt = null;          // when a tap last tried to turn the sound on, while it stayed off
  away = false;           // the screen was hidden since this audio was made

  get running() { return !!this.ctx && this.ctx.state === "running" && !this.stuck; }

  // Makes the sound ready, still off. Works without a tap (a phone that rejoins the band by itself).
  create() {
    if (this.ctx) return;
    // iPhone: play even when the side switch is on silent (Safari 16.4+)
    const session = navigator.audioSession;
    if (session) {
      session.type = "playback";
      // the phone's sound link for the whole app: active, inactive or interrupted. Log it: it shows why the sound breaks.
      session.addEventListener("statechange", () => this.log(`audio session ${session.state}`));
    }
    this.open();
    setInterval(() => { this.watchClock(); this.readAudioClock(); }, 100);
    // iPhone: back from another app, the sound can stay "interrupted". Suspend and resume often brings it back.
    // iPhone: two apps that both hold the sound fight over it, and one goes silent (two copies of this app, for one).
    // So with no song playing, let go of the sound when the screen hides. The next tap makes new audio (see wake).
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.away = true;
        if (!this.playing && this.buffers.normal) this.ctx.close().catch(() => {});
      }
      else if (this.ctx.state !== "running" && this.ctx.state !== "closed") this.kick();
    });
    const load = async (name) => {
      const data = await (await fetch(`sounds/${name}.wav`)).arrayBuffer();
      return this.ctx.decodeAudioData(data);
    };
    this.loading = Promise.all([load("accent"), load("normal")]).then(([a, n]) => { this.buffers.accent = a; this.buffers.normal = n; });
  }

  open() {
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    this.gain = this.ctx.createGain();
    this.gain.connect(this.ctx.destination);
    this.setVolume(this.volume);
    this.stuck = false;
    this.away = false;
    this.clockAt = { t: -1, ms: 0 };
    // the audio clock jumps when the sound stops and starts again: measure it anew
    this.ctx.onstatechange = () => { this.maps = []; if (this.onState) this.onState(); };
  }

  // iPhone: back from another app, the state can say "running" while the audio clock stands still, and no sound comes out.
  watchClock() {
    const t = this.ctx.currentTime, ms = performance.now();
    if (t !== this.clockAt.t || this.ctx.state !== "running" || document.hidden) this.clockAt = { t, ms };
    const stuck = ms - this.clockAt.ms > 1000;
    if (this.running) this.wokeAt = null;
    if (stuck === this.stuck) return;
    this.stuck = stuck;
    this.log(stuck ? "sound stuck: the audio clock stands still" : "audio clock moves again");
    if (stuck) this.kick();
    if (this.onState) this.onState();
  }

  kick() {
    this.log(`sound ${this.ctx.state}: suspend and resume`);
    const ctx = this.ctx;
    ctx.suspend().then(() => ctx.resume()).catch(() => {});
  }

  // Call from a tap: browsers only turn the sound on after a user gesture.
  async init() {
    this.create();
    const woken = this.wake();    // before any wait, while the tap still counts
    await this.loading;
    // iPhone: resume can hang for good after a switch to another app. Do not wait for it:
    // the clicks start when the sound comes back, and the next tap makes new audio (see wake).
    await Promise.race([woken, new Promise((ok) => setTimeout(ok, 300))]);
  }

  // iPhone: sound turns on only inside a tap. Resume, and play a silent sound right away.
  // When the sound stays off after an earlier tap, or its clock stands still, make new audio instead.
  // iPhone: back on screen, the sound can say "running" with a moving clock and still be silent.
  // Nothing shows it, so the first tap after the screen was hidden always makes new audio.
  wake() {
    const ms = performance.now();
    if (this.away || (!this.running && (this.stuck || (this.wokeAt !== null && ms - this.wokeAt > 500)))) this.renew();
    if (!this.running && this.wokeAt === null) this.wokeAt = ms;
    const src = this.ctx.createBufferSource();
    src.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
    src.connect(this.ctx.destination);
    src.start();
    return this.ctx.resume();
  }

  // Throws away audio that will not turn on, and makes new audio. A song that plays goes on.
  renew() {
    const old = this.ctx;
    this.log(`sound ${old.state}${this.stuck ? ", stuck" : ""}${this.away ? ", screen was hidden" : ""}: make new audio`);
    old.onstatechange = null;
    for (const q of this.queue) { try { q.src.stop(); } catch {} }
    old.close().catch(() => {});
    // iPhone: new audio can stay silent while the app's sound link is broken. Setting its type again may reset it.
    const session = navigator.audioSession;
    if (session) { try { session.type = "auto"; session.type = "playback"; } catch {} }
    this.open();
    this.wokeAt = null;
    this.maps = [];
    if (!this.playing) return;
    // Clicks handed to the old audio are lost. Without a band, the song goes on from where the sound stopped.
    // In a band, schedule() finds the first click again from the band clock.
    if (!this.at) this.t0 += this.ctx.currentTime - old.currentTime;
    if (this.endAt !== null) this.endAt = this.ctx.currentTime + 0.5;
    this.queue = [];
  }

  // The audio clock and performance.now() run apart a little, so keep measuring.
  // getOutputTimestamp says when a moment of the audio clock reaches the ear,
  // so phones with a different output delay still click together.
  // A timestamp far from the rough estimate is wrong (it happens on some phones): use the estimate.
  measure() {
    const est = this.ctx.currentTime - (performance.now() / 1000 + (this.ctx.outputLatency || this.ctx.baseLatency || 0));
    const ts = this.ctx.getOutputTimestamp && this.ctx.getOutputTimestamp();
    if (!ts || !(ts.performanceTime > 0)) { this.gap = null; return est; }
    const map = ts.contextTime - ts.performanceTime / 1000;
    this.gap = map - est;
    return Math.abs(this.gap) < 0.1 ? map : est;
  }
  readAudioClock() {
    if (!this.running) return;
    this.maps.push(this.measure());
    if (this.maps.length > 21) this.maps.shift();
  }

  // A time on the performance clock (ms) → the audio clock time (s) heard at that moment.
  audioTime(ms) {
    return ms / 1000 + (this.maps.length ? median(this.maps) : this.measure());
  }

  setVolume(v) {
    this.volume = v;
    if (this.gain) this.gain.gain.value = v * v;   // squared: the slider feels even
  }

  // clicks: an iterator from song.js. onEnd runs after the last click of a song that ends.
  // at (band only): a function giving the moment of the first click on the
  // performance clock (ms). It is asked again on every round, so it can follow the band clock.
  start(clicks, onEnd, at = null) {
    this.stop();
    this.playing = true;
    this.clicks = clicks;
    this.onEnd = onEnd;
    this.at = at;
    this.t0 = this.ctx.currentTime + 0.15;
    this.t0Set = false;
    this.next = clicks.next();
    this.endAt = null;
    this.timer = setInterval(() => this.schedule(), TICK);
    this.schedule();
  }

  schedule() {
    const now = this.ctx.currentTime;
    if (this.at) {
      // The first click moves when the band clock or the audio clock jumps. Log it: it shows why phones sound apart.
      const t0 = this.audioTime(this.at());
      if (this.running && this.t0Set && Math.abs(t0 - this.t0) > 0.005) this.log(`click time jumped ${((t0 - this.t0) * 1000).toFixed(1)} ms`);
      this.t0 = t0; this.t0Set = this.running;
    }
    while (!this.next.done && this.t0 + this.next.value.t < now + AHEAD) {
      const click = this.next.value, at = this.t0 + click.t;
      if (at < now - 0.03) {
        // Late (the phone paused us): skip it instead of playing a burst of old clicks.
        this.next = this.clicks.next();
        continue;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = click.accent ? this.buffers.accent : this.buffers.normal;
      if (click.countIn) src.playbackRate.value = COUNT_IN_PITCH;
      src.connect(this.gain);
      src.start(at);
      this.queue.push({ at, click, src });
      this.next = this.clicks.next();
      if (this.next.done) this.endAt = at + 0.5;
    }
    if (this.endAt !== null && now > this.endAt) {
      const onEnd = this.onEnd;
      this.stop();
      if (onEnd) onEnd();
    }
  }

  stop() {
    clearInterval(this.timer);
    for (const q of this.queue) { try { q.src.stop(); } catch {} }
    this.queue = [];
    this.shown = null;
    this.playing = false;
  }

  // The click you hear right now (for the screen), or null. A count-in on top of other clicks (layer) is not shown.
  current() {
    if (!this.ctx) return null;
    const now = this.ctx.currentTime;
    while (this.queue.length && this.queue[0].at <= now) {
      const { click } = this.queue.shift();
      if (!click.layer) this.shown = click;
    }
    return this.shown;
  }
}
