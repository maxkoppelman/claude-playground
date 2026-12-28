// Corpus offline support. Pages and app code: network first, falling back to the cached copy after 3 s
// so a weak connection never stalls launch. Vendored libraries and the sample: cache first.
// The 6.6 MB WebAssembly runtime is cached on first use rather than at install.
// The model itself is cached by transformers.js in its own cache ("transformers-cache"), not here.
// Bump CACHE on each release.
const CACHE = 'corpus-v1';
const SHELL = [
  './', './index.html', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
  './js/app.js', './js/ui-dom.js', './js/ui-colors.js', './js/ui-list.js', './js/ui-sheet.js', './js/ui-terms.js',
  './js/ingest.js', './js/docx.js', './js/embedder.js', './js/embed-worker.js', './js/layout.js', './js/layout-worker.js',
  './js/connections.js', './js/map.js', './js/store.js',
  './vendor/fonts.css',
  './vendor/fonts/EBGaramond-normal-latin.woff2', './vendor/fonts/EBGaramond-normal-latin-ext.woff2',
  './vendor/fonts/EBGaramond-italic-latin.woff2', './vendor/fonts/EBGaramond-italic-latin-ext.woff2',
  './vendor/fonts/InstrumentSans-normal-latin.woff2', './vendor/fonts/InstrumentSans-normal-latin-ext.woff2',
  './vendor/pdfjs/pdf.min.mjs', './vendor/pdfjs/pdf.worker.min.mjs',
  './vendor/transformers/transformers.min.js', './vendor/transformers/ort-wasm-simd-threaded.asyncify.mjs',
  './vendor/umap/umap-js.min.js',
];

self.addEventListener('install', (e) => {
  // Add files one by one so a single missing file (an icon not yet rasterised) can't block install.
  e.waitUntil(caches.open(CACHE)
    .then((c) => Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {}))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('corpus-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const put = (req, res) => {
  if (res && res.ok && res.type === 'basic') {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
  }
  return res;
};

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  // Only this app's own files; the model download from Hugging Face is left to the browser and transformers.js.
  if (u.origin !== location.origin) return;
  const scope = new URL(self.registration.scope);
  if (!u.pathname.startsWith(scope.pathname)) return;
  if (req.headers.has('range')) return;

  const rel = u.pathname.slice(scope.pathname.length);
  if (rel.startsWith('vendor/') || rel.startsWith('sample/')) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((m) => m || fetch(req).then((r) => put(req, r))));
    return;
  }

  e.respondWith(new Promise((resolve) => {
    let done = false;
    const fallback = () => caches.match(req, { ignoreSearch: true }).then((m) => m || (req.mode === 'navigate' ? caches.match('./index.html') : undefined));
    const timer = setTimeout(() => fallback().then((m) => { if (m && !done) { done = true; resolve(m); } }), 3000);
    fetch(req).then((r) => {
      put(req, r);
      if (!done) { done = true; clearTimeout(timer); resolve(r); }
    }).catch(() => {
      clearTimeout(timer);
      if (!done) {
        done = true;
        resolve(fallback().then((m) => m || new Response('Corpus is offline and this file was not saved yet.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })));
      }
    });
  }));
});
