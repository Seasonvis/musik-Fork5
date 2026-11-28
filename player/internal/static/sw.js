const SHELL_CACHE = "musik-shell-v4";
const SHELL_FILES = [
  "/", "/index.html", "/mozgolika.html", "/aurora.html", "/blakaut.html", "/rainedev.html",
  "/app.js", "/app-catalog.js", "/app-playback.js", "/app-home-library.js",
  "/app-profile.js", "/app-collections.js", "/app-theme.js", "/app-map.js",
  "/app-plugins.js", "/app-bootstrap.js", "/style.css", "/redesign.css", "/aurora.css", "/blakaut.css",
  "/rainedev.css", "/rainedev.js", "/fonts.css", "/themes/base.css",
  "/icons/aurora-mark.png", "/icons/blakaut-mark.svg", "/manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.allSettled(SHELL_FILES.map((path) => cache.add(path)));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith("musik-shell-") && name !== SHELL_CACHE).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  const isNavigation = request.mode === "navigate";
  const isAsset = /\.(?:html|css|js|svg|png|jpg|jpeg|webp|woff2|webmanifest)$/.test(url.pathname);
  if (!isNavigation && !isAsset) return;
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    try {
      const response = await fetch(request);
      if (response.ok) {
        try { await cache.put(request, response.clone()); } catch (_) { /* The network response still works when storage is full. */ }
      }
      return response;
    } catch (error) {
      const saved = await cache.match(request, { ignoreSearch: true });
      if (saved) return saved;
      if (isNavigation) return (await cache.match("/")) || (await cache.match("/index.html")) || Response.error();
      throw error;
    }
  })());
});
