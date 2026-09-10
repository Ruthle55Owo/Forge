const CACHE = 'forge-athlete-os-v11.2.0-flat-r13';
const CORE = [
  './',
  './index.html',
  './manifest.json',
  './version.json',
  './favicon.svg',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './0k_vszl8jncq2.css',
  './forge-11.2.css?r13',
  './forge-11.2-core.js?r13',
  './forge-11.2.js?r13',
  './0ljzk_jsdnkja.js',
  './12zh6p.crtg10.js',
  './0lmq5h3l.1c9l.js',
  './turbopack-0c3f0.bmq5dav.js',
  './0qidq65128bsn.js',
  './0eog50~01kpo8.js',
  './0wt75ywxvo0qo.js',
  './0xjcz_bpnfrxn.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('forge-athlete-') && key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).then((response) => {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put('./', copy));
      return response;
    }).catch(() => caches.match('./')));
    return;
  }
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
    if (response.ok && (url.pathname.includes('/_next/') || /\.(?:png|svg|css|js|json)$/.test(url.pathname))) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(event.request, copy));
    }
    return response;
  })));
});
