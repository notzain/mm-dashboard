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
    pub album: String,
    pub album_art: String,
    pub progress_ms: u64,
    pub duration_ms: u64,
    pub device_name: String,
    pub next_track: String,
    pub next_artist: String,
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

    let scopes = "user-read-playback-state%20user-modify-playback-state%20user-read-currently-playing%20playlist-read-private%20playlist-read-collaborative%20user-library-read";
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
            album: String::new(),
            album_art: String::new(),
            progress_ms: 0,
            duration_ms: 0,
            device_name: String::new(),
            next_track: String::new(),
            next_artist: String::new(),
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
            album: String::new(),
            album_art: String::new(),
            progress_ms: 0,
            duration_ms: 0,
            device_name: String::new(),
            next_track: String::new(),
            next_artist: String::new(),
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
                        album: String::new(),
                        album_art: String::new(),
                        progress_ms: 0,
                        duration_ms: 0,
                        device_name: String::new(),
                        next_track: String::new(),
                        next_artist: String::new(),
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

            let (next_track, next_artist) = ureq::get("https://api.spotify.com/v1/me/player/queue")
                .set("Authorization", &format!("Bearer {token}"))
                .timeout(std::time::Duration::from_secs(2))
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

            SpotifyStatus {
                configured,
                connected: true,
                playing,
                track,
                artist,
                album,
                album_art,
                progress_ms,
                duration_ms,
                device_name,
                next_track,
                next_artist,
            }
        }
        Err(_) => SpotifyStatus {
            configured,
            connected: false,
            playing: false,
            track: String::new(),
            artist: String::new(),
            album: String::new(),
            album_art: String::new(),
            progress_ms: 0,
            duration_ms: 0,
            device_name: String::new(),
            next_track: String::new(),
            next_artist: String::new(),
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

pub fn seek_playback(position_ms: u64) -> Result<(), String> {
    let token = valid_access_token().ok_or_else(|| "Not connected".to_string())?;
    let url = format!("https://api.spotify.com/v1/me/player/seek?position_ms={position_ms}");
    ureq::put(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Content-Length", "0")
        .call()
        .map(|_| ())
        .map_err(|e| format!("Spotify seek error: {e}"))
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
    let resp = ureq::get("https://api.spotify.com/v1/me/playlists?limit=50")
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(std::time::Duration::from_secs(6))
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

    let liked_total = ureq::get("https://api.spotify.com/v1/me/tracks?limit=1")
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(std::time::Duration::from_secs(4))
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
            "https://api.spotify.com/v1/playlists/{}/tracks?limit=50&offset={offset}",
            url_encode(playlist_id)
        )
    };
    let resp = ureq::get(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(std::time::Duration::from_secs(6))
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
    let resp = ureq::get(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(std::time::Duration::from_secs(6))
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
    let resp = ureq::get("https://api.spotify.com/v1/me/player/devices")
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(std::time::Duration::from_secs(4))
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
        ureq::put(&url)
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
    let resp = ureq::get("https://api.spotify.com/v1/me/player/queue")
        .set("Authorization", &format!("Bearer {token}"))
        .timeout(std::time::Duration::from_secs(5))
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
    let dur_s = duration_ms / 1000;
    let url = format!(
        "https://lrclib.net/api/get?artist_name={}&track_name={}&album_name={}&duration={}",
        url_encode(artist),
        url_encode(track),
        url_encode(album),
        dur_s
    );
    let mut val_opt = ureq::get(&url)
        .set("User-Agent", "mm-dashboard/0.1")
        .timeout(std::time::Duration::from_secs(5))
        .call()
        .ok()
        .and_then(|r| r.into_json::<serde_json::Value>().ok());

    if val_opt.is_none() {
        let search_url = format!(
            "https://lrclib.net/api/search?track_name={}&artist_name={}",
            url_encode(track),
            url_encode(artist)
        );
        if let Ok(r) = ureq::get(&search_url)
            .set("User-Agent", "mm-dashboard/0.1")
            .timeout(std::time::Duration::from_secs(5))
            .call()
        {
            if let Ok(arr) = r.into_json::<Vec<serde_json::Value>>() {
                val_opt = arr.into_iter().next();
            }
        }
    }

    if let Some(val) = val_opt {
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
        Ok(LyricsResult {
            synced_lyrics: synced,
            plain_lyrics: plain,
        })
    } else {
        Ok(LyricsResult {
            synced_lyrics: None,
            plain_lyrics: None,
        })
    }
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
