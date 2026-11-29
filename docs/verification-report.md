# Verification report — shipped outputs vs official models

Date: 2026-11-29. Method: `tools/browser_verify.py` (Playwright Chromium + PyMuPDF), plus manual review of rendered page images. This is a structural/visual check, **not a legal review**.

## What was verified

For each region the **shipped** print path was rendered in a real browser, saved as A4 PDF, and compared to the corresponding official model in `assets/`:

| Case | Renderer | Official model | Result |
|---|---|---|---|
| Wallonia | `renderWalloniaPrintHtml` | `wa-attestation-bg.pdf` | 9 pages; header, technician/demandeur, combustibles, générateur, next-intervention labels present; no off-page text |
| Flanders — combustion + cleaning | `renderFlandersPrintHtml` | `fl-model-verbrandingsattest.pdf` | 2 pages; `VERBRANDINGSATTEST`, firm, recognition and fuel labels present; LPG tick visible |
| Flanders — keuring + combustion | `renderFlandersPrintHtml` | `fl-model-keuringsrapport.pdf` | 2 pages; `KEURINGSRAPPORT`, firm and recognition labels present |
| Brussels solid fuel | `renderBrusselsPrintHtml` | `br-solid-fuel-model.pdf` | 4 pages; `Date de l'acte`, `Motif de l'acte`, requirements table present |

The 320px wizard was also exercised in both languages: no horizontal overflow, the open glossary does not cover controls, primary targets are ≥44px, conditional fields appear immediately with focus preserved, scroll resets on step change, and Back/Forward history is pushed correctly.

## Defect found and fixed

The Brussels generated page 1 clipped `Date de l'acte` / `N° attestation` at the right page edge because the masthead logo had no width cap. `brussels.html` now constrains the logo width and the metadata block; `tools/browser_verify.py` now asserts that **no text span extends beyond the page boundary** on any page of any region, so this regression cannot recur silently.

## Visual comparison notes

Rendered page images of each generated output and its official model were reviewed side by side.

- All sections, labels and data blocks present on the official models are present in the generated output.
- The generated sheets use the product's registry-style typography and block grid; they are **not pixel-identical** to the official forms. This is a design decision, not a verified equivalence.
- Signature boxes and PDF overlay anchors remain marked **À VALIDER** in `docs/field-matrix.md`.

## Remaining gaps before professional use

1. Legal review / visual sign-off of each official model by the relevant authority or a qualified technician.
2. Real-device testing (iOS Safari, Android Chrome, outdoors/gloves) — CI uses headless Chromium only.
3. Visual regression baselines (screenshot diffs) are not yet stored.
4. Coordinate schema unification across the five asset formats and retirement of the dead Wallonia map layer.

## Running it

```powershell
pip install -r tools/requirements-browser.txt
python -m playwright install chromium
npm run test:browser
```

CI: `.github/workflows/browser.yml` runs `node --test` followed by `tools/browser_verify.py`.
