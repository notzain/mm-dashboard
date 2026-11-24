# Bambu A1 Controls & Print Notifications

- **Status:** planned
- **Area:** `src/services/bambu.rs`, `src/main.rs`, `frontend/app.js`, `frontend/index.html`

## Summary
Expand the Bambu Lab A1 integration from passive monitoring to a full printer remote with MQTT playback controls, chamber light toggle, and dashboard notifications when a print finishes or errors.

## Acceptance Criteria
- [ ] Pause, Resume, and Stop print commands over MQTT (`/api/bambu/control`)
- [ ] Chamber light toggle over MQTT
- [ ] Dashboard toast/alert banner when print state transitions to finished or error
