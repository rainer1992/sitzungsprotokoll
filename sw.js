// Offline-Betrieb: alle Programmdateien werden auf dem Gerät zwischengespeichert.
// Bei jeder neuen Programmversion VERSION erhöhen, dann holt sich das Gerät die neuen Dateien.
const VERSION = "2026-12-13-1";
const CACHE = `sitzungsprotokoll-${VERSION}`;
const FILES = [
  "./", "index.html", "app.css", "app.js", "store.js", "pdf.js", "backup.js", "manifest.webmanifest",
  "vendor/pdf-lib.min.js", "vendor/fontkit.umd.min.js", "vendor/jszip.min.js",
  "fonts/ProtokollSchrift-Regular.ttf", "fonts/ProtokollSchrift-Bold.ttf",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("sitzungsprotokoll-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  event.respondWith(caches.match(request, { ignoreSearch: true }).then((hit) => hit || fetch(request)));
});
