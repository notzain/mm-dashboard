//! Linux-only webcam motion detection and automatic backlight dimming.
//!
//! Spawns `ffmpeg` to read low-resolution grayscale frames from `/dev/video0`
//! and adjusts `/sys/class/backlight/*` (falling back to `brightnessctl`).

use std::fs;
use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

static IS_DIMMED: AtomicBool = AtomicBool::new(false);

/// Returns `true` when the kiosk dimmer currently has the screen dimmed.
pub fn is_dimmed() -> bool {
    IS_DIMMED.load(Ordering::Relaxed)
}

const FRAME_W: usize = 160;
const FRAME_H: usize = 120;
const FRAME_BYTES: usize = FRAME_W * FRAME_H;

struct KioskConfig {
    device: String,
    idle_timeout: Duration,
    dim_pct: u8,
    active_pct: u8,
    threshold: u8,
    fps: u8,
}

impl KioskConfig {
    fn from_env() -> Self {
        Self {
            device: std::env::var("MM_KIOSK_DEVICE").unwrap_or_else(|_| "/dev/video0".into()),
            idle_timeout: Duration::from_secs(env_u64("MM_KIOSK_IDLE_SECS", 60).max(5)),
            dim_pct: env_u8("MM_KIOSK_DIM_PCT", 5).min(100),
            active_pct: env_u8("MM_KIOSK_ACTIVE_PCT", 80).min(100),
            threshold: env_u8("MM_KIOSK_THRESHOLD", 6).max(1),
            fps: env_u8("MM_KIOSK_FPS", 2).clamp(1, 10),
        }
    }
}

fn env_u8(key: &str, default: u8) -> u8 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(default)
}

fn env_u64(key: &str, default: u64) -> u64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(default)
}

struct ChildGuard(Option<Child>);

impl Drop for ChildGuard {
    fn drop(&mut self) {
        if let Some(mut child) = self.0.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// Start the background Linux kiosk motion-detection and dimming loop.
pub fn start<F>(on_dim_change: F)
where
    F: Fn(bool) + Send + 'static,
{
    if matches!(
        std::env::var("MM_KIOSK_DISABLED").as_deref(),
        Ok("1") | Ok("true") | Ok("TRUE")
    ) {
        println!("[kiosk] disabled via MM_KIOSK_DISABLED");
        return;
    }

    let cfg = KioskConfig::from_env();
    let _ = std::thread::Builder::new()
        .name("kiosk-dimmer".into())
        .spawn(move || run_loop(cfg, on_dim_change));
}

fn run_loop<F>(cfg: KioskConfig, on_dim_change: F)
where
    F: Fn(bool),
{
    println!(
        "[kiosk] motion dimmer active (device={}, idle={}s, active={}%, dim={}%, threshold={})",
        cfg.device,
        cfg.idle_timeout.as_secs(),
        cfg.active_pct,
        cfg.dim_pct,
        cfg.threshold
    );

    let mut is_dimmed = false;
    let mut last_motion = Instant::now();
    let mut warn_logged = false;

    IS_DIMMED.store(false, Ordering::Relaxed);
    set_brightness_pct(cfg.active_pct, &mut warn_logged);
    on_dim_change(false);

    loop {
        match spawn_ffmpeg(&cfg) {
            Ok(mut child) => {
                let Some(mut stdout) = child.stdout.take() else {
                    let _ = child.kill();
                    let _ = child.wait();
                    std::thread::sleep(Duration::from_secs(5));
                    continue;
                };
                let _guard = ChildGuard(Some(child));

                let mut prev = vec![0u8; FRAME_BYTES];
                let mut curr = vec![0u8; FRAME_BYTES];
                let mut has_prev = false;

                while stdout.read_exact(&mut curr).is_ok() {
                    if !has_prev {
                        prev.copy_from_slice(&curr);
                        has_prev = true;
                        continue;
                    }

                    let delta = mean_abs_diff(&prev, &curr);
                    std::mem::swap(&mut prev, &mut curr);

                    if delta >= cfg.threshold {
                        last_motion = Instant::now();
                        if is_dimmed {
                            set_brightness_pct(cfg.active_pct, &mut warn_logged);
                            is_dimmed = false;
                            IS_DIMMED.store(false, Ordering::Relaxed);
                            on_dim_change(false);
                        }
                    } else if !is_dimmed && last_motion.elapsed() >= cfg.idle_timeout {
                        set_brightness_pct(cfg.dim_pct, &mut warn_logged);
                        is_dimmed = true;
                        IS_DIMMED.store(true, Ordering::Relaxed);
                        on_dim_change(true);
                    }
                }
            }
            Err(err) => {
                eprintln!("[kiosk] failed to spawn ffmpeg ({err}); retrying in 10s");
                std::thread::sleep(Duration::from_secs(10));
                continue;
            }
        }

        eprintln!("[kiosk] ffmpeg stream ended; restarting in 5s");
        std::thread::sleep(Duration::from_secs(5));
    }
}

fn spawn_ffmpeg(cfg: &KioskConfig) -> std::io::Result<Child> {
    let fps_str = cfg.fps.to_string();
    let vf = format!("fps={fps_str},scale={FRAME_W}:{FRAME_H}");
    Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-threads",
            "1",
            "-f",
            "v4l2",
            "-video_size",
            &format!("{FRAME_W}x{FRAME_H}"),
            "-framerate",
            &fps_str,
            "-i",
            &cfg.device,
            "-vf",
            &vf,
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            "-",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
}

fn mean_abs_diff(a: &[u8], b: &[u8]) -> u8 {
    let sum: u64 = a
        .iter()
        .zip(b.iter())
        .map(|(&x, &y)| x.abs_diff(y) as u64)
        .sum();
    (sum / a.len().max(1) as u64) as u8
}

fn set_brightness_pct(pct: u8, warn_logged: &mut bool) {
    if write_sysfs_backlight(pct) {
        return;
    }
    let ok = Command::new("brightnessctl")
        .args(["-q", "set", &format!("{pct}%")])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);

    if !ok && !*warn_logged {
        eprintln!(
            "[kiosk] unable to adjust backlight via /sys/class/backlight or brightnessctl; \
             ensure user is in 'video' group or brightnessctl is installed"
        );
        *warn_logged = true;
    }
}

fn write_sysfs_backlight(pct: u8) -> bool {
    let Ok(entries) = fs::read_dir(Path::new("/sys/class/backlight")) else {
        return false;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        let max_path = dir.join("max_brightness");
        let cur_path = dir.join("brightness");
        let Ok(max_raw) = fs::read_to_string(&max_path) else {
            continue;
        };
        let Ok(max_val) = max_raw.trim().parse::<u64>() else {
            continue;
        };
        if max_val == 0 {
            continue;
        }
        let mut target = (max_val * pct as u64) / 100;
        if pct > 0 && target == 0 {
            target = 1;
        }
        if fs::write(&cur_path, target.to_string()).is_ok() {
            return true;
        }
    }
    false
}
