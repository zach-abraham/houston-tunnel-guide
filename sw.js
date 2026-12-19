// Service worker: keeps the app and the tunnel map on the phone so it works underground with no signal.
const VERSION = "tg-pilot-29";
const SHELL = [
  "./",
  "index.html",
  "style.css",
  "app.js",
  "i18n.js",
  "account.js",
  "staff.js",
  "survey.js",
  "config.js",
  "manifest.webmanifest",
  "data/houston.json",
  "data/places.json",
  "data/photos.json",
  "data/signs.json",
  "vendor/leaflet/leaflet.js",
  "vendor/qrcode/qrcode.js",
  "vendor/leaflet/leaflet.css",
  "vendor/overpass/overpass-latin.woff2",
  "vendor/leaflet/images/marker-icon.png",
  "vendor/leaflet/images/marker-icon-2x.png",
  "vendor/leaflet/images/marker-shadow.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(SHELL);
    // Also keep every turn photo on the phone, so step cards have pictures underground.
    try {
      const list = await (await fetch("data/photos.json", { cache: "no-cache" })).json();
      await cache.addAll(Object.values(list.photos || {}).map((f) => `photos/${f}`));
    } catch (err) {
      console.warn("photo precache skipped", err);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// App files and data: try the network first (so updates arrive), fall back to the saved copy underground.
// Photos and library files: use the saved copy first.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  const path = new URL(req.url).pathname;
  const cacheFirst = path.includes("/vendor/") || path.includes("/photos/") || path.includes("/icons/");
  event.respondWith(
    caches.open(VERSION).then(async (cache) => {
      if (cacheFirst) {
        const hit = await cache.match(req);
        if (hit) return hit;
      }
      try {
        // "no-cache" = always check with the server for a newer copy (cheap 304 when unchanged)
        const res = await fetch(req, cacheFirst ? undefined : { cache: "no-cache" });
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) {
        const hit = await cache.match(req, { ignoreSearch: true });
        if (hit) return hit;
        throw err;
      }
    })
  );
});
