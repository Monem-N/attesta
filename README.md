# Attesta

Attesta is a static, offline-capable wizard for preparing heating-control attestations in Wallonia, Flanders, and Brussels.

## Run locally

ES modules and PDF assets require an HTTP origin. No backend or build step is needed:

```powershell
npm start
```

Open `http://localhost:4173`. The static server is only a local development convenience; production can be deployed to GitHub Pages or a static host over HTTPS. Service workers require a secure context (HTTPS, or localhost), and `sw.js` registers with the default scope of its own directory — keep the app's files together at the deployment base path.

## Tests

```powershell
npm test
```

The suite covers regional rules and deadlines, validation and diagnostics, PDF rendering and attachment storage, the print views, signature handling, FR/NL parity, and service-worker caching. It is pure Node — no Python or build step is required.

`tools/check-pdf.py` is an optional manual operator tool for inspecting generated PDFs; its Python dependencies are listed in `tools/requirements.txt`. The `e2e-*.html` files remain manual browser harnesses.

### Browser verification

A second suite checks the **shipped** output paths in a real browser and compares them with the official models:

```powershell
pip install -r tools/requirements-browser.txt
python -m playwright install chromium
npm run test:browser
```

`tools/browser_verify.py` prints each region's A4 output through `print-*.js` (Wallonia, both Flanders document choices, Brussels solid fuel), checks page counts and required labels from `assets/*model*.pdf`, and exercises the wizard at 320px (no overflow, no glossary overlap, 44px targets, conditional fields, focus, scroll reset, history). It runs in CI via `.github/workflows/browser.yml`. Results and remaining gaps are recorded in `docs/verification-report.md`. This does **not** replace legal review of the official models.

## Structure

- `index.html`, `styles.css`, `app.js`: wizard shell, state, navigation, validation, and UI.
- `profile.js`, `status.js`, `attachments.js`: technician profile, job status, and IndexedDB ticket bytes.
- `regions/*.js`: region-specific steps, criteria, deadline rules, and the declarative Wallonia generator.
- `input-validation.js`, `lang.js`, `i18n.js`: validation, bilingual value resolution, and FR/NL copy.
- `output.js`, `regions/pdf-render.js`: official-model PDF loading, overlays, Brussels payload creation, and attachment handling.
- `print-wallonia.js`, `print-flanders.js`, `print-brussels.js`: browser-rendered A4 print views.
- `signature.js`: optional handwritten signature pad (pointer events, pressure/velocity ink) and its PNG/typed rendering.
- `assets/`: official source and converted PDF models, coordinate maps, and install icons.
- `docs/field-matrix.md`, `docs/pdf-pipeline-tasks.md`: field anchors, model inventory, and pipeline status.
- `sw.js`, `manifest.webmanifest`: offline caching and installation metadata.

## Updating offline assets

`sw.js` pins every precached file under `const CACHE='attesta-v35'`. Increment
that version whenever any precached asset changes (a module, template, PDF,
icon, or style sheet); otherwise installed clients keep serving the old cached
copy and no update prompt appears. The worker deliberately does not call
`skipWaiting` on install so a technician is never swapped mid-job — the app
offers a Reload action once the new worker is waiting.

## Signature field

Optional in all three regions. The technician can draw with mouse, finger or
stylus, or type a name; the mark is rendered on the printed attestation and, for
the Brussels solid-fuel PDF, embedded in the document. Stored value is
`{v:1,strokes:[…]}` or `{v:1,typed:"Name"}` — never a PNG (regenerated on demand).

It is **not** a qualified electronic signature (eIDAS). Strokes are personal
data: everything stays in the browser (localStorage), nothing is logged or sent
over the network, and the Brussels gas/liquid JSON omits the signature.

## Important output limitations

Official-model PDF overlays are not yet coordinate-tuned or legally reviewed. Review every preview against the official model before professional use. Flanders VEKA reference and date are required before export. Brussels gas/liquid output is a JSON preparation aid for manual re-keying, not a proprietary `.attest` import file. Upload contents are appended to PDF outputs when supported and are listed as attachment metadata in Brussels JSON payloads.

Model coordinates and official backgrounds must be rechecked whenever an authority changes or replaces a form.
