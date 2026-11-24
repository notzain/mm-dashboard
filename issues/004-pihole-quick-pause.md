# Pi-hole Quick Pause

- **Status:** planned
- **Area:** `src/services/pihole.rs`, `src/main.rs`, `frontend/app.js`, `frontend/index.html`

## Summary
Add a one-tap button in the Pi-hole widget/modal to temporarily disable Pi-hole blocking (e.g. 15 minutes) when a site breaks on a device on the network.

## Acceptance Criteria
- [ ] Backend `/api/pihole/disable` endpoint supporting configurable duration
- [ ] Quick pause button and remaining-time indicator in the Pi-hole UI
