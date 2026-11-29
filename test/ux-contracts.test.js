import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const app=read('app.js'), css=read('styles.css'), html=read('index.html'), i18n=read('i18n.js');

test('glossary is an in-flow disclosure, not a fixed overlay',()=>{
  assert.match(html,/<details class="glossary" id="glossaryBox">/);
  assert.doesNotMatch(css,/\.glossary\{position:fixed/);
  assert.match(css,/\.glossary dl\{[^}]*max-height:40vh/);
  assert.match(app,/\$\('glossaryBox'\); if\(box\) box\.open=false/);
  assert.match(app,/e\.key==='Escape'/);
});

test('shared touch tokens are used by every previously small control',()=>{
  assert.match(css,/--tap:44px/);
  for(const selector of ['.f input,.f select,.f textarea','.mrow input','.veka-link','.lang-switch button','.dh-btn'])
    assert.ok(css.includes(selector),`missing styling for ${selector}`);
  assert.match(css,/\.f input,\.f select,\.f textarea\{[^}]*min-height:var\(--tap\)/);
  assert.match(css,/\.mrow input\{[^}]*min-height:var\(--tap\)/);
  assert.match(css,/\.veka-link\{[^}]*min-height:var\(--tap\)/);
  assert.match(css,/\.dh-btn\{[^}]*min-height:var\(--tap\)/);
  assert.doesNotMatch(app,/style="margin-top:10px;width:100%"/);
});

test('the Wallonia caveat is shortened by measured width before drawing',()=>{
  const generator=read('regions/wa-template.js');
  assert.match(generator,/widthOfTextAtSize\(note,7\.5\)>200/);
  assert.match(generator,/Échéance à vérifier \(mise en service inconnue\)/);
  const computed=read('regions/wallonia-pdf.js');
  assert.match(computed,/out\.nextNote=anchored/);
});

test('paired measurements expose full names and live verdicts',()=>{
  assert.match(app,/<fieldset class="mrow paired/);
  assert.match(app,/<legend class="ml">/);
  assert.match(app,/aria-label="\$\{label\} — \$\{esc\(tr\(\)\.trial1\)\}"/);
  assert.match(app,/aria-label="\$\{label\} — \$\{esc\(tr\(\)\.trial2\)\}"/);
  assert.match(app,/data-verdict="i" role="status" aria-live="polite"/);
  assert.match(app,/data-verdict="f" role="status" aria-live="polite"/);
  assert.match(i18n,/trial1:'Essai I'/);
});

test('320px header wraps instead of overflowing',()=>{
  assert.match(css,/@media\(max-width:359px\)/);
  assert.match(css,/\.head-row\{height:auto;min-height:var\(--h\);flex-wrap:wrap/);
});

test('export guards every async branch before side effects',()=>{
  assert.equal((app.match(/token!==generationToken/g)||[]).length,4);
  assert.match(app,/await buildAttestation\(jobState,attachments\);\s*if\(token!==generationToken\) return;\s*download\(blob,'attesta-brussels-data\.json'\)/);
  assert.match(app,/await ensurePdfLibs\(\);\s*if\(token!==generationToken\) return;/);
  assert.match(app,/await (?:openFlandersPrint|openWalloniaPrint)\(jobState\);\s*if\(token!==generationToken\)\{ printWindow\.close\(\); return; \}/);
  assert.match(app,/const attachments=selectedAttachments\(\);\s*const token=generationToken;/);
  assert.match(app,/const blob=await buildAttestation\(jobState,attachments\);\s*if\(token!==generationToken\) return;\s*if\(blob\.audit\)/);
  assert.match(app,/buildAttestation\(jobState,attachments\)/);
  assert.match(app,/let printWindow=null;\s*const button=/);
  assert.match(app,/if\(printWindow\)\{ try\{ printWindow\.close\(\)/);
  assert.match(app,/function save\(\)\{\s*if\(saveTimer\)\{ clearTimeout\(saveTimer\); saveTimer=null; \}/);
  assert.match(app,/if\(serialized!==lastSerialized\)\{ generationToken\+\+; lastSerialized=serialized; \}/);
});

test('validation, visibility and connectivity have single owners',()=>{
  assert.match(app,/mode==='submit'/);
  assert.match(app,/const mode=validationMode; validationMode='live'/);
  assert.match(app,/!fieldVisible\(f\)/);
  assert.match(app,/validationMode='live'; \/\/ success must not leak/);
  assert.match(app,/generationToken\+\+; state=\{region:null/);
  assert.match(app,/function renderOfflineStatus\(\)/);
  assert.doesNotMatch(css,/min-height:44px|min-width:44px/);
  assert.match(css,/\.offline-status\{[^}]*font-family:var\(--mono\)/);
  assert.match(css,/orientation:landscape/);
});

test('one export action, with immutable job snapshot and explicit issue confirmation',()=>{
  assert.doesNotMatch(app,/id="goPrint"/);
  assert.doesNotMatch(app,/id="flDoc"/);
  assert.match(app,/id="confirmIssued"/);
  assert.match(app,/structuredClone\(state\.data\)/);
  assert.match(app,/token!==generationToken/);
  assert.match(app,/printWindow=window\.open\('','_blank'\)/);
  assert.match(app,/setStatus\('Prepared'\)/);
});

test('conditional fields, scroll and history follow one render lifecycle',()=>{
  assert.match(app,/function pruneHiddenFields\(\)/);
  assert.match(app,/if\(k==='fuel'\|\|k==='document'\)/);
  assert.match(app,/stage\.scrollTop=0/);
  assert.match(app,/history\[changed\?'pushState':'replaceState'\]/);
  assert.match(app,/if\(region==='flanders' && \(lang==='fr'\|\|lang==='nl'\)\) state\.lang=lang/);
});

test('offline state and attachment management are explicit',()=>{
  assert.match(html,/id="offlineStatus"/);
  assert.match(app,/window\.addEventListener\('offline',renderChrome\)/);
  assert.match(app,/data-remove-attach/);
  assert.match(app,/capture="environment"/);
  assert.match(app,/<table class="review">/);
  assert.match(i18n,/manualChecklist:/);
});
