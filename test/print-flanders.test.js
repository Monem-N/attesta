import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {modelForDocument,nextDueForModel} from '../regions/flanders.js';
import {categoryFor, computeVerdicts, limitsForField} from '../regions/flanders-criteria.js';
import {selectedOption, tickDataValue, categoryFor as printCategoryFor, computeVerdicts as printVerdicts, buildFlandersHtml, valueFor, fmtDots} from '../print-flanders.js';

test('the wizard gas subtype unlocks the LPG CO allowance', () => {
  const data={fuel:'Gasvormig',year:2000,unitOrPulsed:'unit premix'};
  const natural=limitsForField({...data,gas:'Aardgas'});
  const lpg=limitsForField({...data,gas:'Propaan'});
  assert.equal(lpg.co.max,natural.co.max+15);
});

test('LPG allowance reaches the printed CO limit with canonical wizard values', () => {
  const gas=buildFlandersHtml({data:{fuel:'Gasvormig',year:2007,unitOrPulsed:'unit premix',gas:'Propaan'}}).data;
  assert.equal(gas.lim_co,'≤ 125'); // GUP A 110 + 15
  const liquid=buildFlandersHtml({data:{fuel:'Vloeibaar',year:2007,gas:'Propaan'}}).data;
  assert.equal(liquid.lim_co,'≤ 155'); // stale hidden subtype must not apply
});

test('j07: techCategory GV resolves and is case-insensitive', () => {
  assert.equal(selectedOption('techCategory', 'Erkend technicus gasvormige brandstof (GV)'), 'gv');
  assert.equal(selectedOption('techCategory', 'Erkend verwarmingsaannemer (VA+)'), 'va');
  assert.equal(selectedOption('techCategory', 'Geschoold vakman (vaste brandstof)'), 'geschoold');
});

test('j13: /va+/ no longer matches vast/vakman as VA', () => {
  // 'Geschoold ... vaste brandstof' must resolve to geschoold, not va
  assert.equal(selectedOption('techCategory', 'Geschoold vakman vaste brandstof'), 'geschoold');
});

test('the combined document resolves to the combustion model and deadline', () => {
  const combined='Verbrandingsattest + reinigingsattest';
  assert.equal(modelForDocument(combined),'fl-verbranding');
  assert.equal(nextDueForModel(modelForDocument(combined),'2026-01-31',{fuel:'Gasvormig'}).date.getFullYear(),2028);
  assert.equal(modelForDocument('Keuringsrapport + verbrandingsattest'),'fl-keuring');
});

test('the shipped Dutch template has no CDN fonts and binds the technician answer', () => {
  const tpl=fs.readFileSync(new URL('../flanders.html',import.meta.url),'utf8');
  assert.doesNotMatch(tpl,/fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.match(tpl,/Telefoon \/ e-mail/);
  assert.match(tpl,/Minimale prestaties \(10\)/);
  const keuringRow=tpl.split('\n').find(l=>l.includes('>Verbrandingscontrole<')&&l.includes('data-tick'));
  assert.match(keuringRow,/data-tick="conformVerbranding:OK"/);
  assert.doesNotMatch(keuringRow,/v_overall/);
});

test('a missing gas burner technology yields no category, never GUnP', () => {
  assert.equal(categoryFor('gasvormig',2020,''),null);
  assert.equal(categoryFor('gasvormig',2020,undefined),null);
  assert.equal(categoryFor('vloeibaar',2020,'').code,'LP A');
});

test('printed gas, burner and cleaning options resolve from wizard values', () => {
  const data={gas:'Propaan',solidType:'houtpellets',unitOrPulsed:'unit premix',cleanFlueSweep:true};
  assert.equal(tickDataValue('gastype',data),'Propaan');
  assert.equal(tickDataValue('solidtype',data),'houtpellets');
  assert.equal(tickDataValue('burnerType',data),'unit premix');
  assert.equal(tickDataValue('cleanFlueSweep',data),true);
  assert.equal(selectedOption('gastype','Propaan'),'lpg');
  assert.equal(selectedOption('gastype','Butaan'),'lpg');
  assert.equal(selectedOption('gastype','Aardgas'),'aardgas');
  assert.equal(selectedOption('burnerType','unit premix'),'premix');
  assert.equal(selectedOption('burnerType','unit non-premix'),'niet-premix');
  assert.equal(selectedOption('burnerType','unit'),'niet-premix');
  assert.equal(selectedOption('burnerType','air pulsed'),'gii');
  assert.equal(selectedOption('cleanFlueSweep',true),'oui');
  assert.equal(selectedOption('cleanFlueSweep',false),'non');
  assert.equal(selectedOption('solidtype','houtpellets'),'pellets');
});

test('j04: category by fuel/year/burner', () => {
  assert.equal(categoryFor('gasvormig', 2020, 'air pulsed').code, 'GP A');
  assert.equal(categoryFor('vloeibaar', 2020, '').code, 'LP A');
  assert.equal(categoryFor('gasvormig', 2020, 'unit').code, 'GUnP A');
  assert.equal(categoryFor('vast', 2020, ''), null);
});

test('j04/j05: liquid LP A applies co2 ≥ 12 (9 -> Niet OK)', () => {
  const v = computeVerdicts({fuel: 'vloeibaar', year: '2020', unitOrPulsed: 'air pulsed', co2: {i: '9', f: '9'}});
  assert.equal(v.v_co2_1, 'Niet OK');
});

test('j04: gas GUnP has no CO2 rule (9.1 -> no verdict)', () => {
  const v = computeVerdicts({fuel: 'gasvormig', year: '2020', unitOrPulsed: 'unit', co2: {i: '9.1', f: '9.1'}});
  assert.ok(!('v_co2_1' in v));
});

test('j05: net temperature assessed (not gross flueTemp)', () => {
  const v = computeVerdicts({fuel: 'gasvormig', year: '2020', unitOrPulsed: 'air pulsed', netTemp: {i: '210', f: '210'}});
  assert.equal(v.v_netTemp_1, 'Niet OK'); // GP A net ≤ 200
});

test('Flanders category selection distinguishes premix and non-premix burners', () => {
  assert.equal(categoryFor('gasvormig','2020','unit premix').code,'GUP A');
  assert.equal(categoryFor('gasvormig','2020','unit non-premix').code,'GUnP A');
  assert.equal(categoryFor('gasvormig','2020','unit').code,'GUnP A');
  assert.equal(categoryFor('gasvormig','bad','unit non-premix'),null);
  assert.equal(categoryFor('gasvormig','','unit non-premix'),null);
  assert.equal(printCategoryFor('gasvormig','2020','unit premix').code,'GUP A');
});

test('Flanders field limits expose the same category rules used by printing', () => {
  const gas=limitsForField({fuel:'gasvormig',year:'2020',unitOrPulsed:'air pulsed'});
  assert.deepEqual(gas.co2,{min:8.5});
  assert.deepEqual(gas.co,{max:110});
  assert.deepEqual(gas.netTemp,{max:200});
  assert.equal(gas.o2,undefined);
  assert.deepEqual(limitsForField({fuel:'gasvormig',year:'2020',unitOrPulsed:'air pulsed',gas:'Propaan'}).co,{max:125});
  const liquid=limitsForField({fuel:'vloeibaar',year:'2020'});
  assert.deepEqual(liquid.co2,{min:12});
  assert.deepEqual(liquid.o2,{max:4.4});
});

const completeGasReadings=()=>({
  netTemp:{i:'150',f:'150'},co2:{i:'9',f:'9'},co:{i:'100',f:'100'},efficiency:{i:'91',f:'91'}
});

test('Flanders overall OK requires every applicable measurement in both trials', () => {
  assert.equal(computeVerdicts({fuel:'gasvormig',year:'2020',unitOrPulsed:'air pulsed',...completeGasReadings()}).v_overall,'OK');
  const partial={fuel:'gasvormig',year:'2020',unitOrPulsed:'air pulsed',...completeGasReadings()};
  partial.efficiency.f='';
  assert.equal(computeVerdicts(partial).v_overall,undefined);
  assert.equal(printVerdicts(partial).v_overall,undefined);
  const bad={fuel:'gasvormig',year:'2020',unitOrPulsed:'air pulsed',...completeGasReadings()};
  bad.netTemp.f='250';
  assert.equal(computeVerdicts(bad).v_overall,'Niet OK');
});

test('Flanders print drops persisted verdicts when fresh measurements are incomplete', () => {
  const stale={fuel:'gasvormig',year:'2020',unitOrPulsed:'air pulsed',
    netTemp:{i:'150',f:''},co2:{i:'9',f:'9'},co:{i:'100',f:'100'},efficiency:{i:'91',f:'91'},
    nextDueDate:'01.01.1999',nextCleaning:'01.01.1999',
    v_overall:'OK',v_netTemp_1:'OK',v_netTemp_2:'OK'};
  const built=buildFlandersHtml({data:stale}).data;
  assert.equal(built.v_overall,undefined);
  assert.equal(built.v_netTemp_2,undefined);
  assert.equal(built.nextDueDate,undefined);
  assert.equal(built.nextCleaning,undefined);
  assert.equal(stale.v_overall,'OK','input draft remains unchanged');
});

test('j12: overall verdict is withheld until all applicable measurements exist', () => {
  const ok = computeVerdicts({fuel: 'gasvormig', year: '2020', unitOrPulsed: 'air pulsed', ...completeGasReadings()});
  assert.equal(ok.v_overall, 'OK');
  const bad = computeVerdicts({fuel: 'gasvormig', year: '2020', unitOrPulsed: 'air pulsed', ...completeGasReadings(), netTemp:{i:'250',f:'250'}});
  assert.equal(bad.v_overall, 'Niet OK');
});

test('valueFor pair + scalar', () => {
  assert.equal(valueFor({o2: {i: '3.1', f: '3.0'}}, 'o2_1'), '3.1');
  assert.equal(valueFor({o2: {i: '3.1', f: '3.0'}}, 'o2_2'), '3.0');
  assert.equal(valueFor({draft: '2'}, 'draft_2'), '2');
});

test('j08: buildFlandersHtml does not mutate input state', () => {
  const state = {region: 'flanders', data: {fuel: 'gasvormig', year: '2020', unitOrPulsed: 'air pulsed'}};
  buildFlandersHtml(state);
  assert.ok(!('v_overall' in state.data));
});

test('Flanders print preparation tolerates malformed persisted scalars', () => {
  const poison={toString:null};
  assert.doesNotThrow(()=>buildFlandersHtml({data:{document:poison,fuel:poison,gas:poison,year:poison}}));
  assert.equal(selectedOption('fuel',poison),null);
});

test('fmtDots formats ISO and slash', () => {
  assert.equal(fmtDots('2026-10-15'), '15.10.2026');
  assert.equal(fmtDots('15/10/2026'), '15.10.2026');
});