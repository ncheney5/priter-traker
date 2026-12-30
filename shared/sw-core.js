// Keeps the app working on weak wifi. Always tries for the newest files first.
const CACHE = 'printers-' + self.ROLE + '-v3';
const FILES = ['./', 'manifest.webmanifest',
  ...['styles.css', 'config.js', 'backend.js', 'scanner.js', 'export.js', 'slip.js', 'app.js',
    'icons/' + self.ROLE + '-192.png',
    'vendor/firebase-app-compat.js', 'vendor/firebase-auth-compat.js', 'vendor/firebase-firestore-compat.js',
    'vendor/barcode-detector.js', 'vendor/zxing_reader.wasm', 'vendor/xlsx.mini.min.js'].map(f => '../shared/' + f)];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('printers-' + self.ROLE) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(answer(e.request, url.pathname.includes('/vendor/')));
});
async function answer(req, cacheFirst) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit && cacheFirst) return hit;
  const net = fetch(req.mode === 'navigate' ? req : new Request(req, { cache: 'no-cache' })).then(res => {
    if (res.ok) cache.put(req, res.clone());
    return res;
  });
  if (!hit) return net;
  net.catch(() => {});
  return Promise.race([net.catch(() => hit), new Promise(r => setTimeout(() => r(hit), 3000))]);
}
