import test from 'node:test';
import assert from 'node:assert/strict';

class Request {
  constructor(){ this.result=undefined; this.error=null; this.onsuccess=null; this.onerror=null; }
}

class MemoryStore {
  constructor(){ this.records=new Map(); }
  request(action){
    const tx=this.tx, req=new Request();
    tx.pending++;
    queueMicrotask(()=>{
      try{ req.result=action(); req.onsuccess?.call(req); }
      catch(error){ req.error=error; req.onerror?.call(req); }
      finally{ tx.pending--; tx.maybeComplete(); }
    });
    return req;
  }
  put(value,key){ return this.request(()=>{ this.records.set(key,value); return key; }); }
  delete(key){ return this.request(()=>{ this.records.delete(key); }); }
  clear(){ return this.request(()=>{ this.records.clear(); }); }
  getAllKeys(){ return this.request(()=>[...this.records.keys()]); }
  get(key){ return this.request(()=>this.records.get(key)); }
  openCursor(){
    const tx=this.tx, req=new Request(), entries=[...this.records.entries()];
    let index=0;
    tx.pending++;
    const step=()=>queueMicrotask(()=>{
      if(index===entries.length){
        req.result=null; req.onsuccess?.call(req); tx.pending--; tx.maybeComplete(); return;
      }
      const [key,value]=entries[index++];
      req.result={key,value,continue:()=>{ tx.pending++; step(); }};
      req.onsuccess?.call(req);
      tx.pending--; tx.maybeComplete();
    });
    step();
    return req;
  }
}

class MemoryTransaction {
  constructor(store){
    this.store=store; store.tx=this;
    this.pending=0; this.done=false;
    this.oncomplete=null; this.onerror=null; this.onabort=null; this.error=null;
  }
  objectStore(){ return this.store; }
  maybeComplete(){
    if(this.done||this.pending!==0) return;
    this.done=true;
    queueMicrotask(()=>this.oncomplete?.());
  }
}

class MemoryDatabase {
  constructor(){ this.store=new MemoryStore(); }
  get objectStoreNames(){ return {contains:name=>name==='files'}; }
  createObjectStore(){}
  transaction(){ return new MemoryTransaction(this.store); }
}

class MemoryIndexedDB {
  constructor(){ this.database=new MemoryDatabase(); this.opened=false; }
  open(){
    const req=new Request();
    queueMicrotask(()=>{
      req.result=this.database;
      if(!this.opened){ this.opened=true; req.onupgradeneeded?.call(req); }
      req.onsuccess?.call(req);
    });
    return req;
  }
}

globalThis.indexedDB=new MemoryIndexedDB();
const {saveAttachmentBytes,loadAttachmentBytes,clearAttachmentBytes}=await import('../attachments.js');

function file(contents,name='same.pdf'){
  return new File([contents],name,{type:'application/pdf'});
}

async function text(map){
  const stored=map.get('tickets')?.[0];
  return stored?(stored.blob||stored).text():null;
}

test('attachment bytes are isolated between regional drafts with the same filename',async()=>{
  await saveAttachmentBytes(new Map([['tickets',[file('wallonia bytes')]]]),'wallonia');
  await saveAttachmentBytes(new Map([['tickets',[file('flanders bytes')]]]),'flanders');
  assert.equal(await text(await loadAttachmentBytes('wallonia')),'wallonia bytes');
  assert.equal(await text(await loadAttachmentBytes('flanders')),'flanders bytes');
});

test('legacy bare keys are adopted into the resumed region, not deleted',async()=>{
  const records=globalThis.indexedDB.database.store.records;
  const blob=file('legacy bytes','legacy.pdf');
  records.set('legacy-ticket',[{name:'legacy.pdf',type:'application/pdf',size:11,blob}]);
  const map=await loadAttachmentBytes('wallonia');
  assert.ok(map.has('legacy-ticket'));
  assert.equal((await map.get('legacy-ticket')[0].blob.text()),'legacy bytes');
  assert.equal(records.has('legacy-ticket'),false);
  assert.equal(records.has('wallonia:legacy-ticket'),true);
  // Adoption is one-shot and does not duplicate on later loads.
  await loadAttachmentBytes('wallonia');
  assert.equal([...records.keys()].filter(k=>k.endsWith('legacy-ticket')).length,1);
});

test('a changed-key save rewrites only that ticket',async()=>{
  const records=globalThis.indexedDB.database.store.records;
  for(const key of [...records.keys()]) if(key.startsWith('wallonia:')) records.delete(key);
  await saveAttachmentBytes(new Map([['a',[file('A','a.pdf')]],['b',[file('B','b.pdf')]]]),'wallonia','a');
  assert.equal(records.has('wallonia:a'),true);
  assert.equal(records.has('wallonia:b'),false);
});

test('a legacy key not referenced by the loaded draft is left untouched',async()=>{
  const records=globalThis.indexedDB.database.store.records;
  records.set('other-client-ticket',[{name:'other.pdf',blob:file('other','other.pdf')}]);
  const map=await loadAttachmentBytes('flanders',new Set(['tickets']));
  assert.equal(map.has('other-client-ticket'),false);
  assert.equal(records.has('other-client-ticket'),true);
  assert.equal(records.has('flanders:other-client-ticket'),false);
});

test('a scoped key always wins over a legacy key with the same name',async()=>{
  const records=globalThis.indexedDB.database.store.records;
  records.set('collision',[{name:'x',blob:file('legacy','x')}]);
  records.set('flanders:collision',[{name:'x',blob:file('scoped','x')}]);
  const map=await loadAttachmentBytes('flanders');
  assert.equal((await map.get('collision')[0].blob.text()),'scoped');
  assert.equal(records.has('collision'),false);
});

test('clearing one regional draft preserves attachment bytes for the others',async()=>{
  await saveAttachmentBytes(new Map([['tickets',[file('wallonia bytes')]]]),'wallonia');
  await saveAttachmentBytes(new Map([['tickets',[file('brussels bytes')]]]),'brussels');
  await clearAttachmentBytes('wallonia');
  assert.equal(await text(await loadAttachmentBytes('wallonia')),null);
  assert.equal(await text(await loadAttachmentBytes('brussels')),'brussels bytes');
});

test('a null scope never adopts bare legacy keys',async()=>{
  const records=globalThis.indexedDB.database.store.records;
  records.set('orphan-ticket',[{name:'orphan.pdf',blob:file('orphan','orphan.pdf')}]);
  await loadAttachmentBytes(null);
  assert.equal(records.has('orphan-ticket'),true);
  assert.equal(records.has('default:orphan-ticket'),false);
  // The owning region adopts it when actually opened.
  const map=await loadAttachmentBytes('flanders');
  assert.ok(map.has('orphan-ticket'));
  assert.equal(records.has('flanders:orphan-ticket'),true);
  assert.equal(records.has('orphan-ticket'),false);
});

test('clearing a regional draft preserves legacy bytes until their owner is resumed',async()=>{
  indexedDB.database.store.records.set('tickets',[file('legacy bytes')]);
  await saveAttachmentBytes(new Map([['tickets',[file('brussels bytes')]]]),'brussels');
  await clearAttachmentBytes('wallonia');
  // The bare key may belong to another regional draft — only purge(null) may
  // delete it, and loadAttachmentBytes adopts it into the correct scope.
  assert.equal(indexedDB.database.store.records.has('tickets'),true);
  assert.equal(await text(await loadAttachmentBytes('brussels')),'brussels bytes');
  assert.equal(indexedDB.database.store.records.has('tickets'),false);
});

test('re-saving one key does not delete other keys in the same scope',async()=>{
  await saveAttachmentBytes(new Map([['a',[file('A first')]],['b',[file('B kept')]]]),'wallonia');
  await saveAttachmentBytes(new Map([['a',[file('A second')]],['b',[file('B kept')]]]),'wallonia');
  const stored=await loadAttachmentBytes('wallonia');
  assert.equal(await stored.get('a')[0].blob.text(),'A second');
  assert.equal(await stored.get('b')[0].blob.text(),'B kept');
});

test('unscoped attachment operations retain their clear-all behavior',async()=>{
  await saveAttachmentBytes(new Map([['tickets',[file('default bytes')]]]));
  assert.equal(await text(await loadAttachmentBytes()),'default bytes');
  await clearAttachmentBytes();
  assert.equal(await text(await loadAttachmentBytes()),null);
});
