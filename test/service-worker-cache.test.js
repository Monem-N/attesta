import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const serviceWorker=read('sw.js');
const assetList=serviceWorker.match(/const ASSETS=\[([\s\S]*?)\];/)[1];
const precacheUrls=[...assetList.matchAll(/'(\.\/[^']*)'/g)].map(m=>m[1]);
const assets=new Set(precacheUrls.filter(url=>url!=='./').map(url=>url.slice(2)));

function localDependencyClosure(entry){
  const seen=new Set(), missing=new Set();
  const walk=file=>{
    if(seen.has(file)) return;
    seen.add(file);
    const source=read(file);
    for(const match of source.matchAll(/(?:from\s*|import\s*\()\s*['"](\.[^'"]+)['"]/g)){
      const resolved=path.posix.normalize(path.posix.join(path.posix.dirname(file),match[1]));
      if(!assets.has(resolved)) missing.add(resolved);
      if(resolved.endsWith('.js')) walk(resolved);
    }
  };
  walk(entry);
  return {seen,missing};
}

test('every local module reachable from app.js is precached for first offline launch',()=>{
  const {missing}=localDependencyClosure('app.js');
  assert.deepEqual([...missing].sort(),[]);
});

test('every service-worker precache asset exists',()=>{
  const missing=[...assets].filter(asset=>!fs.existsSync(path.join(root,asset))).sort();
  assert.deepEqual(missing,[]);
});

test('official print logos are available offline',()=>{
  const needed=[
    'assets/logos/wallonie.jpg','assets/logos/dgo4.png',
    'assets/logos/air-climat.jpg','assets/br-logo-5.png',
  ];
  assert.deepEqual(needed.filter(asset=>!assets.has(asset)),[]);
});

function makeSwSandbox(fetchImpl){
  const listeners=new Map(), fetched=[], stored=new Map();
  const oldCaches=new Set(), deleted=[], clientMessages=[], navigated=[];
  const client={
    postMessage:msg=>clientMessages.push(msg),
    focused:true,
    url:'https://example.test/',
    navigate:async url=>{ navigated.push(url); },
  };
  let skipped=false, claimed=false;
  const timers=[];
  const cache={
    async addAll(){},
    async put(url,response){ stored.set(String(url),response); },
    async match(url){ return stored.get(String(url))||null; },
    async delete(url){ stored.delete(String(url)); },
  };
  const sandbox={
    URL,
    AbortController,
    // Recorded, not auto-fired: tests can expire a timeout on demand.
    setTimeout:(fn,ms)=>{ timers.push({fn,ms}); return timers.length; },
    clearTimeout:()=>{},
    Response,
    caches:{
      open:async()=>cache,
      match:async request=>stored.get(String(request))||null,
      keys:async()=>[...oldCaches,...stored.keys()],
      delete:async key=>{
        deleted.push(key); oldCaches.delete(key); stored.delete(key);
      },
    },
    fetch:fetchImpl||(async(url,options)=>{ fetched.push({url,options}); return {ok:true}; }),
    self:{
      addEventListener:(type,handler)=>listeners.set(type,handler),
      skipWaiting:async()=>{ skipped=true; },
      // An installing worker controls no clients: only includeUncontrolled
      // requests may see the page, mirroring the real ServiceWorkerContainer.
      clients:{claim:async()=>{ claimed=true; },matchAll:async opts=>opts?.includeUncontrolled?[client]:[]},
      location:{origin:'https://example.test'},
    }
  };
  vm.runInNewContext(serviceWorker,sandbox);
  return {listeners,fetched,stored,oldCaches,deleted,clientMessages,navigated,timers,
    fireLastTimer:()=>timers[timers.length-1]?.fn(),
    isSkipped:()=>skipped,isClaimed:()=>claimed};
}

test('service-worker install refreshes every precache entry from the network without skipWaiting',async()=>{
  const {listeners,fetched,stored,isSkipped}=makeSwSandbox();
  let installPromise;
  listeners.get('install')({waitUntil:promise=>{ installPromise=promise; }});
  await installPromise;
  assert.deepEqual(fetched.map(call=>call.url).sort(),[...precacheUrls].sort());
  // Every asset plus the completeness marker is written on a successful install.
  assert.equal(stored.size,precacheUrls.length+1);
  assert.ok(stored.has('./.offline-complete'));
  assert.ok(fetched.every(call=>call.options?.cache==='reload'));
  // Install must NOT take over immediately; the app prompts the user to reload.
  assert.equal(isSkipped(),false);
});

test('service-worker activates a waiting worker only on a SKIP_WAITING message',async()=>{
  const {listeners,isSkipped}=makeSwSandbox();
  assert.equal(isSkipped(),false);
  listeners.get('message')({data:{type:'SKIP_WAITING'}});
  assert.equal(isSkipped(),true);
});

test('service-worker ignores unrelated messages',async()=>{
  const {listeners,isSkipped}=makeSwSandbox();
  listeners.get('message')({data:{type:'OTHER'}});
  listeners.get('message')({});
  assert.equal(isSkipped(),false);
});

test('one-time legacy crossover activates and reloads only the focused tab',async()=>{
  const {listeners,stored,oldCaches,navigated,isSkipped,isClaimed}=makeSwSandbox();
  oldCaches.add('attesta-v34-staging');
  let installPromise,activatePromise;
  listeners.get('install')({waitUntil:p=>{ installPromise=p; }});
  await installPromise;
  // Pre-auto-adopt clients cannot apply an update themselves, so take over.
  assert.equal(isSkipped(),true);
  listeners.get('activate')({waitUntil:p=>{ activatePromise=p; }});
  await activatePromise;
  assert.equal(isClaimed(),true);
  assert.deepEqual(navigated,['https://example.test/']);
  assert.ok(stored.has('./.legacy-crossed'));

  // The marker makes the crossover one-shot: future updates use the app prompt.
  navigated.length=0;
  listeners.get('activate')({waitUntil:p=>{ activatePromise=p; }});
  await activatePromise;
  assert.deepEqual(navigated,[]);
});

test('a failed OPTIONAL asset does not block install or cache cleanup',async()=>{
  const {listeners,stored,oldCaches,deleted}=makeSwSandbox(async url=>({
    ok:!String(url).includes('br-solid-fuel-model.pdf'),
  }));
  // A prior known-good cache makes required failures reject; optional ones
  // must still install. Without this seed the test cannot distinguish them.
  stored.set('./.offline-complete',{ok:true});
  oldCaches.add('attesta-v20');
  let installPromise, activatePromise;
  listeners.get('install')({waitUntil:p=>{ installPromise=p; }});
  await installPromise;
  assert.equal(stored.has('./.offline-complete'),true);
  listeners.get('activate')({waitUntil:p=>{ activatePromise=p; }});
  await activatePromise;
  assert.ok(deleted.includes('attesta-v20'));
});

test('a PURGE_USER_DATA message deletes per-user caches but keeps the shell',async()=>{
  const {listeners,stored,oldCaches,deleted}=makeSwSandbox();
  const version=serviceWorker.match(/const CACHE='attesta-v(\d+)'/)?.[1];
  const active=version?`attesta-v${version}-staging`:null;
  assert.ok(active,'SW must define a staging shell cache');
  oldCaches.add('attesta-v20');
  oldCaches.add(active);
  let purgePromise;
  listeners.get('message')({data:{type:'PURGE_USER_DATA'},waitUntil:p=>{ purgePromise=p; }});
  await purgePromise;
  assert.ok(deleted.includes('attesta-v20'));
  assert.ok(!deleted.includes(active),'the offline shell cache must survive purge');
});

test('non-OK HTTP responses are retried like thrown fetch errors',async()=>{
  let calls=0;
  const {listeners,fetched,stored}=makeSwSandbox(async url=>{
    if(String(url).includes('index.html') && ++calls===1) return {ok:false,status:503};
    return {ok:true};
  });
  let installPromise;
  listeners.get('install')({waitUntil:p=>{ installPromise=p; }});
  await installPromise;
  assert.equal(calls,2); // first non-OK response, then the retry
  assert.ok(stored.has('./.offline-complete'));
});

test('install retries a flaky precache fetch and passes an abort signal',async()=>{
  let calls=0;
  const {listeners,fetched,stored}=makeSwSandbox(async()=>{
    if(++calls===1) throw new Error('flaky');
    return {ok:true};
  });
  let installPromise;
  listeners.get('install')({waitUntil:p=>{ installPromise=p; }});
  await installPromise;
  assert.equal(calls,precacheUrls.length+1);
  assert.equal(stored.size,precacheUrls.length+1);
  assert.ok(fetched.every(call=>call.options?.signal));
});

test('an incomplete required precache rejects install and keeps the previous cache',async()=>{
  const {listeners,stored,oldCaches,deleted,clientMessages}=makeSwSandbox(async url=>({
    ok:!String(url).includes('app.js'),
  }));
  stored.set('./.offline-complete',{ok:true}); // a previous complete cache exists
  oldCaches.add('attesta-v20');
  let installPromise, activatePromise;
  listeners.get('install')({waitUntil:p=>{ installPromise=p; }});
  await assert.rejects(installPromise,/required precache assets missing/);
  assert.ok(clientMessages.some(m=>m.type==='INSTALL_FAILED'));
  listeners.get('activate')({waitUntil:p=>{ activatePromise=p; }});
  await activatePromise;
  assert.equal(stored.has('./.offline-complete'),false);
  assert.ok(oldCaches.has('attesta-v20'));
  assert.ok(!deleted.includes('attesta-v20'));
});

test('a pre-marker cache is still a baseline for upgrade safety',async()=>{
  const {listeners,stored,oldCaches}=makeSwSandbox(async url=>({
    ok:!String(url).includes('app.js'),
  }));
  // Older deployed caches have no COMPLETE_KEY but do hold the app shell.
  stored.set('./index.html',{ok:true});
  stored.set('./app.js',{ok:true});
  oldCaches.add('attesta-v20');
  let installPromise;
  listeners.get('install')({waitUntil:p=>{ installPromise=p; }});
  await assert.rejects(installPromise,/required precache assets missing/);
});

test('an incomplete cache never claims clients on activate',async()=>{
  const {listeners,stored,isClaimed}=makeSwSandbox(async()=>({ok:true}));
  let installPromise, activatePromise;
  listeners.get('install')({waitUntil:p=>{ installPromise=p; }});
  await installPromise;
  // Remove the marker to simulate a failed/incomplete staging install.
  stored.delete('./.offline-complete');
  listeners.get('activate')({waitUntil:p=>{ activatePromise=p; }});
  await activatePromise;
  assert.equal(isClaimed(),false);
});

test('a complete cache does claim clients on activate',async()=>{
  const {listeners,isClaimed}=makeSwSandbox(async()=>({ok:true}));
  let installPromise, activatePromise;
  listeners.get('install')({waitUntil:p=>{ installPromise=p; }});
  await installPromise;
  listeners.get('activate')({waitUntil:p=>{ activatePromise=p; }});
  await activatePromise;
  assert.equal(isClaimed(),true);
});

test('a first-ever install with a failed required asset rejects so it can retry',async()=>{
  const {listeners,stored}=makeSwSandbox(async url=>({
    ok:!String(url).includes('app.js'),
  }));
  let installPromise;
  listeners.get('install')({waitUntil:p=>{ installPromise=p; }});
  await assert.rejects(installPromise,/required precache assets missing/);
  assert.equal(stored.has('./.offline-complete'),false);
});

test('a stale completeness marker cannot survive a partial re-install',async()=>{
  const {listeners,stored,oldCaches,deleted}=makeSwSandbox(async url=>({
    ok:!String(url).includes('app.js'),
  }));
  stored.set('./.offline-complete',{ok:true});
  oldCaches.add('attesta-v20');
  let installPromise, activatePromise;
  listeners.get('install')({waitUntil:p=>{ installPromise=p; }});
  await assert.rejects(installPromise,/required precache assets missing/);
  listeners.get('activate')({waitUntil:p=>{ activatePromise=p; }});
  await activatePromise;
  assert.equal(stored.has('./.offline-complete'),false);
  assert.ok(oldCaches.has('attesta-v20'));
  assert.ok(!deleted.includes('attesta-v20'));
});

test('runtime fetches carry an abort signal',async()=>{
  let sawSignal=false;
  const {listeners}=makeSwSandbox(async(_url,options)=>{
    sawSignal=!!options?.signal;
    return {ok:true,clone:()=>({})};
  });
  let response;
  listeners.get('fetch')({request:{method:'GET',mode:'navigate',url:'https://example.test/'},
    respondWith:p=>{ response=p; }});
  await response;
  assert.equal(sawSignal,true);
});

test('a stalled runtime fetch has a 15s abort deadline',async()=>{
  const {listeners,timers,fireLastTimer}=makeSwSandbox(async()=>({ok:true,clone:()=>({})}));
  listeners.get('fetch')({request:{method:'GET',mode:'navigate',url:'https://example.test/'},
    respondWith:()=>{}});
  assert.equal(timers.length,1);
  assert.equal(timers[0].ms,15000);
  // Firing the deadline must not throw even while the request is still pending.
  fireLastTimer();
});

test('a non-OK navigation also falls back to the cached shell',async()=>{
  const {listeners,stored}=makeSwSandbox(async()=>({ok:false,status:503}));
  const shell={ok:true,body:'shell'};
  stored.set('./index.html',shell);
  let response;
  listeners.get('fetch')({request:{method:'GET',mode:'navigate',url:'https://example.test/'},
    respondWith:p=>{ response=p; }});
  assert.equal(await response,shell);
});

test('offline navigation falls back to the cached app shell',async()=>{
  const shell={ok:true,body:'shell'};
  const {listeners,stored}=makeSwSandbox(async()=>{ throw new Error('offline'); });
  stored.set('./index.html',shell);
  let result;
  listeners.get('fetch')({
    request:{method:'GET',mode:'navigate',url:'https://example.test/?region=wallonia&step=2'},
    respondWith:p=>{ result=p; },
  });
  assert.equal(await result,shell);
});

test('runtime cache ignores query-string deep links',async()=>{
  const {listeners,stored}=makeSwSandbox(async()=>({ok:true,clone:()=>({})}));
  let result;
  listeners.get('fetch')({
    request:{method:'GET',mode:'cors',url:'https://example.test/app.js?region=flanders&step=1'},
    respondWith:p=>{ result=p; },
  });
  await result;
  assert.equal(stored.size,0);
});

test('runtime cache stores ordinary static assets',async()=>{
  const {listeners,stored}=makeSwSandbox(async()=>({ok:true,clone:()=>({})}));
  let result;
  listeners.get('fetch')({
    request:{method:'GET',mode:'cors',url:'https://example.test/assets/logo.png'},
    respondWith:p=>{ result=p; },
  });
  await result;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(stored.size,1);
});

test('cross-origin requests are left to the browser',()=>{
  const {listeners}=makeSwSandbox();
  let called=false;
  listeners.get('fetch')({
    request:{method:'GET',url:'https://other.test/app.js'},
    respondWith:()=>{ called=true; },
  });
  assert.equal(called,false);
});
