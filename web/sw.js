/* Service worker for the installed phone app.
 * App files: network first (updates arrive at once), cached copy when offline.
 * Libraries from the CDN: cached. Google sign-in and Drive calls: never cached. */
const CACHE = 'mapa-vendas-v2';
const SHELL = ['./', 'index.html', 'style.css', 'env.js', 'config.js', 'storage.js', 'drive.js', 'app.js',
    'manifest.webmanifest', 'icon.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
    e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
    e.waitUntil(caches.keys()
        .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
        .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
    const req = e.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin === location.origin) {
        // 'no-cache': always ask the server (GitHub Pages lets browsers keep files 10 minutes,
        // which made a just-published version wait). Offline: the copy kept below.
        e.respondWith(fetch(new Request(req.url, { cache: 'no-cache' })).then(res => {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(req, copy));
            return res;
        }).catch(() => caches.match(req, { ignoreSearch: true })));
    } else if (url.hostname === 'cdn.jsdelivr.net') {
        e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(req, copy));
            return res;
        })));
    }
    // everything else (Google sign-in, Drive API) goes straight to the network
});
