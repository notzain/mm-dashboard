//! Linux-only self-updater for kiosk deployments.
//!
//! Polls a GitHub Release (`kiosk-latest` by default), downloads the prebuilt
//! tarball (`mm-dashboard`, `frontend/`, `assets/`), atomically replaces the
//! running binary, and exits `0` so `systemd` (`Restart=always`) relaunches it.

use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

const VERSION_FILE: &str = ".mm-kiosk-release-version";
const STAGING_DIR: &str = ".mm-update-staging";

struct UpdateConfig {
    repo: String,
    tag: String,
    asset_name: String,
    token: Option<String>,
    interval: Duration,
}

impl UpdateConfig {
    fn from_env() -> Option<Self> {
        let repo = std::env::var("MM_UPDATE_REPO")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())?;
        let tag = std::env::var("MM_UPDATE_TAG")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "kiosk-latest".into());
        let asset_name = std::env::var("MM_UPDATE_ASSET")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "mm-dashboard-linux-x86_64.tar.gz".into());
        let token = std::env::var("MM_UPDATE_TOKEN")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let interval_secs = std::env::var("MM_UPDATE_INTERVAL_SECS")
            .ok()
            .and_then(|v| v.trim().parse::<u64>().ok())
            .unwrap_or(300)
            .max(30);

        Some(Self {
            repo,
            tag,
            asset_name,
            token,
            interval: Duration::from_secs(interval_secs),
        })
    }
}

/// Start the background self-update polling thread if `MM_UPDATE_REPO` is set.
pub fn start() {
    let Some(cfg) = UpdateConfig::from_env() else {
        println!("[self-update] MM_UPDATE_REPO not set; self-update disabled");
        return;
    };

    let _ = std::thread::Builder::new()
        .name("self-update".into())
        .spawn(move || run_loop(cfg));
}

fn run_loop(cfg: UpdateConfig) {
    println!(
        "[self-update] watching {}/releases/tags/{} every {}s",
        cfg.repo,
        cfg.tag,
        cfg.interval.as_secs()
    );
    std::thread::sleep(Duration::from_secs(15));

    loop {
        if let Err(err) = check_and_apply(&cfg) {
            eprintln!("[self-update] check failed: {err}");
        }
        std::thread::sleep(cfg.interval);
    }
}

fn check_and_apply(cfg: &UpdateConfig) -> Result<(), String> {
    let api_url = format!(
        "https://api.github.com/repos/{}/releases/tags/{}",
        cfg.repo, cfg.tag
    );
    let mut req = ureq::get(&api_url)
        .set("User-Agent", "mm-dashboard-updater")
        .set("Accept", "application/vnd.github+json");
    if let Some(tok) = &cfg.token {
        req = req.set("Authorization", &format!("Bearer {tok}"));
    }

    let release: serde_json::Value = req
        .call()
        .map_err(|e| format!("GitHub API request error: {e}"))?
        .into_json()
        .map_err(|e| format!("invalid GitHub API JSON: {e}"))?;

    let assets = release["assets"]
        .as_array()
        .ok_or_else(|| "release has no assets array".to_string())?;
    let asset = assets
        .iter()
        .find(|a| a["name"].as_str() == Some(cfg.asset_name.as_str()))
        .ok_or_else(|| format!("asset '{}' not found in release", cfg.asset_name))?;

    let asset_id = asset["id"].as_u64().unwrap_or(0);
    let updated_at = asset["updated_at"].as_str().unwrap_or("");
    let version_key = format!("{asset_id}:{updated_at}");

    if let Ok(current) = fs::read_to_string(VERSION_FILE) {
        if current.trim() == version_key {
            return Ok(());
        }
    }

    let download_url = asset["url"]
        .as_str()
        .or_else(|| asset["browser_download_url"].as_str())
        .ok_or_else(|| "asset missing download URL".to_string())?;

    println!("[self-update] downloading update ({version_key})...");
    let staging = Path::new(STAGING_DIR);
    if staging.exists() {
        let _ = fs::remove_dir_all(staging);
    }
    fs::create_dir_all(staging).map_err(|e| format!("create staging dir: {e}"))?;

    let tarball_path = staging.join("release.tar.gz");
    download_asset(download_url, cfg.token.as_deref(), &tarball_path)?;

    let status = Command::new("tar")
        .args(["-xzf", "release.tar.gz"])
        .current_dir(staging)
        .status()
        .map_err(|e| format!("failed to run tar: {e}"))?;
    if !status.success() {
        return Err("tar extraction failed".into());
    }

    let new_bin = staging.join("mm-dashboard");
    let meta = fs::metadata(&new_bin)
        .map_err(|e| format!("extracted binary missing: {e}"))?;
    if meta.len() == 0 {
        return Err("extracted binary is empty".into());
    }

    // Verify all shared libraries resolve inside the staged release before swapping
    if let Ok(out) = Command::new("ldd").arg(&new_bin).output() {
        let stdout = String::from_utf8_lossy(&out.stdout);
        if stdout.contains("not found") {
            return Err(format!("missing shared library in release:\n{stdout}"));
        }
    }

    swap_dir_if_present(&staging.join("frontend"), Path::new("frontend"))?;
    swap_dir_if_present(&staging.join("assets"), Path::new("assets"))?;

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("current_exe failed: {e}"))?;
    if let Some(exe_dir) = current_exe.parent() {
        if let Ok(entries) = fs::read_dir(staging) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_file() {
                    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                        if name.contains(".so") {
                            replace_executable(&path, &exe_dir.join(name))?;
                        }
                    }
                }
            }
        }
    }
    replace_executable(&new_bin, &current_exe)?;

    fs::write(VERSION_FILE, format!("{version_key}\n"))
        .map_err(|e| format!("write version file: {e}"))?;
    let _ = fs::remove_dir_all(staging);

    println!("[self-update] applied {version_key}; exiting for systemd restart");
    std::process::exit(0);
}

fn download_asset(url: &str, token: Option<&str>, dest: &Path) -> Result<(), String> {
    let mut req = ureq::get(url)
        .set("User-Agent", "mm-dashboard-updater")
        .set("Accept", "application/octet-stream");
    if let Some(tok) = token {
        req = req.set("Authorization", &format!("Bearer {tok}"));
    }
    let resp = req.call().map_err(|e| format!("asset download error: {e}"))?;
    let mut reader = resp.into_reader();
    let mut file = fs::File::create(dest).map_err(|e| format!("create tarball: {e}"))?;
    std::io::copy(&mut reader, &mut file).map_err(|e| format!("write tarball: {e}"))?;
    file.flush().map_err(|e| format!("flush tarball: {e}"))?;
    Ok(())
}

fn swap_dir_if_present(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.is_dir() {
        return Ok(());
    }
    let backup = PathBuf::from(format!("{}.old", dst.display()));
    if backup.exists() {
        let _ = fs::remove_dir_all(&backup);
    }
    if dst.exists() {
        fs::rename(dst, &backup).map_err(|e| format!("backup {}: {e}", dst.display()))?;
    }
    if let Err(err) = fs::rename(src, dst) {
        if backup.exists() {
            let _ = fs::rename(&backup, dst);
        }
        return Err(format!("swap {}: {err}", dst.display()));
    }
    if backup.exists() {
        let _ = fs::remove_dir_all(&backup);
    }
    Ok(())
}

fn replace_executable(src: &Path, dst: &Path) -> Result<(), String> {
    let mut perms = fs::metadata(src)
        .map_err(|e| format!("stat new binary: {e}"))?
        .permissions();
    perms.set_mode(0o755);
    fs::set_permissions(src, perms).map_err(|e| format!("chmod new binary: {e}"))?;

    let tmp_dst = dst.with_extension("new");
    fs::copy(src, &tmp_dst).map_err(|e| format!("stage new binary: {e}"))?;
    let mut dst_perms = fs::metadata(&tmp_dst)
        .map_err(|e| format!("stat staged binary: {e}"))?
        .permissions();
    dst_perms.set_mode(0o755);
    fs::set_permissions(&tmp_dst, dst_perms)
        .map_err(|e| format!("chmod staged binary: {e}"))?;

    fs::rename(&tmp_dst, dst).map_err(|e| format!("replace binary: {e}"))?;
    Ok(())
}
