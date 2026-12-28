// Network first, falling back to the cached app shell when offline.
// Note can share an origin with other apps: only ever touch caches named note-*.
// './index.html' is left out because some hosts redirect it to './', and a redirected response can't answer a navigation.
const CACHE='note-v3';const SHELL=['./','./manifest.webmanifest','./flap/flap.js','./icons/icon-192.png','./icons/icon-180.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('note-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
  e.respondWith(fetch(e.request).then(r=>{const cp=r.clone();caches.open(CACHE).then(c=>c.put(e.request,cp));return r}).catch(()=>caches.match(e.request,{ignoreSearch:e.request.mode==='navigate'}).then(m=>m||caches.match('./'))))});
