# Stage Click

A click (metronome) app for playing live. It plays a whole set list, with steady songs and songs whose tempo changes, using one click sound at one volume. After the first visit it works with no internet.

Open https://chunpingshieh.github.io/stage-click/ in Safari, then Share → Add to Home Screen. Open it once from the Home Screen while online. Settings (⚙) shows "✓ Ready to work offline" when it is safe to use with no internet.

To get a new version of the app: Practice → ⚙. When there is one, Settings says "A new version is ready" and shows an Update app button (needs internet). Settings also shows the version the screen runs and the version saved on the phone.

The app has no songs built in. It keeps one set list on the phone, as a file: Practice → **Open file** picks a set list file (from the Files app, iCloud Drive, …). **Save file** opens the share sheet: "Save to Files" writes the phone's copy back (Files offers to replace the old one), or send it with AirDrop or LINE. Edits made on the phone stay on that phone until you save the file.

When you come back from another app and the click is silent, tap the screen (or Start) once more. The iPhone can leave the sound off after an app switch; a second tap makes new audio, and a song that plays goes on.

## Modes

- **Stage**: one screen for playing with sticks in hand. It shows the song, a huge Start/Stop button (hit it with a knuckle), Prev/Next, and the next 2 songs. Start and Stop are one tap. Start/Stop, Prev/Next and the top bar buttons act the moment the finger lands, not when it lifts. While a song plays, only Stop works. When a song with a tempo map ends by itself, the next song is selected. Stop keeps the song selected. To go to Practice, hold the small "Practice (hold)" button for 1 s.
- **Practice**: Start/Stop with one tap, the full song list, Settings (⚙, with the volume), and the Stage/Practice switch. The song and its buttons stay at the top; only the list below scrolls, and it scrolls by itself to the current song. You can edit, add, move or delete songs, tempo maps included (Edit, then Steady or Tempo map).
- **Map page** (Practice → Map, for songs with a tempo map): the bars of the song by section. Tap a bar or a section name to pick where Start plays from; nothing plays until Start. Turn on Loop, then tap the first and the last bar (or a section name) to play those bars again and again until Stop. A later start gets 1 count-in bar at that bar's tempo; a loop repeats with no count-in. Only the bars scroll: the map opens at the picked section, and while a song plays it scrolls to each new section. The pick shows under the song name, and goes back to the start of the song when you pick another song. On stage a song always plays whole. Each bar shows its beats big and its bar number small. A section starts a new line every 4 bars, so the lines show the phrases. Tap "✎ Lines & tags", then tap a bar to start a new line there (turn it off to join two lines) or to give it a tag (any short text, emoji too, like "🥁 fill"). Pick one of 6 colors for the tag. It fills the bottom of the bar with that color, in place of the bar number. Tap "✎ Done" to pick bars again. Lines and tags are saved in the set list, so save the file to keep them before you update from a link.

## Band: every phone plays the click

Each player uses their own phone and wired earphones. The leader's phone starts and stops songs; the other phones (followers) play the same click at the same moment. Followers need no set list: the leader's phone sends each song.

Band mode is for practice. On stage the click comes from the PA, so switching to Stage turns band mode off.

Set up once, on every phone: Settings (⚙) → Band: type the same band code, and pick this phone's role, Leader or Follower.

At each practice:

1. Everyone joins the same Wi‑Fi: the room's Wi‑Fi, or the leader's Personal Hotspot when there is none.
2. Everyone taps **Band** in Practice. That one tap turns band mode and the sound on, and the phones link by themselves. Tap Band again to turn band mode off.

The line under the top bar shows the link: "Leading · 3 phones linked · ±2 ms" or "Following · in sync ±2 ms". Tap it for the Band screen with the details. Keep the app open and the screen on (the app keeps it awake). If the line says "Sound is off: tap anywhere", tap: the phone turned the sound off (a call, another app), and only a tap turns it back on. A follower that loses the link keeps clicking and links again by itself; a follower that joins during a song joins in.

**Why the same Wi‑Fi:** on the leader's hotspot the phones are about ±3 ms apart; on the same room Wi‑Fi, about ±5 ms. On different networks (4G, or two Wi‑Fis) they also link, but at ±10 ms or more players can hear them apart, so the line says "loose" above ±6 ms. The hotspot shares the leader's internet, so the band code still works there.

**No internet at all:** after 6 s the line says "no internet: tap here to scan codes". Each follower then shows a QR code: the leader taps Scan code and scans it, then the follower taps Scan code and scans the leader's answer. With internet, no QR codes show.

When the clicks sound apart, tap the line under the top bar on each phone and take a screenshot before you turn band mode off: the grey lines at the bottom show the clock and audio numbers. **Save log** (Settings → Band) shares a text file of what the phone did: links, starts, sound on and off, and those numbers every 5 s.

How it works: the phones talk straight to each other (WebRTC). To open that link they swap a short code with their network addresses, through a free public MQTT broker (`relay.js`, only the code, never the clicks) or by QR code. A public STUN server tells each phone its internet address, so phones on different networks can find each other. A follower pings the leader 10 times a second to learn the time difference between the two phones (the ± is half the fastest round trip), and the leader sends one start time for each song.

## Set list file

A JSON file. `bpm` always means clicks per minute.

```json
{"title": "Example", "songs": [
  {"name": "Steady song", "bpm": 120, "beats": 4},
  {"name": "Changing song", "countIn": "4", "parts": [
    {"name": "Intro", "bpm": 100, "bars": "4x4"},
    {"name": "Speed up", "bpm": 140, "to": 170, "bars": "4x4"},
    {"bpm": 170, "bars": "7x4 5 6"},
    {"name": "Ending", "bpm": 120, "bars": "4 r4 4"}
  ]}
]}
```

- **Steady song**: `bpm` and `beats` (clicks per bar). It clicks until you press Stop.
  - `"accent": false`: optional. Every click sounds the same, count-in too, for songs whose bar shifts in the middle. `beats` still sets the count-in length. The screen shows one dot that blinks on every click.
- **Song with a tempo map**: a list of `parts`, played in order. It stops by itself after the last bar.
  - `bars`: bars separated by spaces. `5` is a bar of 5 clicks. `5x8` is 8 such bars. `r3.5` adds 3.5 beats of silence after the bar before it.
  - `to`: makes the part a ramp. The bpm changes evenly per click, from `bpm` on the first click to `to` on the last.
  - `name`: optional. Named parts are the sections on the map page. A part without a name belongs to the named part before it.
  - `lines`: optional, on a section's first part. How many bars each line of the map page shows, like `"4 4 2 6"`. Bars past it, or all bars without it, go 4 to a line.
  - `tags`: optional, on a section's first part. Short texts for bars, by bar number inside the section: `{"8": "🥁 fill"}` tags the section's 8th bar. A plain text is white; for a color write `{"8": {"text": "🥁 fill", "color": "purple"}}` (white, red, yellow, green, blue or purple).
  - `countIn`: optional, written like `bars`, played at the first part's bpm. Without it, the count-in setting is used (0, 1 or 2 bars).
  - `countIn` on a later part (beta): optional, written like `bars`. Count-in clicks at this part's bpm play on top of the clicks before it and end where this part starts, so a tempo jump gets counted in. They add no time. They play only when Settings (⚙) → "Count-ins at tempo jumps (beta)" is on; each phone has its own switch. The screen keeps showing the bar you play, with "Count-in 150" in blue. Starting at that part's first bar on the map page gives the usual 1 count-in bar instead, and a loop adds none when it goes back to its first bar.
- The first click of each bar is the accent. Count-in clicks are pitched 5 semitones higher.

## Files

| File | What it does |
|---|---|
| `song.js` | Checks a set list file and turns a song into click times. |
| `player.js` | Plays the clicks with Web Audio, scheduled ahead so timing stays exact. |
| `app.js`, `index.html`, `style.css` | The screen. |
| `band.js` | Band: links phones, keeps their clocks together. |
| `relay.js` | Passes link codes through a public MQTT broker when there is internet. |
| `qr.js`, `lib/` | Shows and scans QR codes (libraries: qrcode-generator, jsQR, both MIT). |
| `sw.js` | Saves the app on the phone for offline use. Raise the number in `VERSION` on every release. |
| `sounds/` | The accent and normal click. |
| `test/` | Tests on this PC with headless Chrome: band (`node test/bandtest.mjs`, two tabs link and play) practice (`node test/practicetest.mjs`, map page and editor) and sound (`node test/soundtest.mjs`, the sound comes back after the iPhone breaks it). Not part of the app. |
