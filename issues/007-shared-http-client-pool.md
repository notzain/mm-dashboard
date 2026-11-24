# Shared HTTP Connection Pool

- **Status:** planned
- **Area:** `src/services/`

## Summary
Share a single `ureq::Agent` across backend services so external API polling and control calls reuse TLS connections instead of opening a new connection on every request.

## Acceptance Criteria
- [ ] Shared `ureq::Agent` helper available to all `src/services/*` modules
- [ ] Replace standalone `ureq::get` / `ureq::post` / `ureq::put` calls with the shared agent
