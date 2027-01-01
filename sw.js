// Network first, so updates arrive at once; the cache is only for when there is no reception.
const CACHE = 'shopping-v39';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'categories.js', 'store.js', 'voice.js', 'codes.js', 'firebase-config.js', 'manifest.webmanifest', 'icon-192.png', 'favicon.svg'];
const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
const FILES = SHELL.concat(['app', 'app-check', 'auth', 'firestore'].map((m) => `${SDK}firebase-${m}.js`));

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = e.request.url;
  if (e.request.method !== 'GET' || !(url.startsWith(self.registration.scope) || url.startsWith(SDK))) return;
  e.respondWith(
    (url.startsWith(SDK) ? fetch(e.request) : fetch(url, { cache: 'no-cache' }))
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
