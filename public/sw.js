// Only the offline notice and public icons are cached. Project/API/media data stays on the network.
const CACHE = "check-guard-offline-v3";
const PUBLIC_FILES = ["/offline.html", "/icons/check-guard-v3-192.png", "/icons/check-guard-v3-512.png"];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PUBLIC_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("check-guard-offline-") && key !== CACHE)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (PUBLIC_FILES.includes(url.pathname) && !url.search) {
    event.respondWith(caches.open(CACHE).then(async (cache) => await cache.match(url.pathname) || fetch(request)));
    return;
  }
  const appRoute = /^\/(?:$|projects(?:\/|$)|viewer(?:\/|$)|editor(?:\/|$)|custom(?:\/|$))/.test(url.pathname);
  if (request.mode === "navigate" && appRoute) {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(CACHE);
      return await cache.match("/offline.html") || new Response("인터넷 연결을 확인한 뒤 다시 열어 주세요.", {
        status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }));
  }
});
