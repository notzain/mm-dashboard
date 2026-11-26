# Kiosk Config Sync & Auto-Dim Night Mode

- **Status:** in-progress
- **Area:** `src/main.rs`, `frontend/app.js`, `frontend/styles.css`

## Summary
Persist dashboard layout, theme, and widget settings on the backend (`~/.mm-dashboard/config.json`) so they sync across devices, and add an optional auto-dim / night theme schedule for dark rooms.

## Acceptance Criteria
- [x] `GET /api/config` and `POST /api/config` endpoints persisting settings to `~/.mm-dashboard/config.json`
- [x] Frontend syncs grid layout, theme, and settings with backend on load/save
- [ ] Configurable night-mode schedule that dims the display or switches to a dark theme
