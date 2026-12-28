// Cue offline support. Pages: network first, but fall back to the cached copy after 3 s so a weak
// connection never stalls launch. Fonts and vendor files: cache first. Bump CACHE on each release.
const CACHE='cue-v12';
const SHELL=['./','./index.html','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-180.png','./vendor/qrcode.js','./vendor/peerjs.min.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('cue-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
const put=(req,res)=>{if(res&&(res.ok||res.type==='opaque')){const cp=res.clone();caches.open(CACHE).then(c=>c.put(req,cp))}return res};
self.addEventListener('fetch',e=>{
  const req=e.request,u=new URL(req.url);if(req.method!=='GET')return;
  const isFont=u.hostname==='fonts.googleapis.com'||u.hostname==='fonts.gstatic.com';
  if(isFont||(u.origin===location.origin&&u.pathname.includes('/vendor/'))){
    e.respondWith(caches.match(req).then(m=>m||fetch(req).then(r=>put(req,r))));return}
  if(u.origin!==location.origin)return;
  e.respondWith(new Promise(resolve=>{
    let done=false;const fallback=()=>caches.match(req).then(m=>m||caches.match('./index.html'));
    const timer=setTimeout(()=>fallback().then(m=>{if(m&&!done){done=true;resolve(m)}}),3000);
    fetch(req).then(r=>{put(req,r);if(!done){done=true;clearTimeout(timer);resolve(r)}})
      .catch(()=>{clearTimeout(timer);if(!done){done=true;resolve(fallback())}});
  }));
});
