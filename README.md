# MM Dashboard (`mm-dashboard`)

A smart-home / MagicMirror-style dashboard powered by a **Rust (Axum)** backend and a dependency-free **vanilla HTML/CSS/JS** frontend.

## Features

- **Customizable Widget Grid:** Drag-to-place landscape (`6×2`) and portrait (`4×4`) layouts with 10 themes and weather-reactive backdrops.
- **Polestar 2:** Polestar ID OAuth, live battery/charging/odometer telemetry, nearby chargers, and an interactive 3D viewer (`assets/polestar2.glb`).
- **Spotify:** OAuth PKCE playback controls, queue, lyrics, playlists, and device transfer.
- **3D Printing:** Bambu Lab A1 LAN SSDP discovery & MQTT telemetry/printing, plus Printables & MakerWorld search and 3D STL build-plate previews.
- **Home & Travel:** Weather, TomTom/MapLibre commute routing, calendar sync, flight status, network speed, Pi-hole stats, and Wi-Fi QR code generation.
- **Linux Kiosk Mode (`--features linux-kiosk`):**
  - Webcam motion detection via `ffmpeg` + automatic hardware backlight dimming.
  - Self-updating binary from GitHub Releases (`kiosk-latest`) with automatic browser reload on restart.

## Quick Start

```sh
cargo run --release
```

By default, the server listens on `http://127.0.0.1:3000` (override with `MM_BIND=0.0.0.0:3000`).

### Common Environment Variables

| Variable | Description | Default |
| :--- | :--- | :--- |
| `MM_BIND` | Server bind address | `127.0.0.1:3000` |
| `MM_SPOTIFY_CLIENT_ID` | Spotify Developer App Client ID | — |
| `MM_POLESTAR_EMAIL` / `MM_POLESTAR_PASSWORD` | Optional Polestar ID credentials | — |

## Linux Kiosk & Self-Update (`linux-kiosk`)

Build with the optional Linux kiosk feature (requires `ffmpeg` and backlight permissions via the `video` group or `brightnessctl`):

```sh
cargo build --release --features linux-kiosk
```

- **Motion Dimmer:** `MM_KIOSK_DEVICE` (`/dev/video0`), `MM_KIOSK_IDLE_SECS` (`60`), `MM_KIOSK_DIM_PCT` (`5`), `MM_KIOSK_ACTIVE_PCT` (`80`), `MM_KIOSK_THRESHOLD` (`6`), `MM_KIOSK_DISABLED=1`.
- **Self-Updater:** Set `MM_UPDATE_REPO=notzain/mm-dashboard` (and `MM_UPDATE_TOKEN` if the repo is private) under a `systemd` service with `Restart=always`. Pushing to `master`/`main` triggers [`.github/workflows/kiosk-release.yml`](.github/workflows/kiosk-release.yml) to publish a new `kiosk-latest` release.
