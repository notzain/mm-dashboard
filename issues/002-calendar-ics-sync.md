# Live Calendar Sync (.ics Feed)

- **Status:** planned
- **Area:** `src/services/`, `src/main.rs`, `frontend/app.js`, `frontend/index.html`

## Summary
Add a backend `/api/calendar` endpoint that fetches and parses one or more private `.ics` (iCal) calendar URLs (Google Calendar, Apple iCloud, Outlook) so the Calendar widget and modal automatically display today's schedule and upcoming events.

## Acceptance Criteria
- [ ] Backend `.ics` fetcher and parser returning upcoming events with start/end times and titles
- [ ] Configurable `.ics` URL(s) in dashboard settings
- [ ] Calendar widget and modal display synced events alongside any local entries
