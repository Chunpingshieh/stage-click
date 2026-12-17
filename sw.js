// Keeps every app file on the phone, so the app works with no internet.
// Change VERSION on every release: phones pick up the new files the next time they open the app online.
const VERSION = "stage-click-v2";
const FILES = [
  "./", "index.html", "app.js", "song.js", "player.js", "style.css",
  "manifest.webmanifest", "icon-192.png", "icon-512.png",
  "sounds/accent.wav", "sounds/normal.wav", "example-setlist.json",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Saved copy first; the network only for anything not saved.
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
