import test from 'node:test';
import assert from 'node:assert/strict';
import {wallonia} from '../regions/wallonia.js';
import {flanders} from '../regions/flanders.js';
import {brussels} from '../regions/brussels.js';
import {walloniaComputed} from '../regions/wallonia-pdf.js';

test('Wallonia uses 3 years at exactly 100 kW gas',()=>{
  const result=wallonia.rules.nextDue('2026-01-31',{fuel:'Gazeux',powerKw:'100'});
  assert.equal(result.years,3);
  assert.equal(result.conflict,true);
  assert.equal(result.date.getFullYear(),2029);
});

test('Wallonia parses comma-decimal power when selecting the legal cycle',()=>{
  const result=wallonia.rules.nextDue('2026-01-31',{fuel:'Gazeux',powerKw:'100,5'});
  assert.equal(result.years,2);
  assert.equal(result.conflict,false);
  assert.equal(result.date.getFullYear(),2028);
});

test('Wallonia print preparation parses comma-decimal thresholds and intervals',()=>{
  const out=walloniaComputed({controlDate:'2026-01-31',commissioningDate:'2020-01-31',
    fuel:'Gazeux',powerKw:'100,5',maintenanceIntervalMonths:'6',conformity:'NON CONFORME'});
  assert.ok(out.diagnosticFrom,'comma-decimal power is above the 20 kW diagnostic threshold');
  assert.equal(out.maintenanceDate,'31/07/2026');
  assert.equal(out.remedyDate,'30/06/2026');
});

test('Wallonia residential exception shortens the remedy deadline to 3 months',()=>{
  const dwelling={building:'Habitation',residentialDeferralUsed:'Non',safetyRisk:'NON',
    conformity:'NON CONFORME'};
  // 1 Sept – 30 April window: 3 months.
  assert.equal(wallonia.rules.nonConformity('2026-10-01',dwelling).getMonth(),0); // January
  assert.equal(wallonia.rules.nonConformity('2026-10-01',dwelling).getDate(),1);
  // Season boundaries (inclusive).
  const fmt=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  assert.equal(fmt(wallonia.rules.nonConformity('2026-09-01',dwelling)),'2026-12-01');
  assert.equal(fmt(wallonia.rules.nonConformity('2026-04-30',dwelling)),'2026-09-30'); // 31 Mar cap already passed
  assert.equal(fmt(wallonia.rules.nonConformity('2026-05-01',dwelling)),'2026-10-01');
  assert.equal(fmt(wallonia.rules.nonConformity('2026-08-31',dwelling)),'2027-01-31');
  // Official cap: never later than 31 March of the heating season.
  assert.equal(fmt(wallonia.rules.nonConformity('2026-02-16',dwelling)),'2026-03-31');
  assert.equal(fmt(wallonia.rules.nonConformity('2026-04-20',dwelling)),'2026-09-20'); // cap passed → 5 months
  // Already used, not a dwelling, or a safety risk: baseline 5 months.
  assert.equal(fmt(wallonia.rules.nonConformity('2026-10-01',{...dwelling,residentialDeferralUsed:'Oui'})),'2027-03-01');
  assert.equal(fmt(wallonia.rules.nonConformity('2026-10-01',{...dwelling,safetyRisk:'OUI'})),'2027-03-01');
  assert.equal(fmt(wallonia.rules.nonConformity('2026-10-01',{...dwelling,safetyRisk:''})),'2027-03-01');
  assert.equal(fmt(wallonia.rules.nonConformity('2026-10-01',{...dwelling,building:'Collectif / autre'})),'2027-03-01');
  // Old drafts (no flag) keep the 5-month baseline.
  assert.equal(fmt(wallonia.rules.nonConformity('2026-10-01',{building:'Habitation'})),'2027-03-01');
  // The printed remedy date follows the same rule; both inputs are collected.
  assert.equal(walloniaComputed({controlDate:'2026-10-01',...dwelling}).remedyDate,'01/01/2027');
  const fields=wallonia.steps.flatMap(s=>s.fields);
  assert.ok(fields.some(f=>f.key==='residentialDeferralUsed'&&f.type==='select'));
  assert.ok(fields.some(f=>f.key==='safetyRisk'&&f.type==='select'));
});

test('Wallonia anchors the control window to first commissioning (art. 13 §2)',()=>{
  const r=wallonia.rules.nextDue('2026-01-10',{
    fuel:'Gazeux',powerKw:'80',commissioningDate:'2020-03-15'});
  // first anniversary strictly AFTER the completed control
  assert.equal(r.date.getFullYear(),2026);
  assert.equal(r.date.getMonth(),2);
  assert.equal(r.date.getDate(),15);
  // three-month window after the anniversary
  assert.equal(r.to.getMonth(),5);
  assert.equal(r.to.getDate(),15);
  assert.equal(r.anchoredTo,'2020-03-15');
  assert.ok(!r.note.includes('à défaut'));
});

test('Wallonia advances a full cycle when the control falls on an anniversary (Zied sample)',()=>{
  const r=wallonia.rules.nextDue('2026-10-15',{
    fuel:'Gazeux',powerKw:'80',commissioningDate:'2023-10-15',year:2023});
  assert.equal(r.date.getFullYear(),2029);
  assert.equal(r.date.getMonth(),9);
  assert.equal(r.date.getDate(),15);
  assert.equal(r.to.getFullYear(),2030);
  assert.equal(r.to.getMonth(),0);
  assert.equal(r.to.getDate(),15);
});

test('Wallonia finds a future cycle for a very old installation',()=>{
  const r=wallonia.rules.nextDue('2026-06-01',{
    fuel:'Liquide',powerKw:'80',commissioningDate:'1970-06-01'});
  assert.ok(r.date>new Date('2026-06-01'),`${r.date} must be after the control`);
  assert.equal(r.date.getFullYear(),2027); // 1-year cycle
});

test('Wallonia falls back to the control date with an explicit caveat',()=>{
  const r=wallonia.rules.nextDue('2026-01-10',{fuel:'Gazeux',powerKw:'80'});
  assert.equal(r.date.getFullYear(),2029);
  assert.ok(r.note.includes('à défaut'));
  assert.equal(r.anchoredTo,'2026-01-10');
});

test('first-commissioning controls use their own date as the anchor',()=>{
  const r=wallonia.rules.nextDue('2026-01-10',{fuel:'Gazeux',powerKw:'80',intervention:'Première mise en service'});
  assert.equal(r.anchoredTo,'2026-01-10');
  assert.ok(!r.note.includes('à défaut'));
});

test('Wallonia clamps leap-day and month-end deadlines',()=>{
  assert.equal(wallonia.rules.nonConformity('2026-09-30').getMonth(),1);
  assert.equal(wallonia.rules.nextDue('2028-02-29',{fuel:'Gazeux',powerKw:'50'}).date.getDate(),28);
});

test('Flanders and Brussels fuel schedules return regional due dates',()=>{
  assert.equal(flanders.rules.nextDue('2026-01-31',{fuel:'Gasvormig'}).years,2);
  assert.equal(flanders.rules.nextDue('2026-01-31',{fuel:'Vloeibaar'}).years,1);
  assert.equal(brussels.rules.nextDue('2026-01-31',{fuel:'Gazeux'}).years,2);
  assert.equal(brussels.rules.nextDue('2026-01-31',{fuel:'Liquide'}).years,1);
  assert.equal(brussels.rules.nonConformity('2026-01-31').getMonth(),5);
});
