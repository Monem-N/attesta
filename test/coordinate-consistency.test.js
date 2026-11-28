import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {BOX_SELECT} from '../regions/flanders-pdf.js';
import {MODEL_ASSETS,SIGNATURE_BOX} from '../regions/models.js';
import {BR_1MW_ANNEX,LEGACY_MAPS} from '../regions/legacy-maps.js';

const rects=JSON.parse(fs.readFileSync(new URL('../assets/checkbox-rects.json',import.meta.url),'utf8'));
const hashes=JSON.parse(fs.readFileSync(new URL('../assets/template-hashes.json',import.meta.url),'utf8'));

test('every explicit Flanders box centre resolves to a pinned rectangle',()=>{
  for(const [model,fields] of Object.entries(BOX_SELECT)){
    for(const [key,options] of Object.entries(fields)){
      for(const [value,centres] of Object.entries(options)){
        for(const [cx,cy] of centres){
          const hit=Object.values(rects[model]||{}).flat().some(b=>
            Math.hypot((b[0]+b[2])/2-cx,(b[1]+b[3])/2-cy)<2.5);
          assert.ok(hit,`${model}.${key}=${value} centre (${cx},${cy}) has no rectangle`);
        }
      }
    }
  }
});

test('the ≥1 MW annex anchors stay inside its landscape page',()=>{
  for(const [key,[page,x,y]] of Object.entries(BR_1MW_ANNEX)){
    assert.equal(page,0,`${key} must be on the single annex page`);
    assert.ok(x>=0 && x<=842 && y>=0 && y<=595,`${key} outside annex page`);
  }
  assert.ok('o2' in LEGACY_MAPS.brussels); // legacy <1 MW anchors still exist
});

test('every registered model points at a hash-pinned asset',()=>{
  for(const [id,asset] of Object.entries(MODEL_ASSETS)){
    assert.ok(asset.src.startsWith('assets/'),`${id} src`);
    assert.equal(typeof hashes[asset.hash],'string',`${id} hash ${asset.hash} is not pinned`);
    assert.equal(fs.existsSync(new URL(`../${asset.src}`,import.meta.url)),true,`${id} asset missing`);
  }
  for(const [id,box] of Object.entries(SIGNATURE_BOX))
    assert.ok(Number.isInteger(box.page)&&box.page>=0,`${id} signature page`);
  // The ≥1 MW annex has no signature line; every other model must have one.
  for(const id of Object.keys(MODEL_ASSETS)){
    if(id==='br-1mw') continue;
    assert.ok(SIGNATURE_BOX[id],`${id} has no signature geometry`);
  }
});

test('every registered model asset is in the offline precache list',()=>{
  const sw=fs.readFileSync(new URL('../sw.js',import.meta.url),'utf8');
  for(const [id,asset] of Object.entries(MODEL_ASSETS)){
    for(const path of [asset.src,asset.reference].filter(Boolean))
      assert.ok(sw.includes(`'./${path}'`),`${id}: ${path} is not precached`);
  }
});
