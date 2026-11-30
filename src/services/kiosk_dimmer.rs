//! Linux-only webcam motion detection and automatic backlight dimming.
//!
//! Spawns `ffmpeg` to read low-resolution grayscale frames from `/dev/video0`
//! and adjusts `/sys/class/backlight/*` (falling back to `brightnessctl`).

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

static IS_DIMMED: AtomicBool = AtomicBool::new(false);
static HAS_RECENT_MOTION: AtomicBool = AtomicBool::new(true);
static LAST_DELTA: AtomicU8 = AtomicU8::new(0);
static LAST_LUMA: AtomicU8 = AtomicU8::new(128);
static PREVIEW_FRAME_UNTIL: AtomicU64 = AtomicU64::new(0);
static BRIGHTNESS_PREVIEW_UNTIL: AtomicU64 = AtomicU64::new(0);
static USER_ACTIVITY_SEQ: AtomicU64 = AtomicU64::new(0);

/// Record user interaction (mouse/touch/keyboard) to reset the idle timeout and wake if dimmed.
pub fn record_activity() {
    USER_ACTIVITY_SEQ.fetch_add(1, Ordering::Relaxed);
    HAS_RECENT_MOTION.store(true, Ordering::Relaxed);
}

#[derive(Clone, Serialize)]
pub struct KioskMotionStatus {
    pub available: bool,
    pub dimmed: bool,
    pub delta: u8,
    pub luma: u8,
    pub threshold: u8,
    pub idle_secs: u64,
    pub dim_pct: u8,
    pub active_pct: u8,
    pub auto_ambient: bool,
    pub night_active_pct: u8,
    pub frame_b64: Option<String>,
}

/// Returns `true` when the kiosk dimmer currently has the screen dimmed.
pub fn is_dimmed() -> bool {
    IS_DIMMED.load(Ordering::Relaxed)
}

/// Returns `true` when motion was detected within the configured idle window.
pub fn has_recent_motion() -> bool {
    HAS_RECENT_MOTION.load(Ordering::Relaxed)
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn runtime_config() -> &'static RwLock<KioskConfig> {
    static CFG: OnceLock<RwLock<KioskConfig>> = OnceLock::new();
    CFG.get_or_init(|| RwLock::new(KioskConfig::from_env()))
}

fn latest_frame_buf() -> &'static Mutex<Vec<u8>> {
    static FRAME: OnceLock<Mutex<Vec<u8>>> = OnceLock::new();
    FRAME.get_or_init(|| Mutex::new(Vec::new()))
}

/// Update runtime motion-detection and brightness settings.
pub fn apply_settings(
    threshold: u8,
    idle_secs: u64,
    dim_pct: u8,
    active_pct: u8,
    auto_ambient: bool,
    night_active_pct: u8,
) {
    let mut cfg = runtime_config().write().unwrap_or_else(|e| e.into_inner());
    cfg.threshold = threshold.max(1);
    cfg.idle_timeout = Duration::from_secs(idle_secs.max(5));
    cfg.dim_pct = dim_pct.min(100);
    cfg.active_pct = active_pct.min(100);
    cfg.auto_ambient = auto_ambient;
    cfg.night_active_pct = night_active_pct.min(100);
    let target = if is_dimmed() {
        cfg.dim_pct
    } else {
        effective_active_pct(&cfg, LAST_LUMA.load(Ordering::Relaxed))
    };
    drop(cfg);

    BRIGHTNESS_PREVIEW_UNTIL.store(0, Ordering::Relaxed);
    let mut warn = false;
    set_brightness_pct(target, &mut warn);
}

/// Temporarily preview a backlight brightness percentage for 4 seconds.
pub fn preview_brightness(pct: u8) {
    BRIGHTNESS_PREVIEW_UNTIL.store(now_unix_secs() + 4, Ordering::Relaxed);
    let mut warn = false;
    set_brightness_pct(pct.min(100), &mut warn);
}

/// Return current motion telemetry, settings, and optional base64 160x120 grayscale frame.
pub fn get_status(include_frame: bool) -> KioskMotionStatus {
    let cfg = runtime_config().read().unwrap_or_else(|e| e.into_inner()).clone();
    let frame_b64 = if include_frame {
        PREVIEW_FRAME_UNTIL.store(now_unix_secs() + 5, Ordering::Relaxed);
        latest_frame_buf()
            .lock()
            .ok()
            .filter(|b| b.len() == FRAME_BYTES)
            .map(|b| STANDARD.encode(&*b))
    } else {
        None
    };

    KioskMotionStatus {
        available: true,
        dimmed: is_dimmed(),
        delta: LAST_DELTA.load(Ordering::Relaxed),
        luma: LAST_LUMA.load(Ordering::Relaxed),
        threshold: cfg.threshold,
        idle_secs: cfg.idle_timeout.as_secs(),
        dim_pct: cfg.dim_pct,
        active_pct: cfg.active_pct,
        auto_ambient: cfg.auto_ambient,
        night_active_pct: cfg.night_active_pct,
        frame_b64,
    }
}

const FRAME_W: usize = 160;
const FRAME_H: usize = 120;
const FRAME_BYTES: usize = FRAME_W * FRAME_H;

#[derive(Clone)]
struct KioskConfig {
    device: String,
    idle_timeout: Duration,
    dim_pct: u8,
    active_pct: u8,
    auto_ambient: bool,
    night_active_pct: u8,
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
            auto_ambient: true,
            night_active_pct: env_u8("MM_KIOSK_NIGHT_ACTIVE_PCT", 25).min(100),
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

    let cfg = runtime_config().read().unwrap_or_else(|e| e.into_inner()).clone();
    let _ = std::thread::Builder::new()
        .name("kiosk-dimmer".into())
        .spawn(move || run_loop(cfg, on_dim_change));
}

fn run_loop<F>(initial_cfg: KioskConfig, on_dim_change: F)
where
    F: Fn(bool),
{
    println!(
        "[kiosk] motion dimmer active (device={}, idle={}s, active={}%, dim={}%, threshold={})",
        initial_cfg.device,
        initial_cfg.idle_timeout.as_secs(),
        initial_cfg.active_pct,
        initial_cfg.dim_pct,
        initial_cfg.threshold
    );

    let mut is_dimmed = false;
    let mut last_motion = Instant::now();
    let mut seen_activity_seq = USER_ACTIVITY_SEQ.load(Ordering::Relaxed);
    let mut sustained_motion_since: Option<Instant> = None;
    let mut warn_logged = false;
    let mut preview_was_active = false;

    IS_DIMMED.store(false, Ordering::Relaxed);
    HAS_RECENT_MOTION.store(true, Ordering::Relaxed);
    set_brightness_pct(initial_cfg.active_pct, &mut warn_logged);
    on_dim_change(false);

    loop {
        let cfg_snapshot = runtime_config().read().unwrap_or_else(|e| e.into_inner()).clone();
        match spawn_ffmpeg(&cfg_snapshot) {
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
                    if now_unix_secs() <= PREVIEW_FRAME_UNTIL.load(Ordering::Relaxed) {
                        if let Ok(mut buf) = latest_frame_buf().lock() {
                            buf.resize(FRAME_BYTES, 0);
                            buf.copy_from_slice(&curr);
                        }
                    }

                    if !has_prev {
                        prev.copy_from_slice(&curr);
                        has_prev = true;
                        continue;
                    }

                    let luma = mean_luma(&curr);
                    let delta = motion_score(&prev, &curr, luma);
                    LAST_DELTA.store(delta, Ordering::Relaxed);
                    LAST_LUMA.store(luma, Ordering::Relaxed);
                    std::mem::swap(&mut prev, &mut curr);

                    let cfg = runtime_config().read().unwrap_or_else(|e| e.into_inner()).clone();
                    let active_target = effective_active_pct(&cfg, luma);
                    let previewing = now_unix_secs() < BRIGHTNESS_PREVIEW_UNTIL.load(Ordering::Relaxed);
                    if preview_was_active && !previewing {
                        set_brightness_pct(
                            if is_dimmed { cfg.dim_pct } else { active_target },
                            &mut warn_logged,
                        );
                    }
                    preview_was_active = previewing;

                    let cur_activity_seq = USER_ACTIVITY_SEQ.load(Ordering::Relaxed);
                    if cur_activity_seq != seen_activity_seq {
                        seen_activity_seq = cur_activity_seq;
                        last_motion = Instant::now();
                        HAS_RECENT_MOTION.store(true, Ordering::Relaxed);
                        sustained_motion_since = None;
                        if is_dimmed {
                            BRIGHTNESS_PREVIEW_UNTIL.store(0, Ordering::Relaxed);
                            set_brightness_pct(active_target, &mut warn_logged);
                            is_dimmed = false;
                            IS_DIMMED.store(false, Ordering::Relaxed);
                            on_dim_change(false);
                        }
                    }

                    if delta >= cfg.threshold {
                        last_motion = Instant::now();
                        HAS_RECENT_MOTION.store(true, Ordering::Relaxed);
                        if is_dimmed {
                            let strong_motion = delta >= cfg.threshold.saturating_mul(2);
                            let sustained_start = *sustained_motion_since.get_or_insert_with(Instant::now);
                            if strong_motion || sustained_start.elapsed() >= Duration::from_secs(2) {
                                BRIGHTNESS_PREVIEW_UNTIL.store(0, Ordering::Relaxed);
                                set_brightness_pct(active_target, &mut warn_logged);
                                is_dimmed = false;
                                sustained_motion_since = None;
                                IS_DIMMED.store(false, Ordering::Relaxed);
                                on_dim_change(false);
                            }
                        } else {
                            sustained_motion_since = None;
                        }
                    } else {
                        sustained_motion_since = None;
                        if last_motion.elapsed() >= cfg.idle_timeout {
                            HAS_RECENT_MOTION.store(false, Ordering::Relaxed);
                            if !previewing && !is_dimmed {
                                set_brightness_pct(cfg.dim_pct, &mut warn_logged);
                                is_dimmed = true;
                                IS_DIMMED.store(true, Ordering::Relaxed);
                                on_dim_change(true);
                            }
                        }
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

/// Noise-gated, 2x2-smoothed, low-light-compensated motion score (`0..=255`).
fn motion_score(a: &[u8], b: &[u8], luma: u8) -> u8 {
    if a.len() < FRAME_BYTES || b.len() < FRAME_BYTES {
        return 0;
    }
    let noise_floor: u16 = if luma < 45 { 5 } else { 3 };
    let mut sum: f32 = 0.0;
    let mut blocks: usize = 0;

    for y in (0..FRAME_H).step_by(2) {
        let r0 = y * FRAME_W;
        let r1 = (y + 1) * FRAME_W;
        for x in (0..FRAME_W).step_by(2) {
            let avg_a = (a[r0 + x] as u16 + a[r0 + x + 1] as u16 + a[r1 + x] as u16 + a[r1 + x + 1] as u16) >> 2;
            let avg_b = (b[r0 + x] as u16 + b[r0 + x + 1] as u16 + b[r1 + x] as u16 + b[r1 + x + 1] as u16) >> 2;
            let diff = avg_a.abs_diff(avg_b);
            sum += diff.saturating_sub(noise_floor) as f32;
            blocks += 1;
        }
    }

    let mean_sig = sum / blocks.max(1) as f32;
    let gain = (75.0 / (luma as f32).max(18.0)).clamp(1.0, 2.8) * 1.35;
    (mean_sig * gain).round().clamp(0.0, 255.0) as u8
}

fn mean_luma(frame: &[u8]) -> u8 {
    let sum: u64 = frame.iter().map(|&x| x as u64).sum();
    (sum / frame.len().max(1) as u64) as u8
}

fn effective_active_pct(cfg: &KioskConfig, luma: u8) -> u8 {
    if !cfg.auto_ambient {
        return cfg.active_pct;
    }
    let low = cfg.night_active_pct.min(cfg.active_pct) as f32;
    let high = cfg.active_pct as f32;
    let t = ((luma as f32 - 30.0) / 80.0).clamp(0.0, 1.0);
    (low + (high - low) * t).round() as u8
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
