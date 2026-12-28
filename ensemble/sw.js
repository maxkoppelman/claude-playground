// Ensemble offline support. Pages: network first, but fall back to the cached copy after 3 s so a weak
// connection never stalls launch. Precinct data, the neutral maps drawn in advance, fonts and vendor files: cache
// first (they change only when the data is rebuilt or tools/prebake.js is rerun, which also bumps CACHE). Bump CACHE on each release.
const CACHE = 'ensemble-v2';
const SHELL = ['./', './index.html', './recom.js', './worker.js', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-180.png',
  './vendor/earcut.min.js', './vendor/fonts/PublicSans-Regular.woff2', './vendor/fonts/PublicSans-Medium.woff2', './vendor/fonts/PublicSans-SemiBold.woff2',
  './vendor/fonts/texgyreschola-regular.otf', './vendor/fonts/texgyreschola-bold.otf', './vendor/fonts/texgyreschola-italic.otf',
  './data/states.json', './data/nc/meta.json', './data/nc/geometry.bin', './data/nc/graph.bin', './data/nc/baseline.json'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('ensemble-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
const put = (req, res) => { if (res && res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(req, cp)); } return res; };
self.addEventListener('fetch', e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== 'GET' || u.origin !== location.origin) return;
  if (/\/(vendor|data)\//.test(u.pathname) && !u.pathname.endsWith('states.json')) {
    e.respondWith(caches.match(req).then(m => m || fetch(req).then(r => put(req, r)))); return;
  }
  e.respondWith(new Promise(resolve => {
    let done = false; const fallback = () => caches.match(req).then(m => m || caches.match('./index.html'));
    const timer = setTimeout(() => fallback().then(m => { if (m && !done) { done = true; resolve(m); } }), 3000);
    fetch(req).then(r => { put(req, r); if (!done) { done = true; clearTimeout(timer); resolve(r); } })
      .catch(() => { clearTimeout(timer); if (!done) { done = true; resolve(fallback()); } });
  }));
});
