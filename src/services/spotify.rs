use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn http() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(4))
            .timeout_read(Duration::from_secs(6))
            .timeout_write(Duration::from_secs(4))
            .build()
    })
}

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

#[derive(Clone, Debug, Default, Serialize)]
pub struct SpotifyStatus {
    pub configured: bool,
    pub connected: bool,
    pub playing: bool,
    pub track_id: String,
    pub track: String,
    pub artist: String,
    pub album: String,
    pub album_art: String,
    pub progress_ms: u64,
    pub duration_ms: u64,
    pub device_name: String,
    pub volume_percent: Option<u8>,
    pub shuffle_state: bool,
    pub repeat_state: String,
    pub next_track: String,
    pub next_artist: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_secs: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SpotifyDevice {
    pub id: String,
    pub name: String,
    pub device_type: String,
    pub is_active: bool,
    pub volume_percent: Option<u8>,
}

#[derive(Clone, Debug)]
struct CachedNextTrack {
    track_key: String,
    fetched_at: u64,
    next_track: String,
    next_artist: String,
}

fn next_track_cache() -> &'static Mutex<Option<CachedNextTrack>> {
    static CACHE: OnceLock<Mutex<Option<CachedNextTrack>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn lyrics_cache() -> &'static Mutex<HashMap<(String, String, u64), LyricsResult>> {
    static CACHE: OnceLock<Mutex<HashMap<(String, String, u64), LyricsResult>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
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

    let scopes = "user-read-playback-state%20user-modify-playback-state%20user-read-currently-playing%20playlist-read-private%20playlist-read-collaborative%20user-library-read%20user-library-modify";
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

    let resp = http()
        .post("https://accounts.spotify.com/api/token")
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

    let resp = match http()
        .post("https://accounts.spotify.com/api/token")
        .send_form(&[
            ("client_id", tok.client_id.as_str()),
            ("grant_type", "refresh_token"),
            ("refresh_token", tok.refresh_token.as_str()),
        ]) {
        Ok(r) => r,
        Err(e) => {
            eprintln!("[spotify] token refresh failed: {e}");
            return None;
        }
    };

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

fn cached_next_track(token: &str, track_key: &str) -> (String, String) {
    let now = now_secs();
    if let Ok(guard) = next_track_cache().lock() {
        if let Some(c) = guard.as_ref() {
            if c.track_key == track_key && now.saturating_sub(c.fetched_at) < 20 {
                return (c.next_track.clone(), c.next_artist.clone());
            }
        }
    }

    let fetched = http()
        .get("https://api.spotify.com/v1/me/player/queue")
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(Duration::from_secs(2))
        .call()
        .ok()
        .and_then(|qr| qr.into_json::<serde_json::Value>().ok())
        .and_then(|qv| {
            let first = qv.pointer("/queue/0")?;
            let nt = first.get("name")?.as_str()?.to_string();
            let na = first
                .pointer("/artists/0/name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            Some((nt, na))
        })
        .unwrap_or_default();

    if let Ok(mut guard) = next_track_cache().lock() {
        *guard = Some(CachedNextTrack {
            track_key: track_key.to_string(),
            fetched_at: now,
            next_track: fetched.0.clone(),
            next_artist: fetched.1.clone(),
        });
    }
    fetched
}

struct SpotifyPlayerCache {
    status: SpotifyStatus,
    fetched_at: std::time::Instant,
    idle_since: Option<std::time::Instant>,
    rate_limited_until: Option<std::time::Instant>,
}

fn player_cache() -> &'static Mutex<Option<SpotifyPlayerCache>> {
    static CACHE: OnceLock<Mutex<Option<SpotifyPlayerCache>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn store_player_cache(status: SpotifyStatus, rate_limited_until: Option<std::time::Instant>) {
    if let Ok(mut guard) = player_cache().lock() {
        let now = std::time::Instant::now();
        let idle_since = if status.playing {
            None
        } else {
            guard.as_ref().and_then(|c| c.idle_since).or(Some(now))
        };
        *guard = Some(SpotifyPlayerCache {
            status,
            fetched_at: now,
            idle_since,
            rate_limited_until,
        });
    }
}

fn adaptive_poll_ttl(c: &SpotifyPlayerCache, dimmed: bool) -> u64 {
    if dimmed {
        return if c.status.playing { 15 } else { 30 };
    }
    if c.status.playing {
        return 10;
    }
    let idle_secs = c.idle_since.map(|t| t.elapsed().as_secs()).unwrap_or(0);
    if idle_secs >= 600 {
        60
    } else if idle_secs >= 120 {
        30
    } else {
        15
    }
}

fn invalidate_player_cache() {
    if let Ok(mut guard) = player_cache().lock() {
        if let Some(c) = guard.as_mut() {
            c.fetched_at = std::time::Instant::now() - Duration::from_secs(60);
        }
    }
}

fn format_retry_wait(secs: u64) -> String {
    let secs = secs.max(1);
    let h = secs / 3600;
    let m = (secs % 3600) / 60;
    let s = secs % 60;
    if h > 0 {
        if m > 0 {
            format!("{h}h {m}m")
        } else {
            format!("{h}h")
        }
    } else if m > 0 {
        format!("{m}m {s}s")
    } else {
        format!("{s}s")
    }
}

pub fn get_now_playing() -> SpotifyStatus {
    get_now_playing_for_state(false)
}

pub fn get_now_playing_for_state(dimmed: bool) -> SpotifyStatus {
    let configured = configured_client_id().is_some();
    let Some(token) = valid_access_token() else {
        return SpotifyStatus {
            configured,
            ..Default::default()
        };
    };

    if let Ok(guard) = player_cache().lock() {
        if let Some(c) = guard.as_ref() {
            let now = std::time::Instant::now();
            if let Some(until) = c.rate_limited_until {
                if now < until {
                    let mut st = c.status.clone();
                    let rem = until.saturating_duration_since(now).as_secs().max(1);
                    st.retry_after_secs = Some(rem);
                    if st.track == "Rate limited" {
                        st.artist = format!("Retrying in {}", format_retry_wait(rem));
                    }
                    return st;
                }
            }
            let min_ttl = adaptive_poll_ttl(c, dimmed);
            if c.fetched_at.elapsed() < Duration::from_secs(min_ttl) {
                return c.status.clone();
            }
        }
    }

    let resp = http()
        .get("https://api.spotify.com/v1/me/player")
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(Duration::from_secs(4))
        .call();

    match resp {
        Ok(r) if r.status() == 204 => {
            let st = SpotifyStatus {
                configured,
                connected: true,
                track: "Nothing playing".into(),
                artist: "Start playback on any Spotify device".into(),
                ..Default::default()
            };
            store_player_cache(st.clone(), None);
            st
        }
        Ok(r) => {
            let val: serde_json::Value = match r.into_json() {
                Ok(v) => v,
                Err(_) => {
                    return SpotifyStatus {
                        configured,
                        connected: true,
                        track: "Nothing playing".into(),
                        ..Default::default()
                    };
                }
            };
            let playing = val.get("is_playing").and_then(|v| v.as_bool()).unwrap_or(false);
            let progress_ms = val.get("progress_ms").and_then(|v| v.as_u64()).unwrap_or(0);
            let duration_ms = val
                .pointer("/item/duration_ms")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let track_id = val
                .pointer("/item/id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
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
            let album = val
                .pointer("/item/album/name")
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
            let volume_percent = val
                .pointer("/device/volume_percent")
                .and_then(|v| v.as_u64())
                .map(|v| v.min(100) as u8);
            let shuffle_state = val
                .get("shuffle_state")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let repeat_state = val
                .get("repeat_state")
                .and_then(|v| v.as_str())
                .unwrap_or("off")
                .to_string();

            let track_key = format!("{track_id}|{track}|{artist}");
            let (next_track, next_artist) = if track_id.is_empty() {
                (String::new(), String::new())
            } else {
                cached_next_track(&token, &track_key)
            };

            let st = SpotifyStatus {
                configured,
                connected: true,
                playing,
                track_id,
                track,
                artist,
                album,
                album_art,
                progress_ms,
                duration_ms,
                device_name,
                volume_percent,
                shuffle_state,
                repeat_state,
                next_track,
                next_artist,
                retry_after_secs: None,
            };
            store_player_cache(st.clone(), None);
            st
        }
        Err(ureq::Error::Status(429, r)) => {
            let retry_secs = r
                .header("retry-after")
                .and_then(|s| s.trim().parse::<u64>().ok())
                .unwrap_or(30)
                .clamp(5, 86_400);
            eprintln!("[spotify] rate limited (429), backing off for {retry_secs}s");
            let until = std::time::Instant::now() + Duration::from_secs(retry_secs);
            if let Ok(mut guard) = player_cache().lock() {
                if let Some(c) = guard.as_mut() {
                    c.rate_limited_until = Some(until);
                    let mut st = c.status.clone();
                    st.retry_after_secs = Some(retry_secs);
                    if st.track == "Rate limited" {
                        st.artist = format!("Retrying in {}", format_retry_wait(retry_secs));
                    }
                    return st;
                }
                let fallback = SpotifyStatus {
                    configured,
                    connected: true,
                    track: "Rate limited".into(),
                    artist: format!("Retrying in {}", format_retry_wait(retry_secs)),
                    retry_after_secs: Some(retry_secs),
                    ..Default::default()
                };
                let now = std::time::Instant::now();
                *guard = Some(SpotifyPlayerCache {
                    status: fallback.clone(),
                    fetched_at: now,
                    idle_since: Some(now),
                    rate_limited_until: Some(until),
                });
                return fallback;
            }
            SpotifyStatus {
                configured,
                connected: true,
                ..Default::default()
            }
        }
        Err(e) => {
            eprintln!("[spotify] /v1/me/player failed: {e}");
            SpotifyStatus {
                configured,
                ..Default::default()
            }
        }
    }
}

pub fn player_action(action: &str) -> Result<(), String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let auth = format!("Bearer {token}");

    let req = match action {
        "play" => http().put("https://api.spotify.com/v1/me/player/play"),
        "pause" => http().put("https://api.spotify.com/v1/me/player/pause"),
        "next" => http().post("https://api.spotify.com/v1/me/player/next"),
        "prev" => http().post("https://api.spotify.com/v1/me/player/previous"),
        _ => return Err("Unknown action".into()),
    };

    req.set("Authorization", &auth)
        .set("Content-Length", "0")
        .call()
        .map_err(|e| format!("Spotify control error: {e}"))?;
    invalidate_player_cache();
    Ok(())
}

pub fn seek_playback(position_ms: u64) -> Result<(), String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let url = format!("https://api.spotify.com/v1/me/player/seek?position_ms={position_ms}");
    http()
        .put(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Content-Length", "0")
        .call()
        .map(|_| ())
        .map_err(|e| format!("Spotify seek error: {e}"))
}

pub fn set_volume(volume_percent: u8) -> Result<(), String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let clamped = volume_percent.min(100);
    let url = format!("https://api.spotify.com/v1/me/player/volume?volume_percent={clamped}");
    http()
        .put(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Content-Length", "0")
        .call()
        .map(|_| ())
        .map_err(|e| format!("Spotify volume error: {e}"))
}

pub fn set_shuffle(state: bool) -> Result<(), String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let url = format!("https://api.spotify.com/v1/me/player/shuffle?state={state}");
    http()
        .put(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Content-Length", "0")
        .call()
        .map(|_| ())
        .map_err(|e| format!("Spotify shuffle error: {e}"))
}

pub fn set_repeat(state: &str) -> Result<(), String> {
    let valid = match state {
        "off" | "context" | "track" => state,
        _ => return Err("Invalid repeat state".into()),
    };
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let url = format!("https://api.spotify.com/v1/me/player/repeat?state={valid}");
    http()
        .put(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Content-Length", "0")
        .call()
        .map(|_| ())
        .map_err(|e| format!("Spotify repeat error: {e}"))
}

pub fn list_devices() -> Result<Vec<SpotifyDevice>, String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let resp = http()
        .get("https://api.spotify.com/v1/me/player/devices")
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| format!("Failed to fetch devices: {e}"))?;
    let val: serde_json::Value = resp.into_json().map_err(|e| format!("JSON error: {e}"))?;
    let items = val
        .get("devices")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    Ok(items
        .into_iter()
        .filter_map(|d| {
            let id = d.get("id")?.as_str()?.to_string();
            let name = d.get("name")?.as_str()?.to_string();
            let device_type = d
                .get("type")
                .and_then(|v| v.as_str())
                .unwrap_or("Speaker")
                .to_string();
            let is_active = d.get("is_active").and_then(|v| v.as_bool()).unwrap_or(false);
            let volume_percent = d
                .get("volume_percent")
                .and_then(|v| v.as_u64())
                .map(|v| v.min(100) as u8);
            Some(SpotifyDevice {
                id,
                name,
                device_type,
                is_active,
                volume_percent,
            })
        })
        .collect())
}

pub fn transfer_playback(device_id: &str) -> Result<(), String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    http()
        .put("https://api.spotify.com/v1/me/player")
        .set("Authorization", &format!("Bearer {token}"))
        .send_json(serde_json::json!({
            "device_ids": [device_id],
            "play": true
        }))
        .map(|_| ())
        .map_err(|e| format!("Spotify transfer error: {e}"))
}

pub fn add_to_queue(uri: &str) -> Result<(), String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let url = format!("https://api.spotify.com/v1/me/player/queue?uri={}", url_encode(uri));
    http()
        .post(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Content-Length", "0")
        .call()
        .map(|_| ())
        .map_err(|e| format!("Spotify queue add error: {e}"))?;
    if let Ok(mut guard) = next_track_cache().lock() {
        *guard = None;
    }
    Ok(())
}

pub fn is_track_saved(track_id: &str) -> Result<bool, String> {
    if track_id.trim().is_empty() {
        return Ok(false);
    }
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let uri = format!("spotify:track:{}", track_id.trim());
    let url = format!(
        "https://api.spotify.com/v1/me/library/contains?uris={}",
        url_encode(&uri)
    );
    let resp = http()
        .get(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| format!("Failed to check saved track: {e}"))?;
    let arr: Vec<bool> = resp.into_json().map_err(|e| format!("JSON error: {e}"))?;
    Ok(arr.into_iter().next().unwrap_or(false))
}

pub fn set_track_saved(track_id: &str, saved: bool) -> Result<(), String> {
    if track_id.trim().is_empty() {
        return Err("No active track".into());
    }
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let uri = format!("spotify:track:{}", track_id.trim());
    let library_url = format!(
        "https://api.spotify.com/v1/me/library?uris={}",
        url_encode(&uri)
    );
    let send = |url: &str| {
        let req = if saved { http().put(url) } else { http().delete(url) };
        req.set("Authorization", &format!("Bearer {token}"))
            .set("Content-Length", "0")
            .call()
    };

    match send(&library_url) {
        Ok(_) => Ok(()),
        Err(ureq::Error::Status(404, _)) => {
            let legacy_url = format!(
                "https://api.spotify.com/v1/me/tracks?ids={}",
                url_encode(track_id.trim())
            );
            send(&legacy_url).map(|_| ()).map_err(|e| match e {
                ureq::Error::Status(401 | 403, _) => {
                    "Missing library write permission — click Reconnect in Library to grant access".to_string()
                }
                other => format!("Spotify save error: {other}"),
            })
        }
        Err(ureq::Error::Status(401 | 403, _)) => Err(
            "Missing library write permission — click Reconnect in Library to grant access".to_string(),
        ),
        Err(other) => Err(format!("Spotify save error: {other}")),
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct SpotifyPlaylist {
    pub id: String,
    pub name: String,
    pub owner: String,
    pub image: String,
    pub tracks_total: u64,
    pub uri: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct SpotifyTrack {
    pub uri: String,
    pub name: String,
    pub artist: String,
    pub duration_ms: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct PlaylistTracksPage {
    pub tracks: Vec<SpotifyTrack>,
    pub total: u64,
    pub next_offset: Option<usize>,
}

fn parse_track_obj(t: &serde_json::Value) -> Option<SpotifyTrack> {
    let uri = t.get("uri")?.as_str()?.to_string();
    let name = t.get("name")?.as_str()?.to_string();
    let artist = t
        .pointer("/artists/0/name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let duration_ms = t.get("duration_ms").and_then(|v| v.as_u64()).unwrap_or(0);
    Some(SpotifyTrack {
        uri,
        name,
        artist,
        duration_ms,
    })
}

pub fn list_playlists() -> Result<Vec<SpotifyPlaylist>, String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let resp = http()
        .get("https://api.spotify.com/v1/me/playlists?limit=50")
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| match e {
            ureq::Error::Status(401 | 403, _) => {
                "Missing playlist permissions — click Reconnect to grant access".to_string()
            }
            other => format!("Failed to fetch playlists: {other}"),
        })?;

    let val: serde_json::Value = resp.into_json().map_err(|e| format!("JSON error: {e}"))?;
    let items = val
        .get("items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut playlists: Vec<SpotifyPlaylist> = items
        .into_iter()
        .filter_map(|item| {
            let id = item.get("id")?.as_str()?.to_string();
            let name = item.get("name")?.as_str()?.to_string();
            let uri = item.get("uri")?.as_str()?.to_string();
            let owner = item
                .pointer("/owner/display_name")
                .and_then(|v| v.as_str())
                .unwrap_or("Spotify")
                .to_string();
            let image = item
                .pointer("/images/0/url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let tracks_total = item
                .pointer("/tracks/total")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            Some(SpotifyPlaylist {
                id,
                name,
                owner,
                image,
                tracks_total,
                uri,
            })
        })
        .collect();

    let liked_total = http()
        .get("https://api.spotify.com/v1/me/tracks?limit=1")
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(Duration::from_secs(4))
        .call()
        .ok()
        .and_then(|r| r.into_json::<serde_json::Value>().ok())
        .and_then(|v| v.get("total").and_then(|t| t.as_u64()));

    if let Some(total) = liked_total {
        playlists.insert(
            0,
            SpotifyPlaylist {
                id: "__liked__".to_string(),
                name: "Liked Songs".to_string(),
                owner: "Your Library".to_string(),
                image: String::new(),
                tracks_total: total,
                uri: "__liked__".to_string(),
            },
        );
    }

    Ok(playlists)
}

pub fn get_playlist_tracks(playlist_id: &str, offset: usize) -> Result<PlaylistTracksPage, String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let url = if playlist_id == "__liked__" {
        format!("https://api.spotify.com/v1/me/tracks?limit=50&offset={offset}")
    } else {
        format!(
            "https://api.spotify.com/v1/playlists/{}/tracks?limit=100&offset={offset}",
            url_encode(playlist_id)
        )
    };
    let resp = http()
        .get(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| match e {
            ureq::Error::Status(401, _) => {
                "Session expired — click Reconnect to sign in again".to_string()
            }
            ureq::Error::Status(403, _) => {
                "Spotify restricts track listing on this playlist (e.g. algorithmic/editorial), but you can still click ▶ Play.".to_string()
            }
            other => format!("Failed to fetch tracks: {other}"),
        })?;

    let val: serde_json::Value = resp.into_json().map_err(|e| format!("JSON error: {e}"))?;
    let total = val.get("total").and_then(|v| v.as_u64()).unwrap_or(0);
    let has_next = val.get("next").and_then(|v| v.as_str()).is_some();
    let items = val
        .get("items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let tracks: Vec<SpotifyTrack> = items
        .into_iter()
        .filter_map(|entry| parse_track_obj(entry.get("track")?))
        .collect();

    let next_offset = if has_next && !tracks.is_empty() {
        Some(offset + tracks.len())
    } else {
        None
    };

    Ok(PlaylistTracksPage {
        tracks,
        total,
        next_offset,
    })
}

pub fn search_tracks(query: &str) -> Result<Vec<SpotifyTrack>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let url = format!(
        "https://api.spotify.com/v1/search?q={}&type=track&limit=30",
        url_encode(q)
    );
    let resp = http()
        .get(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| format!("Spotify search error: {e}"))?;

    let val: serde_json::Value = resp.into_json().map_err(|e| format!("JSON error: {e}"))?;
    let items = val
        .pointer("/tracks/items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    Ok(items.iter().filter_map(parse_track_obj).collect())
}

fn first_available_device_id(token: &str) -> Option<String> {
    let resp = http()
        .get("https://api.spotify.com/v1/me/player/devices")
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(Duration::from_secs(4))
        .call()
        .ok()?;
    let val: serde_json::Value = resp.into_json().ok()?;
    let devices = val.get("devices")?.as_array()?;
    let active = devices
        .iter()
        .find(|d| d.get("is_active").and_then(|v| v.as_bool()) == Some(true))
        .or_else(|| devices.first())?;
    active.get("id").and_then(|v| v.as_str()).map(|s| s.to_string())
}

pub fn play_context(
    context_uri: &str,
    offset_uri: Option<&str>,
    uris: Option<&[String]>,
) -> Result<(), String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let mut body = if let Some(list) = uris.filter(|u| !u.is_empty()) {
        serde_json::json!({ "uris": list })
    } else {
        serde_json::json!({ "context_uri": context_uri })
    };
    if let Some(track_uri) = offset_uri.filter(|s| !s.is_empty()) {
        body["offset"] = serde_json::json!({ "uri": track_uri });
    }

    let send_play = |device_id: Option<&str>| {
        let url = match device_id {
            Some(id) => format!(
                "https://api.spotify.com/v1/me/player/play?device_id={}",
                url_encode(id)
            ),
            None => "https://api.spotify.com/v1/me/player/play".to_string(),
        };
        http()
            .put(&url)
            .set("Authorization", &format!("Bearer {token}"))
            .send_json(body.clone())
    };

    match send_play(None) {
        Ok(_) => Ok(()),
        Err(ureq::Error::Status(404, _)) => {
            if let Some(dev_id) = first_available_device_id(&token) {
                send_play(Some(&dev_id))
                    .map(|_| ())
                    .map_err(|e| format!("Spotify play error: {e}"))
            } else {
                Err("No active Spotify device found — open Spotify on your phone, computer, or speaker first.".to_string())
            }
        }
        Err(e) => Err(format!("Spotify play error: {e}")),
    }
}

pub fn get_queue() -> Result<Vec<SpotifyTrack>, String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let resp = http()
        .get("https://api.spotify.com/v1/me/player/queue")
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(Duration::from_secs(5))
        .call()
        .map_err(|e| format!("Failed to fetch queue: {e}"))?;

    let val: serde_json::Value = resp.into_json().map_err(|e| format!("JSON error: {e}"))?;
    let queue = val
        .get("queue")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    Ok(queue.iter().filter_map(parse_track_obj).take(30).collect())
}

#[derive(Clone, Debug, Serialize)]
pub struct LyricsResult {
    pub synced_lyrics: Option<String>,
    pub plain_lyrics: Option<String>,
}

pub fn fetch_lyrics(
    track: &str,
    artist: &str,
    album: &str,
    duration_ms: u64,
) -> Result<LyricsResult, String> {
    if track.trim().is_empty() {
        return Ok(LyricsResult {
            synced_lyrics: None,
            plain_lyrics: None,
        });
    }
    let cache_key = (
        track.trim().to_lowercase(),
        artist.trim().to_lowercase(),
        duration_ms / 1000,
    );
    if let Ok(guard) = lyrics_cache().lock() {
        if let Some(cached) = guard.get(&cache_key) {
            return Ok(cached.clone());
        }
    }

    let dur_s = duration_ms / 1000;
    let url = format!(
        "https://lrclib.net/api/get?artist_name={}&track_name={}&album_name={}&duration={}",
        url_encode(artist),
        url_encode(track),
        url_encode(album),
        dur_s
    );
    let mut val_opt = http()
        .get(&url)
        .set("User-Agent", "mm-dashboard/0.1")
        .timeout(Duration::from_secs(5))
        .call()
        .ok()
        .and_then(|r| r.into_json::<serde_json::Value>().ok());

    if val_opt.is_none() {
        let search_url = format!(
            "https://lrclib.net/api/search?track_name={}&artist_name={}",
            url_encode(track),
            url_encode(artist)
        );
        if let Ok(r) = http()
            .get(&search_url)
            .set("User-Agent", "mm-dashboard/0.1")
            .timeout(Duration::from_secs(5))
            .call()
        {
            if let Ok(arr) = r.into_json::<Vec<serde_json::Value>>() {
                val_opt = arr.into_iter().next();
            }
        }
    }

    let res = if let Some(val) = val_opt {
        let synced = val
            .get("syncedLyrics")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string());
        let plain = val
            .get("plainLyrics")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string());
        LyricsResult {
            synced_lyrics: synced,
            plain_lyrics: plain,
        }
    } else {
        LyricsResult {
            synced_lyrics: None,
            plain_lyrics: None,
        }
    };

    if let Ok(mut guard) = lyrics_cache().lock() {
        if guard.len() >= 120 {
            guard.clear();
        }
        guard.insert(cache_key, res.clone());
    }
    Ok(res)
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
