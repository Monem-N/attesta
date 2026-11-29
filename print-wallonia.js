// Data-driven print view for the Wallonia attestation.
// Fetches the A4 HTML template, injects collected data, resolves exactly one
// printed option per field (exclusive), and opens the browser print dialog.
import {walloniaComputed} from './regions/wallonia-pdf.js';
import {MODEL_ASSETS} from './regions/models.js';
import {fetchWithTimeout} from './fetch-timeout.js';
import {scalarText} from './input-validation.js';
import {signatureFor,applySignatureToDocument} from './signature.js';

const esc=s=>scalarText(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function fmtDots(v){
  const s=scalarText(v);
  const iso=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s); if(iso) return `${iso[3]}.${iso[2]}.${iso[1]}`;
  const slash=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s); if(slash) return `${slash[1]}.${slash[2]}.${slash[3]}`;
  return s;
}

export function valueFor(data,key){
  const d=data;
  const map={
    controlDate:()=>fmtDots(d.controlDate), attestNumber:()=>d.attestNumber||'',
    techName:()=>d.techName||'', techAgrement:()=>d.techAgrement||'',
    company:()=>d.company||'', techPhone:()=>d.techPhone||'', techEmail:()=>d.techEmail||'',
    bce:()=>d.bce||'', clientName:()=>d.clientName||'',
    clientStreet:()=>d.clientStreetName||d.clientStreet||'', clientNumber:()=>d.clientStreetNumber||'',
    clientCity:()=>d.clientCity||'', burnerModel:()=>d.model||d.burnerModel||'',
    serial:()=>d.serial||'', powerKw:()=>d.powerKw||'', year:()=>d.year||'',
    analyzerMake:()=>d.analyzerMake||'', analyzerSerial:()=>d.analyzerSerial||'',
    flueTemp:()=>d.flueTemp??'', co2:()=>d.co2??'', o2:()=>d.o2??'',
    co:()=>d.co??'', efficiency:()=>d.efficiency??'',
    nextFrom:()=>fmtDots(d.nextFrom), nextTo:()=>fmtDots(d.nextTo),
    maintenanceDate:()=>fmtDots(d.maintenanceDate), remedyDate:()=>fmtDots(d.remedyDate),
    recipientCapacity:()=>d.recipientCapacity||'',
    raccordementDetail:()=>d.raccordementDetail||d.raccordement||'',
  };
  return map[key]?map[key]():d[key]??'';
}

// Ordered, specific rules. The FIRST matching option for a field wins, so
// "GII" cannot also tick GI, and "présent et non conforme" cannot tick "conforme".
const RULES={
  techCategory:[['solide',/solide/i],['gii',/\bgii\b/i],['gi',/\bgi\b/i],['l',/\bl\b/i],['agréé',/agréé/i]],
  requester:[['propriétaire',/propri/i],['locataire',/locat/i],['autre',/autre/i]],
  fuelDetail:[['g20',/g20/i],['g25',/g25/i],['propane',/propane/i],['butane',/butane/i],['biogaz',/biogaz/i],
    ['gasoil extra',/gasoil extra/i],['fuel lourd',/fuel lourd/i],['gasoil',/(^| )gasoil$/i],
    ['pellets',/pellets/i],['bûches',/b[uû]ches/i],['plaquettes',/plaquettes/i],['céréales',/c[eé]r[eé]ales/i],['charbon',/charbon/i]],
  burnerType:[['plusieurs allures',/plusieurs/i],['modulant',/modulant/i],['1 allure',/1 allure/i]],
  unitOrPulsed:[['air pulsé',/air.?puls/i],['unit',/^unit/i]],
  premix:[['non-premix',/non.?premix/i],['prémix',/^prémix/i]],
  plaque:[['absente',/absente/i],['présente',/présente/i]],
  fluid:[['vapeur',/vapeur/i],['huile',/huile/i],['eau',/eau/i]],
  production:[['chauffage+ecs',/chauff.*ecs|ecs.*chauff/i],['ecs',/^ecs|^eau chaude/i],['chauffage',/^chauffage/i]],
  raccordement:[['b',/^b$/i],['c',/^c$/i]],
  condensation:[['oui',/^oui/i],['non',/^non/i]],
  permisDate:[['avant',/avant/i],['après',/apr[eè]s/i]],
  ventLocal:[['oui',/^oui/i],['non',/^non/i]], airSupply:[['oui',/^oui/i],['non',/^non/i]], flue:[['oui',/^oui/i],['non',/^non/i]],
  thermostat:[['oui',/^oui/i],['non',/^non/i]], clock:[['oui',/^oui/i],['non',/^non/i]],
  night:[['oui',/^oui/i],['non',/^non/i]], pumpIssue:[['oui',/^oui/i],['non',/^non/i]],
  diagReport:[['oui',/^oui/i],['non',/^non/i]], diagModified:[['oui',/^oui/i],['non',/^non/i]],
  diagAfter2015:[['oui',/^oui/i],['non',/^non/i]], diagTwoYears:[['oui',/^oui/i],['non',/^non/i]],
  diagDeferred:[['oui',/^oui/i],['non',/^non/i]],
  globalResult:[['non OK',/non ok/i],['OK',/^ok/i]],
  cmpSmoke:[['non OK',/non ok/i],['OK',/^ok/i]], cmpFlueTemp:[['non OK',/non ok/i],['OK',/^ok/i]],
  cmpCo2:[['non OK',/non ok/i],['OK',/^ok/i]], cmpO2:[['non OK',/non ok/i],['OK',/^ok/i]],
  cmpCo:[['non OK',/non ok/i],['OK',/^ok/i]], cmpEfficiency:[['non OK',/non ok/i],['OK',/^ok/i]],
  // "Dispensé" answers the OUI question on the printed form; the other values
  // select one of the three boxes shown when the answer is NON.
  orifices:[['oui',/dispens/i],['non conforme',/non conforme/i],['conforme',/conforme/i],['absent',/absent/i]],
  solidSmoke:[['oui',/^oui/i],['non',/^non/i]],
  solidFlue:[['oui',/^oui/i],['non',/^non/i]],
  solidResult:[['non OK',/non ok/i],['OK',/^ok/i]],
  conformity:[['non',/^non/i],['oui',/^oui|^conforme/i]],
  regulationMode:[['auto',/auto/i],['man',/man/i]],
  followUp:[['non conformité',/mise en conformit/i],['remise en service',/remise en service/i],
    ['diagnostic',/diagnostic/i],['entretien',/entretien/i],['conformité',/prochaine inspection|conformit/i]],
};

// Which single option key is selected for a field value.
export function selectedOption(field,value){
  const rules=RULES[field]; if(!rules||value==null||value==='') return null;
  const v=scalarText(value).toLowerCase().trim();
  const hit=rules.find(([,re])=>re.test(v));
  return hit?hit[0]:null;
}

export function buildWalloniaHtml(state){
  const data=state.region==='wallonia'?walloniaComputed(state.data):state.data;
  return {htmlTemplate:'wallonia.html',data};
}

const BOXKEYS=new Set(['bce','techAgrement','raccordement']);
function valueForBoxes(data,key){
  const v=scalarText(valueFor(data,key)).trim();
  if(!v) return '';
  return [...v].map(ch=>`<span class="bx">${ch===' '?'&nbsp;':esc(ch)}</span>`).join('');
}

export function renderWalloniaPrintHtml(state,templateHtml,signature){
  const {data}=buildWalloniaHtml(state);
  let html=templateHtml.replace(/\{\{(\w+)\}\}/g,(_,k)=>BOXKEYS.has(k)?valueForBoxes(data,k):esc(valueFor(data,k)));
  // The print view opens in a blank window, so relative asset URLs would
  // resolve against about:blank and break. Make them absolute to this app.
  const base=new URL('.',globalThis.location?.href||'http://localhost/');
  html=html.replace(/(src|href)="(assets\/[^"]+)"/g,(_,attr,p)=>
    `${attr}="${new URL(p,base).href}"`);
  const doc=new DOMParser().parseFromString(html,'text/html');
  applySignatureToDocument(doc,signature);
  const winners={};
  doc.querySelectorAll('[data-tick]').forEach(el=>{
    const [field,option]=el.dataset.tick.split(':');
    if(!(field in winners)) winners[field]=selectedOption(field,data[field]);
    // A non-exempt sub-answer ("Présent …" / "Absent …") also answers the
    // direct printed OUI/NON question with NON; RULES has no literal 'non'.
    const checked=winners[field]===option ||
      (field==='orifices' && option==='non' && ['conforme','non conforme','absent'].includes(winners.orifices));
    el.classList.toggle('on',checked);
    // Keep the printed box visible in both states: clearing the glyph made the
    // option list unreadable on the legal-facing printout.
    el.textContent=checked?'☒':'☐';
  });
  return '<!DOCTYPE html>'+doc.documentElement.outerHTML;
}

export async function openWalloniaPrint(state){
  let res;
  try{ res=await fetchWithTimeout('wallonia.html',12000,'print-template',{},r=>r.text()); }
  catch(e){ throw new Error(`print-template-unavailable: ${e?.message||e}`); }
  const html=renderWalloniaPrintHtml(state,res,
    signatureFor(state.data.signature,{width:600,height:100,lineScale:2.6}));
  // The shipped Wallonia flow is this HTML view, not buildAttestation(), so the
  // generator's audit warning would never reach the technician. Check the
  // reference model here and surface the same missing-pages warning in the print.
  let referenceOk=false;
  try{
    const r=await fetchWithTimeout(MODEL_ASSETS.wallonia.reference,12000,'template',{},r=>r.arrayBuffer());
    if(r){
      const bytes=r;
      // The print preview must not trust an unverified official model any more
      // than the PDF generator does.
      try{
        const h=await fetchWithTimeout('assets/template-hashes.json',8000,'template-hashes',{},r=>r.json());
        const hashes=h||null;
        const expected=hashes?.[MODEL_ASSETS.wallonia.referenceHash];
        if(expected && globalThis.crypto?.subtle){
          const digest=await crypto.subtle.digest('SHA-256',bytes);
          const actual=[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
          referenceOk=actual===expected;
        }
      }catch(_e){ /* reported below */ }
    }
  }catch(e){ /* reported below */ }
  if(referenceOk) return html;
  const dutch=state.lang==='nl';
  const warning=dutch
    ? 'Waarschuwing : officieel referentiemodel niet beschikbaar — de definitieve PDF-generatie gebruikt het model niet.'
    : 'Attention : modèle officiel de référence indisponible — la génération PDF définitive n’utilisera pas le modèle officiel.';
  const notice=`<p class="output-error" role="alert"${dutch?' lang="nl"':''}>${warning}</p>`;
  // Put the notice inside a real A4 sheet: outside .sheet it is unstyled and
  // can be clipped or pushed onto a stray page.
  if(html.includes('</section>')) return html.replace('</section>',`${notice}</section>`);
  return html.includes('</body>')?html.replace('</body>',`${notice}</body>`):html+notice;
}
