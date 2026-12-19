// Keeps the sync test on the phone, so it still opens with no internet.
// Change VERSION on every change.
const VERSION = "sync-test-v1";
const FILES = [
  "./", "index.html", "test.js", "lib/qrcode.js", "lib/jsQR.js",
  "../style.css", "../sounds/accent.wav", "../sounds/normal.wav",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("sync-test-") && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Saved copy first; the network only for anything not saved.
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  if (new URL(e.request.url).pathname.endsWith("/sync-test/version")) return e.respondWith(new Response(VERSION));
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
