// Keeps Recomp working offline. The build fills in the version and the file list. The log itself is never here.
const VERSION = 'recomp-a8753bda948f', DATA = 'recomp-data-28265e13cd10', FILES = ["./", "app.css", "app.js", "calc.js", "fonts/barlow-condensed-latin-600-normal.woff2", "fonts/barlow-condensed-latin-700-normal.woff2", "fonts/barlow-latin-400-normal.woff2", "fonts/barlow-latin-500-normal.woff2", "fonts/barlow-latin-600-normal.woff2", "fonts/fonts.css", "icon.svg", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "index.html", "local.js", "manifest.webmanifest", "vendor/anthropic.js"];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
// Only touch our own caches: other apps can live on the same address.
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('recomp-') && n !== VERSION && n !== DATA).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.includes('/data/')) return e.respondWith(caches.open(DATA).then(async c => { const hit = await c.match(e.request); if (hit) return hit; const r = await fetch(e.request); if (r.ok) e.waitUntil(c.put(e.request, r.clone())); return r; }));
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(VERSION).then(c => c.put(e.request, copy))); } return r; }).catch(() => caches.open(VERSION).then(async c => (await c.match(e.request, {ignoreSearch:true})) || c.match('./'))));
});
