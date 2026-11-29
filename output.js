// pdf-lib is loaded lazily (app.js ensurePdfLibs); resolve it when generating,
// not at import time, otherwise the wizard module fails to start.
// Deliberately exposes only .load — the sole PDFDocument method used below.
// Add other methods here only once they are actually needed lazily.
const PDFDocument={load:(...a)=>window.PDFLib.PDFDocument.load(...a)};
import {flanders as flandersRegion, fmt as fmtDate, nextDueForModel, modelForDocument} from './regions/flanders.js';
import {FL_MAPS, anchorOf, isPaired, explicitBoxes, flTextValue} from './regions/flanders-pdf.js';
import {MODEL_ASSETS, SIGNATURE_BOX, modelAsset} from './regions/models.js';
import {formatValue, wrapText, fieldWidth, boundsWarnings, emptyAudit, toPdfY} from './regions/pdf-render.js';
import {LEGACY_MAPS, BR_1MW_ANNEX} from './regions/legacy-maps.js';
import {binaryIndex} from './regions/checkbox-vocab.js';
import {walloniaComputed} from './regions/wallonia-pdf.js';
import {generateWallonia} from './regions/wa-template.js';
import {brussels as brusselsRegion, nextControlDate} from './regions/brussels.js';
import {scalarText,isValidDate} from './input-validation.js';
import {signatureDataURL,containFit,isPngDataURL} from './signature.js';
import {fetchWithTimeout} from './fetch-timeout.js';

// Custom Unicode font so FR/NL accents (é/è/à/ï/ç/œ/ĳ) render correctly.
// StandardFonts.Helvetica (WinAnsi) corrupts several of these.
const FONT_URL='vendor/DejaVuSans.ttf';
class PdfStageError extends Error{
  constructor(stage,message){ super(message); this.name='PdfStageError'; this.stage=stage; }
}
let FONT_BYTES=null, HASHES=null;
async function templateHashes(audit){
  if(!HASHES){
    try{
      const r=await fetchWithTimeout('assets/template-hashes.json',8000,'template-hashes',{},r=>r.json());
      HASHES=r;
    }catch(e){
      // Never memoize a failed load as a successful empty map.
      if(audit) audit.warnings.push('template-hashes.json unavailable — coordinate verification skipped');
      return {};
    }
  }
  return HASHES;
}
async function verifyTemplate(name,bytes,audit){
  const expected=(await templateHashes(audit))[name];
  // Fail closed: an unavailable baseline is not the same as a passing check.
  // A session-wide "already warned" flag would silence later exports.
  if(!expected) throw new PdfStageError('template',`${name}: no hash baseline — verification unavailable`);
  // No SHA-256 means coordinates cannot be verified against the pinned bytes.
  // Drawing them onto an unverified model would produce a plausible but wrong
  // legal form, so fail closed instead of degrading silently.
  if(!globalThis.crypto?.subtle)
    throw new PdfStageError('template','SHA-256 unavailable — template verification cannot run');
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const actual=[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
  // Coordinates are calibrated to exact bytes. Drawing them onto a replaced
  // model would produce a legal document with values in the wrong places.
  if(actual!==expected) throw new PdfStageError('template',`${name}: template hash mismatch — coordinates may be invalid`);
}
async function loadFontBytes(){
  if(!FONT_BYTES){
    let r;
    try{ r=await fetchWithTimeout(FONT_URL,12000,'font',{},r=>r.arrayBuffer()); }catch(e){ throw new PdfStageError('font','Font file could not be loaded'); }
    FONT_BYTES=new Uint8Array(r);
  }
  return FONT_BYTES;
}

const ink = () => window.PDFLib.rgb(0.086,0.094,0.114);
// Signature geometry is owned by the model registry (regions/models.js).

// The drawn/typed signature is personal data: never ship it in the JSON that
// the user re-keys into the Bruxelles Environnement encoder.
function withoutSignature(data){
  if(!data||typeof data!=='object'||Array.isArray(data)) return data;
  // Always shallow-copy: the caller adds a derived nextDueDate to the payload
  // and must never mutate the persisted job data.
  const copy={...data}; delete copy.signature; return copy;
}

// Read image dimensions from the raw bytes BEFORE pdf-lib inflates a full
// pixel bitmap. A small compressed PNG can still declare huge dimensions.
function imageDimensions(bytes){
  const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
  if(b.length>=24 && b[0]===0x89 && b[1]===0x50 && b[2]===0x4e && b[3]===0x47)
    return {width:((b[16]<<24)|(b[17]<<16)|(b[18]<<8)|b[19])>>>0,
            height:((b[20]<<24)|(b[21]<<16)|(b[22]<<8)|b[23])>>>0};
  if(b.length>=4 && b[0]===0xff && b[1]===0xd8){
    let i=2;
    while(i+9<b.length){
      if(b[i]!==0xff){ i++; continue; }
      const m=b[i+1];
      if(m>=0xc0 && m<=0xcf && ![0xc4,0xc8,0xcc].includes(m))
        return {height:(b[i+5]<<8)|b[i+6], width:(b[i+7]<<8)|b[i+8]};
      if(m===0xd8||m===0xd9||m===0x01||(m>=0xd0&&m<=0xd7)){ i+=2; continue; }
      const len=(b[i+2]<<8)|b[i+3];
      if(len<2) break;
      i+=2+len;
    }
  }
  return null;
}

function base64ToBytes(dataUrl){
  const b64=dataUrl.slice(dataUrl.indexOf(',')+1);
  if(typeof atob==='function'){
    const bin=atob(b64), out=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++) out[i]=bin.charCodeAt(i);
    return out;
  }
  return Uint8Array.from(Buffer.from(b64,'base64'));
}

/**
 * Embeds the drawn signature (transparent PNG) or the typed name (italic) at
 * the model's anchor. `dataUrl` is injectable so Node tests can pass a fixture.
 */
export async function embedSignature(doc,signature,model,audit,dataUrl){
  const box=SIGNATURE_BOX[model];
  if(!box) return false;
  const sig=signature&&typeof signature==='object'&&!Array.isArray(signature)?signature:null;
  if(!sig) return false;
  // Export at the box aspect ratio so containFit does not shrink the ink into a
  // thin sliver (br-solid is ~10:1, the default 3:1 would render ~51 pt wide).
  const exportWidth=600;
  const exportHeight=Math.max(8,Math.round(exportWidth*box.h/box.w));
  const url=dataUrl!==undefined?dataUrl:
    signatureDataURL(sig,{width:exportWidth,height:exportHeight,lineScale:exportWidth/box.w});
  const page=doc.getPages()[box.page];
  if(!page){ if(audit) audit.warnings.push(`signature: page ${box.page} missing from template`); return false; }
  // Both the drawn strokes and the typed name are rasterised (Unicode-safe).
  if(isPngDataURL(url)){
    const image=await doc.embedPng(base64ToBytes(url));
    const fit=containFit(box,image.width,image.height);
    page.drawImage(image,{x:fit.x,y:toPdfY(page.getHeight(),fit.y+fit.height),width:fit.width,height:fit.height});
    if(audit) audit.printed.push('signature');
    return true;
  }
  return false; // empty signature object: nothing to draw, no warning
}

const MAPS=LEGACY_MAPS;

// Normalize typographic characters to plain equivalents. The Unicode font can
// render these, but ASCII forms keep the attestation fields clean and portable.
const SUBST = {'\u2019':"'",'\u2018':"'",'\u2013':'-','\u2014':'-','\u00a0':' '};
const EXTRA_LABEL={intervention:'Intervention',building:'Bâtiment',techCategory:'Agrément',
  requester:'Demandeur',fuel:'Combustible',clientCompany:'Entreprise',
  measureDate:'Date mesure',measureTime:'Heure',analyzerMake:'Analyseur',analyzerSerial:'N° série',
  vekaRef:'VEKA-ref',vekaDate:'VEKA-datum',tickets:'Tickets',techCategory:'Agrément',
  commissioningDate:'Mise en service',maintenanceIntervalMonths:'Entretien (mois)',
  techEmail:'Courriel technicien',clientEmail:'Courriel client'};
function safeText(s){
  return scalarText(s).replace(/[\u2018\u2019\u2013\u2014\u00a0]/g,ch=>SUBST[ch]||'?');
}
// Draw wrapped text at a glyph-top anchor. Returns audit information instead
// of silently truncating or swallowing failures.
function draw(page,key,text,x,yTop,size,font,audit,maxLines,widths={},styles={}){
  const style=styles[key]||{};
  size=style.size||size;
  maxLines=style.maxLines||maxLines;
  const width=fieldWidth(key,page.getWidth(),x,widths);
  const {lines,clipped}=wrapText(safeText(text),s=>font.widthOfTextAtSize(s,size),width,maxLines);
  const lineH=size+3;
  audit.warnings.push(...boundsWarnings(page.getWidth(),page.getHeight(),x,yTop,width,lines.length*lineH)
    .map(w=>`${key}: ${w}`));
  for(let i=0;i<lines.length;i++){
    const opts={x,y:page.getHeight()-(yTop+i*lineH)-size*0.9,size,font,color:ink()};
    try{ page.drawText(lines[i],opts); }
    catch(e){
      try{ page.drawText(lines[i].replace(/[^\x20-\x7E]/g,'?'),opts); }
      catch(e2){ audit.omitted.push(key); return; }
    }
  }
  audit.printed.push(key);
  if(clipped) audit.clipped.push(key);
}

let BOXES=null;
async function checkboxMap(model,audit){
  if(!BOXES){
    try{
      const r=await fetchWithTimeout('assets/checkbox-rects.json',10000,'checkbox-map',{},r=>r.arrayBuffer());
      const bytes=r;
      await verifyTemplate('checkbox-rects.json',bytes,audit);
      BOXES=JSON.parse(new TextDecoder().decode(bytes));
    }catch(e){
      if(e instanceof PdfStageError) throw e; // integrity failures must not degrade silently
      if(audit) audit.warnings.push('checkbox-rects.json unavailable — printed boxes may be unticked');
      return {}; // leave the cache null so the next export retries
    }
  }
  return BOXES[model]||{};
}
let BR_OPTIONS=null;
async function brOptionMap(audit){
  if(!BR_OPTIONS){
    try{
      const r=await fetchWithTimeout('assets/br-option-marks.json',10000,'option-map',{},r=>r.arrayBuffer());
      const bytes=r;
      await verifyTemplate('br-option-marks.json',bytes,audit);
      BR_OPTIONS=JSON.parse(new TextDecoder().decode(bytes));
    }catch(e){
      if(e instanceof PdfStageError) throw e;
      if(audit) audit.warnings.push('br-option-marks.json unavailable — printed options may be unmarked');
      return {};
    }
  }
  return BR_OPTIONS;
}
const RED=() => window.PDFLib.rgb(0.698,0.227,0.169);
// A solid mark strictly inside the printed box. Checkmark strokes used to
// overrun small glyph boxes and cross neighbouring labels, so the mark is a
// clipped, inset fill instead. Word-style options get a short underline.
function tick(page,box){
  const [x0,y0,x1,y1]=box, type=box[4];
  const pageH=page.getHeight(); // real page geometry (portrait or landscape annex)
  if(type==='word'){
    page.drawRectangle({x:x0,y:toPdfY(pageH,y1)-1.5,width:Math.max(4,x1-x0),height:2,color:RED()});
    return;
  }
  const inset=Math.min(1.2,Math.max(0.4,(x1-x0)*0.15));
  const w=Math.max(1,(x1-x0)-2*inset);
  const h=Math.max(1,(y1-y0)-2*inset);
  page.drawRectangle({x:x0+inset,y:toPdfY(pageH,y1)+inset,width:w,height:h,color:RED()});
}
// Tick printed boxes. Explicit per-model selections (Flanders 3/4-way fields)
// take precedence; otherwise find the nearest same-row OUI/NON pair.
async function markBoxes(doc,map,data,model,audit){
  const boxes=await checkboxMap(model,audit); const pages=doc.getPages();
  const ticked=new Set();
  const explicitFor=(key,value,list)=>explicitBoxes(model,key,value,list);
  for(const [key,anchor] of Object.entries(map)){
    const value=data[key];
    if(value===''||value==null||value===false) continue;
    const [pi,x,y]=anchorOf(anchor,data); const list=boxes[String(pi)]||[];
    const explicit=explicitFor(key,value,list);
    if(explicit){
      if(pages[pi]) explicit.forEach(b=>tick(pages[pi],b));
      ticked.add(key); continue;
    }
    // Every Flanders checkbox we fill has an explicit selection above. Without
    // one, the nearest-pair heuristic can tick an unrelated printed box, so
    // leave the value to be written as text instead. Brussels solid-fuel is the
    // same: its declaration/requirement marks come from br-option-marks.json,
    // and the legacy anchors are too coarse (the conformity anchor sits next to
    // the stopProtocol OUI/NON pair and would tick the wrong legal answer).
    if(model.startsWith('fl-')||model==='br-solid') continue;
    const idx=binaryIndex(value); if(idx===null) continue;
    // Prefer a same-row pair; fall back to two nearest boxes.
    const groups=[];
    for(const b of list){
      const cy=(b[1]+b[3])/2;
      let g=groups.find(g=>Math.abs(g.cy-cy)<4);
      if(!g){ g={cy,boxes:[]}; groups.push(g); }
      g.boxes.push(b);
    }
    const rows=groups.filter(g=>g.boxes.length>=2)
      .sort((a,b)=>Math.abs(a.cy-y)-Math.abs(b.cy-y));
    let pair=null, horizontal=true;
    if(rows.length){
      pair=rows[0].boxes.slice().sort((a,b)=>a[0]-b[0]);
      if(Math.abs(((pair[0][0]+pair[0][2])/2)-x)>46) pair=null;
    }
    if(!pair){
      pair=list.map(b=>({b,d:Math.hypot(((b[0]+b[2])/2)-x,((b[1]+b[3])/2)-y)}))
        .filter(o=>o.d<46).sort((a,b)=>a.d-b.d).slice(0,2).map(o=>o.b);
      horizontal=false;
    }
    if(!pair||pair.length<2) continue;
    pair.sort((a,b)=>horizontal?a[0]-b[0]:a[1]-b[1]);
    if(pages[pi]){ tick(pages[pi],pair[idx]); ticked.add(key); }
  }
  return ticked;
}
async function overlay(bytes, map, data, model, audit){
  let doc;
  try{ doc=await PDFDocument.load(bytes); }
  catch(e){ throw new PdfStageError('template','Official model PDF could not be read'); }
  // Register fontkit (UMD global) and embed the Unicode TTF with subsetting.
  if(!doc['__fk'] && (typeof window!=='undefined') && window.fontkit){
    doc.registerFontkit(window.fontkit);
  }
  const fontBytes=await loadFontBytes();
  const font=await doc.embedFont(fontBytes,{subset:true});
  const pages=doc.getPages();
  const ticked=await markBoxes(doc,map,data,model,audit);
  // Brussels enums have no drawn boxes; mark the selected printed word instead.
  if(model==='br-solid'){
    const opts=await brOptionMap(audit);
    for(const [key,value] of Object.entries(data)){
      const box=opts[key]?.[scalarText(value)];
      if(!box||!pages[Number(box[0])]) continue;
      tick(pages[Number(box[0])],box.slice(1));
      ticked.add(key);
    }
  }
  audit.ticked.push(...ticked);
  const isFl=model.startsWith('fl-');
  const region=isFl?'flanders':'brussels';
  const widths={}, styles={};
  for(const [key,anchor] of Object.entries(map)){
    if(key==='signature') continue; // drawn/typed separately (embedSignature)
    const v=data[key];
    if(v===''||v==null||v===false){ audit.omitted.push(key); continue; }
    const resolved=anchorOf(anchor,data); const pi=resolved[0];
    const page=pages[pi];
    if(!page){ audit.warnings.push(`${key}: page ${pi} missing from template`); audit.omitted.push(key); continue; }
    if(isPaired(anchor,v)){
      if(v.i!==''&&v.i!=null) draw(page,`${key}.I`,v.i,resolved[1],resolved[2],9,font,audit,1,widths);
      if(v.f!==''&&v.f!=null) draw(page,`${key}.II`,v.f,resolved[3],resolved[2],9,font,audit,1,widths);
      continue;
    }
    if(ticked.has(key)) continue;
    const [,x,y]=resolved;
    let value=isFl?flTextValue(key,formatValue(v,region)):formatValue(v,region);
    const text=!isFl&&EXTRA_LABEL[key]?`${EXTRA_LABEL[key]} : ${value}`:value;
    draw(page,key,text,x,y,9,font,audit,/^(defects|remarks|causes|recommendations)/i.test(key)?4:3,widths,styles);
  }
  // Return the live document so the caller can add signatures/attachments and
  // serialize exactly once instead of save → reload → save per export.
  return doc;
}

async function appendFiles(doc, attachments, audit, pageSize){
  const appended=[], skipped=[];
  // A phone can be killed by a single export holding dozens of decoded photos
  // and copied PDF pages. Bound the work with a clear, local error instead.
  const MAX_ATTACHMENTS=20, MAX_ATTACHMENT_BYTES=25*1024*1024;
  const MAX_ATTACHMENT_PAGES=60, MAX_IMAGE_PIXELS=20*1024*1024;
  let count=0, totalBytes=0, totalPages=0;
  // Explicit geometry from the main document, so a landscape annex or a
  // 9-page model never imposes its first/last page size on ticket images.
  const geometry=pageSize||(()=>{ const p=doc.getPages()[0]; return p&&{w:p.getWidth(),h:p.getHeight()}; })()
    ||{w:595.32,h:841.92};
  for(const [key,files] of attachments?.entries?.()||[]){
    if(!files) continue;
    for(const file of files){
      const name=file.name||'attachment';
      const isPdf=/\.pdf$/i.test(name)||file.type==='application/pdf';
      const isImage=/\.(png|jpe?g)$/i.test(name)||['image/png','image/jpeg','image/jpg'].includes(file.type);
      if(!isPdf&&!isImage){ skipped.push({field:key,name,reason:'unsupported type'}); continue; }
      if(++count>MAX_ATTACHMENTS) throw new PdfStageError('attachment',`Trop de pièces jointes (maximum ${MAX_ATTACHMENTS}).`);
      try{
        // Check the declared size BEFORE materialising the bytes: a single
        // huge photo must not be decoded just to be rejected.
        if(totalBytes+(Number(file.size)||0)>MAX_ATTACHMENT_BYTES)
          throw new PdfStageError('attachment','Pièces jointes trop volumineuses pour cet appareil.');
        const bytes=await file.arrayBuffer();
        totalBytes+=bytes.byteLength;
        if(totalBytes>MAX_ATTACHMENT_BYTES)
          throw new PdfStageError('attachment','Pièces jointes trop volumineuses pour cet appareil.');
        // Reject huge declared dimensions before pdf-lib inflates the bitmap.
        const dims=isImage?imageDimensions(bytes):null;
        if(dims && dims.width*dims.height>MAX_IMAGE_PIXELS)
          throw new PdfStageError('attachment','Image de pièce jointe trop volumineuse.');
        if(isPdf){
          const attached=await PDFDocument.load(bytes);
          totalPages+=attached.getPageCount();
          if(totalPages>MAX_ATTACHMENT_PAGES)
            throw new PdfStageError('attachment',`Trop de pages dans les pièces jointes (maximum ${MAX_ATTACHMENT_PAGES}).`);
          const pages=await doc.copyPages(attached,attached.getPageIndices());
          const PDFName=window.PDFLib?.PDFName;
          for(const page of pages){
            // Copied PDF pages keep /AA and /Annots, which can carry JavaScript,
            // URI or launch actions. Evidence tickets must be inert.
            if(PDFName){ page.node.delete(PDFName.of('AA')); page.node.delete(PDFName.of('Annots')); }
            doc.addPage(page);
          }
          appended.push({field:key,name,pages:pages.length,
            geometry:pages.map(p=>`${Math.round(p.getWidth())}x${Math.round(p.getHeight())}`)});
        }else{
          const image=/\.png$/i.test(name)||file.type==='image/png'
            ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
          if(image.width*image.height>MAX_IMAGE_PIXELS)
            throw new PdfStageError('attachment','Image de pièce jointe trop volumineuse.');
          totalPages++;
          const {w,h}=geometry;
          const page=doc.addPage([w,h]);
          const scale=Math.min((w-60)/image.width,(h-102)/image.height);
          page.drawImage(image,{x:30,y:51,width:image.width*scale,height:image.height*scale});
          appended.push({field:key,name,pages:1,geometry:[`${Math.round(w)}x${Math.round(h)}`]});
        }
      }catch(e){
        if(e instanceof PdfStageError) throw e;
        skipped.push({field:key,name,reason:'unreadable or encrypted file'});
      }
    }
  }
  if(audit){
    audit.attachments={appended,skipped};
    audit.warnings.push(...skipped.map(x=>`attachment ${x.name}: ${x.reason}`));
  }
  return doc;
}

export async function buildAttestation(state,attachments){
  const d=state.data;
  const audit=emptyAudit();

  if(state.region==='brussels' && !/solide/i.test(scalarText(d.fuel))){
    const attachmentList=[];
    for(const [key,files] of attachments?.entries?.()||[]){
      for(const file of files){
        attachmentList.push({field:key,name:file.name,type:file.type||'application/octet-stream',size:file.size});
      }
    }
    // The handoff payload must carry the same auto-computed deadline the PDF
    // paths print, otherwise the technician has to recompute it by hand.
    const payloadData=withoutSignature(d);
    const deadline=isValidDate(d.controlDate)?nextControlDate(d):null;
    if(deadline) payloadData.nextDueDate=fmtDate(deadline);
    else delete payloadData.nextDueDate;
    const payload={ product:'Attesta', region:'brussels', mode:'manual-rekey',
      schemaVersion:2, template:'brussels-data-prep-v2',
      encoder:brusselsRegion.encoder,
      generatedAt:new Date().toISOString(), data:payloadData,
      attachments:attachmentList, attachmentStatus:'metadata-only',
      checklist:[
        'Open the BE encoder and create a new attestation',
        'Re-key the professional, owner and PEB-unit data',
        'Enter motif, system type and appliance data',
        'Enter the 8 bon fonctionnement requirements',
        'Upload the initial and final measurement tickets',
        'Send to Bruxelles Environnement and download the official PDF'
      ]};
    return new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
  }

  let model=state.region, map=MAPS[state.region];
  if(state.region==='flanders'){
    model=modelForDocument(d.document);
    map=FL_MAPS[model];
  }
  if(state.region==='brussels') model='br-solid';
  // Unknown models must fail closed, never silently use another region's form.
  const asset=modelAsset(model);
  if(!asset) throw new PdfStageError('template',`Unknown output model: ${model}`);
  const src=asset.src;

  let data=d;
  if(state.region==='wallonia') data=walloniaComputed(d);
  if(state.region==='flanders'){
    data={...d}; delete data.nextDueDate;
    if(isValidDate(d.controlDate)){
      try{
        const due=nextDueForModel(model,d.controlDate,d);
        data.nextDueDate=fmtDate(due.date);
      }catch(e){ /* leave the printed line blank on invalid input */ }
    }
  }
  if(state.region==='brussels'){
    data={...d};
    const deadline=nextControlDate(d);
    if(deadline) data.nextDueDate=fmtDate(deadline);
    else delete data.nextDueDate;
  }

  let doc;
  if(state.region==='wallonia'){
    // The blank official model supplies pages 5–9; verify its coordinates are
    // still the ones this generator was calibrated against.
    // Load and verify the official reference ONCE, then hand the verified bytes
    // to the generator — a second unverified fetch would defeat the pin.
    let referenceBytes=null;
    try{
      const r=await fetchWithTimeout(MODEL_ASSETS.wallonia.reference,12000,'template',{},r=>r.arrayBuffer());
      if(r){
        referenceBytes=r;
        await verifyTemplate(MODEL_ASSETS.wallonia.referenceHash,referenceBytes,audit);
      }
    }catch(e){
      if(e instanceof PdfStageError) throw e;
      audit.warnings.push('Modèle officiel (pages 5–9) indisponible — attestation incomplète');
    }
    // Generate the full A4 Wallonia attestation from the declarative template:
    // real logo images, checkbox grid, tables and every section — no overlay.
    const logoBytes=[];
    for(const name of ['wallonie.jpg','dgo4.png','air-climat.jpg']){
      try{
        const r=await fetchWithTimeout(`assets/logos/${name}`,8000,'logo',{},r=>r.arrayBuffer());
        if(r) logoBytes.push({name,bytes:new Uint8Array(r)});
      }catch(e){ /* logo optional */ }
    }
    doc=await generateWallonia(data,await loadFontBytes(),logoBytes,audit,referenceBytes);
  }else{
    let res;
    try{ res=await fetchWithTimeout(src,15000,'template',{},r=>r.arrayBuffer()); }catch(e){ throw new PdfStageError('template',`Official model could not be fetched: ${e?.message||e}`); }
    const bytes=res;
    audit.template={model,src};
    await verifyTemplate(asset.hash,bytes,audit);
    // The five measurement anchors on page 3 belong to the "< 1 MW" form. A
    // ≥1000 kW job must not fill that inapplicable page — only the separate
    // ≥1 MW annex (added below) receives those readings.
    let baseMap=map;
    if(model==='br-solid' && d.annex1mw===true){
      const inApplicable=new Set(['o2','co2','co','flueTemp','draughtPa']);
      baseMap=Object.fromEntries(Object.entries(map).filter(([key])=>!inApplicable.has(key)));
    }
    doc=await overlay(bytes,baseMap,data,model,audit);
  }

  // Page 4 of the official solid-fuel model is headed "< 1 MW". Installations
  // at or above 1000 kW need the separate ≥1 MW annex, which has multi-load
  // columns; appending the standalone PDF here is required by the declaration
  // (the two forms are not interchangeable).
  if(model==='br-solid' && d.annex1mw===true){
    let annexRes;
    try{ annexRes=await fetchWithTimeout(MODEL_ASSETS['br-1mw'].src,15000,'template',{},r=>r.arrayBuffer()); }
    catch(e){ throw new PdfStageError('template','The ≥1 MW annex could not be fetched'); }
    const annexBytes=annexRes;
    audit.template={...audit.template, annex:MODEL_ASSETS['br-1mw'].src};
    await verifyTemplate(MODEL_ASSETS['br-1mw'].hash,annexBytes,audit);
    // Overlay into a private audit so the printed keys identify the annex page.
    const annexAudit=emptyAudit();
    const annexDoc=await overlay(annexBytes,BR_1MW_ANNEX,data,'br-1mw',annexAudit);
    for(const key of annexAudit.printed) audit.printed.push(`annex.${key}`);
    audit.warnings.push(...annexAudit.warnings);
    audit.omitted.push(...annexAudit.omitted);
    const annexPages=await doc.copyPages(annexDoc,annexDoc.getPageIndices());
    annexPages.forEach(page=>doc.addPage(page));
    audit.annex={src:MODEL_ASSETS['br-1mw'].src,pages:annexPages.length};
  }

  await embedSignature(doc,d.signature,model,audit);
  const primary=doc.getPages()[0];
  doc=await appendFiles(doc,attachments,audit,primary&&{w:primary.getWidth(),h:primary.getHeight()});

  doc.setTitle(`Attesta — ${model}`);
  doc.setSubject('Attestation prepared with Attesta — verify against the official model before use');
  doc.setKeywords([`attesta-template:${model}`,`attesta-audit:${audit.printed.length}`]);
  doc.setCreationDate(new Date());
  const out=await doc.save();
  const blob=new Blob([out],{type:'application/pdf'});
  blob.audit=audit;
  return blob;
}
