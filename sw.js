const CACHE = "kinetext-shell-v1";
const SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "assets/favicon.svg",
  "assets/css/theme.css",
  "assets/css/studio.css",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
  "assets/icons/icon-maskable-512.png",
  "assets/icons/og.png",
  "assets/fonts/SpaceGrotesk-wght.ttf",
  "assets/fonts/InstrumentSerif-Regular.ttf",
  "assets/fonts/InstrumentSerif-Italic.ttf",
  "assets/fonts/licenses/SpaceGrotesk-OFL.txt",
  "assets/fonts/licenses/InstrumentSerif-OFL.txt",
  "assets/js/app.js",
  "assets/js/audio.js",
  "assets/js/constants.js",
  "assets/js/exporter.js",
  "assets/js/layout.js",
  "assets/js/mime.js",
  "assets/js/music.js",
  "assets/js/narration.js",
  "assets/js/render.js",
  "assets/js/rng.js",
  "assets/js/samples.js",
  "assets/js/script.js",
  "assets/js/song.js",
  "assets/js/state.js",
  "assets/js/storage.js",
  "assets/js/themes.js",
  "assets/js/timeline.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(
          SHELL.map((entry) => new Request(new URL(entry, self.location.href), { cache: "reload" }))
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function cacheable(request) {
  if (request.method !== "GET") return false;
  const url = new URL(request.url);
  return url.origin === self.location.origin;
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request, { cache: "no-cache" });
    if (response.ok) {
      try {
        await cache.put(request, response.clone());
        if (request.mode === "navigate") {
          await cache.put("index.html", response.clone());
        }
      } catch {
        return response;
      }
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === "navigate") {
      return (await cache.match("index.html")) || (await cache.match("./")) || Response.error();
    }
    return Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (!cacheable(request)) return;
  event.respondWith(networkFirst(request));
});
