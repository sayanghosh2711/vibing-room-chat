// Keeps the app shell available so it opens instantly. Network first, so updates arrive right away.
const V = 'vd-shell-v3';
const SHELL = ['./', './index.html', './styles.css', './config.js', './app-info.js', './settings.js', './manifest.webmanifest', './icon-192.png',
  './js/main.js', './js/core.js', './js/backend.js', './js/demo-backend.js', './js/session.js', './js/profile.js', './js/people.js', './js/rooms.js',
  './js/room.js', './js/roomctx.js', './js/call.js', './js/watch.js', './js/gifts.js', './js/account.js', './js/safety.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if(e.request.method !== 'GET' || u.origin !== location.origin) return;      // never touch YouTube, Firebase, fonts or payments
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(V).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then(m => m || caches.match('./index.html'))));
});
