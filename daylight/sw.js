// Daylight offline support. Pages and app code: network first, falling back to the cache after 3 s
// so a weak connection never stalls launch. Vendored libraries, the example and fonts: cache first.
// Building data is kept in IndexedDB by the app, not here. Bump CACHE on each release; only
// daylight-* caches are ever cleared.
const CACHE='daylight-v2';
const SHELL=['./','./index.html','./app.css','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-180.png',
  './js/app.js','./js/sun.js','./js/osm.js','./js/shade.js','./js/scene.js','./js/place.js','./js/grid.js','./js/store.js',
  './vendor/three/three.module.js','./vendor/three/three.core.js','./vendor/three/OrbitControls.js','./sample/harvard-square.json'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('daylight-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
const put=(req,res)=>{if(res&&(res.ok||res.type==='opaque')){const cp=res.clone();caches.open(CACHE).then(c=>c.put(req,cp))}return res};
self.addEventListener('fetch',e=>{
  const req=e.request,u=new URL(req.url);if(req.method!=='GET')return;
  const isFont=u.hostname==='fonts.googleapis.com'||u.hostname==='fonts.gstatic.com';
  const stable=u.origin===location.origin&&(u.pathname.includes('/vendor/')||u.pathname.includes('/sample/'));
  if(isFont||stable){e.respondWith(caches.match(req).then(m=>m||fetch(req).then(r=>put(req,r))));return}
  if(u.origin!==location.origin)return;
  e.respondWith(new Promise(resolve=>{
    let done=false;const fallback=()=>caches.match(req,{ignoreSearch:true}).then(m=>m||caches.match('./index.html'));
    const timer=setTimeout(()=>fallback().then(m=>{if(m&&!done){done=true;resolve(m)}}),3000);
    fetch(req).then(r=>{put(req,r);if(!done){done=true;clearTimeout(timer);resolve(r)}})
      .catch(()=>{clearTimeout(timer);if(!done){done=true;resolve(fallback())}});
  }));
});
