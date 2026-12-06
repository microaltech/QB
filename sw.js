/* BukuKas service worker — network-first, cache sebagai cadangan offline.
   Permintaan /api dan /p/ tidak pernah di-cache. */
const CACHE = 'bukukas-v2';
/* Simpan kerangka aplikasi (index.html + semua skrip & gaya yang dirujuknya) saat dipasang,
   agar aplikasi bisa dibuka offline sejak kunjungan pertama */
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(async c => {
    const r = await fetch('./index.html', { cache: 'no-store' });
    if (!r.ok) return;
    const html = await r.clone().text();
    await c.put('./', r.clone()); await c.put('./index.html', r);
    const urls = [...html.matchAll(/(?:src|href)="([^"#?]+\.(?:js|css|svg|webmanifest))"/g)].map(m => m[1]);
    await c.addAll([...new Set(urls)]);
  }).catch(() => {}));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api') || url.pathname.startsWith('/p/')) return;
  e.respondWith(fetch(req).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then(r => r || (req.mode === 'navigate' ? caches.match('./') || caches.match('index.html') : Response.error()))));
});
