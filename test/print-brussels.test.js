import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {buildBrusselsHtml,selectedOption,valueFor,renderBrusselsPrintHtml} from '../print-brussels.js';

// Minimal DOM shim for the print renderer's tick loop.
const parsedDocs=[];
globalThis.DOMParser=class{
  parseFromString(html){
    const ticks=[...html.matchAll(/data-tick="([^"]+)"/g)].map(m=>{
      const t={dataset:{tick:m[1]},textContent:'',on:false};
      t.classList={toggle(_c,on){ t.on=on; }}; t.setAttribute=()=>{};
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
import {nextControlDate} from '../regions/brussels.js';
import {LEGACY_MAPS} from '../regions/legacy-maps.js';

test('Brussels print normalises case when matching data-tick options',()=>{
  const template='<html><body><i data-tick="conformity:CONFORME"></i><i data-tick="conformity:non conforme"></i></body></html>';
  const out=renderBrusselsPrintHtml({region:'brussels',data:{fuel:'Solide',conformity:'CONFORME'}},template);
  assert.ok(out.includes('data-tick="conformity:CONFORME" class="on">☒'),out);
  assert.ok(out.includes('data-tick="conformity:non conforme">☐'),out);
  assert.equal(parsedDocs.length>0,true);
});

test('Brussels nonconformity uses the five-month remedy deadline',()=>{
  const state={data:{controlDate:'2026-01-31',conformity:'NON CONFORME'}};
  assert.equal(buildBrusselsHtml(state).data.nextDueDate,'30.06.2026');
  state.data.conformity='CONFORME';
  assert.equal(buildBrusselsHtml(state).data.nextDueDate,'31.01.2027');
});

test('Brussels deadline is shared by HTML and solid-fuel PDF output',()=>{
  assert.equal(nextControlDate({controlDate:'2026-01-31',conformity:'NON CONFORME'}).toISOString().slice(0,10),'2026-06-30');
  assert.equal(nextControlDate({controlDate:'2026-01-31',conformity:'CONFORME'}).toISOString().slice(0,10),'2027-01-31');
  assert.equal(nextControlDate({controlDate:'2026-02-30',conformity:'CONFORME'}),null);
  assert.deepEqual(LEGACY_MAPS.brussels.nextDueDate,[0,164,323]);
});

test('Brussels negative condensation is not marked as affirmative',()=>{
  assert.equal(selectedOption('condensation','À condensation'),'cond');
  assert.equal(selectedOption('condensation','PAS à condensation'),'pas');
});

test('Brussels print keeps the draught requirement and measured pressure separate',()=>{
  const data={draught:'NON',draughtPa:'-12,5'};
  assert.equal(valueFor(data,'draught'),'NON');
  assert.equal(valueFor(data,'draughtPa'),'-12,5');
  const template=fs.readFileSync(new URL('../brussels.html',import.meta.url),'utf8');
  assert.match(template,/data-tick="draught:non"/);
  assert.match(template,/\{\{draughtPa\}\}/);
  assert.doesNotMatch(template,/\{\{draught\}\}/);
  assert.deepEqual(LEGACY_MAPS.brussels.draughtPa,[3,520,258]);
});

test('Brussels print tolerates malformed persisted scalars',()=>{
  const poison={toString:null};
  assert.doesNotThrow(()=>buildBrusselsHtml({data:{controlDate:poison,conformity:poison,fuel:poison}}));
  assert.equal(selectedOption('fuel',poison),null);
});

test('the CO requirement does not duplicate the safety-device answer',()=>{
  const tpl=fs.readFileSync(new URL('../brussels.html',import.meta.url),'utf8');
  const coRow=tpl.split('\n').find(l=>l.includes("CO dans l'air ambiant"));
  assert.ok(coRow&&!coRow.includes('data-tick'),coRow);
  assert.equal((tpl.match(/data-tick="safety:/g)||[]).length,2);
});

test('the page-3 summary shows real captured fields',()=>{
  const tpl=fs.readFileSync(new URL('../brussels.html',import.meta.url),'utf8');
  assert.match(tpl,/\{\{derogation\}\}/);
  assert.match(tpl,/\{\{tickets\}\}/);
  assert.match(tpl,/Causes \/ recommandations/);
  assert.doesNotMatch(tpl,/\{\{remarks\}\}/);
  assert.equal(valueFor({derogation:'OUI',tickets:['a.pdf','b.pdf']},'tickets'),'a.pdf, b.pdf');
});

test('Brussels print uses the same CO unit as the measurement input',()=>{
  const template=fs.readFileSync(new URL('../brussels.html',import.meta.url),'utf8');
  assert.match(template,/mg CO\/m³ à 13% O₂/);
});
