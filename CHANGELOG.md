# Changelog

## 2026-11-28 — offline cache v21

- Brussels solid-fuel: underline the printed CONFORME / NON CONFORME declaration instead of ticking the neighbouring stopProtocol OUI/NON pair.
- Removed the unused Wallonia pdf-lib renderers and their tests; the structural PDF gate now checks the Brussels document the app actually generates.
- Status transitions re-render immediately; service-worker install is best-effort with retry and a timeout; added install icons (PWA installable).
- Preserved the export audit line across status re-renders; bounded runtime caching to static assets and cleared Cache Storage on "purge all".
- Fixed the Wallonia orifices declaration in both the print view and the declarative generator; raised phone touch targets and form font sizes.
- Documented the test prerequisites, the offline cache bump rule, and HTTPS/subpath deployment; centralized recognition patterns and fixed diagnostic, validation, Flanders LPG, and draft-resume edge cases.

Offline cache version: `attesta-v21` (bump `sw.js` whenever a precached asset changes).
