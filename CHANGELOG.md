# Changelog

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

Offline cache version: `attesta-v26` (bump `sw.js` whenever a precached asset changes).
