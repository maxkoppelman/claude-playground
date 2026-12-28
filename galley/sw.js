/* Galley service worker: makes a self-hosted Galley installable and usable offline.
   js/x/pwa.js registers it as sw.js?v=<build>, where <build> is worked out from the ?v= stamps in index.html.
   So every deploy that ran tools/stamp.py installs a new worker with a new app cache, and the page offers
   a Reload once it is ready. Never used on claude.ai or from file://.

   - App shell (index.html and the css, js and icons it links to): cached on install.
   - Pages: network first, falling back to the cached copy when offline or very slow.
   - Other files of the app: served from the cache, then refreshed from the network (stale-while-revalidate).
   - Libraries and fonts from CDNs: cached the first time they are used, then served from the cache,
     so every feature that has been used once works offline. Kept across versions.
   Only GET requests are handled. Error responses and opaque responses are never cached. */
'use strict';
const BUILD = (new URL(self.location.href).searchParams.get('v') || 'dev').replace(/[^\w.-]/g, '').slice(0, 40);
const SHELL = 'galley-shell-' + BUILD;
const CDN = 'galley-cdn-v1';
const CDN_HOSTS = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const SCOPE = new URL(self.registration.scope);
const INDEX = new URL('./', SCOPE).href;
const EXTRA = ['manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/icon-32.png'];
const STATIC = /\.(?:js|mjs|css|json|webmanifest|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|otf|wasm|txt)$/i;
const NAV_TIMEOUT = 4000;   // after this long, a page with a cached copy is served from the cache

const inScope = u => u.origin === SCOPE.origin && u.href.startsWith(SCOPE.href);
const isIndex = u => u.origin === SCOPE.origin && (u.pathname === SCOPE.pathname || u.pathname === SCOPE.pathname + 'index.html');
const isSelf = u => u.origin === SCOPE.origin && u.pathname === new URL(self.location.href).pathname;
const pageKey = u => u.origin + (u.pathname === SCOPE.pathname + 'index.html' ? SCOPE.pathname : u.pathname);
const cacheable = r => !!r && r.ok && r.status === 200 && (r.type === 'basic' || r.type === 'cors');
/** A CDN request as a CORS request, so the response can be checked before it is cached. */
const corsReq = req => (typeof req === 'string' || req.mode === 'no-cors') ? new Request(typeof req === 'string' ? req : req.url, { mode: 'cors', credentials: 'omit' }) : req;

/* ───────────── install: cache the app shell ───────────── */
self.addEventListener('install', e => { e.waitUntil(precache()); });

async function precache() {
  const cache = await caches.open(SHELL);
  const res = await fetch(INDEX, { cache: 'no-cache' });
  if (!cacheable(res)) throw new Error('Galley: index.html could not be fetched (' + res.status + ')');
  const html = await res.clone().text();
  await cache.put(INDEX, res);
  const need = new Set(), want = new Set(EXTRA.map(p => new URL(p, SCOPE).href)), cdn = new Set();
  for (const m of html.matchAll(/\s(?:src|href)="([^"]+)"/g)) {
    let u; try { u = new URL(m[1].replace(/&amp;/g, '&'), INDEX); } catch (err) { continue; }
    if (inScope(u) && STATIC.test(u.pathname) && !isSelf(u)) (/\.(?:js|css)$/i.test(u.pathname) ? need : want).add(u.href);
    else if (CDN_HOSTS.includes(u.hostname) && u.pathname.length > 1 && u.hostname !== 'fonts.gstatic.com') cdn.add(u.href);   // not preconnect hints
  }
  // the scripts and styles are needed to run offline: if one fails, the install fails and is tried again later
  await Promise.all([...need].map(async u => { const r = await fetch(u); if (!cacheable(r)) throw new Error('Galley: ' + u + ' (' + r.status + ')'); await cache.put(u, r); }));
  await Promise.all([...want].map(u => fetch(u).then(r => cacheable(r) ? cache.put(u, r) : null).catch(() => null)));
  const c = await caches.open(CDN);
  await Promise.all([...cdn].map(u => putCdn(c, u).catch(() => null)));
}

/* ───────────── activate: drop other versions' caches ───────────── */
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('galley-') && k !== SHELL && k !== CDN) await caches.delete(k);
    await self.clients.claim();
  })());
});

/* ───────────── messages from js/x/pwa.js ───────────── */
self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === 'skip-waiting') self.skipWaiting();
  else if (d.type === 'warm' && Array.isArray(d.urls)) e.waitUntil(warm(d.urls.slice(0, 300)));
});

/** Cache files the page loaded before this worker controlled it (on the first visit, KaTeX and the fonts). */
async function warm(urls) {
  const shell = await caches.open(SHELL), cdn = await caches.open(CDN);
  for (const s of urls) {
    let u; try { u = new URL(s); } catch (err) { continue; }
    try {
      if (CDN_HOSTS.includes(u.hostname)) { if (!(await cdn.match(u.href, { ignoreVary: true }))) await putCdn(cdn, u.href); }
      else if (inScope(u) && STATIC.test(u.pathname) && !isSelf(u) && !isIndex(u) && !(await shell.match(u.href, { ignoreVary: true }))) {
        const r = await fetch(u.href); if (cacheable(r)) await shell.put(u.href, r);
      }
    } catch (err) { /* offline or refused: try again next time */ }
  }
}
async function putCdn(cache, url) { const r = await fetch(corsReq(url)); if (cacheable(r)) await cache.put(url, r); return r; }

/* ───────────── fetch ───────────── */
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  let u; try { u = new URL(req.url); } catch (err) { return; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return;
  if (u.origin === SCOPE.origin) {
    if (!inScope(u) || isSelf(u)) return;
    if (req.mode === 'navigate' || isIndex(u)) e.respondWith(page(e, req, u));
    else e.respondWith(asset(e, req));
  } else if (CDN_HOSTS.includes(u.hostname)) e.respondWith(cdnFirst(e, req));
});

/** Pages: network first. The query (?share, ?sw=1) doesn't change the page, so it is left out of the cache key. */
async function page(e, req, u) {
  const cache = await caches.open(SHELL), key = pageKey(u);
  const cached = async () => (await cache.match(key, { ignoreVary: true })) || (req.mode === 'navigate' ? await cache.match(INDEX, { ignoreVary: true }) : undefined);
  // only real page loads update the cached page: js/x/pwa.js's update check fetches index.html too, and a newer
  // index.html must not be served offline before the files it needs are cached
  const net = fetch(req).then(r => { if (req.mode === 'navigate' && cacheable(r) && !r.redirected) return cache.put(key, r.clone()).then(() => r, () => r); return r; });
  e.waitUntil(net.then(() => {}, () => {}));
  const have = await cache.match(key, { ignoreVary: true });
  try {
    if (!have) return await net;
    return await Promise.race([net, new Promise(ok => setTimeout(() => ok(have), NAV_TIMEOUT))]);
  } catch (err) {
    const c = await cached(); if (c) return c;
    throw err;
  }
}

/** The app's own files: from the cache at once, refreshed from the network for next time. */
async function asset(e, req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req, { ignoreVary: true });
  const net = fetch(req).then(r => { if (cacheable(r) && STATIC.test(new URL(req.url).pathname)) return cache.put(req, r.clone()).then(() => r, () => r); return r; });
  if (hit) { e.waitUntil(net.then(() => {}, () => {})); return hit; }
  return net;
}

/** CDN libraries and fonts: from the cache if they've been used before, else from the network (then cached). */
async function cdnFirst(e, req) {
  const cache = await caches.open(CDN);
  const hit = await cache.match(req.url, { ignoreVary: true });
  if (hit) return hit;
  let r = null;
  try { r = await fetch(corsReq(req)); } catch (err) { r = null; }
  if (cacheable(r)) { const copy = r.clone(); e.waitUntil(cache.put(req.url, copy).catch(() => {})); return r; }
  // the CORS request failed or was refused: make the page's own request as it is, and don't cache it
  return r && r.status ? r : fetch(req);
}
