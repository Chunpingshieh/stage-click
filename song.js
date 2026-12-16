// Set list file: check it, and turn a song into click times.
// The file format is described in README.md.

// "5x3 6 r2" -> [{beats: 5, rest: 0}, {beats: 5, rest: 0}, {beats: 5, rest: 0}, {beats: 6, rest: 2}]
export function parseBars(text) {
  const bars = [];
  for (const token of String(text).trim().split(/\s+/)) {
    let m;
    if ((m = token.match(/^(\d+)(?:x(\d+))?$/))) {
      const beats = Number(m[1]), times = m[2] ? Number(m[2]) : 1;
      if (beats < 1 || times < 1) throw new Error(`"${token}" must be at least 1`);
      for (let i = 0; i < times; i++) bars.push({ beats, rest: 0 });
    } else if ((m = token.match(/^r(\d+(?:\.\d+)?)$/))) {
      if (!bars.length) throw new Error(`"${token}": a rest must come after a bar`);
      bars[bars.length - 1].rest += Number(m[1]);
    } else {
      throw new Error(`"${token}" is not a bar. Use 4, 4x8 or r2`);
    }
  }
  if (!bars.length) throw new Error("no bars");
  return bars;
}

export const isSteady = (song) => !song.parts;

function checkBpm(bpm, where) {
  if (typeof bpm !== "number" || !(bpm >= 20 && bpm <= 600)) throw new Error(`${where}: bpm must be a number from 20 to 600`);
}

// Throws an Error that says which song and part is wrong.
export function checkSetlist(data) {
  if (!data || !Array.isArray(data.songs)) throw new Error('The file needs a "songs" list');
  data.songs.forEach((song, i) => {
    const where = `Song ${i + 1} (${song && song.name})`;
    if (!song || typeof song.name !== "string" || !song.name.trim()) throw new Error(`Song ${i + 1}: needs a "name"`);
    if (isSteady(song)) {
      checkBpm(song.bpm, where);
      if (!Number.isInteger(song.beats) || song.beats < 1 || song.beats > 32) throw new Error(`${where}: "beats" must be a whole number from 1 to 32`);
      return;
    }
    if (!Array.isArray(song.parts) || !song.parts.length) throw new Error(`${where}: "parts" must be a list`);
    if (song.countIn !== undefined) {
      try { parseBars(song.countIn); } catch (e) { throw new Error(`${where}, countIn: ${e.message}`); }
    }
    song.parts.forEach((p, j) => {
      const pw = `${where}, part ${j + 1}${p && p.name ? ` (${p.name})` : ""}`;
      checkBpm(p.bpm, pw);
      if (p.to !== undefined) checkBpm(p.to, pw + ', "to"');
      try { parseBars(p.bars); } catch (e) { throw new Error(`${pw}: ${e.message}`); }
    });
  });
  return data;
}

// Parts you can jump to: the ones with a name.
export function sections(song) {
  if (isSteady(song)) return [];
  return song.parts.map((p, index) => ({ name: p.name, index, bpm: p.bpm })).filter((s) => s.name);
}

// Every click of the song, in order: {t, accent, countIn, part, bar, beat, beats, bpm}.
// t is in seconds from the first click. A steady song never ends.
//   from:        part to start at (0 = the start)
//   countInBars: count-in for songs without their own (when starting from 0)
// Starting at a later part always gives 1 count-in bar at that part's tempo.
export function* clicks(song, { from = 0, countInBars = 1 } = {}) {
  const steady = isSteady(song);
  const firstBpm = steady ? song.bpm : song.parts[from].bpm;
  const firstBeats = steady ? song.beats : parseBars(song.parts[from].bars)[0].beats;
  let countIn;
  if (from > 0) countIn = [{ beats: firstBeats, rest: 0 }];
  else if (!steady && song.countIn !== undefined) countIn = parseBars(song.countIn);
  else countIn = Array.from({ length: countInBars }, () => ({ beats: firstBeats, rest: 0 }));

  let t = 0;
  for (const bar of countIn) {
    for (let beat = 0; beat < bar.beats; beat++) {
      yield { t, accent: beat === 0, countIn: true, part: -1, bar: 0, beat, beats: bar.beats, bpm: firstBpm };
      t += 60 / firstBpm;
    }
    t += (bar.rest * 60) / firstBpm;
  }

  if (steady) {
    for (let bar = 1; ; bar++) {
      for (let beat = 0; beat < song.beats; beat++) {
        yield { t, accent: beat === 0, countIn: false, part: 0, bar, beat, beats: song.beats, bpm: song.bpm };
        t += 60 / song.bpm;
      }
    }
  }

  let bar = 1;
  for (let j = 0; j < from; j++) bar += parseBars(song.parts[j].bars).length;
  for (let j = from; j < song.parts.length; j++) {
    const p = song.parts[j];
    const bars = parseBars(p.bars);
    const n = bars.reduce((s, b) => s + b.beats, 0);
    const to = p.to === undefined ? p.bpm : p.to;
    // a ramp changes the bpm evenly per click, from bpm (first click) to "to" (last click)
    const bpmAt = (i) => (n > 1 ? p.bpm + ((to - p.bpm) * i) / (n - 1) : p.bpm);
    let i = 0;
    for (const b of bars) {
      for (let beat = 0; beat < b.beats; beat++, i++) {
        const bpm = bpmAt(i);
        yield { t, accent: beat === 0, countIn: false, part: j, bar, beat, beats: b.beats, bpm };
        t += 60 / bpm;
      }
      t += (b.rest * 60) / bpmAt(i - 1);
      bar++;
    }
  }
}

// One line per song and per part, so the saved file stays easy to read.
export function formatSetlist(data) {
  const j = (x) => JSON.stringify(x);
  const songs = data.songs.map((s) => {
    if (isSteady(s)) return "  " + j(s);
    const { parts, ...head } = s;
    const h = j(head).slice(0, -1);
    return `  ${h}, "parts": [\n${parts.map((p) => "    " + j(p)).join(",\n")}\n  ]}`;
  });
  const { songs: _, ...rest } = data;
  const top = j(rest).slice(1, -1);
  return `{${top ? top + ", " : ""}"songs": [\n${songs.join(",\n")}\n]}\n`;
}
