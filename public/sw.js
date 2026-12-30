/*
 * StudyManor's service worker. It keeps a copy of the app's code, pictures and
 * fonts on the device, so the room opens much faster after the first visit and
 * the app can still start without a connection. Your books themselves are kept
 * by the app (in the browser and your account), not here.
 *
 * - The page itself: fetched fresh when online, the saved copy when offline.
 * - Built code (/static/*.js, *.css, names change with every release): saved once, then served from the device.
 * - The room's pictures, model and icons: served from the device, refreshed in the background.
 * - Accounts and anything that is not a plain GET are never touched.
 */
const VERSION = "v2";
const CODE = `bt-code-${VERSION}`;
const MEDIA = `bt-media-${VERSION}`;
const PAGES = `bt-pages-${VERSION}`;
const KEEP = [CODE, MEDIA, PAGES];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(PAGES)
      .then((c) => c.add("/"))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("bt-") && !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (req.mode === "navigate" && url.origin === self.location.origin) {
    event.respondWith(networkFirst(req, PAGES, "/"));
    return;
  }
  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith("/assets/library/") || url.pathname.startsWith("/icons/")) {
      event.respondWith(staleWhileRevalidate(req, MEDIA));
    } else if (url.pathname.startsWith("/static/")) {
      event.respondWith(cacheFirst(req, CODE));
    }
    return;
  }
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(staleWhileRevalidate(req, MEDIA));
  }
});

async function networkFirst(req, name, fallbackKey) {
  const cache = await caches.open(name);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(fallbackKey, res.clone());
    return res;
  } catch {
    const hit = (await cache.match(fallbackKey)) || (await cache.match(req));
    return hit || Response.error();
  }
}

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  const fresh = fetch(req)
    .then((res) => {
      if (res.ok || res.type === "opaque") cache.put(req, res.clone());
      return res;
    })
    .catch(() => undefined);
  return hit || (await fresh) || Response.error();
}
