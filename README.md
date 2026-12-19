# Stage Click

A click (metronome) app for playing live. It plays a whole set list, with steady songs and songs whose tempo changes, using one click sound at one volume. After the first visit it works with no internet.

Open https://chunpingshieh.github.io/stage-click/ in Safari, then Share → Add to Home Screen. Open it once from the Home Screen while online. Settings (⚙) shows "✓ Ready to work offline" when it is safe to use with no internet.

To get a new version of the app: Practice → ⚙. When there is one, Settings says "A new version is ready" and shows an Update app button (needs internet). Settings also shows the version the screen runs and the version saved on the phone.

The app has no songs built in. It keeps one set list on the phone. Two ways to get it there:

- **From a link (one tap):** paste the link of a set list file in Settings → Set list link, once. Then Practice → "⟳ Update set list from link" downloads the latest version. It never updates by itself. A secret GitHub Gist works well as the link (use its "Raw" link without the version part: `https://gist.githubusercontent.com/<user>/<id>/raw/setlist.json`).
- **From a file:** Settings → Load set list file. "Save / share set list file" sends the phone's copy to others (AirDrop, LINE, Files).

Edits made on the phone stay on that phone until the next update from the link.

## Modes

- **Stage**: one screen for playing with sticks in hand. It shows the song, a huge Start/Stop button (hit it with a knuckle), Prev/Next, and the next 2 songs. Start and Stop are one tap. While a song plays, only Stop works. When a song with a tempo map ends by itself, the next song is selected. Stop keeps the song selected. To go to Practice, hold the small "Practice (hold)" button for 1 s.
- **Practice**: Start/Stop with one tap, the full song list, volume, Settings (⚙), and the Stage/Practice switch. You can also jump to any named part of a song (1 count-in bar at that part's tempo), and edit, add, move or delete songs.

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
- **Song with a tempo map**: a list of `parts`, played in order. It stops by itself after the last bar.
  - `bars`: bars separated by spaces. `5` is a bar of 5 clicks. `5x8` is 8 such bars. `r3.5` adds 3.5 beats of silence after the bar before it.
  - `to`: makes the part a ramp. The bpm changes evenly per click, from `bpm` on the first click to `to` on the last.
  - `name`: optional. Named parts are the jump buttons in practice mode. A part without a name belongs to the named part before it.
  - `countIn`: optional, written like `bars`, played at the first part's bpm. Without it, the count-in setting is used (0, 1 or 2 bars).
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
| `test/` | Band test on this PC: two headless Chrome tabs link and play (`node test/bandtest.mjs`). Not part of the app. |
