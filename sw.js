const CACHE='attesta-v35';
// Installs go into a separate staging cache. The previous release's cache is
// never mutated during install, so a flaky update cannot destroy offline.
const ACTIVE=`${CACHE}-staging`;
const COMPLETE_KEY='./.offline-complete';
// One-shot migration marker: clients older than the app-level auto-adopt logic
// cannot apply an update by themselves, so the worker reloads the focused tab
// once. After this marker exists, the app's own prompt/auto-adopt takes over.
const CROSSOVER_KEY='./.legacy-crossed';
const ASSETS=[
  './','./index.html','./styles.css','./app.js','./lang.js','./input-validation.js','./validation-scalars.js','./output.js','./manifest.webmanifest','./profile.js','./i18n.js',
  './assets/icons/icon-192.png','./assets/icons/icon-512.png','./assets/icons/icon-maskable-512.png',
  './regions/wallonia.js','./regions/flanders.js','./regions/flanders-pdf.js','./regions/wallonia-criteria.js','./regions/flanders-criteria.js',
  './regions/pdf-render.js','./regions/wallonia-pdf.js','./regions/brussels.js','./fetch-timeout.js',
  './print-wallonia.js','./print-flanders.js','./print-brussels.js',
  './regions/checkbox-vocab.js','./regions/diag-helper.js','./regions/legacy-maps.js','./regions/models.js','./regions/wa-template.js',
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
// The app shell must be complete before an update is allowed to take over.
// Regional PDFs/logos are best-effort: losing one degrades a document, not boot.
const OPTIONAL=new Set([
  './assets/wa-attestation-blank.pdf','./assets/wa-attestation-bg.pdf',
  './assets/fl-model-verbrandingsattest.pdf','./assets/fl-model-keuringsrapport.pdf',
  './assets/fl-model-reinigingsattest.pdf','./assets/br-solid-fuel-model.pdf',
  './assets/br-1mw-annex.pdf','./assets/logos/wallonie.jpg','./assets/logos/dgo4.png',
  './assets/logos/air-climat.jpg','./assets/br-logo-5.png',
]);
const isRequired=url=>!OPTIONAL.has(url);

self.addEventListener('install',e=>{
  // Do NOT skipWaiting here: a new version waits so the app can prompt the
  // technician to reload rather than swapping assets mid-job.
  e.waitUntil((async()=>{
    // Any previous app cache is a baseline — older versions predate COMPLETE_KEY.
    // Without this, a real upgrade with one failed required asset is mistaken
    // for a first install and leaves a mixed stale/new offline shell.
    let hadBaseline=false;
    const keysBefore=await caches.keys();
    // The staging cache itself can be the serving cache when SW.js was edited
    // without a CACHE bump; treat an already-populated one as a baseline too.
    for(const key of keysBefore){
      if(!key.startsWith('attesta-')) continue;
      const prior=await caches.open(key);
      if(key===ACTIVE || await prior.match(COMPLETE_KEY) || await prior.match('./index.html') ||
         await prior.match('./app.js')){ hadBaseline=true; break; }
    }
    // A partial re-install must never inherit a stale "complete" state.
    const cache=await caches.open(ACTIVE);
    await cache.delete(COMPLETE_KEY);
    const queue=[...ASSETS], results=new Map(), failures=[];
    const fetchOnce=async url=>{
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),15000);
      let response;
      try{ response=await fetch(url,{cache:'reload',signal:controller.signal}); }
      finally{ clearTimeout(timer); }
      // Non-OK responses are failures too — fetch() resolves for 404/500.
      if(!response.ok) throw new Error(`HTTP ${response.status}`);
      let putTimer;
      try{
        await Promise.race([
          cache.put(url,response),
          new Promise((_resolve,reject)=>{ putTimer=setTimeout(()=>reject(new Error('cache-write-timeout')),30000); }),
        ]);
      }finally{ clearTimeout(putTimer); }
    };
    const worker=async()=>{
      while(queue.length){
        const url=queue.shift();
        let ok=false;
        try{ ok=await (fetchOnce(url).then(()=>true)); }
        catch(first){
          try{ await fetchOnce(url); ok=true; }
          catch(second){ ok=false; failures.push({url,detail:second?.message||first?.message||'error'}); }
        }
        results.set(url,ok);
      }
    };
    await Promise.all(Array.from({length:6},worker));
    const requiredMissing=[...results].filter(([url,ok])=>!ok&&isRequired(url)).map(([url])=>url);
    if(requiredMissing.length){
      // Name the exact URLs so a failed deploy can be diagnosed without a
      // debugger; the count alone was useless in the field.
      console.warn('[Attesta] offline install incomplete — required assets missing:',
        requiredMissing, failures.slice(0,8));
      try{
        for(const client of await self.clients.matchAll({includeUncontrolled:true})){
          try{ client.postMessage({type:'INSTALL_FAILED',required:requiredMissing}); }
          catch(_e){ /* client closed between matchAll and postMessage */ }
        }
      }catch(_e){ /* no clients to notify */ }
      // Reject even on first install: an installed but unclaimed worker would
      // never retry (identical script bytes), leaving a permanent partial shell.
      // A failed registration is retried by the next register()/update().
      throw new Error(`required precache assets missing${hadBaseline?' (upgrade)':''}`);
    }
    const optionalFailures=failures.filter(f=>OPTIONAL.has(f.url));
    if(optionalFailures.length)
      console.warn('[Attesta] optional assets not cached:',optionalFailures);
    if(requiredMissing.length===0)
      await cache.put(COMPLETE_KEY,new Response('complete'));
    // One-time crossover: a page still running pre-v34 code only shows a prompt.
    // Take over immediately on a fully successful install so it gets the new
    // app; later updates go back to the app-driven activation path.
    if(keysBefore.some(k=>k.startsWith('attesta-')&&k!==ACTIVE) && !(await cache.match(CROSSOVER_KEY)))
      self.skipWaiting();
  })());
});
self.addEventListener('message',e=>{
  if(e.data && e.data.type==='SKIP_WAITING') self.skipWaiting();
  // The worker owns cache names, so privacy purge asks the worker to delete
  // per-user caches instead of duplicating the naming rule in app.js.
  if(e.data && e.data.type==='PURGE_USER_DATA'){
    e.waitUntil((async()=>{
      let ok=true;
      try{
        const keys=await caches.keys();
        await Promise.all(keys.filter(k=>k.startsWith('attesta-')&&k!==ACTIVE)
          .map(k=>caches.delete(k)));
      }catch(error){ ok=false; }
      for(const client of await self.clients.matchAll({includeUncontrolled:true})){
        try{ client.postMessage({type:'PURGE_RESULT',ok}); }
        catch(_e){ /* client closed between matchAll and postMessage */ }
      }
    })());
  }
});
self.addEventListener('activate',e=>{
  e.waitUntil((async()=>{
    const cache=await caches.open(ACTIVE);
    // Keep every existing cache when the new staging cache is incomplete.
    if(!(await cache.match(COMPLETE_KEY))) return false; // never claim an incomplete cache
    // Detect a legacy crossover before older caches are removed.
    const legacy=(await caches.keys()).some(k=>k.startsWith('attesta-')&&k!==ACTIVE) &&
                 !(await cache.match(CROSSOVER_KEY));
    const keys=await caches.keys();
    await Promise.all(keys.filter(k=>k.startsWith('attesta-')&&k!==ACTIVE).map(k=>caches.delete(k)));
    await self.clients.claim();
    if(!legacy) return true;
    await cache.put(CROSSOVER_KEY,new Response('crossed'));
    // Only the focused tab reloads; a background tab may hold a job in progress.
    for(const client of await self.clients.matchAll({type:'window',includeUncontrolled:true})){
      if(client.focused && typeof client.navigate==='function'){
        try{ await client.navigate(client.url); }catch(_e){ /* tab closed */ }
      }
    }
    return true;
  })());
});
const RUNTIME_EXT=/\.(?:js|css|json|png|jpe?g|pdf|ttf|webmanifest|html)$/i;
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET') return;
  const url=new URL(e.request.url);
  if(url.origin!==self.location.origin) return;
  const isNavigation=e.request.mode==='navigate';
  // Only immutable static assets are cached at runtime. Navigations and query
  // strings carry per-user state (region/step deep links): caching them pins a
  // stale shell forever and leaves a navigation trace in Cache Storage.
  const cacheable=!isNavigation && !url.search && RUNTIME_EXT.test(url.pathname);
  // A half-open mobile link can leave a network request pending forever; bound
  // it so navigation falls back to the cached shell instead of hanging.
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),15000);
  // Pages serves assets with max-age=600. Force a network fetch for navigations
  // so opening the app always gets the current shell; offline falls back to the
  // cached one. Static assets are already pinned in the precache.
  const fetchOptions={signal:controller.signal};
  if(isNavigation) fetchOptions.cache='reload';
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request,fetchOptions).then(res=>{
    if(!res.ok) return isNavigation?caches.match('./index.html'):res;
    if(cacheable){
      const copy=res.clone();
      caches.open(ACTIVE).then(c=>c.put(e.request,copy)).catch(()=>{ /* quota: non-fatal */ });
    }
    return res;
  }).catch(()=>isNavigation?caches.match('./index.html'):new Response('Attesta asset unavailable',{status:503,statusText:'Offline asset unavailable'}))).finally(()=>clearTimeout(timer)));
});
