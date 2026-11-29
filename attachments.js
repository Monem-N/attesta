// Attachment byte persistence. `File` objects are structured-cloneable, so
// IndexedDB keeps the original bytes and names across reloads. localStorage
// only holds the draft's file names, which is why reloaded drafts previously
// warned about missing tickets.
const DB='attesta-attachments', STORE='files', VERSION=1;
const DEFAULT_SCOPE='default';
const scopePrefix=scope=>`${scope||DEFAULT_SCOPE}:`;
const storageKey=(scope,key)=>`${scopePrefix(scope)}${key}`;
// Before scopes existed, keys were stored bare (for example `tickets`). They
// are adopted only when a real region is loaded; a null/default scope must not
// claim them, and only a full purge (scope===null) may delete them outright.
const isLegacyKey=key=>typeof key==='string' && !key.includes(':');
let dbPromise=null;

function open(){
  if(dbPromise) return dbPromise;
  dbPromise=new Promise((resolve,reject)=>{
    if(typeof indexedDB==='undefined'){ reject(new Error('indexedDB unavailable')); return; }
    const req=indexedDB.open(DB,VERSION);
    req.onupgradeneeded=()=>{
      const db=req.result;
      if(!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onblocked=()=>reject(new Error('indexedDB upgrade blocked by another tab'));
    req.onsuccess=()=>{
      const db=req.result;
      // A newer version in another tab must not leave this connection blocking.
      db.onversionchange=()=>{ db.close(); dbPromise=null; };
      resolve(db);
    };
    req.onerror=()=>reject(req.error||new Error('indexedDB open failed'));
  }).catch(e=>{ dbPromise=null; throw e; });
  return dbPromise;
}

function tx(mode,fn){
  return open().then(db=>new Promise((resolve,reject)=>{
    const t=db.transaction(STORE,mode);
    const store=t.objectStore(STORE);
    let settled=false;
    const timer=setTimeout(()=>{
      if(settled) return;
      settled=true;
      try{ t.abort(); }catch(_e){ /* already finished */ }
      reject(new Error('indexedDB transaction timeout'));
    },10000);
    const finish=(fn2,value)=>{ if(settled) return; settled=true; clearTimeout(timer); fn2(value); };
    let result;
    try{ result=fn(store); }catch(e){ clearTimeout(timer); settled=true; reject(e); return; }
    t.oncomplete=()=>finish(resolve,result);
    t.onerror=()=>finish(reject,t.error||new Error('indexedDB transaction failed'));
    t.onabort=()=>finish(reject,t.error||new Error('indexedDB transaction aborted'));
  }));
}

export async function saveAttachmentBytes(map,scope=DEFAULT_SCOPE,changedKey=null){
  await tx('readwrite',store=>{
    // Replace only this draft's set. Another regional draft may have a file
    // with the same name, and its bytes must not be deleted or reused.
    const prefix=scopePrefix(scope);
    const keys=store.getAllKeys();
    keys.onsuccess=()=>{
      // Delete only scoped keys that are no longer present in this draft;
      // still-present tickets are never deleted on a re-selection.
      const wanted=new Map([...map].filter(([,files])=>files&&files.length).map(([key,files])=>[storageKey(scope,key),files]));
      for(const key of keys.result){
        if(typeof key==='string' && key.startsWith(prefix) && !wanted.has(key)) store.delete(key);
      }
      // Metadata alone cannot identify a re-selected file (two files with the
      // same name/size can have different bytes), so always write the wanted
      // set. The win here is not deleting still-present keys on every change.
      // Only the changed field is written. Re-writing every blob on each
      // selection can exceed the transaction timeout and roll back the NEW
      // ticket along with all the old ones. Still-present keys are never
      // deleted above, so this is safe as well as bounded.
      const toWrite=changedKey
        ? [...wanted].filter(([key])=>key===storageKey(scope,changedKey))
        : wanted;
      for(const [key,files] of toWrite)
        store.put(files.map(f=>({name:f.name,type:f.type,size:f.size,blob:f})),key);
    };
  });
}

export async function loadAttachmentBytes(scope=DEFAULT_SCOPE,referencedNames=null){
  // readwrite so legacy bare keys can be adopted into this scope in one
  // transaction. Scoped keys always win; a legacy key is rekeyed, never copied.
  const stored=await tx('readwrite',store=>{
    const out=new Map(), legacy=new Map();
    const prefix=scopePrefix(scope);
    const req=store.openCursor();
    req.onsuccess=()=>{
      const cursor=req.result;
      if(!cursor){
        // Adopt only for a named region. `default`/null loaders must leave bare
        // keys untouched so the draft that owns them can claim them later.
        if(scope && scope!==DEFAULT_SCOPE){
          for(const [key,value] of legacy){
            // Never claim a legacy key the loaded draft does not reference:
            // it may belong to another client's regional draft on this device.
            if(referencedNames && !referencedNames.has(key)) continue;
            if(!out.has(key)){
              out.set(key,value);
              store.put(value,storageKey(scope,key));
            }
            store.delete(key);
          }
        }
        return;
      }
      const key=cursor.key;
      if(typeof key==='string' && key.startsWith(prefix))
        out.set(key.slice(prefix.length),cursor.value||[]);
      else if(typeof key==='string' && isLegacyKey(key) && scope && scope!==DEFAULT_SCOPE)
        legacy.set(key,cursor.value||[]);
      cursor.continue();
    };
    return out;
  });
  return stored;
}

export async function clearAttachmentBytes(scope){
  await tx('readwrite',store=>{
    if(scope==null){ store.clear(); return; }
    const prefix=scopePrefix(scope);
    const req=store.openCursor();
    req.onsuccess=()=>{
      const cursor=req.result;
      if(!cursor) return;
      // Only this draft's scoped keys. Legacy keys may belong to another
      // regional draft and are adopted when that draft is resumed.
      if(typeof cursor.key==='string' && cursor.key.startsWith(prefix))
        store.delete(cursor.key);
      cursor.continue();
    };
  });
}
