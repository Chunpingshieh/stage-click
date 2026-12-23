// Keeps every app file on the phone, so the app works with no internet.
// Change VERSION on every release: phones pick up the new files the next time they open the app online.
// The preview copy in next/ is on the same site, so it keeps its own saved files apart.
const FAMILY = self.location.pathname.includes("/next/") ? "stage-click-next-" : "stage-click-v";
const VERSION = FAMILY + "20";
const FILES = [
  "./", "index.html", "app.js", "song.js", "player.js", "style.css",
  "band.js", "relay.js", "qr.js", "lib/qrcode.js", "lib/jsQR.js",
  "manifest.webmanifest", "icon-192.png", "icon-512.png",
  "sounds/accent.wav", "sounds/normal.wav", "example-setlist.json",
];

// Downloads each file under a new address per release (?v=…), so no old copy
// kept by the browser or the server can slip into a new release.
self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await Promise.all(FILES.map(async (f) => {
      const res = await fetch(`${f}?v=${VERSION}`, { cache: "reload" });
      if (!res.ok) throw new Error(`${f}: ${res.status}`);
      await cache.put(f, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(FAMILY) && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Saved copy first; the network only for anything not saved.
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  // the screen asks which version served it (shown in Settings)
  if (new URL(e.request.url).pathname.endsWith("/sw-version")) return e.respondWith(new Response(VERSION));
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
