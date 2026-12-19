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

  get running() { return !!this.ctx && this.ctx.state === "running"; }

  // Makes the sound ready, still off. Works without a tap (a phone that rejoins the band by itself).
  create() {
    if (this.ctx) return;
    // iPhone: play even when the side switch is on silent (Safari 16.4+)
    if (navigator.audioSession) navigator.audioSession.type = "playback";
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    this.gain = this.ctx.createGain();
    this.gain.connect(this.ctx.destination);
    this.setVolume(this.volume);
    // the audio clock jumps when the sound stops and starts again: measure it anew
    this.ctx.onstatechange = () => { this.maps = []; if (this.onState) this.onState(); };
    setInterval(() => this.readAudioClock(), 100);
    const load = async (name) => {
      const data = await (await fetch(`sounds/${name}.wav`)).arrayBuffer();
      return this.ctx.decodeAudioData(data);
    };
    this.loading = Promise.all([load("accent"), load("normal")]).then(([a, n]) => { this.buffers.accent = a; this.buffers.normal = n; });
  }

  // Call from a tap: browsers only turn the sound on after a user gesture.
  async init() {
    this.create();
    const woken = this.wake();    // before any wait, while the tap still counts
    await this.loading;
    await woken;
  }

  // iPhone: sound turns on only inside a tap. Resume, and play a silent sound right away.
  wake() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
    src.connect(this.ctx.destination);
    src.start();
    return this.ctx.resume();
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

  // The click you hear right now (for the screen), or null.
  current() {
    if (!this.ctx) return null;
    const now = this.ctx.currentTime;
    while (this.queue.length && this.queue[0].at <= now) this.shown = this.queue.shift().click;
    return this.shown;
  }
}
