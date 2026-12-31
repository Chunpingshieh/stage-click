# Stage Click

A click (metronome) app for playing live. It plays a whole set list, with steady songs and songs whose tempo changes, using one click sound at one volume. After the first visit it works with no internet.

Open https://chunpingshieh.github.io/stage-click/ in Safari, then Share → Add to Home Screen. Open it once from the Home Screen while online. Settings (⚙) shows "✓ Ready to work offline" when it is safe to use with no internet.

To get a new version of the app: Practice → ⚙. When there is one, Settings says "A new version is ready" and shows an Update app button (needs internet). Settings also shows the version the screen runs and the version saved on the phone.

The app has no songs built in. It keeps set lists on the phone, each with its own name. Stage plays the list picked in Practice. Files are in the Lists sheet (Practice → ✎ → tap the list name):

- **Open file** picks a file (from the Files app, iCloud Drive, …) and adds its lists to the phone. A list with the same name as one on the phone replaces it, after asking.
- **Back up all lists** saves one file with every list. **⋯ → Share list** sends a file with one list, to share with the band. Both open the share sheet: "Save to Files", AirDrop or LINE.

Edits made on the phone stay on that phone until you back them up or share them.

After you come back from another app or the lock screen, your first tap (on the screen or Start) makes new audio: the iPhone can leave the sound silent while it looks on. A song that plays goes on, with a short gap. If the click is still silent, tap once more.

Every button and row lights up the moment your finger lands on it, so you see the tap even when it acts on the lift.

## Modes

- **Stage**: one screen for playing with sticks in hand. It shows the song, a huge Start/Stop button (hit it with a knuckle), Prev/Next, and the next 2 songs. Start and Stop are one tap. Start/Stop, Prev/Next and the top bar buttons act the moment the finger lands, not when it lifts. Prev and Next also work while a song plays: a steady song starts right away with its count-in; a song with a tempo map stops the click and waits for Start. With the phone sideways, Prev and Next are large, on both sides of Start/Stop, and show the name of the song they go to. When a song with a tempo map ends by itself, the next song is selected. Stop keeps the song selected. To go to Practice, hold the small "Practice (hold)" button for 1 s.
- **Practice**: two pages, **List** and **Song**. The top bar shows the list's name on the List page, and **‹ List** (back) and **Speed** on the Song page; Settings (⚙) is on both. Under it the play row: **‹ ▶ Song name ›**. Tap the middle to start or stop; ‹ and › pick the song before or after. While a song plays, the play button flashes on each click: orange, or blue in a count-in. Stopped, it is gray and the ‹ spot shows the beat number (orange on beat 1, blue in a count-in, "•" for a song with no accent). When stopped, a small line at the bottom of the play button shows where Start plays from ("From bar 9 · A") or the loop. The round **✎** button at the bottom right of the Song page opens Edit; **✓ Done** in the same corner closes it.
  - **List**: the full song list. It scrolls by itself to the current song. **Tap a song to open its Song page** (while a song plays, only the playing song opens). **+ Add song** at the end adds a steady song after the current one and opens it in Edit. The list's name in the top bar opens the Lists sheet (tap a list to play it, **+ New list**, and the files; **⋯** on a list: **Move, copy, delete songs**, Share list, Rename, Copy list with copies of its songs, Delete list; tap outside a sheet to close it). **Move, copy, delete songs** opens the list's Edit: tap a song's name to rename it, drag ☰ to move a song, tick songs to **⧉ Copy to…** another list (or a new one) or **🗑 Delete** them; **✓ Done** ends it. A copied song is its own song: a change to it leaves the other list as it was. To move songs to another list, copy them, then delete them here.
  - **Song**: the bars of the current song by section. **‹ List** at the top left goes back to the list. Tap a bar or a section name: it turns orange and Start plays from there; nothing plays until Start. Tap the orange bar again: it turns blue and a loop starts there; tap the last bar of the loop. Tap an orange section name again to loop the whole section. With a loop on, any tap ends it. The loop plays those bars again and again until Stop. A later start gets 1 count-in bar at that bar's tempo; a loop repeats with no count-in. The view opens at the picked section, and while a song plays it scrolls to each new section. The pick goes back to the start of the song when you pick another song. On stage a song always plays whole. Each bar shows its beats big and its bar number small (and "r2" in the corner for 2 beats of rest after it). A section starts a new line every 4 bars, so the lines show the phrases. A steady song shows big tiles for its bpm and beats per bar, and whether the accent is on.
  - **Speed** (the % button in the top bar, Song page): plays the song slower or faster for practice, from 50% to 120%. Tap it for **−5 / +5** and 60–100 (or hold the big number there and slide), or hold the button itself and slide left or right (1% a step). Every bpm of the song is multiplied by it, ramps too; the song itself is not changed. When it is not 100%, the button is blue, the play button says "Speed 80%", and the bpm in the song view shows the slow bpm in blue. It goes back to 100% when you leave the song (List, ‹ ›, Stage); a song that plays keeps its speed until it stops. It can't be changed while a song plays. Stage always plays 100%. In a band, the followers play at the leader's speed.
  - **Song → ✎ Edit**: every change saves at once. **↶ Undo** at the bottom takes back the last change, again and again (up to 50); the steps are gone when you pick another song. On top of the bars: **Count-in** (bars and beats with − +; with the switch "Count-ins at tempo jumps (beta)" for this phone) and **Song** (name, steady or tempo map, delete). On a steady song the tiles get − and + (hold to repeat, or tap the number to type it; on bpm, hold the number and slide left or right) and the accent gets a switch. A song with a tempo map has 3 tools:
    - **⏎ Lines**: tap a bar to start a new line there, tap it again to join the lines back.
    - **🏷 Tags**: type a tag (any short text, emoji too, like "🥁 fill") and pick one of 6 colors, then tap bars to put it on; tap again to take it off. The tag fills the bottom of the bar with its color, in place of the bar number. The song's tags show as chips: tap one to use it again.
    - **✏️ Bars**: tap a bar, then use the row on top: beats − +, rest after it − +, ⧉ copy (the same bar after it) and 🗑 delete. Each part has its own head: tap the name to rename it (no name joins it to the section before), tap the bpm for bpm (hold the number and slide left or right, or tap it to type), "Speed up/down to (gradual)", "Count-in over the part before" (beta, bars and beats with − +) and Delete part. Hold a bar for a moment, then drag it to move it, also into another part; its tag moves with it. Hold ☰ and drag to move a whole part. **+ Add part** adds a part at the end.
- **Settings (⚙)**: **Go to Stage**, the volume, Band, the version and the update.

  Edits stay on the phone until you save the file, so save it before you update from a link.

## Band: every phone plays the click

Each player uses their own phone and wired earphones. The leader's phone starts and stops songs; the other phones (followers) play the same click at the same moment. Followers need no set list: the leader's phone sends each song.

Band mode is for practice. On stage the click comes from the PA, so switching to Stage turns band mode off.

Set up once, on every phone: Settings (⚙) → Band: type the same band code, and pick this phone's role, Leader or Follower.

At each practice:

1. Everyone joins the same Wi‑Fi: the room's Wi‑Fi, or the leader's Personal Hotspot when there is none.
2. Everyone turns on **Band** in Settings (⚙). That one tap turns band mode and the sound on, and the phones link by themselves. Turn Band off there to end band mode.

The line under the top bar shows the link: "Leading · 3 phones linked · ±2 ms" or "Following · in sync ±2 ms". Tap it for the Band screen with the details. Keep the app open and the screen on (the app keeps it awake). If the line says "Sound is off: tap anywhere", tap: the phone turned the sound off (a call, another app), and only a tap turns it back on. A follower that loses the link keeps clicking and links again by itself; a follower that joins during a song joins in.

**Why the same Wi‑Fi:** on the leader's hotspot the phones are about ±3 ms apart; on the same room Wi‑Fi, about ±5 ms. On different networks (4G, or two Wi‑Fis) they also link, but at ±10 ms or more players can hear them apart, so the line says "loose" above ±6 ms. The hotspot shares the leader's internet, so the band code still works there.

**No internet at all:** after 6 s the line says "no internet: tap here to scan codes". Each follower then shows a QR code: the leader taps Scan code and scans it, then the follower taps Scan code and scans the leader's answer. With internet, no QR codes show.

When the clicks sound apart, tap the line under the top bar on each phone and take a screenshot before you turn band mode off: the grey lines at the bottom show the clock and audio numbers. **Save log** (Settings → Band) shares a text file of what the phone did: the app version each time it opens, links, starts, sound on and off, and those numbers every 5 s.

How it works: the phones talk straight to each other (WebRTC). To open that link they swap a short code with their network addresses, through a free public MQTT broker (`relay.js`, only the code, never the clicks) or by QR code. A public STUN server tells each phone its internet address, so phones on different networks can find each other. A follower pings the leader 10 times a second to learn the time difference between the two phones (the ± is half the fastest round trip), and the leader sends one start time for each song.

## Set list file

A JSON file with one list. `title` is the list's name (without it, the file's name). `bpm` always means clicks per minute.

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

A backup holds every list: `{"lists": [{"title": "Gig", "songs": [...]}, {"title": "Practice", "songs": [...]}]}`.

- `countIn`: optional, for any song. `0`, `1` or `2` (a number): that many count-in bars, as long as the first bar. Or bars written like `bars` (a text, like `"3 3"`, songs with a tempo map). Without it: 1 bar. The count-in plays at the first bar's bpm.
- **Steady song**: `bpm` and `beats` (clicks per bar). It clicks until you press Stop.
  - `"accent": false`: optional. Every click sounds the same, count-in too, for songs whose bar shifts in the middle. `beats` still sets the count-in length. Stage shows one dot that blinks on every click; Practice shows "•" in place of the beat number.
- **Song with a tempo map**: a list of `parts`, played in order. It stops by itself after the last bar.
  - `bars`: bars separated by spaces. `5` is a bar of 5 clicks. `5x8` is 8 such bars. `r3.5` adds 3.5 beats of silence after the bar before it.
  - `to`: makes the part a ramp. The bpm changes evenly per click, from `bpm` on the first click to `to` on the last.
  - `name`: optional. Named parts are the sections of the song view. A part without a name belongs to the named part before it.
  - `lines`: optional, on a section's first part. How many bars each line of the song view shows, like `"4 4 2 6"`. Bars past it, or all bars without it, go 4 to a line.
  - `tags`: optional, on a section's first part. Short texts for bars, by bar number inside the section: `{"8": "🥁 fill"}` tags the section's 8th bar. A plain text is white; for a color write `{"8": {"text": "🥁 fill", "color": "purple"}}` (white, red, yellow, green, blue or purple).
  - `countIn` on a later part (beta): optional, written like `bars`. Count-in clicks at this part's bpm play on top of the clicks before it and end where this part starts, so a tempo jump gets counted in. They add no time. They play only when "Count-ins at tempo jumps (beta)" is on (Song → ✎ → Count-in); each phone has its own switch. The screen keeps showing the bar you play, with "Count-in 150" in blue. Starting at that part's first bar in the song view gives the usual 1 count-in bar instead, and a loop adds none when it goes back to its first bar.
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
| `test/` | Tests on this PC with headless Chrome: band (`node test/bandtest.mjs`, two tabs link and play) practice (`node test/practicetest.mjs`, the song view), lists (`node test/liststest.mjs`, the list's Edit, the Lists sheet and files) stage (`node test/stagetest.mjs`, Prev and Next during a song, and the sideways layout) and sound (`node test/soundtest.mjs`, the sound comes back after the iPhone breaks it). Not part of the app. |
