import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchWithTimeout} from '../fetch-timeout.js';

test('a stalled fetch is aborted and tagged with its stage',async()=>{
  const previous=globalThis.fetch;
  globalThis.fetch=(_url,options)=>new Promise((_resolve,reject)=>{
    options.signal.addEventListener('abort',()=>reject(new Error('aborted')));
  });
  try{
    await assert.rejects(fetchWithTimeout('assets/model.pdf',20,'template'),
      e=>e.stage==='template'&&/aborted/.test(e.message));
  }finally{ globalThis.fetch=previous; }
});

test('a non-OK response is reported as a stage failure',async()=>{
  const previous=globalThis.fetch;
  globalThis.fetch=async()=>({ok:false,status:503});
  try{
    await assert.rejects(fetchWithTimeout('assets/x.json',100,'template-hashes'),
      e=>e.stage==='template-hashes'&&/503/.test(e.message));
  }finally{ globalThis.fetch=previous; }
});

test('a stalled response body is aborted while being consumed',async()=>{
  const previous=globalThis.fetch;
  globalThis.fetch=(_url,options)=>{
    let abort=null;
    options.signal.addEventListener('abort',()=>abort?.());
    return Promise.resolve({ok:true,status:200,text:()=>new Promise((_resolve,reject)=>{
      abort=()=>reject(new Error('body stalled'));
    })});
  };
  try{
    await assert.rejects(fetchWithTimeout('wallonia.html',20,'print-template',{},r=>r.text()),
      e=>e.stage==='print-template'&&/body stalled|aborted/.test(e.message));
  }finally{ globalThis.fetch=previous; }
});

test('caller options survive the timeout wrapper',async()=>{
  const previous=globalThis.fetch;
  let seen=null;
  globalThis.fetch=async(_u,options)=>{ seen=options; return {ok:true}; };
  try{
    await fetchWithTimeout('flanders.html',100,'x',{headers:{Accept:'text/html'},cache:'no-cache'});
    assert.equal(seen.headers.Accept,'text/html');
    assert.equal(seen.cache,'no-cache');
  }finally{ globalThis.fetch=previous; }
});

test('a successful response is returned with an abort signal attached',async()=>{
  const previous=globalThis.fetch;
  let seen=null;
  globalThis.fetch=async(_url,options)=>{ seen=options; return {ok:true}; };
  try{
    const response=await fetchWithTimeout('assets/x.json',100,'x');
    assert.equal(response.ok,true);
    assert.ok(seen.signal instanceof AbortSignal);
  }finally{ globalThis.fetch=previous; }
});
