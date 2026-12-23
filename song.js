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

// The other way: [{beats: 4, rest: 0}, {beats: 4, rest: 2}, {beats: 3, rest: 0}] -> "4x2 r2 3"
export function formatBars(list) {
  const out = [];
  for (let i = 0; i < list.length;) {
    let k = 1;   // bars in a run: same beats, and no rest before the last one
    while (list[i + k - 1].rest === 0 && i + k < list.length && list[i + k].beats === list[i].beats) k++;
    out.push(k > 1 ? `${list[i].beats}x${k}` : `${list[i].beats}`);
    if (list[i + k - 1].rest) out.push(`r${list[i + k - 1].rest}`);
    i += k;
  }
  return out.join(" ");
}

// A song's count-in: 0, 1 or 2 bars as long as its first bar, or bars like "3 3". None set: 1 bar.
export function checkCountIn(v) {
  if (typeof v === "number") { if (![0, 1, 2].includes(v)) throw new Error("a number of bars must be 0, 1 or 2"); }
  else parseBars(v);
}

// A tag in the file is a text (white), or {"text": "fill", "color": "purple"}.
export const TAG_COLORS = ["white", "red", "yellow", "green", "blue", "purple"];
export const tagOf = (v) => (v && typeof v === "object" ? { text: v.text, color: v.color ?? "white" } : { text: v, color: "white" });

export const isSteady = (song) => !song.parts;
// A steady song can have no accent: every click sounds the same, count-in too.
export const noAccent = (song) => isSteady(song) && song.accent === false;

function checkBpm(bpm, where) {
  if (typeof bpm !== "number" || !(bpm >= 20 && bpm <= 600)) throw new Error(`${where}: bpm must be a number from 20 to 600`);
}

// Throws an Error that says which song and part is wrong.
export function checkSetlist(data) {
  if (!data || !Array.isArray(data.songs)) throw new Error('The file needs a "songs" list');
  data.songs.forEach((song, i) => {
    const where = `Song ${i + 1} (${song && song.name})`;
    if (!song || typeof song.name !== "string" || !song.name.trim()) throw new Error(`Song ${i + 1}: needs a "name"`);
    if (song.countIn !== undefined) {
      try { checkCountIn(song.countIn); } catch (e) { throw new Error(`${where}, countIn: ${e.message}`); }
    }
    if (isSteady(song)) {
      checkBpm(song.bpm, where);
      if (!Number.isInteger(song.beats) || song.beats < 1 || song.beats > 32) throw new Error(`${where}: "beats" must be a whole number from 1 to 32`);
      if (song.accent !== undefined && song.accent !== false) throw new Error(`${where}: "accent" can only be false`);
      return;
    }
    if (!Array.isArray(song.parts) || !song.parts.length) throw new Error(`${where}: "parts" must be a list`);
    song.parts.forEach((p, j) => {
      const pw = `${where}, part ${j + 1}${p && p.name ? ` (${p.name})` : ""}`;
      checkBpm(p.bpm, pw);
      if (p.to !== undefined) checkBpm(p.to, pw + ', "to"');
      try { parseBars(p.bars); } catch (e) { throw new Error(`${pw}: ${e.message}`); }
      if (p.countIn !== undefined) {
        try { parseBars(p.countIn); } catch (e) { throw new Error(`${pw}, countIn: ${e.message}`); }
      }
      if (p.lines !== undefined && !/^\s*[1-9]\d*(\s+[1-9]\d*)*\s*$/.test(String(p.lines))) throw new Error(`${pw}: "lines" must be numbers of bars, like "4 4 2 6"`);
      if (p.tags !== undefined) {
        if (!p.tags || typeof p.tags !== "object" || Array.isArray(p.tags)) throw new Error(`${pw}: "tags" must be like {"8": "fill"}`);
        for (const [k, v] of Object.entries(p.tags)) {
          const t = tagOf(v);
          if (!/^[1-9]\d*$/.test(k) || typeof t.text !== "string") throw new Error(`${pw}: tag "${k}" must be a bar number with a text, like "8": "fill"`);
          if (!TAG_COLORS.includes(t.color)) throw new Error(`${pw}: tag "${k}" has a wrong color. Use ${TAG_COLORS.join(", ")}`);
        }
      }
    });
  });
  return data;
}

// Every bar of a song with a tempo map, numbered from 1: {bar, part, beats, rest, bpms}.
// bpms: the bpm of each click. A ramp changes the bpm evenly per click, from bpm
// (first click of the part) to "to" (last click of the part).
export function bars(song) {
  const out = [];
  song.parts.forEach((p, part) => {
    const list = parseBars(p.bars);
    const n = list.reduce((s, b) => s + b.beats, 0);
    const to = p.to === undefined ? p.bpm : p.to;
    const bpmAt = (i) => (n > 1 ? p.bpm + ((to - p.bpm) * i) / (n - 1) : p.bpm);
    let i = 0;
    for (const b of list) {
      out.push({ bar: out.length + 1, part, beats: b.beats, rest: b.rest, bpms: Array.from({ length: b.beats }, (_, k) => bpmAt(i + k)) });
      i += b.beats;
    }
  });
  return out;
}

// The sections of a song with a tempo map, as the song view shows them: a section starts at the
// first part and at each named part; a part without a name belongs to the section before it.
// [{head: first part, parts: [part numbers], bars: [bars, as from bars()]}]
export function sections(song) {
  const out = [];
  for (const b of bars(song)) {
    if (!out.length || (b.part !== out.at(-1).parts.at(-1) && song.parts[b.part].name)) out.push({ head: b.part, parts: [b.part], bars: [] });
    const g = out.at(-1);
    if (!g.parts.includes(b.part)) g.parts.push(b.part);
    g.bars.push(b);
  }
  return out;
}

// How many bars each line of a section shows in the song view.
// "lines" (like "4 2 6") sets them; bars past it, or all bars without it, go 4 to a line.
export function lineLengths(lines, count) {
  const out = [];
  let left = count;
  for (const n of String(lines ?? "").trim().split(/\s+/).filter(Boolean).map(Number)) {
    if (left <= 0) break;
    out.push(Math.min(n, left)); left -= n;
  }
  while (left > 0) { out.push(Math.min(4, left)); left -= 4; }
  return out;
}

// Every click of the song, in order: {t, accent, countIn, part, bar, beat, beats, bpm}.
// t is in seconds from the first click. A steady song never ends.
//   from:         bar to start at (1 = the start)
//   loopTo:       when set, play bars from..loopTo again and again, with no count-in between
//   jumpCountIns: play the count-ins of parts (beta): a part's "countIn" plays at its bpm on top of
//                 the clicks before it, and ends where the part starts. These clicks have layer: true,
//                 and the clicks they play over have countInTo: the bpm counted in.
// The count-in is the song's "countIn" (none set: 1 bar). Starting at a later bar always gives
// 1 count-in bar at that bar's tempo.
export function* clicks(song, { from = 1, loopTo = null, jumpCountIns = false } = {}) {
  const steady = isSteady(song);
  const plain = noAccent(song);
  const all = steady ? null : bars(song);
  if (!steady) from = Math.min(Math.max(1, from), all.length);
  const first = steady ? { beats: song.beats, bpms: [song.bpm] } : all[from - 1];
  const firstBpm = first.bpms[0];
  let countIn;
  const own = song.countIn ?? 1;
  if (from > 1) countIn = [{ beats: first.beats, rest: 0 }];
  else if (typeof own === "string") countIn = parseBars(own);
  else countIn = Array.from({ length: own }, () => ({ beats: first.beats, rest: 0 }));

  let t = 0;
  for (const bar of countIn) {
    for (let beat = 0; beat < bar.beats; beat++) {
      yield { t, accent: !plain && beat === 0, countIn: true, part: -1, bar: 0, beat, beats: bar.beats, bpm: firstBpm };
      t += 60 / firstBpm;
    }
    t += (bar.rest * 60) / firstBpm;
  }

  if (steady) {
    for (let bar = 1; ; bar++) {
      for (let beat = 0; beat < song.beats; beat++) {
        yield { t, accent: !plain && beat === 0, countIn: false, part: 0, bar, beat, beats: song.beats, bpm: song.bpm };
        t += 60 / song.bpm;
      }
    }
  }

  // One pass over the bars from..last, t from the start of the pass.
  const last = loopTo ? Math.min(Math.max(from, loopTo), all.length) : all.length;
  const pass = [], partStart = new Map();   // part → t of its first click in the pass
  let p = 0;
  for (let k = from - 1; k < last; k++) {
    const b = all[k];
    if (!partStart.has(b.part)) partStart.set(b.part, p);
    for (let beat = 0; beat < b.beats; beat++) {
      pass.push({ t: p, accent: beat === 0, countIn: false, part: b.part, bar: b.bar, beat, beats: b.beats, bpm: b.bpms[beat] });
      p += 60 / b.bpms[beat];
    }
    p += (b.rest * 60) / b.bpms[b.beats - 1];
  }
  if (jumpCountIns) {
    for (const [part, start] of partStart) {
      const countIn = song.parts[part].countIn;
      if (part === 0 || countIn === undefined) continue;
      const first = all.find((b) => b.part === part), bpm = first.bpms[0], beat = 60 / bpm;
      const list = parseBars(countIn);
      let c = start - list.reduce((s, b) => s + b.beats + b.rest, 0) * beat;
      // the clicks it plays over (a start inside it hears only its end)
      for (const m of pass) if (!m.layer && m.t >= c && m.t < start) m.countInTo = bpm;
      for (const b of list) {
        for (let i = 0; i < b.beats; i++, c += beat) {
          if (c >= 0) pass.push({ t: c, accent: i === 0, countIn: true, layer: true, part, bar: first.bar, beat: i, beats: b.beats, bpm });
        }
        c += b.rest * beat;
      }
    }
    pass.sort((a, b) => a.t - b.t);   // stable: at the same moment, the old click comes first
  }
  do {
    for (const c of pass) yield { ...c, t: t + c.t };
    t += p;
  } while (loopTo);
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

// A backup: every list on the phone in one file, {"lists": [{"title": …, "songs": […]}, …]}.
export function formatBackup(lists) {
  return `{"lists": [\n${lists.map((l) => formatSetlist(l).trim()).join(",\n")}\n]}\n`;
}

// A file is one list ({"title", "songs"}, title optional) or a backup ({"lists": […]}).
// Gives the lists in it, each with a title. Throws an Error that says what is wrong.
export function readSetlistFile(data, fallbackTitle) {
  const one = !(data && Array.isArray(data.lists));
  const lists = one ? [data] : data.lists;
  if (!lists.length) throw new Error("The file has no lists");
  return lists.map((l, i) => {
    try { checkSetlist(l); } catch (e) { throw new Error(one ? e.message : `List ${i + 1}: ${e.message}`); }
    const title = typeof l.title === "string" && l.title.trim() ? l.title.trim() : one ? fallbackTitle : `List ${i + 1}`;
    return { ...l, title };
  });
}
