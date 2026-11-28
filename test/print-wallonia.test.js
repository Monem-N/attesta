import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {selectedOption,valueFor,fmtDots,buildWalloniaHtml,renderWalloniaPrintHtml,openWalloniaPrint} from '../print-wallonia.js';

// Minimal DOM shim for the print renderer's tick loop (the e2e harnesses use a
// real browser; this test only needs data-tick resolution).
const parsedDocs=[];
globalThis.DOMParser=class{
  parseFromString(html){
    const ticks=[...html.matchAll(/data-tick="([^"]+)"/g)].map(m=>{
      const t={dataset:{tick:m[1]},textContent:'',on:false};
      t.classList={toggle(_c,on){ t.on=on; }};
      return t;
    });
    const doc={ticks,querySelectorAll(sel){ return sel==='[data-tick]'?ticks:[]; },get documentElement(){
      let out=html;
      for(const t of ticks){
        const needle=`<i data-tick="${t.dataset.tick}"></i>`;
        out=out.replace(needle,`<i data-tick="${t.dataset.tick}"${t.on?' class="on"':''}>${t.textContent}</i>`);
      }
      return {outerHTML:out};
    }};
    parsedDocs.push(doc);
    return doc;
  }
};

test('exclusive option resolution: GII does not tick GI/L',()=>{
  assert.equal(selectedOption('techCategory','Technicien agréé GII'),'gii');
  assert.equal(selectedOption('techCategory','Technicien agréé GI'),'gi');
  assert.equal(selectedOption('techCategory','Technicien spécialisé en combustibles solides'),'solide');
  assert.equal(selectedOption('techCategory','Erkend technicus vloeibare brandstof (TV)'),null);
});

test('non conforme does not tick conforme; production + ECS wins',()=>{
  assert.equal(selectedOption('orifices','Présent et non conforme'),'non conforme');
  assert.equal(selectedOption('orifices','Présent et conforme'),'conforme');
  assert.equal(selectedOption('production','Chauffage + ECS'),'chauffage+ecs');
  assert.equal(selectedOption('production','Eau chaude sanitaire'),'ecs');
  assert.equal(selectedOption('production','Chauffage des locaux'),'chauffage');
});

test('anchored fuel/burner options resolve exactly',()=>{
  assert.equal(selectedOption('fuelDetail','Gaz nat. G20'),'g20');
  assert.equal(selectedOption('fuelDetail','Gaz nat.G25'),'g25');
  assert.equal(selectedOption('fuelDetail','Gasoil extra'),'gasoil extra');
  assert.equal(selectedOption('burnerType','modulant'),'modulant');
  assert.equal(selectedOption('unitOrPulsed','air pulsé'),'air pulsé');
  assert.equal(selectedOption('premix','non-premix'),'non-premix');
  assert.equal(selectedOption('raccordement','B'),'b');
});

test('Wallonia print tolerates malformed persisted scalars',()=>{
  const poison={toString:null};
  assert.equal(selectedOption('fuelDetail',poison),null);
  assert.doesNotThrow(()=>buildWalloniaHtml({region:'wallonia',data:{fuel:poison,fuelDetail:poison,unitOrPulsed:poison,premix:poison}}));
});

test('a non-exempt orifices answer also ticks the printed NON box',()=>{
  const template='<html><body><i data-tick="orifices:oui"></i><i data-tick="orifices:non"></i><i data-tick="orifices:conforme"></i></body></html>';
  const out=renderWalloniaPrintHtml({region:'wallonia',data:{orifices:'Présent et conforme'}},template);
  assert.ok(out.includes('data-tick="orifices:non" class="on">☒'),out);
  assert.ok(out.includes('data-tick="orifices:conforme" class="on">☒'),out);
  assert.ok(out.includes('data-tick="orifices:oui">☐'),out);
  assert.equal(parsedDocs.length>0,true);
});

test('Wallonia print warns when the official reference model is unavailable',async()=>{
  const previous=globalThis.fetch;
  globalThis.fetch=async url=>String(url).includes('wa-attestation-blank.pdf')
    ? {ok:false}
    : {ok:true,text:async()=>'<html><body></body></html>'};
  try{
    const html=await openWalloniaPrint({region:'wallonia',lang:'fr',data:{}});
    assert.ok(html.includes('modèle officiel de référence indisponible'),html);
  }finally{ globalThis.fetch=previous; }
});

test('the shipped A4 template is box-sized and binds every computed date',()=>{
  const tpl=fs.readFileSync(new URL('../wallonia.html',import.meta.url),'utf8');
  const sheet=tpl.match(/\.sheet\{[^}]*\}/)?.[0]||'';
  assert.match(sheet,/box-sizing:border-box/);
  assert.match(tpl,/\{\{remedyDate\}\}/);
  assert.match(tpl,/N° attestation : \{\{attestNumber\}\}/);
});

test('date formatting accepts both ISO and slash',()=>{
  assert.equal(fmtDots('2026-10-15'),'15.10.2026');
  assert.equal(fmtDots('15/10/2029'),'15.10.2029');
});

test('unchecked printed options keep a visible box',()=>{
  const template='<html><body><i data-tick="flue:oui"></i><i data-tick="flue:non"></i></body></html>';
  const out=renderWalloniaPrintHtml({region:'wallonia',data:{flue:'OUI'}},template);
  assert.ok(out.includes('data-tick="flue:oui" class="on">☒'),out);
  assert.ok(out.includes('data-tick="flue:non">☐'),out);
});

test('the reference warning is inserted inside the first printed sheet',async()=>{
  const previous=globalThis.fetch;
  const template='<html><body><section class="sheet">A</section><section class="sheet">B</section></body></html>';
  globalThis.fetch=async url=>String(url).includes('wallonia.html')
    ? {ok:true,text:async()=>template}
    : {ok:false};
  try{
    const html=await openWalloniaPrint({region:'wallonia',lang:'fr',data:{}});
    const first=html.indexOf('output-error');
    assert.ok(first>html.indexOf('<section class="sheet">'),html);
    assert.ok(first<html.indexOf('</section>'),html);
    assert.ok(html.includes('lang')===false||!html.includes('lang="nl"'));
  }finally{ globalThis.fetch=previous; }
});

test('injected values use formatted dates and fall back to legacy address',()=>{
  const d={controlDate:'2026-10-15',nextFrom:'15/10/2029',clientStreet:'Rue de la Gare 12'};
  assert.equal(valueFor(d,'controlDate'),'15.10.2026');
  assert.equal(valueFor(d,'nextFrom'),'15.10.2029');
  assert.equal(valueFor({remedyDate:'30/06/2026'},'remedyDate'),'30.06.2026');
  assert.equal(valueFor(d,'clientStreet'),'Rue de la Gare 12');
});
