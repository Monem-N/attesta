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
const {nextDueForModel}=await import('../regions/flanders.js');

test('the Flanders cleaning model uses the annual cleaning date, not the 2-year cycle',()=>{
  const data={controlDate:'2026-01-31',fuel:'Gasvormig'};
  const cleaning=nextDueForModel('fl-reiniging',data.controlDate,data);
  const combustion=nextDueForModel('fl-verbranding',data.controlDate,data);
  assert.equal(cleaning.date.getFullYear(),2027);
  assert.equal(combustion.date.getFullYear(),2028);
});

test('the combined document exports the combustion model with the 2-year deadline',async()=>{
  const data={fuel:'Gasvormig',document:'Verbrandingsattest + reinigingsattest',controlDate:'2026-01-31'};
  const blob=await buildAttestation({region:'flanders',data});
  assert.equal(blob.type,'application/pdf');
  assert.equal(blob.audit.template.model,'fl-verbranding');
  assert.equal(nextDueForModel(blob.audit.template.model,data.controlDate,data).date.getFullYear(),2028);
});

test('the Brussels data-prep payload carries the computed next-control date',async()=>{
  const blob=await buildAttestation({region:'brussels',data:{fuel:'Gaz',controlDate:'2026-01-31',
    conformity:'CONFORME',signature:{v:1,typed:'Jan Jansen'}}});
  const payload=JSON.parse(await blob.text());
  assert.equal(payload.schemaVersion,2);
  assert.equal(payload.data.signature,undefined); // signature is personal data
  assert.equal(payload.data.nextDueDate,'31/01/2028'); // +2 years for gas
  const nonConform=await buildAttestation({region:'brussels',data:{fuel:'Gaz',controlDate:'2026-01-31',conformity:'NON CONFORME'}});
  assert.equal(JSON.parse(await nonConform.text()).data.nextDueDate,'30/06/2026'); // +5 months
});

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

test('Brussels ≥1000 kW appends the ≥1 MW annex with its own measurements',async()=>{
  const blob=await buildAttestation({region:'brussels',data:{fuel:'Solide',
    controlDate:'2026-01-31',conformity:'CONFORME',powerKw:'1200',annex1mw:true,
    o2:'5',co2:'10',co:'200',flueTemp:'180',draughtPa:'12'}});
  assert.equal(blob.type,'application/pdf');
  const doc=await globalThis.window.PDFLib.PDFDocument.load(await blob.arrayBuffer());
  // 4 official pages + the standalone ≥1 MW annex.
  assert.equal(doc.getPageCount(),5);
  assert.equal(blob.audit.annex?.src,'assets/br-1mw-annex.pdf');
  for(const key of ['draughtPa','o2','co2','co','flueTemp']){
    assert.ok(blob.audit.printed.includes(`annex.${key}`),`annex.${key} not printed`);
    // The inapplicable < 1 MW page must not be filled for a ≥1000 kW job.
    assert.ok(!blob.audit.printed.includes(key),`${key} printed on the < 1 MW page`);
  }
  assert.ok(!blob.audit.warnings.some(w=>w.startsWith('br-1mw-annex.pdf:')));
  // The annex is landscape, like the <1 MW page, but is a distinct page.
  assert.ok(doc.getPages()[4].getWidth()>doc.getPages()[4].getHeight());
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

test('a tampered official model fails the template stage instead of drawing stale coordinates',async()=>{
  const prior=globalThis.fetch;
  globalThis.fetch=async p=>{
    if(String(p).includes('br-solid-fuel-model.pdf')){
      const bytes=Buffer.from(fs.readFileSync(new URL('../assets/br-solid-fuel-model.pdf',import.meta.url)));
      bytes[0]^=0xff;
      return {ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)};
    }
    return prior(p);
  };
  try{
    await assert.rejects(
      buildAttestation({region:'brussels',data:{fuel:'Solide',controlDate:'2026-01-31',conformity:'CONFORME'}}),
      e=>e.stage==='template');
  }finally{ globalThis.fetch=prior; }
});

test('template verification fails closed when SHA-256 is unavailable',async()=>{
  const previous=globalThis.crypto;
  Object.defineProperty(globalThis,'crypto',{value:{},configurable:true});
  try{
    await assert.rejects(buildAttestation({region:'brussels',data:{fuel:'Solide',controlDate:'2026-01-31',conformity:'CONFORME'}}),
      e=>e.stage==='template');
  }finally{
    Object.defineProperty(globalThis,'crypto',{value:previous,configurable:true});
  }
});

test('a tampered Wallonia reference model fails the template stage',async()=>{
  const prior=globalThis.fetch;
  globalThis.fetch=async p=>{
    if(String(p).includes('wa-attestation-blank.pdf')){
      const bytes=Buffer.from(fs.readFileSync(new URL('../assets/wa-attestation-blank.pdf',import.meta.url)));
      bytes[0]^=0xff;
      return {ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)};
    }
    return prior(p);
  };
  try{
    await assert.rejects(buildAttestation({region:'wallonia',data:{controlDate:'2026-01-31'}}),
      e=>e.stage==='template');
  }finally{ globalThis.fetch=prior; }
});

test('an oversized image dimension is rejected before decoding',async()=>{
  // 20000x20000 PNG header with no pixel data: a byte-size-only guard passes it.
  const bytes=new Uint8Array(24);
  bytes.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a],0);
  const dim=20000;
  bytes[16]=(dim>>>24)&255; bytes[17]=(dim>>>16)&255; bytes[18]=(dim>>>8)&255; bytes[19]=dim&255;
  bytes[20]=(dim>>>24)&255; bytes[21]=(dim>>>16)&255; bytes[22]=(dim>>>8)&255; bytes[23]=dim&255;
  const file={name:'ticket.png',type:'image/png',size:bytes.length,arrayBuffer:async()=>bytes.buffer};
  await assert.rejects(
    buildAttestation({region:'brussels',data:{fuel:'Solide',controlDate:'2026-01-31',conformity:'CONFORME'}},
      new Map([['tickets',[file]]])),
    e=>e.stage==='attachment'&&/volumineuse/.test(e.message));
});

test('Wallonia never prints OK when no verdict was computed',async()=>{
  const blob=await buildAttestation({region:'wallonia',data:{
    controlDate:'2026-01-31',fuel:'Gazeux',year:2005,unitOrPulsed:'air pulsé'}});
  assert.ok(blob.audit.printed.includes('verdict:global:blank'));
  assert.ok(!blob.audit.printed.includes('verdict:global:OK'));
});

test('attachments are capped by total page count',async()=>{
  const doc=await globalThis.window.PDFLib.PDFDocument.create();
  for(let i=0;i<61;i++) doc.addPage([595,842]);
  const bytes=await doc.save();
  const file={name:'many.pdf',type:'application/pdf',size:bytes.length,arrayBuffer:async()=>bytes};
  await assert.rejects(
    buildAttestation({region:'brussels',data:{fuel:'Solide',controlDate:'2026-01-31',conformity:'CONFORME'}},
      new Map([['tickets',[file]]])),
    e=>e.stage==='attachment');
});

test('copied attachment pages carry no PDF actions or annotations',async()=>{
  const {PDFDict,PDFName,PDFHexString}=globalThis.window.PDFLib;
  const doc=await globalThis.window.PDFLib.PDFDocument.create();
  const page=doc.addPage([300,300]);
  const uri=PDFDict.withContext(doc);
  uri.set(PDFName.of('S'),PDFName.of('URI'));
  uri.set(PDFName.of('URI'),PDFHexString.fromText('https://example.test'));
  const aa=PDFDict.withContext(doc);
  aa.set(PDFName.of('O'),uri);
  page.node.set(PDFName.of('AA'),aa);
  const bytes=await doc.save();
  const file={name:'ticket.pdf',type:'application/pdf',size:bytes.length,arrayBuffer:async()=>bytes};
  const blob=await buildAttestation({region:'brussels',data:{fuel:'Solide',controlDate:'2026-01-31',conformity:'CONFORME'}},
    new Map([['tickets',[file]]]));
  const out=await globalThis.window.PDFLib.PDFDocument.load(await blob.arrayBuffer());
  const attached=out.getPages()[4];
  assert.equal(attached.node.get(PDFName.of('AA')),undefined);
  assert.equal(attached.node.get(PDFName.of('Annots')),undefined);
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
  for(const name of ['checkbox-rects.json','br-option-marks.json','wa-attestation-blank.pdf','br-1mw-annex.pdf']){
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
