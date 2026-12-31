/* ============================================================
 *  Service worker: membuat aplikasi bisa di-install (PWA)
 *  - File tampilan disimpan di HP supaya cepat terbuka
 *  - Selalu ambil versi terbaru dari GitHub jika ada internet (network-first)
 *  - Data (Apps Script) TIDAK pernah disimpan di sini
 * ============================================================ */
const CACHE = 'udhikam-v2';
const SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/style.css",
  "./js/config.js",
  "./js/core.js",
  "./js/app.js",
  "./js/pages/barang.js",
  "./js/pages/dashboard.js",
  "./js/pages/hutang.js",
  "./js/pages/lainnya.js",
  "./js/pages/laporan.js",
  "./js/pages/pengiriman.js",
  "./js/pages/pos.js",
  "./js/pages/transaksi.js",
  "./img/apple-touch-icon.png",
  "./img/favicon.png",
  "./img/icon-192.png",
  "./img/icon-512.png",
  "./img/icon-maskable-192.png",
  "./img/icon-maskable-512.png",
  "./img/logo-horizontal.png",
  "./img/logo-mark.png",
  "./img/logo.png"
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                        // simpan transaksi dll: langsung ke server
  if (new URL(req.url).origin !== self.location.origin) return; // Apps Script, foto Drive, library: tidak disentuh
  // cache: 'no-cache' → selalu cek versi terbaru ke GitHub (tidak memakai simpanan browser 10 menit)
  e.respondWith(
    fetch(new Request(req, { cache: 'no-cache' }))
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match('./index.html')))
  );
});
