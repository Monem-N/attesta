# Changelog

## 2026-11-29 — one-time legacy crossover (offline cache v35)

- Clients still running code older than the auto-adopt logic cannot apply an update by themselves. When an older cache is detected and the crossover marker is absent, install activates immediately and activate reloads only the focused tab once.
- A `./.legacy-crossed` marker makes the crossover one-shot; later updates return to the app-driven activation path, so background tabs are never swapped mid-job.

## 2026-11-29 — automatic update on open (offline cache v34)

- Register the worker with `updateViaCache:'none'` and force `update()` on load, `pageshow`, `focus` and `visibilitychange`, so a new deployment is detected despite Pages' 10-minute asset cache.
- An already-installed worker is activated automatically on a fresh page open after pending saves flush; only the requesting tab reloads on `controllerchange`. Updates that finish mid-session still show the existing prompt.
- Navigations bypass the HTTP cache (`fetch` with `cache:'reload'`), with the cached shell kept as the offline fallback.

## 2026-11-29 — line-ending pin fix

- Repinned `checkbox-rects.json` and `br-option-marks.json` to the LF blob hashes git/CI/Pages actually serve (the old pins came from CRLF working copies and broke every live export needing those maps).
- Added `.gitattributes` (`eol=lf` for text, `binary` for assets) and normalized the working copies.
- `tools/browser_verify.py` now asserts every template pin against the staged/committed git blob, so pin drift cannot pass locally and fail in CI again.

## 2026-11-29 — verification pass

- Added `tools/browser_verify.py` + `npm run test:browser`: prints each region's shipped A4 output in Chromium, compares page counts, official-model labels and page bounds, and checks the 320px wizard UX. Wired into `.github/workflows/browser.yml`.
- Fixed a Brussels print-header overflow found by visual comparison; results and remaining gaps are in `docs/verification-report.md`.
- Reconciled `docs/pdf-pipeline-tasks.md`, `PRODUCT.md`, `docs/surface-brief-attesta-wizard.md`, `boiler-attestation-tool-plan.md` and `docs/field-matrix.md` with the shipped output paths and status machine.

## 2026-11-29 — cross-session review follow-ups (offline cache v33)

- Attachment flush tracks raw write promises so failed writes are no longer reported as success; reload and purge block on failed flushes.
- Install baseline detection excludes the not-yet-created staging cache; script loading is bounded; fetch timeouts cover response bodies as well as headers.

## 2026-11-29 — cross-session review follow-ups (offline cache v32)

- All required-asset install failures now reject so a retry can happen; bodies are consumed under the fetch timeout; script loading is bounded; bounded flush failures block reload/purge.
- The Wallonia caveat contains only the caveat text and is printed by both the HTML sheet and the PDF generator; cached print templates carry caller options.
- Attachment restore and missing-file warnings are no longer duplicated on the final screen.

## 2026-11-28 — cross-session review findings (offline cache v31)

- Wallonia carries the provisional-date caveat onto the printed sheet; combined Flanders document resolves to the combustion model and 2-year deadline.
- SW upgrades detect any prior app cache as a baseline, name failed required URLs, and never claim clients for an incomplete cache; all export/print fetches are timeout-bounded.
- Attachment saves write only the changed field; legacy keys are adopted only when the loaded draft references them; template verification fails closed without SHA-256.
- Safety-risk must be explicitly negative for the residential remedy exception; logs no longer embed parse exceptions; status changes are announced; restore and bounded-wait failures use the right messages.

## 2026-11-28 — field UX follow-ups (offline cache v30)

- Submit-mode validation is cleared on both success and failure paths; job-abandon paths explicitly invalidate in-flight exports; export contract tests pin guard capture and each branch to its side effect.

## 2026-11-28 — field UX follow-ups (offline cache v29)

- Validation mode is consumed once at the top of `render()` and cannot leak across screens; visibility policy has one exported predicate; generation token advances only when persisted state actually changes, so background flushes no longer cancel exports.
- Handoff table caption is a real first child; status confirmations restore focus; attachment mutations invalidate in-flight restores; export contract tests pin each guard to its branch.

## 2026-11-28 — field UX follow-ups (offline cache v28)

- Explicit saves cancel the debounced timer; exports snapshot attachments, open popups before awaits, close them on failure, and check the generation token before every side effect.
- Same-step re-renders restore focus; attachment removal is index-aligned and invalidates completed status; validation has one explicit live/submit mode; history compares the URL itself; the glossary is rendered by the stage owner; the Brussels handoff summary uses localized labels.
- Remaining hardcoded 44px targets now use `--tap`; offline banner styled; landscape glossary cap uses orientation.

## 2026-11-28 — field UX and accessibility (offline cache v27)

- Glossary is now an in-flow disclosure that closes on navigation/Escape; 320px header wraps instead of overflowing; shared 44px target tokens applied across inputs, links and diagnostic buttons.
- Paired measurements use fieldset/legend semantics with full accessible names and live verdict announcements; dark-mode diagnostic helper uses the app's theme tokens.
- One localized export action per region; async exports use an immutable job snapshot and generation token, open print windows synchronously, and require explicit confirmation before marking a printed job issued.
- Conditional fields re-render immediately with focus preserved; scroll resets on step change; Back/Forward is now real history and honours `lang`; typing validates only entered fields.
- Persistent offline status, attachment remove/camera actions, Brussels handoff summary/checklist and mobile input attributes added.

## 2026-11-28 — offline and persistence safety follow-ups (offline cache v26)

- Failed updates notify uncontrolled clients; partial first installs are never marked complete; purge results are reported back to the page.
- Attachment rewrites always persist fresh bytes (metadata cannot prove identity), and timed-out IndexedDB transactions are aborted instead of holding a store lock.

## 2026-11-28 — offline and persistence safety follow-ups (offline cache v25)

- Legacy attachment adoption is limited to a named region; null/default loads no longer strand bare keys, and the owning region adopts them on resume. Replacing a saved draft now clears its scoped ticket bytes.
- All debounced writes (including signature edits) share one queue, which is flushed on purge, update-reload, `pagehide` and `visibilitychange`, with a bounded wait for in-flight ticket writes.
- First-ever offline installs stay bootable when optional/non-critical assets fail; failed updates notify the page. Purge is routed through the service worker so cache naming has one owner.
- Profile save/import/clear report real persistence results; empty profile exports round-trip; status labels tolerate corrupt values.

## 2026-11-28 — offline and persistence safety (offline cache v24)

- Service-worker installs now populate a separate staging cache, retry non-OK HTTP responses, fail closed when required shell assets are missing, and never mutate the previous working cache; failures emit one bounded warning.
- Pre-1 attachment keys are adopted into the resumed region's scope once; scoped keys win. "Start another" no longer erases the retained draft's ticket bytes.
- Profile save/clear/import/purge now report actual persistence results; imports with no profile data are rejected, overwrites are confirmed, and purge preserves the static offline shell cache.
- Legacy `Ready`/`Done` and unknown statuses are canonicalized; `isComplete` only accepts documented states.
- Field edits debounce autosave; update-reload flushes pending saves and attachment writes; attached filenames remain visible after reload.

## 2026-11-28 — output/print integrity (offline cache v23)

- A single model registry (`regions/models.js`) now owns each model's official background, hash baseline and signature geometry; model hash mismatches fail the template stage instead of drawing stale coordinates.
- Failed asset loads are no longer memoized as empty maps; skipped verification, truncated fields and skipped attachments are reported in the export audit summary.
- Attachments are capped by page count and decoded pixels, and copied PDF pages have actions/annotations stripped.
- Official HTML print templates: Wallonia A4 sheets are correctly box-sized, computed remedy dates are injected, and checkbox glyphs stay visible; Flanders no longer loads Google Fonts and prints the technician's answer under the right label; Brussels no longer duplicates the safety answer on the CO row and its summary shows real captured fields.
- Integrity degradation is no longer silent: missing hash baselines fail closed, per-export warnings replace session-wide flags, and the Wallonia reference is verified once and passed to the generator instead of being re-fetched unverified.
- Image dimensions are checked from raw headers before decoding; unknown model ids fail closed; copied attachment actions and stale generated print snapshots are removed.
- The Wallonia PDF generator no longer prints a green OK when no verdict was computed, wraps lines in reading order, underlines below the baseline, and draws the client's phone/email with exclusive options.

## 2026-11-28 — legal-rule fixes (offline cache v22)

- Wallonia: the 30/05/2017 reclassification is family-wide (B/C/D → A) and now applies the A row's performance limits, not only the label.
- Wallonia: the residential remedy exception (3 months, 1 Sept–30 Apr, once, no safety risk, capped at 31 March) is implemented via input-only flags; pre-existing drafts keep the 5-month baseline.
- Shared validation depends on a dependency-free scalar module so the regional criteria engines no longer form an ESM cycle; the Flanders model/deadline decision is owned by the region config and shared by UI and output.
- Brussels data-prep schema is now v2 (adds computed `nextDueDate`); ≥1000 kW exports no longer fill the inapplicable `< 1 MW` page.
- Flanders: unversioned pre-change gas drafts are flagged for generator review using an explicit draft-version marker (new in-progress drafts are never misflagged); gas/burner fields and cleaning options are wired to the printed form.
- Brussels: ≥1000 kW controls now append the separate ≥1 MW annex and write measurements into it; the `< 1 MW` page 4 is no longer reused.
- Brussels data-prep JSON now carries the auto-computed next-control date and reads the encoder URL from region config.
- Flanders: gas subtype and burner technology are required for gas jobs; missing burner no longer invents a GUnP verdict; printed gas/burner/cleaning options are wired to wizard values; the cleaning model uses the annual cleaning date.
- Shared validation: positive conformity is rejected when an applicable regional check fails; recognition validation is case-insensitive and trims the number; fractional number steps, Wallonia split-address errors and `non OK` ticks are corrected.

## 2026-11-28 — offline cache v21

- Brussels solid-fuel: underline the printed CONFORME / NON CONFORME declaration instead of ticking the neighbouring stopProtocol OUI/NON pair.
- Removed the unused Wallonia pdf-lib renderers and their tests; the structural PDF gate now checks the Brussels document the app actually generates.
- Status transitions re-render immediately; service-worker install is best-effort with retry and a timeout; added install icons (PWA installable).
- Preserved the export audit line across status re-renders; bounded runtime caching to static assets and cleared Cache Storage on "purge all".
- Fixed the Wallonia orifices declaration in both the print view and the declarative generator; raised phone touch targets and form font sizes.
- Documented the test prerequisites, the offline cache bump rule, and HTTPS/subpath deployment; centralized recognition patterns and fixed diagnostic, validation, Flanders LPG, and draft-resume edge cases.

Offline cache version: `attesta-v35` (bump `sw.js` whenever a precached asset changes).
