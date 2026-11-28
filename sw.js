const CACHE='attesta-v21';
// Marker written only when every precached asset landed. `activate` keeps the
// previous cache when it is missing, so a flaky install cannot destroy offline.
const COMPLETE_KEY='./.offline-complete';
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
    // The cache name can be reused when someone edits sw.js without bumping it.
    // Clear any marker from a previous install before starting, so a partial
    // re-install can never inherit a stale "complete" state.
    await cache.delete(COMPLETE_KEY);
    // Bound concurrency on weak links: a burst of ~40 reload fetches is itself
    // a cause of failures. The fetch has its own short timeout; the body write
    // gets a longer, separate bound so a stalled transfer cannot hang install.
    const queue=[...ASSETS], results=[];
    const fetchOnce=async url=>{
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),15000);
      let response;
      try{ response=await fetch(url,{cache:'reload',signal:controller.signal}); }
      finally{ clearTimeout(timer); }
      if(!response.ok) return false;
      let putTimer;
      try{
        await Promise.race([
          cache.put(url,response),
          new Promise((_resolve,reject)=>{ putTimer=setTimeout(()=>reject(new Error('cache-write-timeout')),30000); }),
        ]);
      }finally{ clearTimeout(putTimer); }
      return true;
    };
    const worker=async()=>{
      while(queue.length){
        const url=queue.shift();
        let ok=false;
        try{ ok=await fetchOnce(url); }
        catch(_){ try{ ok=await fetchOnce(url); }catch(_){ ok=false; } }
        results.push(ok);
      }
    };
    await Promise.all(Array.from({length:6},worker));
    // A partially populated cache must NOT replace the last complete one.
    if(results.length===ASSETS.length && results.every(Boolean))
      await cache.put(COMPLETE_KEY,new Response('complete'));
  }));
});
self.addEventListener('message',e=>{
  if(e.data && e.data.type==='SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate',e=>{
  e.waitUntil(
    caches.open(CACHE).then(c=>c.match(COMPLETE_KEY)).then(marker=>{
      if(!marker) return; // keep the previous complete cache
      return caches.keys().then(ks=>
        Promise.all(ks.filter(k=>k.startsWith('attesta-')&&k!==CACHE).map(k=>caches.delete(k))));
    }).then(()=>self.clients.claim())
  );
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
