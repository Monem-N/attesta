import {wallonia,fmt as wFmt} from './regions/wallonia.js';
import {flanders,modelForDocument,nextDueForModel} from './regions/flanders.js';
import {brussels} from './regions/brussels.js';
import {buildAttestation} from './output.js';
import {openWalloniaPrint} from './print-wallonia.js';
import {openFlandersPrint} from './print-flanders.js';
import {saveAttachmentBytes,loadAttachmentBytes,clearAttachmentBytes} from './attachments.js';
import {limitsForField} from './regions/wallonia-criteria.js';
import {limitsForField as flandersLimits} from './regions/flanders-criteria.js';
import {diagHelperHTML,wireDiagHelper} from './regions/diag-helper.js';
import {resolved,optionValue,optionLabel} from './lang.js';
import {validateWorkflow,validateEnteredFields,normalizeStep,hasOwn,parseNumber,isValidDate,attachmentsForFields,hasMissingAttachments,fieldInputType,measurementVerdict,errorAriaAttributes,scalarText,recognitionRequired,isVisible} from './input-validation.js';
import {createSignaturePad} from './signature.js';
import {loadProfile,saveProfile,clearProfile,hasProfileData,applyProfileToData,captureProfileFromData,profileFieldError,migrateProfile,normalizeProfile,emptyProfile,IDENTITY_KEYS,PROFILE_REGIONS} from './profile.js';
import {T} from './i18n.js';

const REGIONS = {wallonia,flanders,brussels};
const KEY = 'attesta.draft.v1';
// Persisted shape marker. Drafts without it predate the Phase 1 gas rule.
const DRAFT_VERSION = 2;
const UI_KEY = 'attesta.uiLang';
const $ = id => document.getElementById(id);

function readUiLang(){ try{ const l=localStorage.getItem(UI_KEY); return l==='nl'||l==='fr'?l:null; }catch(e){ return null; } }
// The wizard UI can be switched per job (Flanders is bilingual). Document
// language is separate: state.lang is never read by the print/PDF path.
function activeLang(){ return state?.lang || cfg()?.lang || readUiLang() || 'fr'; }
function tr(){ return T[activeLang()]||T.fr; }

const ACK_KEY='attesta.acks.v1';
let acks=loadAcks();
function loadAcks(){ try{return JSON.parse(sessionStorage.getItem(ACK_KEY))||{};}catch(e){return {};} }
function saveAcks(){ try{ sessionStorage.setItem(ACK_KEY,JSON.stringify(acks)); }catch(e){ console.warn('Could not save acknowledgements',e); } }

import {STATUSES,isComplete,statusText,statusOnIssue,statusOnHandoff} from './status.js';

// True only when the current job's data was just pre-filled from the profile
// (set at the three prefill sites, cleared on resume / region-null). Drives the
// "profile applied" chip so resumed jobs never falsely claim prefill.
let profileApplied = false;
let state = load();
let validationErrors = {};
let validationMode='live';
let generating = false;
// Invalidated by every persisted change; an async export may only commit
// status if the job that started it is still active.
let generationToken = 0;
// Text of the last export audit, kept outside the DOM so a status re-render
// (which rebuilds the final screen) cannot silently erase it.
let lastAuditLine = '';
let editingProfile = false;
let profileDraft = emptyProfile();
const attachmentFiles = new Map();
let attachmentLoadVersion=0;
function resetAttachmentFiles(){
  attachmentLoadVersion++;
  attachmentFiles.clear();
}
function restoreAttachmentBytes(region){
  // No region yet (region-choice screen): never adopt legacy keys into the
  // default scope — they would be stranded and invisible to every draft.
  if(!region) return;
  const version=++attachmentLoadVersion;
  // Only legacy keys actually referenced by this draft may be adopted into it.
  const referenced=new Set();
  for(const [key,value] of Object.entries(state.data||{}))
    if(Array.isArray(value) && value.length) referenced.add(key);
  loadAttachmentBytes(region,referenced).then(map=>{
    if(version!==attachmentLoadVersion || state.region!==region) return;
    attachmentFiles.clear();
    for(const [key,files] of map){
      if(files&&files.length) attachmentFiles.set(key,files.map(f=>f.blob||f));
    }
    showAttachError('');
    render();
  }).catch(e=>{ console.warn('Could not restore attachment bytes:',e?.name||'storage error'); showAttachError(tr().attachReloadWarning); });
}

function load(){
  let s=null;
  try{ s=migrateDraft(JSON.parse(localStorage.getItem(KEY))); }catch(e){ console.warn('Could not restore draft:',e?.name||'parse error'); }
  if(!s) s={region:null,step:0,data:{},status:'Draft'};
  const q=new URLSearchParams(location.search);
  const requested=q.get('region');
  if(requested&&hasOwn(REGIONS,requested) && s.region!==requested){
    const existing=readRegionDraft(requested);
    if(existing){ s=existing; }
    else{ const {data,applied}=prefillFor(requested); s={region:requested,step:0,data,status:'Draft',profileApplied:applied}; }
  }
  // Derive the chip flag from the FINAL draft (deep-link may have swapped it).
  profileApplied=s.profileApplied===true;
  if(s.region) s.step=normalizeStep(s.step,REGIONS[s.region].steps.length);
  if(q.get('step')){
    const region=REGIONS[s.region];
    s.step=normalizeStep(q.get('step'),region?.steps.length||0);
  }
  const lang=q.get('lang');
  if(s.region==='flanders' && (lang==='fr'||lang==='nl')) s.lang=lang;
  return s;
}
function isDraft(value,region){
  return !!value && typeof value==='object' && !Array.isArray(value) &&
    typeof value.data==='object' && value.data!==null && !Array.isArray(value.data) &&
    Object.hasOwn(REGIONS,value.region) && (!region||value.region===region);
}
// Single entry point for reading a stored draft. Centralizes version handling so
// future field changes migrate here (drafts are versioned by the KEY name).
function migrateDraft(raw,region){
  if(!isDraft(raw,region)) return null;
  // Apply the legacy status migration to every draft source, not just load().
  const legacyStatus={Done:'Issued',Ready:'Prepared'};
  if(Object.hasOwn(legacyStatus,raw.status)) raw.status=legacyStatus[raw.status];
  if(!STATUSES.includes(raw.status)) raw.status='Draft';
  if(raw.schemaVersion!==DRAFT_VERSION){
    // Independent evidence of age: only an unversioned draft can predate the
    // Phase 1 rule. A new job paused before filling gas/burner is versioned at
    // its first save and is therefore never misclassified as legacy.
    if(raw.region==='flanders' && /gasvormig/i.test(scalarText(raw.data?.fuel)) &&
       (!raw.data?.gas || !raw.data?.unitOrPulsed))
      raw.data={...raw.data,legacyGasPending:true};
    raw.schemaVersion=DRAFT_VERSION;
  }
  return raw;
}
function readRegionDraft(region){
  try{
    const saved=migrateDraft(JSON.parse(localStorage.getItem(`${KEY}.${region}`)),region);
    if(saved){
      saved.step=normalizeStep(saved.step,REGIONS[region].steps.length);
      return saved;
    }
  }catch(e){ console.warn(`Could not restore ${region} draft:`,e?.name||'parse error'); }
  return null;
}
let lastSerialized=null;
function save(){
  if(saveTimer){ clearTimeout(saveTimer); saveTimer=null; }
  let saved=false;
  // Keep derived migration state consistent with the current field values so a
  // restored/completed job never carries a contradictory warning flag.
  if(state.schemaVersion!==DRAFT_VERSION) state.schemaVersion=DRAFT_VERSION;
  if(state.region==='flanders' && state.data?.legacyGasPending &&
     (!/gasvormig/i.test(scalarText(state.data.fuel)) || (state.data.gas && state.data.unitOrPulsed)))
    state.data={...state.data,legacyGasPending:false};
  const serialized=JSON.stringify(state);
  // Only a real change invalidates an in-flight export: a visibility/pagehide
  // flush of unchanged state must not cancel a running generation.
  if(serialized!==lastSerialized){ generationToken++; lastSerialized=serialized; }
  try{
    localStorage.setItem(KEY,serialized);
    if(state.region) localStorage.setItem(`${KEY}.${state.region}`,serialized);
    saved=true;
  }
  catch(e){ console.warn('Could not save draft:',e?.name||'storage error'); }
  flashSaveStatus(saved?tr().saved:tr().saveFailed);
}
// Keystrokes must not synchronously serialize the whole draft on every input
// event. Navigation/export still call save() directly so state is durable there.
let saveTimer=null;
function queueSave(){
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>{ saveTimer=null; save(); },150);
}
const pendingAttachmentWrites=new Set();
async function flushPendingSaves(){
  // Always persist: signature/typed edits share queueSave() now, and even with
  // no pending timer the in-memory state may be newer than localStorage.
  if(saveTimer){ clearTimeout(saveTimer); saveTimer=null; }
  save();
  // A blocked IndexedDB transaction must never hang the update-reload click.
  const settled=await Promise.race([
    Promise.allSettled([...pendingAttachmentWrites]).then(results=>results.every(r=>r.status==='fulfilled')),
    new Promise(resolve=>setTimeout(()=>resolve(false),10000)),
  ]);
  // Never let a timed-out flush look like a successful persistence.
  if(!settled) showAttachError(tr().attachStorageError);
  return settled;
}

function flashSaveStatus(message){
  const el=$('saveStatus');
  if(el){ el.textContent=message; el.classList.add('show'); clearTimeout(el._t); el._t=setTimeout(()=>el.classList.remove('show'),1600); }
}
function showAttachError(message){
  let el=$('attachError');
  if(!message){ el?.remove(); return; }
  if(!el && $('form')){
    el=document.createElement('p'); el.id='attachError'; el.className='output-error';
    el.setAttribute('role','alert'); $('form').prepend(el);
  }
  if(el) el.textContent=message;
}
// Persist a status transition and re-render so the status line and the
// "Mark as submitted" control reflect it immediately (not on the next edit).
function setStatus(status){
  state.status=status; save(); render();
  // Announce the transition and give keyboard users a stable place to resume.
  $('statusLine')?.focus({preventScroll:true});
}
function cfg(){ return REGIONS[state.region]; }
// pdf-lib + fontkit are heavy (~1.3 MB); load them only when a PDF is generated.
let pdfLibsPromise=null;
function ensurePdfLibs(){
  if(window.PDFLib && window.fontkit) return Promise.resolve();
  if(pdfLibsPromise) return pdfLibsPromise;
  const load=src=>new Promise((res,rej)=>{
    const s=document.createElement('script');
    const timer=setTimeout(()=>{ s.remove(); rej(new Error('lib-load-timeout')); },15000);
    s.src=src;
    s.onload=()=>{ clearTimeout(timer); res(); };
    s.onerror=()=>{ clearTimeout(timer); s.remove(); rej(new Error('lib-load-failed')); };
    document.head.appendChild(s);
  });
  pdfLibsPromise=Promise.all([load('vendor/pdf-lib.min.js'),load('vendor/fontkit.umd.min.js')]).catch(e=>{ pdfLibsPromise=null; throw e; });
  return pdfLibsPromise;
}
// A field can be shown only for a given document choice (e.g. keuring checks).
const fieldVisible = f => isVisible(f,state.data);
function pruneHiddenFields(){
  const c=cfg(); if(!c) return;
  for(const f of c.steps.flatMap(step=>step.fields))
    if(typeof f.when==='function' && !fieldVisible(f)) delete state.data[f.key];
}
function selectedAttachments(){
  const c=cfg(); if(!c) return new Map();
  return attachmentsForFields(c.steps.flatMap(step=>step.fields),state.data,attachmentFiles);
}

/* ---------- header + footer ---------- */
function renderGlossary(){
  const entries=tr().glossary||[];
  $('glossarySummary').textContent=activeLang()==='nl'?'Woordenlijst':'Glossaire';
  $('glossaryList').innerHTML=entries.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
}
function renderOfflineStatus(){
  const offline=$('offlineStatus');
  if(offline){ offline.hidden=navigator.onLine!==false; offline.textContent=tr().offline; }
}
function renderChrome(){
  renderOfflineStatus();
  const c=cfg();
  $('rule').style.background = c?c.rule:'#b23a2b';
  $('regionLabel').textContent = c?resolved(c.label,activeLang()):'—';
  const n=c?c.steps.length:0;
  $('progress').innerHTML = c ? Array.from({length:n},(_,i)=>
    `<i class="${i<state.step?'done':i===state.step?'on':''}"></i>`).join('') : '';
  $('stepCount').textContent = c ? `${Math.min(state.step+1,n)} / ${n}` : '';
  document.documentElement.lang = activeLang();
  const t=tr();
  const bilingual = !!c && c.id==='flanders';
  $('langSwitch').hidden=!bilingual;
  $('langFr').setAttribute('aria-pressed',String(activeLang()==='fr'));
  $('langNl').setAttribute('aria-pressed',String(activeLang()==='nl'));
  $('changeRegion').hidden=!c;
  $('changeRegion').textContent = t.changeRegion;
  $('progress').setAttribute('aria-label', t.progress);
  $('back').hidden=!c||state.step===0;
  $('back').disabled = !c||state.step===0;
  $('back').textContent = t.back;
  $('next').hidden=!c||state.step>=c.steps.length;
  $('next').textContent = t.next;

  const due = computeDue();
  $('due').hidden = !due;
  document.querySelector('.foot').classList.toggle('tall',!!due);
  if(due){
    $('dueDate').textContent = wFmt(due.date);
    $('dueLabel').textContent = c?.id==='brussels'&&state.data.conformity==='NON CONFORME'?t.remedyDeadline:t.nextControl;
  }
}

/* ---------- rules ---------- */
function computeDue(){
  const c=cfg(); if(!c||!isValidDate(state.data.controlDate)) return null;
  try{
    if(c.id==='brussels' && state.data.conformity==='NON CONFORME')
      return {date:c.rules.nonConformity(state.data.controlDate),note:activeLang()==='nl'?'5 maanden':'5 mois'};
    if(c.id==='flanders')
      return nextDueForModel(modelForDocument(state.data.document),state.data.controlDate,state.data);
    return c.rules.nextDue(state.data.controlDate,state.data);
  }catch(e){ return null; }
}
function warningFor(){
  const d=state.data, c=cfg(), t=tr(); if(!c) return '';
  const fuel=scalarText(d.fuel), intervention=scalarText(d.intervention);
  const out=[];
  if(c.id==='wallonia' && fuel && /gaz/i.test(fuel) && parseNumber(d.powerKw)===100)
    out.push(['kw100',t.w100]);
  if(c.id==='wallonia' && d.controlDate && !d.commissioningDate &&
     !/première mise en service/i.test(intervention))
    out.push(['anchor',t.wAnchor]);
  if(c.id==='flanders' && state.step===c.steps.length)
    out.push(['gate',t.wGate]);
  if(c.id==='brussels' && fuel && !/solide/i.test(fuel))
    out.push(['bru',t.wBru]);
  if(c.id==='flanders' && d.legacyGasPending && /gasvormig/i.test(fuel))
    out.push(['legacygas',t.wLegacyGas]);
  if(c.id==='wallonia' && d.conformity==='NON CONFORME')
    out.push(['nonconf',t.wNon]);
  return out.filter(([id])=>!acks[id]).map(([id,x],i)=>
    `<div class="warning ${i===0?'doubled':''}">${x}<button type="button" class="ack" data-ack="${id}">${t.ack}</button></div>`).join('');
}

/* ---------- field rendering ---------- */
function fieldHTML(f){
  const v=state.data[f.key]??'';
  const error=validationErrors[f.key];
  const bad=error?' bad':'';
  const id=`field-${f.key}`;
  const name=` name="${f.key}"`;
  const invalid=errorAriaAttributes(id,error);
  let input='';
  if(f.type==='select'){
    const options=f.options.map(o=>{
      const ov=optionValue(o);
      return `<option value="${esc(ov)}" ${v===ov?'selected':''}>${esc(optionLabel(o,activeLang()))}</option>`;
    }).join('');
    const blank=!f.options?.length || optionValue(f.options[0])!=='';
    input=`<select id="${id}"${name} data-k="${f.key}" ${f.required?'required':''}${invalid}>${blank?'<option value=""></option>':''}${options}</select>`;
  } else if(f.type==='textarea'){
    input=`<textarea id="${id}"${name} data-k="${f.key}" rows="2" ${f.required?'required':''}${invalid}>${esc(v)}</textarea>`;
  } else if(f.type==='file'){
    const attached=Array.isArray(v)?v:[];
    // Native file inputs cannot show a value after reload; keep the names visible
    // so a technician can confirm the tickets are still attached.
    const t=tr();
    const chips=attached.map((n,i)=>`<button type="button" class="chip" data-remove-attach="${f.key}:${i}" aria-label="${esc(t.attachRemove)} ${esc(n)}">${esc(n)} ×</button>`).join('');
    input=`<input id="${id}"${name} type="file" data-k="${f.key}" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" multiple ${f.required?'required':''}${invalid}>`+
      `<button type="button" class="btn back sig-btn" data-camera="${f.key}">${esc(t.camera)}</button>`+
      `<input id="camera-${id}" type="file" accept="image/*" capture="environment" multiple hidden>`+
      (chips?`<div class="attached-list">${chips}</div>`:'');
  } else if(f.type==='checkbox'){
    input=`<input id="${id}"${name} type="checkbox" data-k="${f.key}" ${v===true?'checked':''} ${f.required?'required':''}${invalid}>`;
  } else if(f.type==='signature'){
    const t=tr();
    const stored=(v&&typeof v==='object'&&!Array.isArray(v))?v:null;
    const typed=stored&&typeof stored.typed==='string'?stored.typed:'';
    input=`<div class="sig">
      <canvas class="sig-canvas" id="${id}" role="img" aria-label="${esc(t.sigAria)}" aria-describedby="${id}-hint ${id}-note"></canvas>
      <div class="sig-hint" id="${id}-hint">${esc(t.sigHint)}</div>
      <div class="sig-actions">
        <button type="button" class="btn back sig-btn" data-act="clear">${esc(t.sigClear)}</button>
        <button type="button" class="btn back sig-btn" data-act="undo">${esc(t.sigUndo)}</button>
        <button type="button" class="btn back sig-btn" data-act="typed" data-sig="${f.key}" aria-expanded="false" aria-controls="${id}-typed">${esc(t.sigTypedToggle)}</button>
      </div>
      <div class="sig-typed" id="${id}-typed" hidden>
        <label class="sig-typed-label" for="${id}-typed-input">${esc(t.sigTypedLabel)}</label>
        <input id="${id}-typed-input" type="text" data-sig="${f.key}" data-sig-input value="${esc(typed)}" spellcheck="false" autocomplete="off" aria-describedby="${id}-hint ${id}-note"${invalid}>
      </div>
    </div><p id="${id}-note" class="fhint">${esc(t.signNote)}</p>`;
  } else {
    const type=fieldInputType(f);
    input=`<input id="${id}"${name} type="${type}" data-k="${f.key}" value="${esc(v)}" ${f.required?'required':''}${invalid} spellcheck="false" autocomplete="off">`;
  }
  return `<div class="f ${bad} ${f.required?'req':''}"><label for="${id}">${esc(resolved(f.label,activeLang()))}</label>${input}${f.hint?`<div class="fhint">${esc(resolved(f.hint,activeLang()))}</div>`:''}<div class="err" id="${id}-error" ${error?'role="alert"':''}>${error?errorText(error):''}</div></div>`;
}
function errorText(code){
  if(code==='required') return tr().required;
  if(code==='missing') return tr().missing;
  return tr().invalid;
}
// Wallonia and Flanders use their official category tables. Compliance limits
// classify a reading; only physical bounds can make the input itself invalid.
function ruleFor(f){
  if(state.region==='wallonia') return limitsForField(state.data)[f.key] ?? null;
  if(state.region==='flanders') return flandersLimits(state.data)[f.key] ?? null;
  if(f.max!=null && f.lower) return {max:f.max,lower:true};
  if(f.min!=null) return {min:f.min};
  return null;
}
function measureHTML(f){
  const v=state.data[f.key];
  const id=`field-${f.key}`;
  const error=validationErrors[f.key];
  const rule=ruleFor(f);
  const lim = rule
    ? (rule.max!=null?`≤ ${rule.max}`:(rule.min!=null?`≥ ${rule.min}`:''))
    : (tr().noThreshold||'—');
  const invalid=errorAriaAttributes(id,error);
  if(f.pair){
    const obj=(v&&typeof v==='object'&&!Array.isArray(v))?v:{i:'',f:''};
    const initial=typeof obj.i==='string'||typeof obj.i==='number'?obj.i:'';
    const final=typeof obj.f==='string'||typeof obj.f==='number'?obj.f:'';
    const label=esc(resolved(f.label,activeLang()));
    return `<fieldset class="mrow paired ${error?'bad':''}" id="row-${f.key}">
      <legend class="ml">${label}${f.required?' *':''}<span class="thresh">${lim} ${f.unit||''}</span></legend>
      <div class="pair-inputs">
        <div class="pair-trial">
          <label for="${id}-i">${esc(tr().trial1)}</label>
          <input id="${id}-i" name="${f.key}.i" data-k="${f.key}" data-sub="i" value="${esc(initial)}" inputmode="decimal" autocomplete="off"
            aria-label="${label} — ${esc(tr().trial1)}" aria-describedby="${id}-error"${invalid}>
          <span class="verdict idle" data-verdict="i" role="status" aria-live="polite">—</span>
        </div>
        <div class="pair-trial">
          <label for="${id}-f">${esc(tr().trial2)}</label>
          <input id="${id}-f" name="${f.key}.f" data-k="${f.key}" data-sub="f" value="${esc(final)}" inputmode="decimal" autocomplete="off"
            aria-label="${label} — ${esc(tr().trial2)}" aria-describedby="${id}-error"${invalid}>
          <span class="verdict idle" data-verdict="f" role="status" aria-live="polite">—</span>
        </div>
      </div><div class="err" id="${id}-error" ${error?'role="alert"':''}>${error?errorText(error):''}</div></fieldset>`;
  }
  const verdict=measureVerdict(f,v);
  const text=verdict==='idle'?'—':verdict==='ok'?'OK':verdict==='invalid'?tr().invalid:'NON OK';
  return `<div class="mrow ${verdict==='idle'?'pending':''} ${verdict==='bad'?'warn':''} ${error?'bad':''}" id="row-${f.key}">
    <label class="ml" for="${id}">${esc(resolved(f.label,activeLang()))}${f.required?' *':''}<span class="thresh">${lim} ${f.unit||''}</span></label>
    <input id="${id}" name="${f.key}" data-k="${f.key}" value="${esc(v??'')}" inputmode="decimal" ${f.required?'required':''}${invalid}>
    <span class="verdict ${verdict}" role="status" aria-live="polite">${text}</span><div class="err" id="${id}-error" ${error?'role="alert"':''}>${error?errorText(error):''}</div></div>`;
}
function measureVerdict(f,value){
  return measurementVerdict(f,value,ruleFor(f),!!validationErrors[f.key]&&!f.pair);
}
function esc(s){ return scalarText(s).replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }

function wireAcks(){
  $('warning').querySelectorAll('[data-ack]').forEach(b=>{
    b.setAttribute('aria-pressed','true');
    b.onclick=()=>{ acks[b.dataset.ack]=true; saveAcks(); render(); };
  });
}

/* ---------- render ---------- */
let lastFocusKey=null;
let focusSelector=null;
// Signature pads are DOM instances: destroy them before every re-render, or the
// ResizeObserver keeps a reference to a detached canvas.
const sigPads=[];
function destroySigPads(){ for(const p of sigPads) p.destroy(); sigPads.length=0; }
const onSigResize=()=>{ for(const p of sigPads) p.resize(); };
window.addEventListener('resize',onSigResize);
window.addEventListener('orientationchange',onSigResize);
function wireSignatures(){
  const c=cfg(); if(!c||state.step>=c.steps.length) return;
  const step=c.steps[state.step];
  for(const f of step.fields.filter(fieldVisible)){
    if(f.type!=='signature') continue;
    const root=$(`field-${f.key}`)?.closest('.f');
    const canvas=root?.querySelector('canvas');
    if(!canvas) continue;
    const hint=root.querySelector('.sig-hint');
    const typedWrap=root.querySelector('.sig-typed');
    const typedInput=root.querySelector('[data-sig-input]');
    const toggle=root.querySelector('[data-act="typed"]');
    const pad=createSignaturePad(canvas,{
      onChange(){
        const hasInk=!pad.isEmpty();
        const typedNow=typedInput?typedInput.value.trim():'';
        if(hasInk){
          if(typedInput) typedInput.value='';   // one representation at a time
          state.data[f.key]=pad.toData();
        }else if(typedNow!==''){
          state.data[f.key]={v:1,typed:typedInput.value};
        }else{
          delete state.data[f.key];
        }
        if(hint) hint.hidden=!hasInk&&typedNow==='';
        if(isComplete(state.status)){ state.status='Draft'; delete state.data.submittedAt; }
        queueSave();
        refreshFieldErrors();
      },
    });
    sigPads.push(pad);
    const stored=state.data[f.key];
    if(stored&&typeof stored==='object'&&!Array.isArray(stored)) pad.fromData(stored);
    const typed=stored&&typeof stored.typed==='string'?stored.typed:'';
    if(hint) hint.hidden=!pad.isEmpty()||typed.trim()!=='';
    root.querySelector('[data-act="clear"]').onclick=()=>{ if(typedInput) typedInput.value=''; pad.clear(); if(hint) hint.hidden=false; };
    root.querySelector('[data-act="undo"]').onclick=()=>{ pad.undo(); };
    if(toggle&&typedWrap){
      toggle.onclick=()=>{
        const open=toggle.getAttribute('aria-expanded')==='true';
        toggle.setAttribute('aria-expanded',String(!open));
        typedWrap.hidden=open;
        if(!open) typedInput?.focus();
      };
      if(typed.trim()!==''){ toggle.setAttribute('aria-expanded','true'); typedWrap.hidden=false; }
    }
    if(typedInput){
      typedInput.addEventListener('input',()=>{
        const text=typedInput.value;
        if(text.trim()!==''){
          if(!pad.isEmpty()) pad.clear(); // drawn and typed modes never coexist
          state.data[f.key]={v:1,typed:text};
        }
        else if(pad.isEmpty()) delete state.data[f.key];
        else state.data[f.key]=pad.toData();
        if(isComplete(state.status)){ state.status='Draft'; delete state.data.submittedAt; }
        if(hint) hint.hidden=text.trim()!==''||!pad.isEmpty();
        queueSave();
        refreshFieldErrors();
      });
    }
  }
}
function render(){
  // Consume the mode before any early return so it cannot leak into a later step.
  const mode=validationMode; validationMode='live';
  destroySigPads();
  renderChrome();
  renderGlossary();
  if(editingProfile){ lastFocusKey=null; renderProfileEditor(); return; }
  const c=cfg();
  if(!c){ lastFocusKey=null; lastAuditLine=''; renderRegionChoice(); return; }
  const isFinal=state.step>=c.steps.length;
  const focusKey=`${state.region}:${state.step}`;
  if(isFinal){
    renderFinal(); maybeFocusHeading(focusKey);
    if(focusSelector){ document.querySelector(focusSelector)?.focus(); focusSelector=null; }
    return;
  }
  const step=c.steps[state.step];
  validationErrors=mode==='submit'
    ? validateWorkflow(c,state.data,attachmentFiles)
    : validateEnteredFields({...c,steps:[step]},state.data);
  $('stepTitle').textContent=resolved(step.title,activeLang());
  $('stepHint').textContent=resolved(step.hint,activeLang());
  $('warning').innerHTML=warningFor();
  $('warning').hidden=!$('warning').innerHTML;
  wireAcks();

  const visibleFields=step.fields.filter(fieldVisible);
  const measures=visibleFields.filter(f=>f.type==='measure');
  const normal=visibleFields.filter(f=>f.type!=='measure');
  let html = measures.length
    ? `<div class="measure">${measures.map(measureHTML).join('')}</div>`+normal.map(fieldHTML).join('')
    : normal.map(fieldHTML).join('');
  $('form').innerHTML=html;

  // Interactive diagnostic logigramme helper (feeds the diag* fields).
  if(step.helper==='diagnostic'){
    const h=document.createElement('div');
    h.innerHTML=diagHelperHTML(state.data);
    $('form').prepend(h);
    wireDiagHelper(h,(k,v)=>{
      state.data[k]=v;
      if(isComplete(state.status)){ state.status='Draft'; delete state.data.submittedAt; }
      focusSelector=`.dh-btn[data-dk="${k}"][data-dv="${v}"]`;
      save(); render();
    });
  }

  $('form').querySelectorAll('[data-k]').forEach(el=>{
    const k=el.dataset.k;
    const ev=el.type==='file'||el.type==='checkbox'||el.tagName==='SELECT'?'change':'input';
    el.addEventListener(ev,()=>{
      if(el.type==='file'){
        attachmentLoadVersion++;
        attachmentFiles.set(k,[...el.files]);
        state.data[k]=[...el.files].map(f=>f.name);
        const write=saveAttachmentBytes(selectedAttachments(),state.region,k);
        pendingAttachmentWrites.add(write); // raw promise, so failures stay visible
        write.then(()=>showAttachError(''))
          .catch(e=>{
            console.warn('Could not persist attachment bytes:',e?.name||'storage error'); showAttachError(tr().attachStorageError);
          })
          .finally(()=>pendingAttachmentWrites.delete(write));
      }else if(el.type==='checkbox'){
        state.data[k]=el.checked;
      }else if(el.dataset.sub){
        const current=state.data[k];
        const obj=(current&&typeof current==='object'&&!Array.isArray(current))?{...current}:{i:'',f:''};
        obj[el.dataset.sub]=el.value;
        state.data[k]=obj;
      }else{
        state.data[k]=el.value;
      }
      // Any edit invalidates a previously "Done" status.
      if(isComplete(state.status)){ state.status='Draft'; delete state.data.submittedAt; }
      if(k==='fuel'||k==='document'){
        pruneHiddenFields(); queueSave(); render();
        $(`field-${k}`)?.focus(); return;
      }
      queueSave();
      refreshFieldErrors();
      if(k==='controlDate'||k==='powerKw'||k==='conformity'||k==='building'||k==='fuel'||k==='year'||k==='unitOrPulsed'){
        renderChrome();
      }
      if(el.closest('.mrow')) updateMeasure(el);
    });
  });
  $('form').querySelectorAll('[data-remove-attach]').forEach(btn=>{
    btn.onclick=()=>{
      attachmentLoadVersion++; // a pending restore must not overwrite this change
      const [key,index]=btn.dataset.removeAttach.split(':');
      const names=Array.isArray(state.data[key])?[...state.data[key]]:[];
      names.splice(Number(index),1);
      const files=[...(attachmentFiles.get(key)||[])];
      files.splice(Number(index),1);
      state.data[key]=names;
      if(isComplete(state.status)){ state.status='Draft'; delete state.data.submittedAt; }
      focusSelector=`[data-camera="${key}"]`;
      if(files.length) attachmentFiles.set(key,files); else attachmentFiles.delete(key);
      const write=saveAttachmentBytes(selectedAttachments(),state.region,key);
      pendingAttachmentWrites.add(write); // raw promise, so failures stay visible
      write.then(()=>showAttachError(''))
        .catch(e=>{ console.warn('Could not persist attachment removal:',e?.name||'storage error'); showAttachError(tr().attachStorageError); })
        .finally(()=>pendingAttachmentWrites.delete(write));
      queueSave(); render();
    };
  });
  $('form').querySelectorAll('[data-camera]').forEach(btn=>{
    btn.onclick=()=>$(`camera-field-${btn.dataset.camera}`)?.click();
  });
  $('form').querySelectorAll('input[id^="camera-field-"]').forEach(input=>{
    input.addEventListener('change',()=>{
      attachmentLoadVersion++; // a pending restore must not overwrite this change
      const key=input.id.slice('camera-field-'.length);
      const taken=[...input.files];
      if(!taken.length) return;
      const names=Array.isArray(state.data[key])?[...state.data[key]]:[];
      names.push(...taken.map(f=>f.name));
      state.data[key]=names;
      if(isComplete(state.status)){ state.status='Draft'; delete state.data.submittedAt; }
      focusSelector=`[data-camera="${key}"]`;
      attachmentFiles.set(key,[...(attachmentFiles.get(key)||[]),...taken]);
      const write=saveAttachmentBytes(selectedAttachments(),state.region,key);
      pendingAttachmentWrites.add(write); // raw promise, so failures stay visible
      write.then(()=>showAttachError(''))
        .catch(e=>{ console.warn('Could not persist camera attachment:',e?.name||'storage error'); showAttachError(tr().attachStorageError); })
        .finally(()=>pendingAttachmentWrites.delete(write));
      queueSave(); render();
    });
  });
  $('form').querySelectorAll('.mrow input').forEach(updateMeasure);
  wireProfileSave();
  wireSignatures();
  maybeFocusHeading(focusKey);
  if(focusSelector){ const el=document.querySelector(focusSelector); if(el) el.focus(); focusSelector=null; }
}
// Move focus to the step heading only when the step/region changes — not on
// in-place re-renders (warning ack, measure recalc) which would steal focus.
function maybeFocusHeading(key){
  if(key===lastFocusKey) return;
  lastFocusKey=key;
  const box=$('glossaryBox'); if(box) box.open=false;
  const stage=document.querySelector('.stage'); if(stage) stage.scrollTop=0;
  requestAnimationFrame(()=>{
    const heading=$('stepTitle');
    if(!heading) return;
    heading.setAttribute('tabindex','-1');
    heading.focus({preventScroll:true});
  });
}
function refreshFieldErrors(){
  const c=cfg(); if(!c||state.step>=c.steps.length) return;
  const step=c.steps[state.step];
  validationErrors=validateEnteredFields({...c,steps:[step]},state.data);
  for(const field of step.fields.filter(fieldVisible)){
    const error=validationErrors[field.key];
    const root=$(`row-${field.key}`)||$(`field-${field.key}`)?.closest('.f');
    if(!root) continue;
    root.classList.toggle('bad',!!error);
    const noteId=field.type==='signature'?`field-${field.key}-note`:'';
    root.querySelectorAll('[data-k], [data-sig]').forEach(input=>{
      if(error){
        input.setAttribute('aria-invalid','true');
        input.setAttribute('aria-describedby',`field-${field.key}-error${noteId?` ${noteId}`:''}`);
      }else{
        input.removeAttribute('aria-invalid');
        if(noteId) input.setAttribute('aria-describedby',`field-${field.key}-hint ${noteId}`);
        else input.removeAttribute('aria-describedby');
      }
    });
    const message=$(`field-${field.key}-error`);
    if(message){
      message.textContent=error?errorText(error):'';
      if(error) message.setAttribute('role','alert'); else message.removeAttribute('role');
    }
  }
}
function updateMeasure(input){
  const row=input.closest('.mrow'); if(!row) return;
  const k=input.dataset.k, f=cfg().steps[state.step].fields.find(x=>x.key===k);
  if(!f) return;
  if(input.dataset.sub){
    const verdict=measureVerdict(f,input.value);
    const vd=row.querySelector(`[data-verdict="${input.dataset.sub}"]`);
    if(vd){ vd.className='verdict '+verdict; vd.textContent=verdict==='idle'?'—':verdict==='ok'?'OK':verdict==='invalid'?tr().invalid:'NON OK'; }
    const filled=[...row.querySelectorAll('input')].some(i=>i.value!=='');
    row.classList.toggle('pending',!filled);
    row.classList.toggle('warn',[...row.querySelectorAll('input')].some(i=>measureVerdict(f,i.value)==='bad'));
    return;
  }
  const verdict=measureVerdict(f,input.value);
  const vd=row.querySelector('.verdict');
  if(!vd) return;
  vd.className='verdict '+verdict; vd.textContent=verdict==='idle'?'—':verdict==='ok'?'OK':verdict==='invalid'?tr().invalid:'NON OK';
  row.classList.toggle('pending',verdict==='idle');
  row.classList.toggle('warn',verdict==='bad');
}
function renderRegionChoice(){
  const t=tr();
  $('stepTitle').textContent=t.chooseTitle;
  $('stepHint').textContent=t.chooseHint;
  $('warning').hidden=true;
  $('form').innerHTML=`<div class="final"><h2>${t.chooseHead}</h2>
    <p>${t.chooseHint}</p>
    <div class="choices">${Object.values(REGIONS).map(r=>{
      const saved=readRegionDraft(r.id);
      const regionLabel=resolved(r.label,activeLang());
      const savedLabel=isComplete(saved?.status)?t.record(regionLabel):t.resume(regionLabel);
      return `<button type="button" class="choice red" data-region="${r.id}">${t.newIn(regionLabel)}</button>
        ${saved?`<button type="button" class="choice" data-resume="${r.id}">${savedLabel}</button>`:''}`;
    }).join('')}</div>
    <button type="button" class="btn back profile-open" id="openProfile">${esc(t.openProfile)}</button></div>`;
  const openBtn=$('openProfile');
  if(openBtn) openBtn.onclick=()=>{ profileDraft=sanitizeProfileCategories(loadProfile()); editingProfile=true; render(); };
  $('form').querySelectorAll('[data-region]').forEach(b=>b.onclick=async()=>{
      const saved=readRegionDraft(b.dataset.region);
      if(saved){
        const label=resolved(REGIONS[b.dataset.region].label,activeLang());
        const kind=isComplete(saved.status)?'record':'draft';
        if(!window.confirm(tr().confirmReplace(label,kind))) return;
        // The user confirmed replacement: old ticket bytes must not linger.
        try{ await clearAttachmentBytes(b.dataset.region); }
        catch(e){ console.warn('Could not clear replaced draft attachments:',e?.name||'storage error'); }
      }
    const {data,applied}=prefillFor(b.dataset.region);
    state={region:b.dataset.region,step:0,data,status:'Draft',lang:REGIONS[b.dataset.region].lang,profileApplied:applied};
    profileApplied=applied;
    validationErrors={}; resetAttachmentFiles();
    lastFocusKey=null; save(); syncURL(); render();
  });
  $('form').querySelectorAll('[data-resume]').forEach(b=>b.onclick=()=>{
    state=readRegionDraft(b.dataset.resume)||{region:b.dataset.resume,step:0,data:{},status:'Draft'};
    profileApplied=state.profileApplied===true;
    validationErrors={}; resetAttachmentFiles(); restoreAttachmentBytes(state.region);
    lastFocusKey=null; save(); syncURL(); render();
  });
}
// First field definition with this key across a region's steps (label/options).
function regionField(region,key){
  const c=REGIONS[region];
  return c?c.steps.flatMap(s=>s.fields).find(f=>f.key===key)||null:null;
}
// Build the prefill data for a fresh job in `region` and whether it is non-empty.
// Single source of truth for the three prefill sites (load deep-link, new
// attestation, popstate region change) so the shape and "applied" rule can't drift.
function prefillFor(region){
  const data=applyProfileToData(sanitizeProfileCategories(loadProfile()),region);
  return {data, applied:Object.keys(data).length>0};
}
// Region-aware cleanup: drop a stored techCategory that is no longer a valid
// option for its region (shape-only normalizeProfile keeps stale strings). Pure
// and non-destructive — returns a new profile; callers persist only on Save.
function sanitizeProfileCategories(profile){
  const p=profile&&typeof profile==='object'?profile:emptyProfile();
  const recognition={};
  for(const region of PROFILE_REGIONS){
    const bucket=p.recognition?.[region];
    if(!bucket) continue;
    const copy={...bucket};
    const field=regionField(region,'techCategory');
    const values=(field?.options||[]).map(optionValue);
    if(copy.techCategory && values.length && !values.includes(copy.techCategory)) delete copy.techCategory;
    if(Object.keys(copy).length) recognition[region]=copy;
  }
  return {...p,recognition};
}
function profileInputHTML(key,scope,region){
  const field=regionField(scope==='identity'?'wallonia':region,key)||{label:key};
  const label=resolved(field.label,activeLang());
  const value=(scope==='identity'?profileDraft.identity[key]:profileDraft.recognition[region]?.[key])??'';
  const id=`pk-${scope}-${region||'all'}-${key}`;
  const regionAttr=region?` data-pk-region="${region}"`:'';
  const error=profileFieldError(profileDraft,scope,region,key,value);
  const invalid=error?` aria-invalid="true" aria-describedby="${id}-error"`:'';
  return `<div class="f ${error?'bad':''}"><label for="${id}">${esc(label)}</label>
    <input id="${id}" type="text" data-pk="${key}" data-pk-scope="${scope}"${regionAttr} value="${esc(value)}" spellcheck="false" autocomplete="off"${invalid}>
    <div class="err" id="${id}-error" ${error?'role="alert"':''}>${error?errorText(error):''}</div></div>`;
}
function profileCategoryHTML(region){
  const field=regionField(region,'techCategory');
  const options=field?.options||[];
  const label=resolved(field?.label||'techCategory',activeLang());
  const current=profileDraft.recognition[region]?.techCategory??'';
  const id=`pk-recognition-${region}-techCategory`;
  const opts=options.map(o=>{
    const ov=optionValue(o);
    return `<option value="${esc(ov)}" ${current===ov?'selected':''}>${esc(optionLabel(o,activeLang()))}</option>`;
  }).join('');
  const blank=!options.length||optionValue(options[0])!=='';
  return `<div class="f"><label for="${id}">${esc(label)}</label>
    <select id="${id}" data-pk="techCategory" data-pk-scope="recognition" data-pk-region="${region}">${blank?'<option value=""></option>':''}${opts}</select></div>`;
}
function renderProfileEditor(){
  const t=tr();
  $('stepTitle').textContent=t.profileTitle;
  $('stepHint').textContent=t.profileHint;
  $('warning').hidden=true;
  const identity=IDENTITY_KEYS.map(k=>profileInputHTML(k,'identity',null)).join('');
  const recognition=PROFILE_REGIONS.map(region=>{
    const label=resolved(REGIONS[region].label,activeLang());
    const bucket=profileDraft.recognition[region]||{};
    // Agrement is only expected where the region requires recognition for the
    // chosen category (e.g. solid-fuel categories in Flanders/Wallonia don't).
    const needAgrement=recognitionRequired(region,{techCategory:bucket.techCategory});
    const incomplete=!bucket.techCategory||(needAgrement&&!bucket.techAgrement);
    const badge=incomplete?` <span class="profile-badge">${esc(t.profileIncomplete)}</span>`:'';
    return `<div class="profile-block${incomplete?' incomplete':''}"><h3>${esc(label)}${badge}</h3>${profileCategoryHTML(region)}${profileInputHTML('techAgrement','recognition',region)}</div>`;
  }).join('');
  $('form').innerHTML=`<div class="profile-editor">
    <div class="profile-block"><h3>${esc(t.profileIdentity)}</h3>${identity}</div>
    ${recognition}
    <div class="profile-actions">
      <button type="button" class="btn next" id="profileSave">${esc(t.saveProfile)}</button>
      <button type="button" class="btn back" id="profileExport">${esc(t.exportProfile)}</button>
      <button type="button" class="btn back" id="profileImport">${esc(t.importProfile)}</button>
      <input type="file" id="profileImportFile" accept="application/json,.json" hidden>
      <button type="button" class="btn back" id="profileClear">${esc(t.clearProfile)}</button>
      <button type="button" class="btn back" id="profilePurge">${esc(t.purgeAll)}</button>
      <button type="button" class="btn back" id="profileBack">${esc(t.profileBack)}</button>
    </div></div>`;
  $('form').querySelectorAll('[data-pk]').forEach(el=>{
    const ev=el.tagName==='SELECT'?'change':'input';
    el.addEventListener(ev,()=>{
      const scope=el.dataset.pkScope, key=el.dataset.pk, region=el.dataset.pkRegion||null;
      if(scope==='identity') profileDraft.identity[key]=el.value;
      else{ if(!profileDraft.recognition[region]) profileDraft.recognition[region]={}; profileDraft.recognition[region][key]=el.value; }
      if(el.tagName!=='SELECT') refreshProfileFieldError(el);
      // Changing a region's category re-validates its recognition number.
      if(scope==='recognition' && key==='techCategory' && region){
        const agr=$(`pk-recognition-${region}-techAgrement`);
        if(agr) refreshProfileFieldError(agr);
      }
    });
  });
  $('profileSave').onclick=()=>{
    const ok=saveProfile({...profileDraft,updatedAt:new Date().toISOString()});
    editingProfile=false;
    flashSaveStatus(ok?tr().profileSaved:tr().saveFailed);
    render();
  };
  $('profileExport').onclick=()=>{
    const data=normalizeProfile(profileDraft);
    const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
    download(blob,'attesta-profile.json');
  };
  $('profileImport').onclick=()=>$('profileImportFile').click();
  $('profileImportFile').onchange=async()=>{
    const input=$('profileImportFile');
    const file=input?.files[0];
    if(!file) return;
    input.value=''; // reset before render() replaces the editor DOM
    try{
      const parsed=JSON.parse(await file.text());
      // Shape check only: an app-exported empty profile is still a valid file.
      if(!Object.hasOwn(parsed,'v') && !Object.hasOwn(parsed,'identity') &&
         !Object.hasOwn(parsed,'recognition')) throw new Error('shape');
      const migrated=sanitizeProfileCategories(migrateProfile(parsed));
      if(hasProfileData(loadProfile()) && !window.confirm(tr().confirmReplaceProfile)) return;
      profileDraft=migrated;
      // The toast says the profile is imported, so persist it now rather than
      // waiting for an explicit Save that the user may never click.
      const ok=saveProfile(profileDraft);
      render();
      flashSaveStatus(ok?tr().importOk:tr().importPersistFailed);
    }catch(e){ flashSaveStatus(tr().importInvalid); }
  };
  $('profileClear').onclick=()=>{
    if(!window.confirm(tr().confirmClearProfile)) return;
    const ok=clearProfile();
    profileDraft=emptyProfile(); editingProfile=false;
    flashSaveStatus(ok?tr().profileCleared:tr().saveFailed); render();
  };
  $('profilePurge').onclick=async()=>{
    if(!window.confirm(tr().confirmPurge)) return;
    // Cancel any queued autosave before deleting storage, otherwise it fires
    // after the purge and recreates a draft key.
    const flushed=await flushPendingSaves();
    let allCleared=flushed;
    try{ await clearAttachmentBytes(null); }
    catch(e){ allCleared=false; console.warn('Could not clear attachment bytes:',e?.name||'storage error'); }
    // Cache names are owned by the service worker: ask it to delete only
    // per-user caches. Without an active worker there is no offline shell to
    // preserve, so a full local clear is safe in that fallback.
    try{
      if(navigator.serviceWorker?.controller)
        navigator.serviceWorker.controller.postMessage({type:'PURGE_USER_DATA'});
      else{
        const keys=await caches.keys();
        // Even without a worker, keep the static shell cache so a later offline
        // reload can still boot; only purge per-user caches.
        await Promise.all(keys.filter(k=>k.startsWith('attesta-')&&!/-staging$/.test(k))
          .map(k=>caches.delete(k)));
      }
    }catch(e){ allCleared=false; console.warn('Could not clear offline cache:',e?.name||'storage error'); }
    if(!clearProfile()) allCleared=false;
    try{ localStorage.removeItem(KEY); for(const r of PROFILE_REGIONS) localStorage.removeItem(`${KEY}.${r}`); }
    catch(e){ allCleared=false; console.warn('Could not clear drafts:',e?.name||'storage error'); }
    acks={}; saveAcks();
    generationToken++; state={region:null,step:0,data:{},status:'Draft'};
    profileApplied=false;
    validationErrors={}; resetAttachmentFiles(); editingProfile=false; profileDraft=emptyProfile();
    lastFocusKey=null;
    flashSaveStatus(allCleared?tr().profileCleared:tr().profilePurgePartial);
    syncURL();
    render();
  };
  $('profileBack').onclick=()=>{ editingProfile=false; render(); };
}
function refreshProfileFieldError(el){
  const scope=el.dataset.pkScope, key=el.dataset.pk, region=el.dataset.pkRegion||null;
  const error=profileFieldError(profileDraft,scope,region,key,el.value);
  const root=el.closest('.f');
  if(root) root.classList.toggle('bad',!!error);
  if(error){ el.setAttribute('aria-invalid','true'); el.setAttribute('aria-describedby',`${el.id}-error`); }
  else{ el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); }
  const msg=root?.querySelector('.err');
  if(msg){
    msg.textContent=error?errorText(error):'';
    if(error) msg.setAttribute('role','alert'); else msg.removeAttribute('role');
  }
}
function wireProfileSave(){
  const c=cfg();
  if(!c||state.step>=c.steps.length) return;
  const step=c.steps[state.step];
  if(!step.fields.some(f=>f.key==='techName')) return;
  const t=tr();
  if(profileApplied){
    const prof=loadProfile();
    let date='';
    if(prof.updatedAt){ const d=new Date(prof.updatedAt); if(!Number.isNaN(d.getTime())) date=` (${t.updatedOn} ${wFmt(d)})`; }
    $('form').insertAdjacentHTML('afterbegin',`<p class="profile-chip">${esc(t.profileApplied)}${esc(date)}</p>`);
  }
  const btn=document.createElement('button');
  btn.type='button'; btn.className='btn back profile-save'; btn.id='saveProfileBtn';
  btn.textContent=t.saveProfile;
  btn.onclick=()=>{
    const captured=captureProfileFromData(state.data,state.region,loadProfile());
    captured.updatedAt=new Date().toISOString();
    const ok=saveProfile(captured); flashSaveStatus(ok?t.profileSaved:t.saveFailed);
  };
  $('form').appendChild(btn);
}
const VEKA_ITEMS=['Toesteltype','Locatie','Nominaal vermogen (kW)','Brandstof',
  'Brandertechniek','Bouwjaar','Type interventie','Datum uitvoering','Eindbeoordeling'];
const flDocuments=d=>modelForDocument(d.document)==='fl-keuring'
  ? ['Keuringsrapport','Verbrandingsattest']
  : ['Verbrandingsattest','Reinigingsattest'];
function renderFinal(){
  const c=cfg(), d=state.data, t=tr();
  const fuel=scalarText(d.fuel), solidBru=c.id==='brussels'&&/solide/i.test(fuel);
  $('stepTitle').textContent=t.ready;
  $('stepHint').textContent=t.readyHint;
  $('warning').innerHTML=warningFor(); $('warning').hidden=!$('warning').innerHTML;
  wireAcks();
  const isBruData = c.id==='brussels' && !solidBru;
  const docs = c.id==='wallonia' ? t.docs.wa
    : c.id==='flanders' ? t.docs.fl
    : solidBru ? [...t.docs.brSolid, ...(d.annex1mw?[t.annex]:[])]
    : t.docs.brData;
  const flDocs = c.id==='flanders' ? flDocuments(d) : docs;
  const due=computeDue();
  const regDeadline=c.id==='flanders'&&isValidDate(d.controlDate)
    ? wFmt(flanders.rules.registrationDeadline(d.controlDate)):null;
  const hasDefect=c.id==='flanders'&&flanders.steps.flatMap(step=>step.fields)
    .filter(fieldVisible).some(field=>/niet/i.test(scalarText(state.data[field.key])));
  const remedyDeadline=c.id==='flanders'&&isValidDate(d.controlDate)&&hasDefect
    ? wFmt(flanders.rules.remedy(d.controlDate)):null;
  const gate = c.id==='flanders'
    ? `<div class="gate">
        <div><strong>${t.vekaTitle} :</strong> ${d.vekaRef&&d.vekaDate?t.vekaRecorded:t.vekaRequired}</div>
        <div class="gate-sub">${t.vekaUnverified}</div>
        ${regDeadline?`<div class="gate-line">${t.vekaDeadline} : <b>${regDeadline}</b></div>`:''}
        ${remedyDeadline?`<div class="gate-line">${t.remedyDeadline} : <b>${remedyDeadline}</b></div>`:''}
        ${due?`<div class="gate-line">${t.nextControl} : <b>${wFmt(due.date)}</b> · ${esc(due.note||'')}</div>`:''}
        <div class="gate-sub">${t.vekaChecklist}</div>
        <ul class="veka-list">${VEKA_ITEMS.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>
        <a class="veka-link" href="https://melding.veka.vlaanderen.be" target="_blank" rel="noopener">${esc(t.vekaLink)}</a>
      </div>`
    : '';
  const manualHandoff=isBruData;
  const body = manualHandoff?t.bruHandoff:t.previewBody;
  const goLabel = manualHandoff?t.openEncoder:t.downloadPdf;
  const gateLocked=c.id==='flanders'&&!(d.vekaRef&&d.vekaDate);
  const fileFields=c.steps.flatMap(s=>s.fields).filter(f=>f.type==='file');
  const missingFiles=hasMissingAttachments(fileFields,d,attachmentFiles);
  // The restore failure already renders #attachError; don't announce the same
  // conditional twice on the completion screen.
  const duplicateAttachWarning=$('attachError')?.textContent===tr().attachReloadWarning;
  const handoffSummary=manualHandoff?`<table class="review"><caption>${esc(t.handoffSummary||'')}</caption>
      ${[['controlDate',d.controlDate],['fuel',d.fuel],['powerKw',d.powerKw],
         ['conformity',d.conformity],['safety',d.safety],['derogation',d.derogation]]
        .filter(([,val])=>val!==''&&val!=null)
        .map(([key,val])=>`<tr><th scope="row">${esc(t.handoffLabels?.[key]||key)}</th><td>${esc(val)}</td></tr>`).join('')}
    </table><ol class="checklist">${(t.manualChecklist||[]).map(x=>`<li>${esc(x)}</li>`).join('')}</ol>`:'';
  $('form').innerHTML=`<div class="final"><h2>${esc(flDocs[0])}</h2>
    <p>${esc(body)}</p>
    ${handoffSummary}
    <div class="doclist">${flDocs.map(x=>`<div>${esc(x)}</div>`).join('')}</div>
    ${missingFiles&&!duplicateAttachWarning?`<p class="output-error">${esc(t.attachReloadWarning)}</p>`:''}
    ${gate}${manualHandoff?'':`<p class="sign-note">${esc(t.signNote)}</p>`}
    ${solidBru?`<p class="sign-note">${esc(t.solidPdfNote)}</p>`:''}
    <p class="output-warning" id="statusLine" role="status" aria-live="polite" tabindex="-1"><strong>${t.statusLabel} :</strong> ${esc(statusText(state.status,t))}${typeof d.submittedAt==='string'?` · ${t.submittedAt} ${esc(d.submittedAt.slice(0,10))}`:''}<br>${t.statusBody}</p>
    ${['Prepared','Issued','Registered'].includes(state.status)?'<button type="button" class="btn back" id="markSubmitted">'+esc(t.markSubmitted)+'</button>':''}
    ${state.status==='Prepared'&&(c.id==='flanders'||c.id==='wallonia')?'<button type="button" class="btn back" id="confirmIssued">'+esc(t.confirmIssued)+'</button>':''}
    <p id="auditLine" class="audit-line" role="status">${esc(lastAuditLine)}</p>
    <button type="button" class="btn next primary" id="go" ${gateLocked?`disabled title="${esc(t.vekaDownloadError)}"`:''}>${goLabel}</button>
    <button type="button" class="btn back" id="newJob">${t.startAnother}</button></div>`;
  $('newJob').onclick=()=>{
    if(!isComplete(state.status)&&!window.confirm(t.confirmNewJob)) return;
    generationToken++; state={region:null,step:0,data:{},status:'Draft'};
    profileApplied=false;
    validationErrors={};
    resetAttachmentFiles();
    // Keep the region's ticket bytes: the draft is deliberately retained for
    // resume, and clearing the bytes made that record unusable.
    save();
    render();
  };
  if($('markSubmitted')) $('markSubmitted').onclick=()=>{
    state.status='Submitted';
    state.data.submittedAt=new Date().toISOString();
    focusSelector='#go';
    save(); render();
  };
  if($('confirmIssued')) $('confirmIssued').onclick=()=>{
    if(state.status==='Prepared'){ focusSelector='#go'; setStatus(statusOnIssue(state.region)); }
  };
  $('go').onclick=async()=>{
    if(generating) return;
    if(!validateDraft()){ render(); return; }
    const job={region:state.region,step:state.step,data:structuredClone(state.data),status:state.status};
    const attachments=selectedAttachments();
    const token=generationToken;
    const jobState={region:job.region,step:job.step,data:job.data,lang:state.lang};
    const region=job.region;
    generating=true;
    let printWindow=null;
    const button=$('go');
    button.disabled=true;
    button.textContent=t.gen;
    try{
      if(region==='flanders' && (!job.data.vekaRef||!job.data.vekaDate)){
        showOutputError(t.vekaDownloadError);
        return;
      }
      if(region==='flanders'||region==='wallonia'){
        printWindow=window.open('','_blank');
        if(!printWindow) throw new Error('print popup blocked');
      }
      if(region==='brussels' && !/solide/i.test(scalarText(job.data.fuel))){
        const blob=await buildAttestation(jobState,attachments);
        if(token!==generationToken) return;
        download(blob,'attesta-brussels-data.json');
        if(!window.open(brussels.encoder,'_blank','noopener')) showOutputError(t.encoderBlocked);
        setStatus(statusOnHandoff(region));
        return;
      }
      const audits=[];
      if(printWindow){
        const printHtml=region==='flanders'?await openFlandersPrint(jobState):await openWalloniaPrint(jobState);
        if(token!==generationToken){ printWindow.close(); return; }
        printWindow.document.open(); printWindow.document.write(printHtml); printWindow.document.close();
        printWindow.addEventListener('load',()=>{ printWindow.focus(); printWindow.print(); },{once:true});
        setStatus('Prepared');
      }else{
        await ensurePdfLibs();
        if(token!==generationToken) return;
        const blob=await buildAttestation(jobState,attachments);
        if(token!==generationToken) return;
        if(blob.audit) audits.push(blob.audit);
        download(blob,`attesta-${region}.pdf`);
        if(audits.length){
          const printed=audits.reduce((n,a)=>n+a.printed.length,0);
          const warnings=audits.reduce((n,a)=>n+a.warnings.length,0);
          const clipped=audits.reduce((n,a)=>n+(a.clipped?.length||0),0);
          const skipped=audits.reduce((n,a)=>n+(a.attachments?.skipped?.length||0),0);
          const details=audits.flatMap(a=>a.warnings||[]).slice(0,3).join(' · ');
          lastAuditLine=`${t.auditSummary}: ${printed} · ${t.auditWarnings}: ${warnings}`+
            (clipped?` · ${t.auditClipped}: ${clipped}`:'')+
            (skipped?` · ${t.auditSkipped}: ${skipped}`:'')+
            (details?` · ${details}`:'');
          if($('auditLine')) $('auditLine').textContent=lastAuditLine;
        }
        setStatus(statusOnIssue(region));
      }
    }catch(e){
      if(printWindow){ try{ printWindow.close(); }catch(_e){} printWindow=null; }
      console.error('Could not generate attestation',e);
      const stageMessages={font:t.errFont,template:t.errTemplate,annex:t.errAnnex,attachment:t.errAttachment};
      showOutputError(stageMessages[e.stage]||t.pdfGenError);
    }finally{
      generating=false;
      button.disabled=false;
      button.textContent=goLabel;
    }
  };
}
function showOutputError(message){
  let error=$('outputError');
  if(!error){
    error=document.createElement('p');
    error.id='outputError';
    error.className='output-error';
    error.setAttribute('role','alert');
    $('go').before(error);
  }
  error.textContent=message;
}
function download(blob,name){
  if(!window.URL||typeof URL.createObjectURL!=='function') throw new Error('download-unsupported');
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name;
  document.body.appendChild(a); a.click(); a.remove();
  // Keep the URL alive long enough for slow browsers and download managers.
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}

/* ---------- navigation ---------- */
function validate(){
  const c=cfg(), step=c.steps[state.step];
  if(!c||!step) return false;
  validationMode='submit';
  validationErrors=validateWorkflow({...c,steps:[step]},state.data,attachmentFiles);
  const ok=!Object.keys(validationErrors).length;
  if(!ok){
    render();
    requestAnimationFrame(()=>document.querySelector('.f.bad [data-k], .mrow.bad [data-k], .f.bad [data-sig]')?.focus());
  }
  validationMode='live'; // success must not leak submit mode into the next render
  return ok;
}
function validateDraft(){
  const c=cfg();
  if(!c) return false;
  validationMode='submit';
  validationErrors=validateWorkflow(c,state.data,attachmentFiles);
  const invalid=Object.keys(validationErrors).length>0;
  if(invalid){
    const firstIndex=c.steps.findIndex(step=>step.fields.some(field=>fieldVisible(field)&&validationErrors[field.key]));
    state.step=firstIndex>=0?firstIndex:0;
    // Every other step transition persists and deep-links the new step; this
    // jump must too, or a reload returns to the final screen in a loop.
    save(); syncURL(); render();
    requestAnimationFrame(()=>document.querySelector('.f.bad [data-k], .mrow.bad [data-k], .f.bad [data-sig]')?.focus());
  }
  validationMode='live';
  return !invalid;
}
$('back').onclick=()=>{ if(state.step>0){state.step--;validationErrors={};save();syncURL();render();} };
$('changeRegion').onclick=()=>{
  const t=tr();
  const prompt=isComplete(state.status)?t.confirmChangeSaved:t.confirmChangeDraft;
  if(!window.confirm(prompt)) return;
  save();
  generationToken++; state={region:null,step:0,data:{},status:'Draft'};
  profileApplied=false;
  validationErrors={};
  resetAttachmentFiles();
  save();
  syncURL();
  render();
};
function setLang(lang,button){
  if(!state.region || (lang!=='fr' && lang!=='nl')) return;
  state.lang=lang;
  // Persist the explicit choice here only — not in generic save(), which would
  // clobber it with a region's default lang on every Wallonia/Brussels job.
  try{ localStorage.setItem(UI_KEY,lang); }catch(e){ /* non-fatal */ }
  // Keep the toggle focused: the header buttons are not re-rendered, so the
  // step heading must not steal focus on a language-only change.
  save(); syncURL(); render();
  button?.focus();
}
$('langFr').onclick=e=>setLang('fr',e.currentTarget);
$('langNl').onclick=e=>setLang('nl',e.currentTarget);

$('next').onclick=()=>{
  const c=cfg(); if(!c) return;
  if(state.step>=c.steps.length) return;
  if(!validate()) return;
  state.step++; save(); syncURL(); render();
};
// Keep the URL query params in sync with the active region/step so the wizard
// is deep-linkable and the browser Back button moves between steps.
function syncURL(){
  try{
    const url=new URL(location.href);
    if(state.region){
      url.searchParams.set('region',state.region);
      url.searchParams.set('step',String(state.step));
      if(state.lang && state.lang!==REGIONS[state.region].lang) url.searchParams.set('lang',state.lang);
      else url.searchParams.delete('lang');
    }else{
      url.searchParams.delete('region');
      url.searchParams.delete('step');
      url.searchParams.delete('lang');
    }
    const current=new URL(location.href);
    const changed=['region','step','lang'].some(k=>current.searchParams.get(k)!==url.searchParams.get(k));
    history[changed?'pushState':'replaceState'](null,'',url);
  }catch(e){ /* non-fatal: URL sync is a convenience */ }
}
window.addEventListener('popstate',()=>{
  const q=new URLSearchParams(location.search);
  const region=q.get('region');
  if(region&&hasOwn(REGIONS,region)){
    const stepFromUrl=normalizeStep(q.get('step'),REGIONS[region].steps.length);
    const changingRegion=state.region!==region;
    // Mirror load(): a stored draft for this region wins over a fresh prefill,
    // otherwise Back/Forward silently destroys locally saved answers.
    const saved=changingRegion?readRegionDraft(region):null;
    const prefill=changingRegion&&!saved?prefillFor(region):null;
    state={
      region,
      step: q.has('step')?stepFromUrl:(saved?saved.step:stepFromUrl),
      data: saved?saved.data:(prefill?prefill.data:state.data),
      status: saved?saved.status:(changingRegion?'Draft':state.status),
      lang: saved?(saved.lang||REGIONS[region].lang):(changingRegion?REGIONS[region].lang:state.lang),
      profileApplied: saved?(saved.profileApplied===true):(prefill?prefill.applied:(state.profileApplied===true))
    };
    const lang=q.get('lang');
    if(region==='flanders' && (lang==='fr'||lang==='nl')) state.lang=lang;
    profileApplied=state.profileApplied;
    validationErrors={};
    lastAuditLine='';
    if(changingRegion) resetAttachmentFiles();
    if(saved) restoreAttachmentBytes(region);
    lastFocusKey=null;
    save(); render();
  }else if(!region && state.region){
    save();
    generationToken++; state={region:null,step:0,data:{},status:'Draft'};
    profileApplied=false;
    validationErrors={};
    resetAttachmentFiles();
    lastFocusKey=null;
    render();
  }
});
window.addEventListener('online',renderChrome);
window.addEventListener('offline',renderChrome);
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    const box=$('glossaryBox');
    if(box?.open){ box.open=false; $('glossarySummary')?.focus(); }
  }
  if(e.key==='Enter' && editingProfile && e.target.matches('input, select')){
    e.preventDefault(); $('profileSave')?.click(); return;
  }
  if(e.key==='Enter' && e.target.matches('input:not([type="checkbox"]), select') && !e.target.closest('.final')){
    e.preventDefault();
    $('next').click();
  }
});
// A backgrounded or closing tab must persist the last edit even when the
// debounce timer has not fired yet.
window.addEventListener('pagehide',()=>{ void flushPendingSaves(); });
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden') void flushPendingSaves();
});
// Only the tab that asks a waiting worker to activate may reload. A global
// controllerchange listener would reload a different tab in the middle of a job.
let applyingUpdate=false;
async function applyWaitingWorker(reg,worker){
  if(applyingUpdate) return;
  applyingUpdate=true;
  try{
    // Never swap the page while the last keystroke or a ticket write is unflushed.
    if(!(await flushPendingSaves())){ showUpdatePrompt(reg); return; }
    navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});
    if(worker) worker.postMessage({type:'SKIP_WAITING'});
    else location.reload();
  }finally{ applyingUpdate=false; }
}
if('serviceWorker' in navigator && location.protocol!=='file:'){
  navigator.serviceWorker.addEventListener('message',e=>{
    if(e.data?.type==='INSTALL_FAILED') flashSaveStatus(tr().updateFailed);
    if(e.data?.type==='PURGE_RESULT' && e.data.ok===false) flashSaveStatus(tr().profilePurgePartial);
  });
  // Pages serves sw.js with max-age=600; update() revalidates it on every open
  // and return so a deployment is noticed without a manual hard reload.
  const forceUpdate=reg=>{ reg.update().catch(()=>{}); };
  window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(reg=>{
    // A fresh page open has no in-flight edits, so adopt an already-installed
    // version immediately instead of waiting for a click.
    if(reg.waiting) void applyWaitingWorker(reg,reg.waiting);
    forceUpdate(reg);
    window.addEventListener('pageshow',()=>forceUpdate(reg));
    window.addEventListener('focus',()=>forceUpdate(reg));
    document.addEventListener('visibilitychange',()=>{ if(!document.hidden) forceUpdate(reg); });
    reg.addEventListener('updatefound',()=>{
      const worker=reg.installing;
      if(!worker) return;
      worker.addEventListener('statechange',()=>{
        // A version that finishes installing *during* this session must not
        // swap the page under the technician; offer the reload instead.
        if(worker.state==='installed' && navigator.serviceWorker.controller) showUpdatePrompt(reg);
      });
    });
  }).catch(e=>{
    console.warn('Offline support could not be enabled',e);
  }));
}
// A waiting worker means a new version is installed but not yet active (install
// no longer calls skipWaiting, to avoid reloading mid-job). Offer the reload.
function showUpdatePrompt(reg){
  if($('updateBar')) return;
  const bar=document.createElement('div');
  bar.id='updateBar'; bar.className='update-bar';
  bar.innerHTML=`<span>${esc(tr().updateAvailable)}</span><button type="button" class="btn back" id="updateLater">${esc(tr().later)}</button><button type="button" class="btn next" id="updateReload">${esc(tr().reload)}</button>`;
  // In-flow in the header: a fixed bottom bar covered the Back/Next footer.
  document.querySelector('.head').appendChild(bar);
  $('updateLater').onclick=()=>bar.remove();
  $('updateReload').onclick=()=>{ void applyWaitingWorker(reg,reg.waiting); };
}
// Render immediately; then restore this draft's ticket bytes and re-render if
// they arrive, so a slow or unavailable IndexedDB can never leave the wizard blank.
render();
restoreAttachmentBytes(state.region);
