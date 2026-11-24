use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug, Serialize, Deserialize)]
struct StoredToken {
    client_id: String,
    access_token: String,
    refresh_token: String,
    expires_at: u64,
}

#[derive(Clone, Debug, Default)]
struct PendingPkce {
    client_id: String,
    verifier: String,
    redirect_uri: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct SpotifyStatus {
    pub configured: bool,
    pub connected: bool,
    pub playing: bool,
    pub track: String,
    pub artist: String,
    pub album_art: String,
    pub progress_ms: u64,
    pub duration_ms: u64,
    pub device_name: String,
}

fn pending_pkce() -> &'static Mutex<Option<PendingPkce>> {
    static PKCE: OnceLock<Mutex<Option<PendingPkce>>> = OnceLock::new();
    PKCE.get_or_init(|| Mutex::new(None))
}

fn token_path() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        let dir = PathBuf::from(home).join(".mm-dashboard");
        let _ = std::fs::create_dir_all(&dir);
        dir.join("spotify_token.json")
    } else {
        PathBuf::from(".mm_spotify_token.json")
    }
}

fn load_token() -> Option<StoredToken> {
    let raw = std::fs::read_to_string(token_path()).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_token(tok: &StoredToken) {
    if let Ok(json) = serde_json::to_string_pretty(tok) {
        let _ = std::fs::write(token_path(), json);
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn configured_client_id() -> Option<String> {
    std::env::var("MM_SPOTIFY_CLIENT_ID")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| load_token().map(|t| t.client_id))
}

pub fn build_authorize_url(client_id: &str, redirect_uri: &str) -> String {
    let mut rnd = [0u8; 32];
    let _ = getrandom::getrandom(&mut rnd);
    let verifier = URL_SAFE_NO_PAD.encode(rnd);

    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(hasher.finalize());

    if let Ok(mut guard) = pending_pkce().lock() {
        *guard = Some(PendingPkce {
            client_id: client_id.to_string(),
            verifier,
            redirect_uri: redirect_uri.to_string(),
        });
    }

    let scopes = "user-read-playback-state%20user-modify-playback-state%20user-read-currently-playing";
    format!(
        "https://accounts.spotify.com/authorize?client_id={}&response_type=code&redirect_uri={}&code_challenge_method=S256&code_challenge={}&scope={}",
        url_encode(client_id),
        url_encode(redirect_uri),
        challenge,
        scopes
    )
}

pub fn exchange_code(code: &str) -> Result<(), String> {
    let pkce = pending_pkce()
        .lock()
        .ok()
        .and_then(|mut g| g.take())
        .ok_or_else(|| "No pending Spotify login session".to_string())?;

    let resp = ureq::post("https://accounts.spotify.com/api/token")
        .send_form(&[
            ("client_id", pkce.client_id.as_str()),
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", pkce.redirect_uri.as_str()),
            ("code_verifier", pkce.verifier.as_str()),
        ])
        .map_err(|e| format!("Token exchange failed: {e}"))?;

    let val: serde_json::Value = resp.into_json().map_err(|e| format!("JSON error: {e}"))?;
    let access_token = val
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing access_token".to_string())?
        .to_string();
    let refresh_token = val
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let expires_in = val.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(3600);

    save_token(&StoredToken {
        client_id: pkce.client_id,
        access_token,
        refresh_token,
        expires_at: now_secs() + expires_in.saturating_sub(60),
    });

    Ok(())
}

fn valid_access_token() -> Option<String> {
    let mut tok = load_token()?;
    if now_secs() < tok.expires_at {
        return Some(tok.access_token);
    }
    if tok.refresh_token.is_empty() {
        return None;
    }

    let resp = ureq::post("https://accounts.spotify.com/api/token")
        .send_form(&[
            ("client_id", tok.client_id.as_str()),
            ("grant_type", "refresh_token"),
            ("refresh_token", tok.refresh_token.as_str()),
        ])
        .ok()?;

    let val: serde_json::Value = resp.into_json().ok()?;
    let new_access = val.get("access_token")?.as_str()?.to_string();
    let expires_in = val.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(3600);
    if let Some(new_refresh) = val.get("refresh_token").and_then(|v| v.as_str()) {
        tok.refresh_token = new_refresh.to_string();
    }
    tok.access_token = new_access.clone();
    tok.expires_at = now_secs() + expires_in.saturating_sub(60);
    save_token(&tok);
    Some(new_access)
}

pub fn get_now_playing() -> SpotifyStatus {
    let configured = configured_client_id().is_some();
    let Some(token) = valid_access_token() else {
        return SpotifyStatus {
            configured,
            connected: false,
            playing: false,
            track: String::new(),
            artist: String::new(),
            album_art: String::new(),
            progress_ms: 0,
            duration_ms: 0,
            device_name: String::new(),
        };
    };

    let resp = ureq::get("https://api.spotify.com/v1/me/player")
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(std::time::Duration::from_secs(4))
        .call();

    match resp {
        Ok(r) if r.status() == 204 => SpotifyStatus {
            configured,
            connected: true,
            playing: false,
            track: "Nothing playing".into(),
            artist: "Start playback on any Spotify device".into(),
            album_art: String::new(),
            progress_ms: 0,
            duration_ms: 0,
            device_name: String::new(),
        },
        Ok(r) => {
            let val: serde_json::Value = match r.into_json() {
                Ok(v) => v,
                Err(_) => {
                    return SpotifyStatus {
                        configured,
                        connected: true,
                        playing: false,
                        track: "Nothing playing".into(),
                        artist: String::new(),
                        album_art: String::new(),
                        progress_ms: 0,
                        duration_ms: 0,
                        device_name: String::new(),
                    };
                }
            };
            let playing = val.get("is_playing").and_then(|v| v.as_bool()).unwrap_or(false);
            let progress_ms = val.get("progress_ms").and_then(|v| v.as_u64()).unwrap_or(0);
            let duration_ms = val
                .pointer("/item/duration_ms")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let track = val
                .pointer("/item/name")
                .and_then(|v| v.as_str())
                .unwrap_or("Nothing playing")
                .to_string();
            let artist = val
                .pointer("/item/artists/0/name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let album_art = val
                .pointer("/item/album/images/1/url")
                .or_else(|| val.pointer("/item/album/images/0/url"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let device_name = val
                .pointer("/device/name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            SpotifyStatus {
                configured,
                connected: true,
                playing,
                track,
                artist,
                album_art,
                progress_ms,
                duration_ms,
                device_name,
            }
        }
        Err(_) => SpotifyStatus {
            configured,
            connected: false,
            playing: false,
            track: String::new(),
            artist: String::new(),
            album_art: String::new(),
            progress_ms: 0,
            duration_ms: 0,
            device_name: String::new(),
        },
    }
}

pub fn player_action(action: &str) -> Result<(), String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let auth = format!("Bearer {token}");

    let req = match action {
        "play" => ureq::put("https://api.spotify.com/v1/me/player/play"),
        "pause" => ureq::put("https://api.spotify.com/v1/me/player/pause"),
        "next" => ureq::post("https://api.spotify.com/v1/me/player/next"),
        "prev" => ureq::post("https://api.spotify.com/v1/me/player/previous"),
        _ => return Err("Unknown action".into()),
    };

    req.set("Authorization", &auth)
        .set("Content-Length", "0")
        .call()
        .map(|_| ())
        .map_err(|e| format!("Spotify control error: {e}"))
}

fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}
