const CACHE='attesta-v21';
const ASSETS=[
  './','./index.html','./styles.css','./app.js','./lang.js','./input-validation.js','./output.js','./manifest.webmanifest','./profile.js','./i18n.js',
  './assets/icons/icon-192.png','./assets/icons/icon-512.png','./assets/icons/icon-maskable-512.png',
  './regions/wallonia.js','./regions/flanders.js','./regions/flanders-pdf.js','./regions/wallonia-criteria.js','./regions/flanders-criteria.js',
  './regions/pdf-render.js','./regions/wallonia-pdf.js','./regions/brussels.js',
  './print-wallonia.js','./print-flanders.js','./print-brussels.js',
  './regions/checkbox-vocab.js','./regions/diag-helper.js','./regions/legacy-maps.js','./regions/wa-template.js',
  './wallonia.html','./flanders.html','./brussels.html',
  './vendor/pdf-lib.min.js','./vendor/fontkit.umd.min.js','./vendor/DejaVuSans.ttf',
  // wa-attestation-blank.pdf supplies official pages 5–9 of the Wallonia model.
  './assets/wa-attestation-blank.pdf',
  './assets/wa-attestation-bg.pdf','./assets/fl-model-verbrandingsattest.pdf',
  './assets/fl-model-keuringsrapport.pdf','./assets/fl-model-reinigingsattest.pdf',
  './assets/br-solid-fuel-model.pdf','./assets/br-1mw-annex.pdf','./assets/checkbox-rects.json','./assets/br-option-marks.json','./attachments.js','./signature.js','./status.js',
  './assets/logos/wallonie.jpg','./assets/logos/dgo4.png','./assets/logos/air-climat.jpg','./assets/br-logo-5.png',
  './assets/template-hashes.json'
];
self.addEventListener('install',e=>{
  // Bypass the HTTP cache when refreshing the offline copy. A stale module in
  // Cache Storage otherwise survives a new worker until the next cache bump.
  // Do NOT skipWaiting here: a new version waits so the app can prompt the
  // technician to reload rather than swapping assets mid-job.
  // Best-effort: cache what we can, retry a failed asset once, and never reject
  // the whole install — one flaky download on a weak first load must not leave
  // the app with zero offline capability. Missing assets fall back to the
  // network (and the offline 503/index fallback) at fetch time.
  e.waitUntil(caches.open(CACHE).then(async cache=>{
    await Promise.all(ASSETS.map(async url=>{
      const fetchOnce=async()=>{
        const controller=new AbortController();
        const timer=setTimeout(()=>controller.abort(),15000);
        try{
          const response=await fetch(url,{cache:'reload',signal:controller.signal});
          if(response.ok) await cache.put(url,response);
        } finally { clearTimeout(timer); }
      };
      try{ await fetchOnce(); }
      catch(_){ try{ await fetchOnce(); }catch(_){ /* leave uncached */ } }
    }));
  }));
});
self.addEventListener('message',e=>{
  if(e.data && e.data.type==='SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys()
    .then(ks=>Promise.all(ks.filter(k=>k.startsWith('attesta-')&&k!==CACHE).map(k=>caches.delete(k))))
    .then(()=>self.clients.claim()));
});
const RUNTIME_EXT=/\.(?:js|css|json|png|jpe?g|pdf|ttf|webmanifest|html)$/i;
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET') return;
  const url=new URL(e.request.url);
  if(url.origin!==self.location.origin) return;
  const isNavigation=e.request.mode==='navigate';
  // Only immutable static assets are cached at runtime. Navigations and query
  // strings carry per-user state (region/step deep links): caching them pins a
  // stale shell forever and leaves a navigation trace in Cache Storage that a
  // "purge all local data" would otherwise miss.
  const cacheable=!isNavigation && !url.search && RUNTIME_EXT.test(url.pathname);
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(res=>{
    if(!res.ok) return isNavigation?caches.match('./index.html'):res;
    if(cacheable){
      const copy=res.clone();
      caches.open(CACHE).then(c=>c.put(e.request,copy)).catch(()=>{ /* quota: non-fatal */ });
    }
    return res;
  }).catch(()=>isNavigation?caches.match('./index.html'):new Response('Attesta asset unavailable',{status:503,statusText:'Offline asset unavailable'}))));
});
