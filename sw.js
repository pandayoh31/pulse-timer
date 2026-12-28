// Service worker : l'app fonctionne entièrement hors-ligne après la 1re visite.
// Incrémenter CACHE à chaque mise en ligne pour forcer la mise à jour.
const CACHE = 'pulse-v1.2.2';
const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/app.js',
  'js/engine.js',
  'js/audio.js',
  'js/storage.js',
  'js/pro.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'sounds/bell-start.mp3',
  'sounds/bell-end.mp3',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('pulse-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/api/')) return; // jamais de cache pour l'API (paiement, licence)

  // Réseau d'abord (toujours la dernière version, pas de mélange d'anciens/nouveaux fichiers),
  // cache en secours si hors-ligne ou réseau trop lent (> 3 s).
  const key = req.mode === 'navigate' ? 'index.html' : req;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const net = (req.mode === 'navigate' ? fetch(req) : fetch(req, { cache: 'no-cache' })).then(res => {
      if (res.ok) cache.put(key, res.clone());
      return res;
    });
    const timeout = new Promise(r => setTimeout(r, 3000));
    try {
      const res = await Promise.race([net, timeout]);
      if (res) return res;
    } catch { /* hors-ligne */ }
    const cached = await cache.match(key, { ignoreSearch: true });
    return cached || net;
  })());
});
