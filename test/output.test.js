import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const require=createRequire(import.meta.url);
const tmp=os.tmpdir();
const libPath=path.join(tmp,'attesta-output-pdf-lib.cjs');
const fkPath=path.join(tmp,'attesta-output-fontkit.cjs');
fs.copyFileSync(new URL('../vendor/pdf-lib.min.js',import.meta.url),libPath);
fs.copyFileSync(new URL('../vendor/fontkit.umd.min.js',import.meta.url),fkPath);
globalThis.window={PDFLib:require(libPath),fontkit:require(fkPath)};
globalThis.fetch=async(p)=>{
  const abs=new URL('../'+p,import.meta.url);
  return {ok:fs.existsSync(abs),arrayBuffer:async()=>fs.readFileSync(abs),
    json:async()=>JSON.parse(fs.readFileSync(abs))};
};
const {buildAttestation,embedSignature}=await import('../output.js');

for(const conformity of ['CONFORME','NON CONFORME']){
  test(`Brussels solid-fuel PDF prints the ${conformity.toLowerCase()} deadline`,async()=>{
    const blob=await buildAttestation({region:'brussels',data:{fuel:'Solide',
      controlDate:'2026-01-31',conformity}});
    assert.equal(blob.type,'application/pdf');
    assert.ok(blob.audit.printed.includes('nextDueDate'));
    assert.ok(!blob.audit.warnings.some(w=>w.startsWith('nextDueDate:')));
  });
}

for(const conformity of ['CONFORME','NON CONFORME']){
  test(`Brussels solid-fuel underlines the ${conformity.toLowerCase()} declaration without ticking stopProtocol`,async()=>{
    const blob=await buildAttestation({region:'brussels',data:{fuel:'Solide',
      controlDate:'2026-01-31',conformity,stopProtocol:'OUI'}});
    assert.equal(blob.type,'application/pdf');
    // The declaration word is underlined via br-option-marks.json …
    assert.ok(blob.audit.ticked.includes('conformity'));
    // … and the coarse legacy heuristic no longer ticks the stopProtocol OUI/NON
    // pair that sits next to the conformity anchor (the prior legal defect).
    assert.ok(!blob.audit.ticked.includes('stopProtocol'));
  });
}

test('Brussels PDF drops a stale deadline when the control date is invalid',async()=>{
  const blob=await buildAttestation({region:'brussels',data:{fuel:'Solide',
    controlDate:'2026-02-30',conformity:'CONFORME',nextDueDate:'01/01/1999'}});
  assert.ok(blob.audit.omitted.includes('nextDueDate'));
  assert.ok(!blob.audit.printed.includes('nextDueDate'));
});

test('output tolerates malformed persisted scalar values',async()=>{
  const poison={toString:null};
  const blob=await buildAttestation({region:'brussels',data:{fuel:poison,controlDate:poison,conformity:poison}});
  assert.equal(blob.type,'application/json');
  const payload=JSON.parse(await blob.text());
  assert.equal(payload.mode,'manual-rekey');
});

test('Wallonia calibrated output tolerates malformed persisted scalars',async()=>{
  const poison={toString:null};
  const data=Object.fromEntries(['controlDate','attestNumber','techCategory','techName',
    'clientName','clientStreetName','clientStreetNumber','clientCity','techEmail',
    'applianceLocation','model','defects','analyzerMake','analyzerSerial','measureTime',
    'nozzleMake','nozzleFlow','nozzleAngle','conformity','powerKw','followUp',
    'techSignatureName','recipientName','recipientCapacity'].map(key=>[key,poison]));
  const blob=await buildAttestation({region:'wallonia',data});
  assert.equal(blob.type,'application/pdf');
});

test('shipped Brussels solid-fuel PDF is a structurally valid 4-page document',async()=>{
  // Structural gate on the only PDF the app actually generates (output.js).
  // The Wallonia/Flanders path is browser-rendered HTML; the former PyMuPDF
  // gate only ever certified the now-removed dead Wallonia renderer.
  const blob=await buildAttestation({region:'brussels',data:{fuel:'Solide',
    controlDate:'2026-01-31',conformity:'CONFORME'}});
  assert.equal(blob.type,'application/pdf');
  const doc=await globalThis.window.PDFLib.PDFDocument.load(await blob.arrayBuffer());
  assert.equal(doc.getPageCount(),4);
});

test('Wallonia orifices exemption marks the correct OUI/NON box',async()=>{
  const exempt=await buildAttestation({region:'wallonia',data:{controlDate:'2026-01-31',orifices:'Dispensé'}});
  const present=await buildAttestation({region:'wallonia',data:{controlDate:'2026-01-31',orifices:'Présent et conforme'}});
  assert.ok(exempt.audit.printed.includes('orifices:oui'));
  assert.ok(!exempt.audit.printed.includes('orifices:non'));
  assert.ok(present.audit.printed.includes('orifices:non'));
  assert.ok(!present.audit.printed.includes('orifices:oui'));
});

test('Wallonia global verdict cannot contradict a failing comparison column',async()=>{
  const blob=await buildAttestation({region:'wallonia',data:{
    controlDate:'2026-01-31',cmpSmoke:'non OK',globalResult:'',
  }});
  assert.ok(blob.audit.printed.includes('verdict:global:non OK'));
});

test('oversized attachment is rejected before its bytes are decoded',async()=>{
  let decoded=false;
  const file={
    name:'huge.png',type:'image/png',size:26*1024*1024,
    arrayBuffer:async()=>{ decoded=true; return new Uint8Array([1]).buffer; },
  };
  await assert.rejects(
    buildAttestation({region:'brussels',data:{fuel:'Solide',controlDate:'2026-01-31',conformity:'CONFORME'}},
      new Map([['tickets',[file]]])),
    e=>e.stage==='attachment'
  );
  assert.equal(decoded,false);
});

test('Brussels declaration words are pinned in the option map',async()=>{
  const r=await fetch('assets/br-option-marks.json');
  assert.equal(r.ok,true);
  const marks=await r.json();
  assert.deepEqual(Object.keys(marks.conformity).sort(),['CONFORME','NON CONFORME']);
  // The neighbouring stopProtocol pair must never be used as a declaration tick.
  assert.equal(marks.stopProtocol,undefined);
});

test('coordinate-bearing assets are hash-pinned to their current bytes',()=>{
  const hashes=JSON.parse(fs.readFileSync(new URL('../assets/template-hashes.json',import.meta.url),'utf8'));
  for(const name of ['checkbox-rects.json','br-option-marks.json','wa-attestation-blank.pdf']){
    const bytes=fs.readFileSync(new URL(`../assets/${name}`,import.meta.url));
    assert.equal(hashes[name],createHash('sha256').update(bytes).digest('hex'),`${name} hash drifted`);
  }
});

test('export rejects an unbounded number of attachments',async()=>{
  const files=Array.from({length:21},(_,i)=>({
    name:`ticket-${i}.png`, type:'image/png', size:1,
    arrayBuffer:async()=>new Uint8Array([1]).buffer,
  }));
  await assert.rejects(
    buildAttestation({region:'brussels',data:{fuel:'Solide',controlDate:'2026-01-31',conformity:'CONFORME'}},
      new Map([['tickets',files]])),
    e=>e.stage==='attachment'
  );
});

test('typed signatures support names outside the standard PDF font',async()=>{
  const doc=await globalThis.window.PDFLib.PDFDocument.create();
  for(let i=0;i<4;i++) doc.addPage([595,842]);
  const audit={printed:[],warnings:[],omitted:[]};
  const previousDocument=globalThis.document;
  let drawnText='';
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  globalThis.document={createElement:()=>({
    width:0,height:0,
    getContext:()=>({setTransform(){},fillRect(){},measureText:text=>({width:text.length*10}),fillText(text){drawnText=text;}}),
    toDataURL:()=>png,
  })};
  try{
    const embedded=await embedSignature(doc,{v:1,typed:'李 AMARA'},'wallonia',audit);
    assert.equal(embedded,true);
    assert.equal(drawnText,'李 AMARA');
    assert.ok(audit.printed.includes('signature'));
    assert.deepEqual(audit.omitted,[]);
  }finally{ globalThis.document=previousDocument; }
});
