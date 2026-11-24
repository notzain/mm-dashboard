# MM Dashboard (`mm-dashboard`)

A smart-home / MagicMirror-style dashboard with a Rust (Axum) backend and a vanilla HTML/CSS/JS frontend.

## Architecture

- **Backend (`src/`)**
  - `src/main.rs`: Axum HTTP server, API routes (`/api/*`), and static file serving for `frontend/` and `assets/`.
  - `src/services/`: Service integrations:
    - `weather.rs`: Weather fetching
    - `wifi_qr.rs`: Wi-Fi QR SVG generation
    - `pihole.rs`: Pi-hole stats
    - `bambu.rs`: Bambu Lab A1 LAN SSDP discovery & MQTT telemetry/printing
    - `printables.rs`: Printables search, model details, and STL proxy
    - `polestar.rs`: Polestar ID OAuth & vehicle telemetry
    - `spotify.rs`: Spotify OAuth & playback controls
- **Frontend (`frontend/`)**
  - `index.html`: Home screen (customizable widget grid), Printables browser, Project Detail, and modals.
  - `styles.css`: Theme variables (10 themes), weather backdrops, and responsive landscape (`6×2`) / portrait (`4×4`) grid styles.
  - `app.js`: Live polling, customizable drag-to-place widget grid engine, and modal/screen controllers.
  - `polestar_3d.js`: Interactive 3D Polestar 2 viewer (`assets/polestar2.glb`).
  - `stl_viewer.js`: 3D STL build-plate previewer.
- **Assets (`assets/`)**
  - `polestar2.glb`, `polestar2.jpg`

## Development Commands

- Build: `cargo build`
- Run server: `cargo run`
- Check / lint: `cargo check`

## Agent Conventions

- **Feature tracking**: Follow `.agents/skills/local-issue-tracker/SKILL.md` — document any new feature as an issue file in `issues/` and delete the file once the feature is complete.
- **Design pushback**: Follow `.agents/skills/critical-design-review/SKILL.md` — push back on questionable features or designs that are impossible, require huge hacks, or violate well-known principles.
- **UI changes**: Follow `.agents/skills/ui-mockup-first/SKILL.md` — create a self-contained HTML mockup artifact for layout/visual changes and gather user feedback before editing `frontend/`.
- **Vanilla frontend**: `frontend/` uses plain HTML, CSS, and JS without a bundler or framework. Keep it dependency-free unless explicitly requested.
- **Secrets**: Never commit credentials, OAuth tokens, or `.env` files.
