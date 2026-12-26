// Sri Yantra service worker. It keeps the game's own files on this device so the game plays offline.
// It only ever handles requests for its own listed files on this site, and never contacts any other site.
const VERSION = '7726c0a03b';
const PREFIX = 'sri-yantra-';
const CACHE = PREFIX + VERSION;
const FILES = [
  "index.html",
  "install.css",
  "install.js",
  "pwa.js",
  "manifest.webmanifest",
  "app.html",
  "app.js",
  "app.css",
  "icons/apple-touch-icon.png",
  "icons/favicon-32.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/maskable-512.png",
  "fonts/fredoka-latin-wght.woff2"
];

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
