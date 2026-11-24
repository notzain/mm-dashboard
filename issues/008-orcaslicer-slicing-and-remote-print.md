# OrcaSlicer Slicing, Profiles & Remote Print

- **Status:** planned
- **Area:** `src/services/bambu.rs`, `src/services/printables.rs`, `src/main.rs`, `frontend/index.html`, `frontend/app.js`, `frontend/styles.css`

## Summary
Integrate OrcaSlicer CLI into the Printables workflow so users can pick a quality profile, infill, supports, and an AMS Lite filament slot, slice `.stl`/`.3mf` models into `.gcode.3mf` with exact print time & filament weight estimates, and start the print on their Bambu Lab printer over FTPS + MQTT.

## Acceptance Criteria
- [ ] Auto-detect OrcaSlicer CLI (`MM_SLICER_BIN` env var or macOS `/Applications/OrcaSlicer.app/Contents/MacOS/OrcaSlicer` / Linux `orca-slicer`)
- [ ] Slice selected Printables `.stl`/`.3mf` using the detected printer profile (e.g., A1 mini / A1), quality preset (`0.12mm`, `0.20mm`, `0.28mm`), infill %, and supports toggle
- [ ] Map selected AMS Lite slot (material & slot index) to filament profile and `ams_mapping`
- [ ] Return and display exact estimated print time and filament weight (g) from the sliced `.gcode.3mf`
- [ ] Upload `.gcode.3mf` to the printer via FTPS (port `990`) and start print via MQTT `project_file` command
- [ ] UI mockup approved before modifying `frontend/`

## Notes
- Single-color AMS Lite slot selection is supported via CLI; multi-color STL painting is out of scope (requires GUI).
- Confirmed on target Bambu Lab A1 mini that local MQTT write commands succeed with LAN Only Mode disabled.
