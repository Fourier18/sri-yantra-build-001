// Sri Yantra service worker. It keeps the game's own files on this device so the game plays offline.
// It only ever handles requests for its own listed files on this site, and never contacts any other site.
const VERSION = '__VERSION__';
const PREFIX = 'sri-yantra-';
const CACHE = PREFIX + VERSION;
const FILES = __FILES__;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  // remove this game's older copies only (other apps on the same site keep their own caches)
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const base = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(base)) return;
  const file = url.pathname.slice(base.length) || 'index.html';
  if (!FILES.includes(file)) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(file)).then(hit => hit || fetch(req)));
});
