// Plays a stream of clicks with Web Audio. Clicks are scheduled a little ahead,
// so timing stays exact even when the screen is busy.

const AHEAD = 0.25;       // seconds of clicks scheduled in advance
const TICK = 25;          // ms between scheduling rounds
const COUNT_IN_PITCH = 2 ** (5 / 12);   // count-in clicks: 5 semitones higher

export class Player {
  ctx = null;
  buffers = {};
  gain = null;
  volume = 0.8;
  playing = false;
  queue = [];             // scheduled clicks not yet shown: {at, click, source}
  shown = null;           // the click heard last

  // Call from a tap: browsers only allow audio after a user gesture.
  async init() {
    if (this.ctx) return this.ctx.resume();
    // iPhone: play even when the side switch is on silent (Safari 16.4+)
    if (navigator.audioSession) navigator.audioSession.type = "playback";
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    this.gain = this.ctx.createGain();
    this.gain.connect(this.ctx.destination);
    this.setVolume(this.volume);
    const load = async (name) => {
      const data = await (await fetch(`sounds/${name}.wav`)).arrayBuffer();
      return this.ctx.decodeAudioData(data);
    };
    [this.buffers.accent, this.buffers.normal] = await Promise.all([load("accent"), load("normal")]);
    await this.ctx.resume();
  }

  setVolume(v) {
    this.volume = v;
    if (this.gain) this.gain.gain.value = v * v;   // squared: the slider feels even
  }

  // clicks: an iterator from song.js. onEnd runs after the last click of a song that ends.
  start(clicks, onEnd) {
    this.stop();
    this.playing = true;
    this.clicks = clicks;
    this.onEnd = onEnd;
    this.t0 = this.ctx.currentTime + 0.15;
    this.next = clicks.next();
    this.endAt = null;
    this.timer = setInterval(() => this.schedule(), TICK);
    this.schedule();
  }

  schedule() {
    const now = this.ctx.currentTime;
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
