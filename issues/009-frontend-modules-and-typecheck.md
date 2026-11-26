# Frontend ES Modules & Type Checking

- **Status:** in-progress
- **Area:** `tsconfig.json`, `frontend/js/*`, `frontend/app.js`, `frontend/index.html`

## Summary

Add `tsconfig.json` (`allowJs`, `checkJs`, `strictNullChecks`, `noEmit`) with JSDoc types in `frontend/js/types.d.ts`, and split `frontend/app.js` into focused native ES modules without a bundler.

## Acceptance Criteria

- [x] `tsconfig.json` and `frontend/js/types.d.ts` configured for `strictNullChecks`
- [ ] `frontend/app.js` split into logical ES modules under `frontend/js/` (core `utils.js`, `state.js`, `config.js`, `features/network.js` extracted; remaining features pending)
- [x] `frontend/index.html` loads `/app.js` with `type="module"` and all inline `on*` handlers remain bound on `window`
- [x] `npx -p typescript tsc --noEmit` passes across all modules
