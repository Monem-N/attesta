# PDF pipeline remediation — task list

Source: systemic review of layout, data-completeness and template routing.
Status legend: **DONE** (verified), **WIP** (being worked on), **TODO** (not started).

## P0 — Correctness of generated documents

| ID | Task | Status | Note |
|---|---|---|---|
| P0-1 | Separate coordinate maps for the three Flanders templates | DONE | `regions/flanders-pdf.js` (`FL_MAPS`) |
| P0-2 | Correct 4-box *Eindbeoordeling* and keuring OK/Niet OK rows | DONE | explicit box centres, generic heuristic disabled for Flanders |
| P0-3 | Align text baselines with printed labels (Flanders) | DONE | +8 pt baseline shift |
| P0-4 | Proef I / Proef II measurements and next-due date on Flanders PDFs | DONE | paired `{i,f}` values |
| P0-5 | Calibrated Wallonia maps for all 9 pages; add missing appliance/regulation fields | DONE | `regions/wallonia-pdf.js`, measured from the official PDF |
| P0-6 | Print Wallonia next-control date/range, remedy, maintenance and diagnostic dates | DONE | page 4 follow-up block |
| P0-7 | Signature support (blank signature lines / capture policy) for all regions | DONE | Superseded 2026-11-26: optional on-screen signature (drawn strokes or typed name) is rendered on the printed HTML (Wallonia/Flanders/Brussels) and embedded in the Brussels solid-fuel PDF; printed lines stay blank when no signature is given. Not an eIDAS signature. `test/signature-policy.test.js` now requires exactly one `signature` anchor per map. |
| P0-8 | Complete Brussels solid-fuel maps (3-party, system, safety, dimensioning, protocol) | DONE | 55/55 wizard fields mapped; `assets/br-option-marks.json` holds printed-word positions for 23 enum options (ownerType, techCategory, motif, systemType, collective, condensation, usage, connection); selected options are marked with a red underline. `tickets` and `techCategory` gaps closed. |
| P0-9 | Fill the ≥1000 kW annex measurement table | DONE | the base model's page 4 is `< 1 MW`; `assets/br-1mw-annex.pdf` is appended for ≥1000 kW and its table is filled |
| P0-10 | Print VEKA reference/date on Flanders documents (gate evidence) | DONE | `vekaRef`/`vekaDate` anchors on all three `FL_MAPS` models, labelled `VEKA-ref` / `VEKA-datum`; verified printed on verbranding, reiniging and keuring with no bounds warnings |
| P0-11 | Field-key coverage test: wizard fields vs template maps | DONE | `test/coverage.test.js`; WA/FL print tokens are covered by `test/print-*.test.js` |
| P0-12 | Category-aware Wallonia verdict thresholds from the official table | DONE | `regions/wallonia-criteria.js`, pinned to template 2015-10-29, page 8; LP/GP/GUP/GUnP rows, 2017 reclassification, butane/propane CO +15. Replaces the single LP A set in both UI and PDF. A category with no printed rule yields no OK. |

## P1 — Rendering engine

| ID | Task | Status | Note |
|---|---|---|---|
| P1-1 | Remove 90-character truncation; wrap text to a measured field width | DONE | `regions/pdf-render.js` |
| P1-2 | Format ISO dates to regional document format; format numbers | DONE | `formatValue()` |
| P1-3 | Bounds checking and collision warnings; never silently place off-page | DONE | audit warnings |
| P1-4 | Per-field audit of printed / ticked / omitted / clipped values | DONE | `blob.audit` + result line |
| P1-5 | Template revision + hash check; embed revision in PDF metadata | DONE | `assets/template-hashes.json` |
| P1-6 | Handle per-page geometry (landscape annex, 9-page Wallonia) | DONE | `toPdfY()` uses each page's real height for checkbox marks; attachment pages use explicit main-document geometry; PDF attachments keep their own page sizes |
| P1-7 | Consistent checkbox vocabulary beyond `oui/ja/non/nee` prefixes; add printed-option ticks for Brussels enums | DONE | `regions/checkbox-vocab.js` centralises FR/NL/EN affirmative/negative labels and verdict phrases; Brussels printed-word option ticks in `assets/br-option-marks.json` (P0-8) |
| P1-8 | Reconsolidate Flanders text-encoding comment with actual DejaVu embed | DONE | `docs/field-matrix.md` now describes the vendored fontkit + DejaVuSans subset embed; `SUBST` only normalises punctuation; the old WinAnsi note is marked obsolete |

## P2 — Downloads, attachments, errors

| ID | Task | Status | Note |
|---|---|---|---|
| P2-1 | Let the user download exactly one Flanders document | DONE | document selector on final screen |
| P2-2 | Avoid double automatic downloads / partial document sets | DONE | one localized primary export action per region; retired `#goPrint`/`#flDoc` |
| P2-3 | Stage-specific error messages (font / template / annex / attachment) | DONE | `PdfStageError` + translations |
| P2-4 | Restore attachment bytes for reloaded drafts (IndexedDB) or warn | DONE | `attachments.js` stores original `File` bytes in IndexedDB; restored before first render; warning remains when bytes are genuinely absent |
| P2-5 | Align file input `accept` with supported attachment types; report skipped files | DONE | audit lists skipped files |
| P2-6 | Skip unreadable/unsupported attachments without aborting the document | DONE | skipped files are reported in `blob.audit.attachments.skipped` and the UI summary |
| P2-7 | Longer blob URL lifetime + `createObjectURL` capability check | DONE |
| P2-8 | Attachment count and success indicator in the result screen | WIP | audit summary shows written fields, warnings, clipped fields and skipped attachments; per-attachment page count is not shown separately |

## P3 — Validation, state, semantics

| ID | Task | Status | Note |
|---|---|---|---|
| P3-1 | Invalidate `Done` status when a completed draft is edited | DONE |
| P3-2 | Validate implausible/future dates and numeric ranges | TODO | Measurement ranges are now category-derived (P0-12); date plausibility still open |
| P3-3 | BCE / postal / phone pattern validation | WIP | BCE and e-mail validated; postal-code and phone patterns still open |
| P3-4 | Require attachments in workflows that mandate tickets | DONE | `tickets` is required for Brussels; missing bytes are detected on validation |
| P3-5 | Single source of truth for drafts; guard storage failures visibly | WIP | one draft object per job, debounced save with result toasts; per-draft attachment IDs still region-scoped |
| P3-6 | Fix browser back/forward history semantics and attachment clearing | DONE | `pushState` for step/region changes, `popstate` restores drafts and language; replaced drafts clear scoped bytes |
| P3-7 | Scope acknowledgements per region | TODO |
| P3-8 | Honest final-screen wording (no "preview" without a preview) | DONE | region-specific body copy, explicit issue confirmation, audit line and caveats |
| P3-9 | Versioned JSON schema for Brussels data prep | WIP | `schemaVersion:2` is emitted; no checked-in schema document yet |

## P4 — Test infrastructure

| ID | Task | Status | Note |
|---|---|---|---|
| P4-1 | Unit tests for maps, boxes, steps, formatting, coverage | DONE | Covered in `test/`; run with `npm test` |
| P4-2 | Structural gate on the shipped PDF + print-logic tests | DONE | `node --test` gates the PDF produced by the export UI (Brussels solid-fuel: 4-page structure + declaration tick) in `test/output.test.js`; `tools/check-pdf.py` kept as a manual operator tool; Wallonia/Flanders print HTML covered by `test/print-*.test.js`, with `e2e-*.html` as manual browser harnesses |
| P4-3 | Template hash assertions | DONE | runtime check + `assets/template-hashes.json` |
| P4-4 | CI command that runs all PDF-related tests | DONE | `node --test` + `npm run test:browser` via `.github/workflows/browser.yml` |

## Explicitly out of scope for this pass

- Legal review of any official model. `tools/browser_verify.py` compares shipped output structure and labels with the models; it is not a legal sign-off.
- Automatic authority submission (VEKA / Bruxelles Environnement).
- Auto-submission to VEKA / Bruxelles Environnement.
- Re-keying or submitting the Brussels JSON in the BE encoder.
