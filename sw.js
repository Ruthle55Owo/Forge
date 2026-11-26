const SCOPE = new URL(self.registration.scope);
const VERSION = "11.5.2";
const CACHE_PREFIX = `forge-athlete-${encodeURIComponent(SCOPE.href)}::`;
const CACHE = `${CACHE_PREFIX}forge-athlete-os-v11.5.2-flat-r20`;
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
  './forge-11.2.css?r20',
  './forge-11.2-core.js?r20',
  './forge-11.2.js?r20',
  './0ljzk_jsdnkja.js',
  './12zh6p.crtg10.js',
  './0lmq5h3l.1c9l.js',
  './turbopack-0c3f0.bmq5dav.js',
  './0qidq65128bsn.js',
  './0eog50~01kpo8.js',
  './0wt75ywxvo0qo-r20.js'
];

async function installShell() {
  const cache = await caches.open(CACHE);
  await cache.addAll(CORE.map((asset) => new Request(new URL(asset, SCOPE), { cache: 'reload' })));
  for (const path of ['./', './index.html']) {
    const shell = await cache.match(path);
    if (!shell || !(await shell.text()).includes(`name="forge-version" content="${VERSION} FLAT"`)) {
      await caches.delete(CACHE);
      throw new Error('The Forge release is still updating.');
    }
  }
  await self.skipWaiting();
}

self.addEventListener('install', (event) => {
  event.waitUntil(installShell());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

function matchInstalled(request) {
  return caches.match(request, { cacheName: CACHE });
}

async function fetchWithFallback(request, fallback, options) {
  let response;
  try {
    response = await fetch(request, options);
  } catch (error) {
    const cached = await matchInstalled(fallback);
    if (cached) return cached;
    throw error;
  }
  if (response.status >= 500 && response.status < 600) {
    return (await matchInstalled(fallback)) || response;
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== SCOPE.origin) return;
  if (event.request.mode === 'navigate') {
    const isShell = url.pathname === SCOPE.pathname || url.pathname === new URL('index.html', SCOPE).pathname;
    // The installed HTML and its assets belong to the same release.
    event.respondWith(isShell ? fetchWithFallback(event.request, './') : fetch(event.request));
    return;
  }
  if (url.pathname === new URL('version.json', SCOPE).pathname) {
    event.respondWith(fetchWithFallback(event.request, './version.json', { cache: 'no-store' }));
    return;
  }
  event.respondWith(matchInstalled(event.request).then((cached) => cached || fetch(event.request).then((response) => {
    if (response.ok && (url.pathname.includes('/_next/') || /\.(?:png|svg|css|js|json)$/.test(url.pathname))) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(event.request, copy));
    }
    return response;
  })));
});
