// Corpus offline support. Pages: network first, falling back to the cached copy after 3 s so a weak
// connection never stalls launch. App modules (js/): cache first from this release's cache, so one
// version of the module graph is served together; new code arrives with a new service worker.
// Vendored libraries and the sample: cache first.
// The 6.6 MB WebAssembly runtime is cached on first use rather than at install, and carried over to
// the next release's cache (rename a vendor file if its contents change).
// The model itself is cached by transformers.js in its own cache ("transformers-cache"), not here.
// Bump CACHE on each release (app code is not picked up until you do).
const CACHE = 'corpus-v1';
// Install fails (keeping the previous version) unless every core file is saved.
const CORE = [
  // Not './index.html': Cloudflare Pages redirects it to './', and a redirected response can't answer a navigation.
  './', './manifest.webmanifest',
  './js/app.js', './js/ui-dom.js', './js/ui-colors.js', './js/ui-list.js', './js/ui-sheet.js', './js/ui-terms.js',
  './js/ingest.js', './js/docx.js', './js/embedder.js', './js/embed-worker.js', './js/layout.js', './js/layout-worker.js',
  './js/connections.js', './js/map.js', './js/store.js',
  './vendor/pdfjs/pdf.min.mjs', './vendor/pdfjs/pdf.worker.min.mjs',
  './vendor/transformers/transformers.min.js', './vendor/transformers/ort-wasm-simd-threaded.asyncify.mjs',
  './vendor/umap/umap-js.min.js',
];
// Nice to have offline; added one by one so a missing file (an icon not yet rasterised) can't block install.
const OPTIONAL = [
  './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
  './vendor/fonts.css',
  './vendor/fonts/EBGaramond-normal-latin.woff2', './vendor/fonts/EBGaramond-normal-latin-ext.woff2',
  './vendor/fonts/EBGaramond-italic-latin.woff2', './vendor/fonts/EBGaramond-italic-latin-ext.woff2',
  './vendor/fonts/InstrumentSans-normal-latin.woff2', './vendor/fonts/InstrumentSans-normal-latin-ext.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' })))
      .then(() => Promise.all(OPTIONAL.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {})))))
    .then(() => self.skipWaiting()));
});

// Files cached on first use (the WebAssembly runtime, pdf.js character maps, the sample) are not
// re-downloaded at install; copy them from the old cache before it is deleted.
async function carryOver(oldKey, fresh) {
  const old = await caches.open(oldKey);
  const scope = new URL(self.registration.scope).pathname;
  for (const req of await old.keys()) {
    const rel = new URL(req.url).pathname.slice(scope.length);
    if (!rel.startsWith('vendor/') && !rel.startsWith('sample/')) continue;
    if (await fresh.match(req, { ignoreSearch: true })) continue;
    const res = await old.match(req);
    if (res) await fresh.put(req, res);
  }
}

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const fresh = await caches.open(CACHE);
    const olds = (await caches.keys()).filter((k) => k.startsWith('corpus-') && k !== CACHE);
    for (const k of olds) { try { await carryOver(k, fresh); } catch { /* best effort */ } }
    await Promise.all(olds.map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

const put = (req, res) => {
  if (res && res.ok && res.type === 'basic' && !res.redirected) {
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
  // App modules come from this release's cache, so a slow network can't mix two versions of the module graph.
  if (rel.startsWith('js/')) {
    e.respondWith(caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true })).then((m) => m || fetch(req).then((r) => put(req, r))));
    return;
  }

  e.respondWith(new Promise((resolve) => {
    let done = false;
    const fallback = () => caches.match(req, { ignoreSearch: true }).then((m) => m || (req.mode === 'navigate' ? caches.match('./') : undefined));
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
