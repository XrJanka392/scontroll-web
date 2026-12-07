// Offline: the app's files are cached on first load, so it opens at the arena without internet.
// Bump CACHE when the files change.
const CACHE = "scontroll-v1";
const FILES = ["./", "index.html", "style.css", "app.js", "protocol.js", "telemetry.js", "model.js", "link.js", "noise.js",
  "replay.js", "util.js", "case_robot.png", "icon.svg", "manifest.webmanifest"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));
// Network first (a newer version wins when online), the cache when offline.
self.addEventListener("fetch", (e) => e.respondWith(fetch(e.request).then((r) => {
  const copy = r.clone();
  caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
  return r;
}).catch(() => caches.match(e.request))));
