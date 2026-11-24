# Weather & Polestar Morning Context

- **Status:** planned
- **Area:** `src/services/weather.rs`, `src/services/polestar.rs`, `frontend/app.js`, `frontend/index.html`

## Summary
Surface actionable morning/departure context on the home screen: hourly rain/temperature outlook in the Weather modal, weather warning pills (rain soon / frost), and a low-battery or charge-complete badge on the Polestar 2 tile.

## Acceptance Criteria
- [ ] Weather API returns hourly forecast slice for the modal
- [ ] Weather tile shows rain/frost warning badge when applicable
- [ ] Polestar tile highlights low battery or completed charging state
