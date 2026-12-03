use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use image::{GenericImageView, ImageFormat, RgbImage};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Cursor;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static POLESTAR_BYTES: &[u8] = include_bytes!("../../assets/polestar2.jpg");

const OIDC_AUTH_URL: &str = "https://polestarid.eu.polestar.com/as/authorization.oauth2";
const OIDC_TOKEN_URL: &str = "https://polestarid.eu.polestar.com/as/token.oauth2";
const OIDC_BASE_URL: &str = "https://polestarid.eu.polestar.com";
const OIDC_CLIENT_ID: &str = "l3oopkc_10";
const OIDC_REDIRECT_URI: &str = "https://www.polestar.com/sign-in-callback";
const OIDC_SCOPE: &str = "openid profile email customer:attributes";
const CMD_OIDC_CLIENT_ID: &str = "lp8dyrd_10";
const CMD_OIDC_REDIRECT_URI: &str = "polestar-explore://explore.polestar.com";
const CMD_OIDC_SCOPE: &str = "openid profile email customer:attributes customer:attributes:write";
const GRAPHQL_URL: &str = "https://pc-api.polestar.com/eu-north-1/mystar-v2";
const C3_DISCOVERY_URL: &str = "https://cnepmob.volvocars.com/";
const C3_ACCEPT_HEADER: &str = "application/volvo.cloud.cnepmob.v1+json";
const GRPC_USER_AGENT: &str = "grpc-java-okhttp/1.68.2";
const CACHE_TTL_SECS: u64 = 60;

#[derive(Clone, Copy)]
pub struct PolestarColor {
    pub name: &'static str,
    pub rgb: [u8; 3],
    pub contrast: f32,
}

pub const POLESTAR_COLORS: &[PolestarColor] = &[
    PolestarColor { name: "Thunder",  rgb: [118, 134, 152], contrast: 1.05 },
    PolestarColor { name: "Snow",     rgb: [238, 242, 246], contrast: 1.15 },
    PolestarColor { name: "Void",     rgb: [38, 42, 48],    contrast: 0.90 },
    PolestarColor { name: "Midnight", rgb: [46, 74, 108],   contrast: 1.05 },
    PolestarColor { name: "Jupiter",  rgb: [182, 166, 150], contrast: 1.05 },
];

/// Renders the bundled Polestar 2 studio image tinted to the requested official color as PNG bytes.
pub fn render_polestar_png(color_name: &str) -> Option<Vec<u8>> {
    let target = POLESTAR_COLORS
        .iter()
        .find(|c| c.name.eq_ignore_ascii_case(color_name))
        .unwrap_or(&POLESTAR_COLORS[0]);

    let img = image::load_from_memory(POLESTAR_BYTES).ok()?;
    let resized = img.thumbnail(640, 360);
    let (w, h) = resized.dimensions();
    let rgb = resized.to_rgb8();

    let mut out = RgbImage::new(w, h);
    let tr = target.rgb[0] as f32 / 255.0;
    let tg = target.rgb[1] as f32 / 255.0;
    let tb = target.rgb[2] as f32 / 255.0;

    for (x, y, px) in rgb.enumerate_pixels() {
        let r = px[0] as f32;
        let g = px[1] as f32;
        let b = px[2] as f32;
        let lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0;

        if lum < 0.14 {
            out.put_pixel(x, y, *px);
        } else {
            let strength = ((lum - 0.14) / 0.30).min(1.0);
            let lit = (lum * target.contrast).min(1.0);
            let out_r = ((1.0 - strength) * r + strength * (lit * tr * 255.0 + lum * lum * 35.0)).clamp(0.0, 255.0) as u8;
            let out_g = ((1.0 - strength) * g + strength * (lit * tg * 255.0 + lum * lum * 35.0)).clamp(0.0, 255.0) as u8;
            let out_b = ((1.0 - strength) * b + strength * (lit * tb * 255.0 + lum * lum * 35.0)).clamp(0.0, 255.0) as u8;
            out.put_pixel(x, y, image::Rgb([out_r, out_g, out_b]));
        }
    }

    let mut bytes = Vec::new();
    out.write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png).ok()?;
    Some(bytes)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct StoredPolestarToken {
    email: String,
    vin: Option<String>,
    access_token: String,
    refresh_token: String,
    expires_at: u64,
    #[serde(default)]
    client_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct StoredPolestarCredentials {
    email: String,
    password: String,
    vin: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct PolestarExteriorStatus {
    pub central_lock: String,
    pub front_left_door: String,
    pub front_right_door: String,
    pub rear_left_door: String,
    pub rear_right_door: String,
    pub front_left_window: String,
    pub front_right_window: String,
    pub rear_left_window: String,
    pub rear_right_window: String,
    pub hood: String,
    pub tailgate: String,
    pub sunroof: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct PolestarClimateStatus {
    pub running_status: String,
    pub runtime_left_min: Option<i32>,
    pub current_temp_c: Option<f32>,
    pub target_temp_c: Option<f32>,
}

#[derive(Clone, Debug, Serialize)]
pub struct InvocationResult {
    pub ok: bool,
    pub status: String,
    pub message: Option<String>,
    pub id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PolestarDepartureState {
    pub target_unix: u64,
    pub mode: String, // "immediate" | "timer"
    pub target_temp_c: f32,
    pub battery_conditioning: bool,
    pub destination: Option<String>,
    pub created_at: u64,
    #[serde(default)]
    pub timer_id: Option<String>,
    #[serde(default)]
    pub timer_index: Option<u32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PolestarTimerItem {
    pub timer_id: String,
    pub index: u32,
    pub hour: Option<u32>,
    pub minute: Option<u32>,
    pub offset_minutes: Option<i32>,
    pub activated: bool,
    pub repeat: bool,
    pub weekdays: Vec<u32>,
    pub start_date: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct PolestarTimersDump {
    pub id: String,
    pub vin: String,
    pub timers: Vec<PolestarTimerItem>,
    pub pending: Vec<PolestarTimerItem>,
    pub pending_delete: Vec<PolestarTimerItem>,
    pub updated_at: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct PolestarStatus {
    pub configured: bool,
    pub connected: bool,
    pub email: Option<String>,
    pub vin: String,
    pub model: String,
    pub battery_pct: Option<u32>,
    pub range_km: Option<u32>,
    pub charging_status: String,
    pub charger_connected: Option<bool>,
    pub charging_power_kw: Option<f32>,
    pub time_to_full_min: Option<u32>,
    pub odometer_km: Option<u32>,
    pub avg_consumption_kwh_per_100km: Option<f32>,
    pub days_to_service: Option<u32>,
    pub distance_to_service_km: Option<u32>,
    pub service_warning: Option<String>,
    pub exterior_color: Option<String>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub location_address: Option<String>,
    pub exterior: Option<PolestarExteriorStatus>,
    pub climate: Option<PolestarClimateStatus>,
    pub battery_preconditioning: bool,
    pub departure: Option<PolestarDepartureState>,
    pub error: Option<String>,
    pub updated_at: u64,
}

impl Default for PolestarStatus {
    fn default() -> Self {
        Self {
            configured: false,
            connected: false,
            email: None,
            vin: String::new(),
            model: "Polestar 2".into(),
            battery_pct: None,
            range_km: None,
            charging_status: "Demo".into(),
            charger_connected: None,
            charging_power_kw: None,
            time_to_full_min: None,
            odometer_km: None,
            avg_consumption_kwh_per_100km: None,
            days_to_service: None,
            distance_to_service_km: None,
            service_warning: None,
            exterior_color: None,
            latitude: None,
            longitude: None,
            location_address: None,
            exterior: None,
            climate: None,
            battery_preconditioning: false,
            departure: None,
            error: None,
            updated_at: 0,
        }
    }
}

struct CachedState {
    status: PolestarStatus,
    fetched_at: u64,
}

fn status_cache() -> &'static Mutex<Option<CachedState>> {
    static CACHE: OnceLock<Mutex<Option<CachedState>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn data_dir() -> Option<PathBuf> {
    let home = std::env::var("HOME").ok()?;
    let dir = PathBuf::from(home).join(".mm-dashboard");
    let _ = std::fs::create_dir_all(&dir);
    Some(dir)
}

fn token_path() -> PathBuf {
    data_dir()
        .map(|d| d.join("polestar_token.json"))
        .unwrap_or_else(|| PathBuf::from(".mm_polestar_token.json"))
}

fn credentials_path() -> PathBuf {
    data_dir()
        .map(|d| d.join("polestar_credentials.json"))
        .unwrap_or_else(|| PathBuf::from(".mm_polestar_credentials.json"))
}

fn departure_path() -> PathBuf {
    data_dir()
        .map(|d| d.join("polestar_departure.json"))
        .unwrap_or_else(|| PathBuf::from(".mm_polestar_departure.json"))
}

fn departure_state_cache() -> &'static Mutex<Option<Option<PolestarDepartureState>>> {
    static CACHE: OnceLock<Mutex<Option<Option<PolestarDepartureState>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn departure_generation() -> &'static std::sync::atomic::AtomicU64 {
    static GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    &GEN
}

fn load_active_departure() -> Option<PolestarDepartureState> {
    let now = now_secs();
    if let Ok(mut guard) = departure_state_cache().lock() {
        if guard.is_none() {
            let loaded = std::fs::read_to_string(departure_path())
                .ok()
                .and_then(|raw| serde_json::from_str::<PolestarDepartureState>(&raw).ok());
            *guard = Some(loaded);
        }
        if let Some(Some(ref dep)) = *guard {
            if now <= dep.target_unix.saturating_add(600) {
                return Some(dep.clone());
            }
            // Expired beyond Polestar's ~10m post-departure hold window.
            // For "timer" mode, keep the file on disk until sweep_expired_departure() deletes it from Chronos.
            let is_timer = dep.mode == "timer";
            *guard = Some(None);
            if !is_timer {
                let _ = std::fs::remove_file(departure_path());
            }
        }
    }
    None
}

fn save_active_departure(dep: Option<PolestarDepartureState>) {
    match &dep {
        Some(d) => {
            if let Ok(json) = serde_json::to_string_pretty(d) {
                write_private_file(departure_path(), json);
            }
        }
        None => {
            let _ = std::fs::remove_file(departure_path());
        }
    }
    if let Ok(mut guard) = departure_state_cache().lock() {
        *guard = Some(dep.clone());
    }
    if let Ok(mut guard) = status_cache().lock() {
        if let Some(cached) = guard.as_mut() {
            cached.status.departure = dep;
        }
    }
}

fn write_private_file(path: PathBuf, content: String) {
    if std::fs::write(&path, content).is_ok() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        }
    }
}

fn load_token() -> Option<StoredPolestarToken> {
    let raw = std::fs::read_to_string(token_path()).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_token(tok: &StoredPolestarToken) {
    if let Ok(json) = serde_json::to_string_pretty(tok) {
        write_private_file(token_path(), json);
    }
}

fn load_credentials() -> Option<(String, String, Option<String>)> {
    let raw = std::fs::read_to_string(credentials_path()).ok()?;
    let creds: StoredPolestarCredentials = serde_json::from_str(&raw).ok()?;
    if creds.email.trim().is_empty() || creds.password.is_empty() {
        return None;
    }
    Some((creds.email, creds.password, creds.vin))
}

fn save_credentials(email: &str, password: &str, vin: Option<String>) {
    let creds = StoredPolestarCredentials {
        email: email.to_string(),
        password: password.to_string(),
        vin,
    };
    if let Ok(json) = serde_json::to_string_pretty(&creds) {
        write_private_file(credentials_path(), json);
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn env_credentials() -> Option<(String, String, Option<String>)> {
    let email = std::env::var("MM_POLESTAR_EMAIL").ok()?.trim().to_string();
    let pass = std::env::var("MM_POLESTAR_PASSWORD").ok()?.trim().to_string();
    if email.is_empty() || pass.is_empty() {
        return None;
    }
    let vin = std::env::var("MM_POLESTAR_VIN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    Some((email, pass, vin))
}

fn stored_or_env_credentials() -> Option<(String, String, Option<String>)> {
    env_credentials().or_else(load_credentials)
}

fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn collect_cookies(resp: &ureq::Response, jar: &mut HashMap<String, String>) {
    for val in resp.all("set-cookie") {
        if let Some(pair) = val.split(';').next() {
            if let Some((k, v)) = pair.split_once('=') {
                jar.insert(k.trim().to_string(), v.trim().to_string());
            }
        }
    }
}

fn cookie_header(jar: &HashMap<String, String>) -> String {
    jar.iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ")
}

fn resolve_url(base: &str, location: &str) -> String {
    if location.starts_with("http://") || location.starts_with("https://") {
        location.to_string()
    } else if location.starts_with('/') {
        format!("{base}{location}")
    } else {
        format!("{base}/{location}")
    }
}

fn extract_query_param(url: &str, key: &str) -> Option<String> {
    let query = url.split_once('?')?.1.split('#').next()?;
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(v.to_string());
            }
        }
    }
    None
}

fn extract_resume_path_from_html(html: &str) -> Option<String> {
    // Look for action="/as/<path>/resume/as/authorization.ping" or similar
    let marker = "resume/as/authorization.ping";
    let idx = html.find(marker)?;
    let prefix = &html[..idx];
    let start = prefix.rfind('"').or_else(|| prefix.rfind('\''))?;
    let path = &html[start + 1..idx + marker.len()];
    Some(path.to_string())
}

fn extract_keycloak_login_action(body: &str) -> Option<String> {
    let needle = "\"loginAction\"";
    let idx = body.find(needle)?;
    let after = &body[idx + needle.len()..];
    let colon = after.find(':')?;
    let after_colon = after[colon + 1..].trim_start();
    let rest = after_colon.strip_prefix('"')?;
    let end = rest.find('"')?;
    let raw = &rest[..end];
    let unescaped = raw.replace("\\/", "/").replace("\\u0026", "&");
    if unescaped.starts_with("http") || unescaped.starts_with('/') {
        Some(unescaped)
    } else {
        None
    }
}

fn authenticate_with_credentials(
    email: &str,
    password: &str,
    vin_override: Option<String>,
) -> Result<StoredPolestarToken, String> {
    authenticate_with_oauth(
        email,
        password,
        vin_override,
        OIDC_CLIENT_ID,
        OIDC_REDIRECT_URI,
        OIDC_SCOPE,
        true,
    )
}

fn authenticate_with_oauth(
    email: &str,
    password: &str,
    vin_override: Option<String>,
    client_id: &str,
    redirect_uri: &str,
    scope: &str,
    persist: bool,
) -> Result<StoredPolestarToken, String> {
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(15))
        .build();

    let mut rnd = [0u8; 32];
    let _ = getrandom::getrandom(&mut rnd);
    let verifier = URL_SAFE_NO_PAD.encode(rnd);
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(hasher.finalize());

    let mut state_rnd = [0u8; 32];
    let _ = getrandom::getrandom(&mut state_rnd);
    let state = URL_SAFE_NO_PAD.encode(state_rnd);

    let oidc_query = format!(
        "response_type=code&client_id={}&redirect_uri={}&scope={}&state={}&code_challenge_method=S256&code_challenge={}&response_mode=query",
        url_encode(client_id),
        url_encode(redirect_uri),
        url_encode(scope),
        url_encode(&state),
        challenge
    );

    let auth_url = format!("{OIDC_AUTH_URL}?{oidc_query}");

    let mut jar: HashMap<String, String> = HashMap::new();
    let mut current_url = auth_url;
    let mut resume_url: Option<String> = None;
    let mut is_keycloak = false;

    for _ in 0..6 {
        let mut req = agent.get(&current_url);
        let ck = cookie_header(&jar);
        if !ck.is_empty() {
            req = req.set("Cookie", &ck);
        }
        let resp = match req.call() {
            Ok(r) => r,
            Err(ureq::Error::Status(_, r)) => r,
            Err(e) => return Err(format!("Polestar auth request failed: {e}")),
        };
        collect_cookies(&resp, &mut jar);

        if let Some(loc) = resp.header("location") {
            if !loc.contains("/cb.openid") {
                if let Some(code) = extract_query_param(loc, "code") {
                    return exchange_auth_code(&agent, email, vin_override, &code, &verifier, client_id, redirect_uri, persist);
                }
            }
            let next = resolve_url(OIDC_BASE_URL, loc);
            if next.contains("resume/as/authorization.ping") {
                resume_url = Some(next);
                break;
            }
            current_url = next;
        } else {
            let body = resp.into_string().unwrap_or_default();
            if let Some(action) = extract_keycloak_login_action(&body) {
                is_keycloak = true;
                resume_url = Some(resolve_url("https://auth.polestar.com", &action));
                break;
            }
            if let Some(path) = extract_resume_path_from_html(&body) {
                resume_url = Some(resolve_url(OIDC_BASE_URL, &path));
                break;
            }
            // Fallback: extract resumePath JS variable or PingFederate path
            if let Some(idx) = body.find("/as/") {
                let tail = &body[idx..];
                if let Some(end) = tail.find(['"', '\'', ' ']) {
                    let candidate = &tail[..end];
                    if candidate.contains("resume") {
                        resume_url = Some(resolve_url(OIDC_BASE_URL, candidate));
                        break;
                    }
                }
            }
            return Err("Could not locate Polestar login resume endpoint".into());
        }
    }

    let resume_base =
        resume_url.ok_or_else(|| "Polestar login flow did not reach resume step".to_string())?;
    let post_url = if is_keycloak || resume_base.contains('?') {
        if is_keycloak {
            resume_base.clone()
        } else {
            format!("{resume_base}&{oidc_query}")
        }
    } else {
        format!("{resume_base}?{oidc_query}")
    };

    let mut req = agent.post(&post_url);
    let ck = cookie_header(&jar);
    if !ck.is_empty() {
        req = req.set("Cookie", &ck);
    }

    let resp = if is_keycloak {
        req.send_form(&[
            ("username", email),
            ("password", password),
            ("credentialId", ""),
        ])
    } else {
        req.send_form(&[("pf.username", email), ("pf.pass", password)])
    };
    let resp = match resp {
        Ok(r) => r,
        Err(ureq::Error::Status(_, r)) => r,
        Err(e) => return Err(format!("Polestar login submit failed: {e}")),
    };
    collect_cookies(&resp, &mut jar);

    let mut code_opt = resp
        .header("location")
        .filter(|loc| !loc.contains("/cb.openid"))
        .and_then(|loc| extract_query_param(loc, "code"));

    // Handle Polestar Terms & Conditions / consent confirmation redirect (?uid=...)
    if code_opt.is_none() && !is_keycloak {
        if let Some(uid) = resp
            .header("location")
            .and_then(|loc| extract_query_param(loc, "uid"))
        {
            let mut confirm_req = agent.post(&post_url);
            let ck = cookie_header(&jar);
            if !ck.is_empty() {
                confirm_req = confirm_req.set("Cookie", &ck);
            }
            let confirm_resp = match confirm_req.send_form(&[("pf.submit", "true"), ("subject", &uid)]) {
                Ok(r) => r,
                Err(ureq::Error::Status(_, r)) => r,
                Err(e) => return Err(format!("Polestar consent submit failed: {e}")),
            };
            collect_cookies(&confirm_resp, &mut jar);
            code_opt = confirm_resp
                .header("location")
                .and_then(|loc| extract_query_param(loc, "code"));
        }
    }

    // Follow up to 6 redirects through broker callback (/cb.openid) to sign-in-callback
    if code_opt.is_none() {
        let mut next_loc = resp.header("location").map(|l| resolve_url(OIDC_BASE_URL, l));
        for _ in 0..6 {
            let Some(url) = next_loc.take() else { break };
            let mut r = agent.get(&url);
            let ck = cookie_header(&jar);
            if !ck.is_empty() {
                r = r.set("Cookie", &ck);
            }
            let hop = match r.call() {
                Ok(ok) => ok,
                Err(ureq::Error::Status(_, st)) => st,
                Err(_) => break,
            };
            collect_cookies(&hop, &mut jar);
            if let Some(loc) = hop.header("location") {
                if !loc.contains("/cb.openid") {
                    if let Some(c) = extract_query_param(loc, "code") {
                        code_opt = Some(c);
                        break;
                    }
                }
                next_loc = Some(resolve_url(OIDC_BASE_URL, loc));
            }
        }
    }

    if code_opt.is_none() && resp.header("location").is_none() {
        let body = resp.into_string().unwrap_or_default();
        if body.contains("ERR001") {
            return Err("Invalid Polestar email or password (ERR001)".into());
        }
    }

    let code = code_opt.ok_or_else(|| {
        "Polestar login failed (check email/password or 2FA requirement)".to_string()
    })?;

    exchange_auth_code(&agent, email, vin_override, &code, &verifier, client_id, redirect_uri, persist)
}

fn exchange_auth_code(
    agent: &ureq::Agent,
    email: &str,
    vin_override: Option<String>,
    code: &str,
    verifier: &str,
    client_id: &str,
    redirect_uri: &str,
    persist: bool,
) -> Result<StoredPolestarToken, String> {
    let resp = agent
        .post(OIDC_TOKEN_URL)
        .send_form(&[
            ("grant_type", "authorization_code"),
            ("client_id", client_id),
            ("code", code),
            ("redirect_uri", redirect_uri),
            ("code_verifier", verifier),
        ])
        .map_err(|e| format!("Polestar token exchange failed: {e}"))?;

    let val: serde_json::Value = resp
        .into_json()
        .map_err(|e| format!("Polestar token JSON error: {e}"))?;

    let access_token = val["access_token"]
        .as_str()
        .ok_or_else(|| "Missing access_token in Polestar response".to_string())?
        .to_string();
    let refresh_token = val["refresh_token"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    let expires_in = val["expires_in"].as_u64().unwrap_or(300);

    let tok = StoredPolestarToken {
        email: email.to_string(),
        vin: vin_override,
        access_token,
        refresh_token,
        expires_at: now_secs() + expires_in.saturating_sub(30),
        client_id: Some(client_id.to_string()),
    };
    if persist {
        save_token(&tok);
    }
    Ok(tok)
}

fn refresh_access_token(tok: &StoredPolestarToken) -> Result<StoredPolestarToken, String> {
    if tok.refresh_token.is_empty() {
        return Err("No refresh token available".into());
    }
    let resp = ureq::post(OIDC_TOKEN_URL)
        .timeout(Duration::from_secs(12))
        .send_form(&[
            ("grant_type", "refresh_token"),
            ("client_id", OIDC_CLIENT_ID),
            ("refresh_token", tok.refresh_token.as_str()),
        ])
        .map_err(|e| format!("Polestar token refresh failed: {e}"))?;

    let val: serde_json::Value = resp
        .into_json()
        .map_err(|e| format!("Polestar refresh JSON error: {e}"))?;

    let access_token = val["access_token"]
        .as_str()
        .ok_or_else(|| "Missing access_token on refresh".to_string())?
        .to_string();
    let refresh_token = val["refresh_token"]
        .as_str()
        .map(|s| s.to_string())
        .unwrap_or_else(|| tok.refresh_token.clone());
    let expires_in = val["expires_in"].as_u64().unwrap_or(300);

    let updated = StoredPolestarToken {
        email: tok.email.clone(),
        vin: tok.vin.clone(),
        access_token,
        refresh_token,
        expires_at: now_secs() + expires_in.saturating_sub(30),
        client_id: Some(OIDC_CLIENT_ID.to_string()),
    };
    save_token(&updated);
    Ok(updated)
}

fn ensure_valid_token() -> Result<Option<StoredPolestarToken>, String> {
    if let Some(tok) = load_token() {
        if tok.client_id.as_deref() == Some(OIDC_CLIENT_ID) {
            // Refresh proactively 60s before expiry so rotating refresh tokens stay fresh
            if now_secs() + 60 < tok.expires_at {
                return Ok(Some(tok));
            }
            match refresh_access_token(&tok) {
                Ok(refreshed) => return Ok(Some(refreshed)),
                Err(e) => {
                    // If env or saved credentials exist, try re-authenticating transparently
                    if let Some((email, pass, vin)) = stored_or_env_credentials() {
                        let fresh = authenticate_with_credentials(&email, &pass, vin)?;
                        return Ok(Some(fresh));
                    }
                    return Err(e);
                }
            }
        }
    }

    if let Some((email, pass, vin)) = stored_or_env_credentials() {
        let fresh = authenticate_with_credentials(&email, &pass, vin)?;
        return Ok(Some(fresh));
    }

    Ok(None)
}

/// Proactively refresh the stored Polestar OAuth token in the background
/// so rotating refresh tokens do not expire when no UI client is polling.
pub fn keep_token_fresh() {
    static LAST_FAILED_EXPIRES_AT: std::sync::atomic::AtomicU64 =
        std::sync::atomic::AtomicU64::new(0);
    let current_exp = load_token().map(|t| t.expires_at).unwrap_or(0);
    if current_exp != 0
        && LAST_FAILED_EXPIRES_AT.load(std::sync::atomic::Ordering::Relaxed) == current_exp
    {
        return;
    }
    match ensure_valid_token() {
        Ok(_) => {
            LAST_FAILED_EXPIRES_AT.store(0, std::sync::atomic::Ordering::Relaxed);
        }
        Err(err) => {
            if current_exp != 0 {
                LAST_FAILED_EXPIRES_AT.store(current_exp, std::sync::atomic::Ordering::Relaxed);
            }
            eprintln!("[polestar] background token refresh failed: {err}");
        }
    }
}

fn graphql_query(
    access_token: &str,
    operation_name: &str,
    query: &str,
    variables: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let payload = serde_json::json!({
        "operationName": operation_name,
        "variables": variables,
        "query": query,
    });

    let resp = ureq::post(GRAPHQL_URL)
        .timeout(Duration::from_secs(12))
        .set("Content-Type", "application/json")
        .set("Authorization", &format!("Bearer {access_token}"))
        .send_json(payload)
        .map_err(|e| format!("Polestar GraphQL error: {e}"))?;

    let val: serde_json::Value = resp
        .into_json()
        .map_err(|e| format!("Polestar GraphQL JSON error: {e}"))?;

    if let Some(errs) = val.get("errors").and_then(|e| e.as_array()) {
        if !errs.is_empty() {
            let msg = errs[0]["message"]
                .as_str()
                .unwrap_or("GraphQL query returned errors");
            return Err(msg.to_string());
        }
    }

    Ok(val)
}

fn format_charging_status(raw: &str) -> String {
    let normalized = raw
        .trim_start_matches("CHARGING_STATUS_V2_")
        .trim_start_matches("CHARGING_STATUS_");
    match normalized {
        "CHARGING" => "Charging".into(),
        "DONE" | "COMPLETED" => "Complete".into(),
        "IDLE" | "NOT_CHARGING" | "DISCHARGING" => "Parked".into(),
        "SCHEDULED" => "Scheduled".into(),
        "FAULT" | "ERROR" => "Fault".into(),
        "UNSPECIFIED" | "" => "Connected".into(),
        other => other.replace('_', " "),
    }
}

fn fetch_live_status(tok: &StoredPolestarToken) -> Result<PolestarStatus, String> {
    let cars_query = "query getCars { getConsumerCarsV2 { vin internalVehicleIdentifier modelYear registrationNo } }";
    let cars_val = graphql_query(
        &tok.access_token,
        "getCars",
        cars_query,
        serde_json::json!({}),
    )?;

    let cars = cars_val["data"]["getConsumerCarsV2"]
        .as_array()
        .ok_or_else(|| "No vehicles found on Polestar account".to_string())?;

    if cars.is_empty() {
        return Err("No vehicles found on Polestar account".into());
    }

    let selected = if let Some(ref target_vin) = tok.vin {
        cars.iter()
            .find(|c| c["vin"].as_str() == Some(target_vin.as_str()))
            .unwrap_or(&cars[0])
    } else {
        &cars[0]
    };

    let vin = selected["vin"]
        .as_str()
        .ok_or_else(|| "Vehicle VIN missing".to_string())?
        .to_string();

    let model_name = match selected["modelYear"].as_u64() {
        Some(yr) => format!("Polestar 2 ({yr})"),
        None => "Polestar 2".to_string(),
    };
    let exterior_color = None;

    let telematics_v2_query = "query CarTelematicsV2($vins: [String!]!) { carTelematicsV2(vins: $vins) { battery { vin batteryChargeLevelPercentage chargingStatusV2 estimatedChargingTimeToFullMinutes estimatedDistanceToEmptyKm } odometer { vin odometerMeters } health { daysToService distanceToServiceKm serviceWarning brakeFluidLevelWarning engineCoolantLevelWarning oilLevelWarning } } }";
    let telematics_min_query = "query CarTelematicsV2($vins: [String!]!) { carTelematicsV2(vins: $vins) { battery { vin batteryChargeLevelPercentage estimatedChargingTimeToFullMinutes estimatedDistanceToEmptyKm } odometer { vin odometerMeters } } }";

    let tele_val = match graphql_query(
        &tok.access_token,
        "CarTelematicsV2",
        telematics_v2_query,
        serde_json::json!({ "vins": [&vin] }),
    ) {
        Ok(v) => v,
        Err(_) => graphql_query(
            &tok.access_token,
            "CarTelematicsV2",
            telematics_min_query,
            serde_json::json!({ "vins": [&vin] }),
        )?,
    };

    let battery = &tele_val["data"]["carTelematicsV2"]["battery"][0];
    let odometer = &tele_val["data"]["carTelematicsV2"]["odometer"][0];
    let health = &tele_val["data"]["carTelematicsV2"]["health"][0];

    let battery_pct = battery["batteryChargeLevelPercentage"]
        .as_u64()
        .or_else(|| battery["batteryChargeLevelPercentage"].as_f64().map(|f| f.round() as u64))
        .map(|v| v as u32);

    let range_km = battery["estimatedDistanceToEmptyKm"]
        .as_u64()
        .or_else(|| battery["estimatedDistanceToEmptyKm"].as_f64().map(|f| f.round() as u64))
        .map(|v| v as u32);

    let time_to_full_min = battery["estimatedChargingTimeToFullMinutes"]
        .as_u64()
        .filter(|m| *m > 0)
        .map(|m| m as u32);

    let charger_connected = battery["chargerConnectionStatus"].as_str().and_then(|s| {
        let up = s.to_uppercase();
        if up.contains("DISCONNECTED") {
            Some(false)
        } else if up.contains("CONNECTED") {
            Some(true)
        } else {
            None
        }
    });

    let charging_status_raw = battery["chargingStatusV2"]
        .as_str()
        .or_else(|| battery["chargingStatus"].as_str())
        .unwrap_or("");
    let mut charging_status = if !charging_status_raw.is_empty() {
        format_charging_status(charging_status_raw)
    } else if time_to_full_min.is_some() {
        "Charging".into()
    } else {
        "Connected".into()
    };
    if charging_status == "Parked" || charging_status == "Connected" {
        if charger_connected == Some(true) {
            charging_status = "Complete".into();
        } else if charger_connected == Some(false) {
            charging_status = "Unplugged".into();
        }
    }

    let charging_power_kw = None;
    let avg_consumption_kwh_per_100km = battery["averageEnergyConsumptionKwhPer100Km"]
        .as_f64()
        .filter(|v| *v > 0.0 && *v < 100.0)
        .map(|v| (v * 10.0).round() as f32 / 10.0);

    let odometer_km = odometer["odometerMeters"]
        .as_f64()
        .map(|m| (m / 1000.0).round() as u32);

    let days_to_service = health["daysToService"].as_u64().map(|v| v as u32);
    let distance_to_service_km = health["distanceToServiceKm"].as_u64().map(|v| v as u32);
    let warning_fields = [
        ("Service", health["serviceWarning"].as_str()),
        ("Brake Fluid", health["brakeFluidLevelWarning"].as_str()),
        ("Coolant", health["engineCoolantLevelWarning"].as_str()),
        ("Oil", health["oilLevelWarning"].as_str()),
    ];
    let active_warnings: Vec<String> = warning_fields
        .into_iter()
        .filter_map(|(label, val)| {
            let s = val?.trim();
            let up = s.to_uppercase();
            if s.is_empty() || up.contains("NO_WARNING") || up == "NONE" || up == "OK" {
                None
            } else {
                Some(format!("{label}: {}", s.replace('_', " ")))
            }
        })
        .collect();
    let service_warning = if active_warnings.is_empty() {
        None
    } else {
        Some(active_warnings.join(" · "))
    };

    Ok(PolestarStatus {
        configured: true,
        connected: true,
        email: Some(tok.email.clone()),
        vin,
        model: model_name,
        battery_pct,
        range_km,
        charging_status,
        charger_connected,
        charging_power_kw,
        time_to_full_min,
        odometer_km,
        avg_consumption_kwh_per_100km,
        days_to_service,
        distance_to_service_km,
        service_warning,
        exterior_color,
        latitude: None,
        longitude: None,
        location_address: None,
        exterior: None,
        climate: None,
        battery_preconditioning: battery_precond_state().lock().map(|g| *g).unwrap_or(false),
        departure: load_active_departure(),
        error: None,
        updated_at: now_secs(),
    })
}

pub fn get_status(force_refresh: bool) -> PolestarStatus {
    if !force_refresh {
        if let Ok(guard) = status_cache().lock() {
            if let Some(cached) = guard.as_ref() {
                if now_secs().saturating_sub(cached.fetched_at) < CACHE_TTL_SECS {
                    return cached.status.clone();
                }
            }
        }
    }

    let cached_email = load_token().map(|t| t.email);
    let has_env = stored_or_env_credentials().is_some();
    let has_tok = cached_email.is_some();

    let status = match ensure_valid_token() {
        Ok(Some(tok)) => match fetch_live_status(&tok) {
            Ok(st) => st,
            Err(e) => PolestarStatus {
                configured: true,
                connected: false,
                email: Some(tok.email),
                error: Some(e),
                ..Default::default()
            },
        },
        Ok(None) => PolestarStatus {
            configured: has_env || has_tok,
            connected: false,
            email: cached_email,
            ..Default::default()
        },
        Err(e) => PolestarStatus {
            configured: has_env || has_tok,
            connected: false,
            email: cached_email,
            error: Some(e),
            ..Default::default()
        },
    };

    if status.connected {
        if let Ok(mut guard) = status_cache().lock() {
            *guard = Some(CachedState {
                status: status.clone(),
                fetched_at: now_secs(),
            });
        }
    }

    status
}

pub fn connect_polestar(
    email: &str,
    password: &str,
    vin: Option<String>,
) -> Result<PolestarStatus, String> {
    let clean_email = email.trim();
    let tok = authenticate_with_credentials(clean_email, password, vin.clone())?;
    save_credentials(clean_email, password, vin);
    let status = fetch_live_status(&tok)?;
    if let Ok(mut guard) = status_cache().lock() {
        *guard = Some(CachedState {
            status: status.clone(),
            fetched_at: now_secs(),
        });
    }
    Ok(status)
}

pub fn disconnect_polestar() {
    let _ = std::fs::remove_file(token_path());
    let _ = std::fs::remove_file(credentials_path());
    save_active_departure(None);
    if let Ok(mut guard) = status_cache().lock() {
        *guard = None;
    }
}

// --- C3 gRPC Location Support ---

#[derive(Clone, Default)]
struct RawBytesCodec;

#[derive(Clone, Default)]
struct RawBytesEncoder;

#[derive(Clone, Default)]
struct RawBytesDecoder;

impl tonic::codec::Encoder for RawBytesEncoder {
    type Item = Vec<u8>;
    type Error = tonic::Status;

    fn encode(
        &mut self,
        item: Self::Item,
        dst: &mut tonic::codec::EncodeBuf<'_>,
    ) -> Result<(), Self::Error> {
        use bytes::BufMut;
        dst.put_slice(&item);
        Ok(())
    }
}

impl tonic::codec::Decoder for RawBytesDecoder {
    type Item = Vec<u8>;
    type Error = tonic::Status;

    fn decode(
        &mut self,
        src: &mut tonic::codec::DecodeBuf<'_>,
    ) -> Result<Option<Self::Item>, Self::Error> {
        use bytes::Buf;
        if !src.has_remaining() {
            return Ok(None);
        }
        let len = src.remaining();
        let mut buf = vec![0u8; len];
        src.copy_to_slice(&mut buf);
        Ok(Some(buf))
    }
}

impl tonic::codec::Codec for RawBytesCodec {
    type Encode = Vec<u8>;
    type Decode = Vec<u8>;
    type Encoder = RawBytesEncoder;
    type Decoder = RawBytesDecoder;

    fn encoder(&mut self) -> Self::Encoder {
        RawBytesEncoder
    }

    fn decoder(&mut self) -> Self::Decoder {
        RawBytesDecoder
    }
}

fn encode_vin_proto(vin: &str) -> Vec<u8> {
    let b = vin.as_bytes();
    let mut out = Vec::with_capacity(2 + b.len());
    out.push(0x0a); // field 1, wire type 2 (length-delimited)
    let mut len = b.len();
    while len >= 0x80 {
        out.push(((len & 0x7f) as u8) | 0x80);
        len >>= 7;
    }
    out.push(len as u8);
    out.extend_from_slice(b);
    out
}

#[derive(Debug)]
#[allow(dead_code)]
enum ProtoVal<'a> {
    Varint(u64),
    Fixed64(u64),
    Bytes(&'a [u8]),
    Fixed32(u32),
}

fn read_varint(buf: &[u8], pos: &mut usize) -> Option<u64> {
    let mut val = 0u64;
    let mut shift = 0u32;
    while *pos < buf.len() {
        let b = buf[*pos];
        *pos += 1;
        val |= ((b & 0x7f) as u64) << shift;
        if b & 0x80 == 0 {
            return Some(val);
        }
        shift += 7;
        if shift >= 64 {
            return None;
        }
    }
    None
}

fn decode_proto_all_fields(buf: &[u8]) -> Vec<(u32, ProtoVal<'_>)> {
    let mut list = Vec::new();
    let mut pos = 0;
    while pos < buf.len() {
        let Some(tag) = read_varint(buf, &mut pos) else {
            break;
        };
        let field = (tag >> 3) as u32;
        let wire = (tag & 0x07) as u8;
        match wire {
            0 => {
                if let Some(v) = read_varint(buf, &mut pos) {
                    list.push((field, ProtoVal::Varint(v)));
                } else {
                    break;
                }
            }
            1 => {
                if pos + 8 <= buf.len() {
                    let v = u64::from_le_bytes(buf[pos..pos + 8].try_into().unwrap());
                    pos += 8;
                    list.push((field, ProtoVal::Fixed64(v)));
                } else {
                    break;
                }
            }
            2 => {
                if let Some(len) = read_varint(buf, &mut pos) {
                    let len = len as usize;
                    if pos + len <= buf.len() {
                        list.push((field, ProtoVal::Bytes(&buf[pos..pos + len])));
                        pos += len;
                    } else {
                        break;
                    }
                } else {
                    break;
                }
            }
            5 => {
                if pos + 4 <= buf.len() {
                    let v = u32::from_le_bytes(buf[pos..pos + 4].try_into().unwrap());
                    pos += 4;
                    list.push((field, ProtoVal::Fixed32(v)));
                } else {
                    break;
                }
            }
            _ => break,
        }
    }
    list
}

fn decode_proto_fields(buf: &[u8]) -> HashMap<u32, ProtoVal<'_>> {
    let mut map = HashMap::new();
    for (field, val) in decode_proto_all_fields(buf) {
        map.insert(field, val);
    }
    map
}

fn as_f64(val: Option<&ProtoVal<'_>>) -> Option<f64> {
    match val? {
        ProtoVal::Fixed64(bits) => Some(f64::from_bits(*bits)),
        ProtoVal::Fixed32(bits) => Some(f32::from_bits(*bits) as f64),
        _ => None,
    }
}

fn parse_compact_location(buf: &[u8]) -> Option<(f64, f64)> {
    let fields = decode_proto_fields(buf);
    let lon = as_f64(fields.get(&1))?;
    let lat = as_f64(fields.get(&2))?;
    if lat == 0.0 && lon == 0.0 {
        return None;
    }
    Some((lat, lon))
}

fn parse_location_proto(buf: &[u8]) -> Option<(f64, f64)> {
    let fields = decode_proto_fields(buf);
    if let Some(ProtoVal::Bytes(nested)) = fields.get(&5) {
        if let Some(coords) = parse_compact_location(nested) {
            return Some(coords);
        }
    }
    if let Some(ProtoVal::Bytes(nested)) = fields.get(&2) {
        if let Some(coords) = parse_compact_location(nested) {
            return Some(coords);
        }
    }
    if let (Some(lon), Some(lat)) = (as_f64(fields.get(&2)), as_f64(fields.get(&3))) {
        if lat != 0.0 || lon != 0.0 {
            return Some((lat, lon));
        }
    }
    None
}

fn c3_endpoint_cache() -> &'static Mutex<Option<(String, u16)>> {
    static C3_CACHE: OnceLock<Mutex<Option<(String, u16)>>> = OnceLock::new();
    C3_CACHE.get_or_init(|| Mutex::new(None))
}

fn discover_c3_endpoint_sync(access_token: &str) -> Result<(String, u16), String> {
    if let Ok(guard) = c3_endpoint_cache().lock() {
        if let Some(ep) = guard.as_ref() {
            return Ok(ep.clone());
        }
    }

    let resp = ureq::get(C3_DISCOVERY_URL)
        .timeout(Duration::from_secs(12))
        .set("Authorization", &format!("Bearer {access_token}"))
        .set("Accept", C3_ACCEPT_HEADER)
        .call()
        .map_err(|e| format!("C3 discovery failed: {e}"))?;

    let val: serde_json::Value = resp
        .into_json()
        .map_err(|e| format!("C3 discovery JSON error: {e}"))?;

    let host = val["c3"]["grpcHost"]
        .as_str()
        .ok_or_else(|| "C3 discovery missing grpcHost".to_string())?
        .to_string();
    let port = val["c3"]["grpcPort"].as_u64().unwrap_or(443) as u16;

    if let Ok(mut guard) = c3_endpoint_cache().lock() {
        *guard = Some((host.clone(), port));
    }
    Ok((host, port))
}

fn battery_precond_state() -> &'static Mutex<bool> {
    static STATE: OnceLock<Mutex<bool>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(false))
}

fn push_varint(out: &mut Vec<u8>, mut v: u64) {
    while v >= 0x80 {
        out.push(((v & 0x7f) as u8) | 0x80);
        v >>= 7;
    }
    out.push(v as u8);
}

fn push_len_field(out: &mut Vec<u8>, field: u32, bytes: &[u8]) {
    push_varint(out, ((field as u64) << 3) | 2);
    push_varint(out, bytes.len() as u64);
    out.extend_from_slice(bytes);
}

/// Encodes `GetExteriorRequest` / `GetParkingClimatizationRequest` (`1: id=""`, `2: vin=vin`).
fn encode_get_state_proto(vin: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + vin.len());
    push_len_field(&mut out, 2, vin.as_bytes());
    out
}

/// Encodes `{ 1: InvocationRequest { 1: vin } }`.
fn encode_invocation_wrapper(vin: &str) -> Vec<u8> {
    let inner = encode_vin_proto(vin);
    let mut out = Vec::with_capacity(2 + inner.len());
    push_len_field(&mut out, 1, &inner);
    out
}

/// Encodes `ClimatizationStartRequest` (`1: request`, `2: start`, `3: compartment_temperature_celsius`).
fn encode_climatization_start(vin: &str, start: bool, temp_c: f32) -> Vec<u8> {
    let mut out = encode_invocation_wrapper(vin);
    push_varint(&mut out, (2 << 3) | 0);
    push_varint(&mut out, if start { 1 } else { 0 });
    push_varint(&mut out, (3 << 3) | 5);
    out.extend_from_slice(&temp_c.to_le_bytes());
    out
}

fn map_open_status(val: Option<&ProtoVal<'_>>) -> String {
    match val {
        Some(ProtoVal::Varint(1)) => "open".into(),
        Some(ProtoVal::Varint(2)) => "closed".into(),
        Some(ProtoVal::Varint(3)) => "ajar".into(),
        _ => "unknown".into(),
    }
}

fn map_lock_status(val: Option<&ProtoVal<'_>>) -> String {
    match val {
        Some(ProtoVal::Varint(1)) => "unlocked".into(),
        Some(ProtoVal::Varint(2)) => "locked".into(),
        _ => "unknown".into(),
    }
}

fn parse_exterior_response(buf: &[u8]) -> Option<PolestarExteriorStatus> {
    let outer = decode_proto_fields(buf);
    let inner_bytes = match outer.get(&3) {
        Some(ProtoVal::Bytes(b)) => *b,
        _ => return None,
    };
    let f = decode_proto_fields(inner_bytes);
    Some(PolestarExteriorStatus {
        central_lock: map_lock_status(f.get(&2)),
        front_left_door: map_open_status(f.get(&3)),
        front_right_door: map_open_status(f.get(&4)),
        rear_left_door: map_open_status(f.get(&5)),
        rear_right_door: map_open_status(f.get(&6)),
        front_left_window: map_open_status(f.get(&7)),
        front_right_window: map_open_status(f.get(&8)),
        rear_left_window: map_open_status(f.get(&9)),
        rear_right_window: map_open_status(f.get(&10)),
        hood: map_open_status(f.get(&11)),
        tailgate: map_open_status(f.get(&12)),
        sunroof: map_open_status(f.get(&14)),
    })
}

fn parse_climate_response(buf: &[u8]) -> Option<PolestarClimateStatus> {
    let outer = decode_proto_fields(buf);
    let inner_bytes = match outer.get(&3) {
        Some(ProtoVal::Bytes(b)) => *b,
        _ => return None,
    };
    let f = decode_proto_fields(inner_bytes);
    let running_status = match f.get(&2) {
        Some(ProtoVal::Varint(1)) => "on",
        Some(ProtoVal::Varint(2)) => "off",
        Some(ProtoVal::Varint(3)) => "pending",
        _ => "unknown",
    }
    .to_string();
    let runtime_left_min = match f.get(&3) {
        Some(ProtoVal::Varint(v)) if *v > 0 => Some(*v as i32),
        _ => None,
    };
    let current_temp_c = as_f64(f.get(&7)).map(|v| v as f32).filter(|v| *v > -60.0 && *v < 90.0);
    let target_temp_c = as_f64(f.get(&8)).map(|v| v as f32).filter(|v| *v > 0.0 && *v < 40.0);
    Some(PolestarClimateStatus {
        running_status,
        runtime_left_min,
        current_temp_c,
        target_temp_c,
    })
}

fn parse_invocation_response(buf: &[u8]) -> InvocationResult {
    let outer = decode_proto_fields(buf);
    let inner_bytes = match outer.get(&1) {
        Some(ProtoVal::Bytes(b)) => *b,
        _ => {
            return InvocationResult {
                ok: true,
                status: "SENT".into(),
                message: None,
                id: None,
            }
        }
    };
    let f = decode_proto_fields(inner_bytes);
    let id = match f.get(&1) {
        Some(ProtoVal::Bytes(b)) => Some(String::from_utf8_lossy(b).to_string()),
        _ => None,
    };
    let status_code = match f.get(&3) {
        Some(ProtoVal::Varint(v)) => *v,
        _ => 0,
    };
    let status = match status_code {
        1 => "SENT",
        2 => "CAR_OFFLINE",
        3 => "DELIVERED",
        4 => "DELIVERY_TIMEOUT",
        5 => "SUCCESS",
        6 => "RESPONSE_TIMEOUT",
        7 => "UNKNOWN_CAR_ERROR",
        8 => "NOT_ALLOWED_PRIVACY_ENABLED",
        9 => "NOT_ALLOWED_WRONG_USAGE_MODE",
        10 => "INVOCATION_SPECIFIC_ERROR",
        11 => "NOT_ALLOWED_CONFLICTING_INVOCATION",
        _ => "UNKNOWN_ERROR",
    }
    .to_string();
    let message = match f.get(&4) {
        Some(ProtoVal::Bytes(b)) if !b.is_empty() => Some(String::from_utf8_lossy(b).to_string()),
        _ => None,
    };
    let ok = matches!(status_code, 1 | 3 | 5);
    InvocationResult { ok, status, message, id }
}

async fn connect_c3_channel(access_token: &str) -> Result<tonic::transport::Channel, String> {
    let tok_owned = access_token.to_string();
    let (host, port) = tokio::task::spawn_blocking(move || discover_c3_endpoint_sync(&tok_owned))
        .await
        .map_err(|e| format!("C3 discovery join error: {e}"))??;
    let uri = format!("https://{host}:{port}");
    let tls = tonic::transport::ClientTlsConfig::new().with_native_roots();
    let endpoint = tonic::transport::Endpoint::from_shared(uri)
        .and_then(|ep| ep.user_agent(GRPC_USER_AGENT))
        .and_then(|ep| ep.tls_config(tls))
        .map_err(|e| format!("C3 endpoint error: {e}"))?
        .connect_timeout(Duration::from_secs(10));
    endpoint.connect().await.map_err(|e| format!("C3 connect failed: {e}"))
}

async fn prepare_c3_grpc(
    channel: tonic::transport::Channel,
    access_token: &str,
    vin: &str,
    path: &'static str,
    payload: Vec<u8>,
) -> Result<
    (
        tonic::client::Grpc<tonic::transport::Channel>,
        tonic::Request<Vec<u8>>,
        http::uri::PathAndQuery,
    ),
    String,
> {
    let mut client = tonic::client::Grpc::new(channel);
    client
        .ready()
        .await
        .map_err(|e| format!("gRPC channel not ready: {e}"))?;

    let mut req = tonic::Request::new(payload);
    let auth_val: tonic::metadata::MetadataValue<_> = format!("Bearer {access_token}")
        .parse()
        .map_err(|e| format!("Invalid auth metadata: {e}"))?;
    let vin_val: tonic::metadata::MetadataValue<_> = vin
        .parse()
        .map_err(|e| format!("Invalid vin metadata: {e}"))?;
    req.metadata_mut().insert("authorization", auth_val);
    req.metadata_mut().insert("vin", vin_val);

    let path_uri: http::uri::PathAndQuery = path
        .parse()
        .map_err(|e| format!("Invalid gRPC path: {e}"))?;
    Ok((client, req, path_uri))
}

async fn c3_unary_call(
    channel: tonic::transport::Channel,
    access_token: &str,
    vin: &str,
    path: &'static str,
    payload: Vec<u8>,
) -> Result<Vec<u8>, String> {
    let (mut client, req, path_uri) =
        prepare_c3_grpc(channel, access_token, vin, path, payload).await?;
    let resp = tokio::time::timeout(
        Duration::from_secs(15),
        client.unary(req, path_uri, RawBytesCodec),
    )
    .await
    .map_err(|_| format!("gRPC {path} timed out"))?
    .map_err(|e| format!("gRPC {path} failed: {e}"))?;

    Ok(resp.into_inner())
}

async fn c3_server_stream_first(
    channel: tonic::transport::Channel,
    access_token: &str,
    vin: &str,
    path: &'static str,
    payload: Vec<u8>,
) -> Result<Vec<u8>, String> {
    let (mut client, req, path_uri) =
        prepare_c3_grpc(channel, access_token, vin, path, payload).await?;
    let resp = tokio::time::timeout(
        Duration::from_secs(10),
        client.server_streaming(req, path_uri, RawBytesCodec),
    )
    .await
    .map_err(|_| format!("gRPC {path} timed out"))?
    .map_err(|e| format!("gRPC {path} failed: {e}"))?;

    let mut stream = resp.into_inner();
    let first = tokio::time::timeout(Duration::from_secs(10), stream.message())
        .await
        .map_err(|_| format!("gRPC {path} stream timed out"))?
        .map_err(|e| format!("gRPC {path} stream error: {e}"))?;
    first.ok_or_else(|| format!("gRPC {path} returned empty stream"))
}

/// Calls a server-streaming Chronos mutation RPC (`SetTimers` / `DeleteTimer`) and
/// drains status frames until the server closes the stream or a terminal status arrives.
async fn c3_server_stream_until_done(
    channel: tonic::transport::Channel,
    access_token: &str,
    vin: &str,
    path: &'static str,
    payload: Vec<u8>,
) -> Result<Vec<u8>, String> {
    let (mut client, req, path_uri) =
        prepare_c3_grpc(channel, access_token, vin, path, payload).await?;
    let resp = tokio::time::timeout(
        Duration::from_secs(10),
        client.server_streaming(req, path_uri, RawBytesCodec),
    )
    .await
    .map_err(|_| format!("gRPC {path} timed out"))?
    .map_err(|e| format!("gRPC {path} failed: {e}"))?;

    let mut stream = resp.into_inner();
    let mut last: Option<Vec<u8>> = None;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(18);
    loop {
        let now = tokio::time::Instant::now();
        if now >= deadline {
            break;
        }
        let rem = deadline - now;
        match tokio::time::timeout(rem, stream.message()).await {
            Ok(Ok(Some(msg))) => {
                let parsed = parse_chronos_status_response(&msg);
                eprintln!(
                    "[polestar] {path} frame: status={} ok={} msg={:?}",
                    parsed.status, parsed.ok, parsed.message
                );
                let terminal = matches!(
                    parsed.status.as_str(),
                    "SYNCED" | "CAR_OFFLINE" | "CAR_ERROR" | "ERROR" | "REPLACED" | "UNKNOWN_ERROR"
                );
                last = Some(msg);
                if terminal {
                    break;
                }
            }
            Ok(Ok(None)) => break,
            Ok(Err(e)) => {
                if last.is_some() {
                    break;
                }
                return Err(format!("gRPC {path} stream error: {e}"));
            }
            Err(_) => break,
        }
    }
    last.ok_or_else(|| format!("gRPC {path} returned empty stream"))
}

async fn grpc_location_call(
    channel: tonic::transport::Channel,
    access_token: &str,
    vin: &str,
    path: &'static str,
) -> Result<Option<(f64, f64)>, String> {
    let bytes = c3_unary_call(channel, access_token, vin, path, encode_vin_proto(vin)).await?;
    Ok(parse_location_proto(&bytes))
}

fn geocode_cache() -> &'static Mutex<HashMap<String, String>> {
    static GEO_CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    GEO_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn reverse_geocode_sync(lat: f64, lon: f64) -> Option<String> {
    let key = format!("{lat:.4},{lon:.4}");
    if let Ok(guard) = geocode_cache().lock() {
        if let Some(cached) = guard.get(&key) {
            return Some(cached.clone());
        }
    }

    let url = format!(
        "https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat={lat}&lon={lon}&zoom=18&addressdetails=1&layer=address"
    );
    let resp = ureq::get(&url)
        .timeout(Duration::from_secs(6))
        .set("User-Agent", "mm-dashboard/0.1 (home-dashboard)")
        .call()
        .ok()?;

    let val: serde_json::Value = resp.into_json().ok()?;
    let addr = &val["address"];
    let road = addr["road"]
        .as_str()
        .or_else(|| addr["pedestrian"].as_str())
        .or_else(|| addr["footway"].as_str())
        .or_else(|| addr["residential"].as_str())
        .or_else(|| addr["suburb"].as_str())
        .or_else(|| addr["city"].as_str())
        .or_else(|| addr["town"].as_str())
        .or_else(|| addr["village"].as_str());

    let formatted = match (road, addr["house_number"].as_str()) {
        (Some(r), Some(num)) => format!("{r} {num}"),
        (Some(r), None) => r.to_string(),
        (None, _) => val["display_name"]
            .as_str()?
            .split(',')
            .take(2)
            .collect::<Vec<_>>()
            .join(",")
            .trim()
            .to_string(),
    };

    if let Ok(mut guard) = geocode_cache().lock() {
        guard.insert(key, formatted.clone());
    }
    Some(formatted)
}

pub async fn enrich_with_location(status: &mut PolestarStatus) {
    if !status.connected || status.vin.is_empty() {
        return;
    }
    if let Ok(guard) = battery_precond_state().lock() {
        status.battery_preconditioning = *guard;
    }
    status.departure = load_active_departure();
    let need_location = status.latitude.is_none() || status.longitude.is_none() || status.location_address.is_none();
    let need_exterior = status.exterior.is_none();
    let need_climate = status.climate.as_ref().map(|c| c.running_status == "pending").unwrap_or(true);
    if !need_location && !need_exterior && !need_climate {
        return;
    }

    let tok = match tokio::task::spawn_blocking(ensure_valid_token).await {
        Ok(Ok(Some(t))) => t,
        _ => return,
    };

    let Ok(channel) = connect_c3_channel(&tok.access_token).await else {
        return;
    };

    if need_location {
        let coords = match grpc_location_call(
            channel.clone(),
            &tok.access_token,
            &status.vin,
            "/dtlinternet.DtlInternetService/GetLastKnownLocation",
        )
        .await
        {
            Ok(Some(c)) => Some(c),
            _ => grpc_location_call(
                channel.clone(),
                &tok.access_token,
                &status.vin,
                "/dtlinternet.DtlInternetService/GetLastParkedLocation",
            )
            .await
            .ok()
            .flatten(),
        };

        if let Some((lat, lon)) = coords {
            status.latitude = Some(lat);
            status.longitude = Some(lon);
            let address = tokio::task::spawn_blocking(move || reverse_geocode_sync(lat, lon))
                .await
                .ok()
                .flatten();
            status.location_address = address;
        }
    }

    if need_exterior {
        if let Ok(bytes) = c3_unary_call(
            channel.clone(),
            &tok.access_token,
            &status.vin,
            "/services.vehiclestates.exterior.ExteriorService/GetLatestExterior",
            encode_get_state_proto(&status.vin),
        )
        .await
        {
            status.exterior = parse_exterior_response(&bytes);
        }
    }

    if need_climate {
        if let Ok(bytes) = c3_unary_call(
            channel,
            &tok.access_token,
            &status.vin,
            "/services.vehiclestates.parkingclimatization.ParkingClimatizationService/GetLatestParkingClimatization",
            encode_get_state_proto(&status.vin),
        )
        .await
        {
            status.climate = parse_climate_response(&bytes);
        }
    }

    if let Ok(mut guard) = status_cache().lock() {
        if let Some(cached) = guard.as_mut() {
            cached.status.latitude = status.latitude;
            cached.status.longitude = status.longitude;
            cached.status.location_address = status.location_address.clone();
            cached.status.exterior = status.exterior.clone();
            cached.status.climate = status.climate.clone();
            cached.status.battery_preconditioning = status.battery_preconditioning;
            cached.status.departure = status.departure.clone();
        }
    }
}

fn cmd_token_cache() -> &'static Mutex<Option<StoredPolestarToken>> {
    static CMD_CACHE: OnceLock<Mutex<Option<StoredPolestarToken>>> = OnceLock::new();
    CMD_CACHE.get_or_init(|| Mutex::new(None))
}

fn ensure_valid_cmd_token() -> Result<String, String> {
    if let Ok(guard) = cmd_token_cache().lock() {
        if let Some(tok) = guard.as_ref() {
            if now_secs() + 60 < tok.expires_at {
                return Ok(tok.access_token.clone());
            }
        }
    }
    let (email, pass, vin) = stored_or_env_credentials()
        .ok_or_else(|| "Polestar credentials required for vehicle commands".to_string())?;
    let tok = authenticate_with_oauth(
        &email,
        &pass,
        vin,
        CMD_OIDC_CLIENT_ID,
        CMD_OIDC_REDIRECT_URI,
        CMD_OIDC_SCOPE,
        false,
    )?;
    let access = tok.access_token.clone();
    if let Ok(mut guard) = cmd_token_cache().lock() {
        *guard = Some(tok);
    }
    Ok(access)
}

fn cmd_in_flight_flag() -> &'static std::sync::atomic::AtomicBool {
    static FLAG: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    &FLAG
}

struct CmdFlightGuard;
impl CmdFlightGuard {
    fn acquire() -> Result<Self, String> {
        use std::sync::atomic::Ordering;
        if cmd_in_flight_flag()
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("A Polestar command is already in progress. Please wait.".into());
        }
        Ok(Self)
    }
}
impl Drop for CmdFlightGuard {
    fn drop(&mut self) {
        cmd_in_flight_flag().store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

async fn resolve_token_and_vin() -> Result<(String, String), String> {
    let tok = tokio::task::spawn_blocking(ensure_valid_token)
        .await
        .map_err(|e| format!("Token join error: {e}"))??
        .ok_or_else(|| "Polestar not connected".to_string())?;
    let vin = match tok.vin.filter(|v| !v.is_empty()) {
        Some(v) => v,
        None => {
            let st = tokio::task::spawn_blocking(|| get_status(false))
                .await
                .map_err(|e| format!("Status join error: {e}"))?;
            if st.vin.is_empty() {
                return Err("No Polestar VIN found".into());
            }
            st.vin
        }
    };
    let cmd_token = tokio::task::spawn_blocking(ensure_valid_cmd_token)
        .await
        .map_err(|e| format!("Command token join error: {e}"))??;
    Ok((cmd_token, vin))
}

fn encode_chronos_request(vin: &str) -> Vec<u8> {
    let mut tz = Vec::new();
    push_varint(&mut tz, (1 << 3) | 0);
    push_varint(&mut tz, 0); // offsetMinutes = 0 (UTC)
    let mut out = Vec::with_capacity(16 + vin.len());
    push_len_field(&mut out, 2, vin.as_bytes());
    push_len_field(&mut out, 3, b"mm-dashboard");
    push_len_field(&mut out, 4, &tz);
    out
}

fn encode_timer_settings_request(vin: &str, temp_c: f32) -> Vec<u8> {
    let req = encode_chronos_request(vin);
    let mut settings = Vec::new();
    push_varint(&mut settings, (3 << 3) | 5);
    settings.extend_from_slice(&temp_c.to_le_bytes());
    push_varint(&mut settings, (4 << 3) | 0);
    push_varint(&mut settings, 1); // is_compartment_temperature_requested = true
    push_varint(&mut settings, (5 << 3) | 0);
    push_varint(&mut settings, 2); // BP_WHEN_PLUGGED
    let mut out = Vec::with_capacity(req.len() + settings.len() + 4);
    push_len_field(&mut out, 1, &req);
    push_len_field(&mut out, 2, &settings);
    out
}

fn utc_ymd_hm(unix_secs: u64) -> (u32, u32, u32, u32, u32) {
    let days = (unix_secs / 86400) as i64;
    let rem = unix_secs % 86400;
    let hour = (rem / 3600) as u32;
    let minute = ((rem % 3600) / 60) as u32;
    // Howard Hinnant's civil_from_days
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = (y + if m <= 2 { 1 } else { 0 }) as u32;
    (year, m as u32, d as u32, hour, minute)
}

fn encode_get_timers_request(vin: &str) -> Vec<u8> {
    let req = encode_chronos_request(vin);
    let mut out = Vec::with_capacity(req.len() + 4);
    push_len_field(&mut out, 1, &req);
    out
}

fn encode_delete_timer_request(vin: &str, timer_id: &str) -> Vec<u8> {
    let req = encode_chronos_request(vin);
    let mut out = Vec::with_capacity(req.len() + timer_id.len() + 8);
    push_len_field(&mut out, 1, &req);
    push_len_field(&mut out, 2, timer_id.as_bytes());
    out
}

fn parse_parking_climate_timer(buf: &[u8]) -> PolestarTimerItem {
    let all = decode_proto_all_fields(buf);
    let mut timer_id = String::new();
    let mut index = 0u32;
    let mut hour = None;
    let mut minute = None;
    let mut offset_minutes = None;
    let mut activated = false;
    let mut repeat = false;
    let mut weekdays = Vec::new();
    let mut start_date = None;

    for (field, val) in all {
        match (field, val) {
            (1, ProtoVal::Bytes(b)) => timer_id = String::from_utf8_lossy(b).to_string(),
            (2, ProtoVal::Varint(v)) => index = v as u32,
            (3, ProtoVal::Bytes(b)) => {
                let dt = decode_proto_fields(b);
                if let Some(ProtoVal::Varint(h)) = dt.get(&1) {
                    hour = Some(*h as u32);
                }
                if let Some(ProtoVal::Varint(m)) = dt.get(&2) {
                    minute = Some(*m as u32);
                }
                if let Some(ProtoVal::Bytes(tz_b)) = dt.get(&3) {
                    let tz = decode_proto_fields(tz_b);
                    if let Some(ProtoVal::Varint(off)) = tz.get(&1) {
                        offset_minutes = Some(*off as i32);
                    }
                }
            }
            (4, ProtoVal::Varint(v)) => activated = v != 0,
            (5, ProtoVal::Varint(v)) => repeat = v != 0,
            (6, ProtoVal::Varint(v)) => weekdays.push(v as u32),
            (6, ProtoVal::Bytes(packed)) => {
                let mut pos = 0;
                while pos < packed.len() {
                    if let Some(v) = read_varint(packed, &mut pos) {
                        weekdays.push(v as u32);
                    } else {
                        break;
                    }
                }
            }
            (8, ProtoVal::Bytes(b)) => {
                let d = decode_proto_fields(b);
                let y = match d.get(&1) { Some(ProtoVal::Varint(v)) => *v, _ => 0 };
                let mo = match d.get(&2) { Some(ProtoVal::Varint(v)) => *v, _ => 0 };
                let da = match d.get(&3) { Some(ProtoVal::Varint(v)) => *v, _ => 0 };
                if y > 0 {
                    start_date = Some(format!("{y:04}-{mo:02}-{da:02}"));
                }
            }
            _ => {}
        }
    }

    PolestarTimerItem {
        timer_id,
        index,
        hour,
        minute,
        offset_minutes,
        activated,
        repeat,
        weekdays,
        start_date,
    }
}

fn parse_get_timers_response(buf: &[u8]) -> PolestarTimersDump {
    let mut dump = PolestarTimersDump::default();
    for (field, val) in decode_proto_all_fields(buf) {
        match (field, val) {
            (1, ProtoVal::Bytes(b)) => dump.id = String::from_utf8_lossy(b).to_string(),
            (2, ProtoVal::Bytes(b)) => dump.vin = String::from_utf8_lossy(b).to_string(),
            (3, ProtoVal::Bytes(b)) => dump.timers.push(parse_parking_climate_timer(b)),
            (4, ProtoVal::Bytes(b)) => dump.pending.push(parse_parking_climate_timer(b)),
            (5, ProtoVal::Bytes(b)) => dump.pending_delete.push(parse_parking_climate_timer(b)),
            (6, ProtoVal::Varint(v)) => dump.updated_at = v,
            _ => {}
        }
    }
    dump
}

fn parse_chronos_status_response(buf: &[u8]) -> InvocationResult {
    let f = decode_proto_fields(buf);
    let id = match f.get(&1) {
        Some(ProtoVal::Bytes(b)) if !b.is_empty() => Some(String::from_utf8_lossy(b).to_string()),
        _ => None,
    };
    let code = match f.get(&3) {
        Some(ProtoVal::Varint(v)) => *v,
        _ => 0,
    };
    let status = match code {
        0 => "UNKNOWN_ERROR",
        1 => "SENT",
        2 => "DELIVERED",
        3 => "SUCCESS",
        4 => "SYNCED",
        5 => "CAR_OFFLINE",
        6 => "CAR_ERROR",
        7 => "ERROR",
        8 => "REPLACED",
        _ => "UNRECOGNIZED",
    }
    .to_string();
    let message = match f.get(&4) {
        Some(ProtoVal::Bytes(b)) if !b.is_empty() => Some(String::from_utf8_lossy(b).to_string()),
        _ => None,
    };
    let ok = matches!(code, 1 | 2 | 3 | 4);
    InvocationResult { ok, status, message, id }
}

fn generate_uuid_v4() -> String {
    let mut b = [0u8; 16];
    let _ = getrandom::getrandom(&mut b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    )
}

fn encode_set_timers_request(
    vin: &str,
    target_unix_secs: Option<u64>,
    timer_id: Option<&str>,
    index: u32,
) -> Vec<u8> {
    let req = encode_chronos_request(vin);
    let mut out = Vec::with_capacity(req.len() + 96);
    push_len_field(&mut out, 1, &req);
    if let Some(ts) = target_unix_secs {
        let (_, _, _, hour, minute) = utc_ymd_hm(ts);
        let mut tz = Vec::new();
        push_varint(&mut tz, (1 << 3) | 0);
        push_varint(&mut tz, 0);
        let mut ready_at = Vec::new();
        push_varint(&mut ready_at, (1 << 3) | 0);
        push_varint(&mut ready_at, hour as u64);
        push_varint(&mut ready_at, (2 << 3) | 0);
        push_varint(&mut ready_at, minute as u64);
        push_len_field(&mut ready_at, 3, &tz);

        let mut timer = Vec::new();
        if let Some(tid) = timer_id.filter(|s| !s.is_empty()) {
            push_len_field(&mut timer, 1, tid.as_bytes()); // field 1 = string timer_id (wire type 2!)
        }
        push_varint(&mut timer, (2 << 3) | 0);
        push_varint(&mut timer, index as u64); // field 2 = int32 index
        push_len_field(&mut timer, 3, &ready_at);
        push_varint(&mut timer, (4 << 3) | 0);
        push_varint(&mut timer, 1); // activated = true
        let weekday = (((ts / 86400) + 3) % 7) + 1; // 1=MONDAY .. 7=SUNDAY
        push_varint(&mut timer, (5 << 3) | 0);
        push_varint(&mut timer, 0); // repeat = false
        push_len_field(&mut timer, 6, &[weekday as u8]); // field 6 = repeated Weekday weekdays (packed)
        push_len_field(&mut out, 2, &timer);
    }
    push_varint(&mut out, (3 << 3) | 0);
    push_varint(&mut out, 1); // timeIsUtc0 = true
    out
}

pub async fn get_timers() -> Result<PolestarTimersDump, String> {
    let (token, vin) = resolve_token_and_vin().await?;
    let channel = connect_c3_channel(&token).await?;
    let bytes = c3_server_stream_first(
        channel,
        &token,
        &vin,
        "/chronos.services.v1.ParkingClimateTimerService/GetTimers",
        encode_get_timers_request(&vin),
    )
    .await?;
    Ok(parse_get_timers_response(&bytes))
}

async fn chronos_delete_timer(
    channel: tonic::transport::Channel,
    access_token: &str,
    vin: &str,
    timer_id: &str,
) -> Result<Vec<u8>, String> {
    c3_server_stream_until_done(
        channel,
        access_token,
        vin,
        "/chronos.services.v1.ParkingClimateTimerService/DeleteTimer",
        encode_delete_timer_request(vin, timer_id),
    )
    .await
}

pub async fn delete_timer(timer_id: &str) -> Result<InvocationResult, String> {
    let tid = timer_id.trim();
    if tid.is_empty() {
        return Err("timer_id is required".into());
    }
    let _guard = CmdFlightGuard::acquire()?;
    let (token, vin) = resolve_token_and_vin().await?;
    let channel = connect_c3_channel(&token).await?;
    let bytes = chronos_delete_timer(channel, &token, &vin, tid).await?;
    Ok(parse_chronos_status_response(&bytes))
}

pub async fn delete_all_timers() -> Result<InvocationResult, String> {
    use std::sync::atomic::Ordering;
    let _guard = CmdFlightGuard::acquire()?;
    let (token, vin) = resolve_token_and_vin().await?;
    let channel = connect_c3_channel(&token).await?;
    let mut deleted = 0usize;
    let mut rate_limited = false;
    for attempt in 0..12 {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_millis(1200)).await;
        }
        let bytes = c3_server_stream_first(
            channel.clone(),
            &token,
            &vin,
            "/chronos.services.v1.ParkingClimateTimerService/GetTimers",
            encode_get_timers_request(&vin),
        )
        .await?;
        let dump = parse_get_timers_response(&bytes);
        let next_tid = dump
            .pending
            .into_iter()
            .chain(dump.timers.into_iter())
            .map(|t| t.timer_id)
            .find(|id| !id.is_empty());
        let Some(tid) = next_tid else {
            break;
        };
        match chronos_delete_timer(channel.clone(), &token, &vin, &tid).await {
            Ok(resp) => {
                if parse_chronos_status_response(&resp).ok {
                    deleted += 1;
                }
            }
            Err(e) if e.contains("ResourceExhausted") || e.contains("ratelimited") => {
                rate_limited = true;
                break;
            }
            Err(_) => break,
        }
    }
    if rate_limited {
        return Err(format!(
            "Rate limited by Polestar after deleting {deleted} timers — wait a minute and try again"
        ));
    }
    departure_generation().fetch_add(1, Ordering::SeqCst);
    departure_timer_active_flag().store(false, Ordering::SeqCst);
    if let Ok(mut guard) = managed_precond_timer_id().lock() {
        *guard = None;
    }
    if let Ok(mut guard) = battery_precond_state().lock() {
        *guard = false;
    }
    if let Ok(mut guard) = status_cache().lock() {
        if let Some(cached) = guard.as_mut() {
            cached.status.battery_preconditioning = false;
            cached.status.departure = None;
        }
    }
    save_active_departure(None);
    Ok(InvocationResult {
        ok: true,
        status: if deleted == 0 { "EMPTY".into() } else { "SYNCED".into() },
        message: Some(if deleted == 0 {
            "No timers to delete".into()
        } else {
            format!("Deleted {deleted} timers")
        }),
        id: None,
    })
}

fn departure_timer_active_flag() -> &'static std::sync::atomic::AtomicBool {
    static FLAG: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    &FLAG
}

fn managed_precond_timer_id() -> &'static Mutex<Option<String>> {
    static ID: OnceLock<Mutex<Option<String>>> = OnceLock::new();
    ID.get_or_init(|| Mutex::new(None))
}

async fn pick_timer_index(channel: tonic::transport::Channel, token: &str, vin: &str, existing_id: Option<&str>) -> u32 {
    if let Ok(bytes) = c3_server_stream_first(
        channel,
        token,
        vin,
        "/chronos.services.v1.ParkingClimateTimerService/GetTimers",
        encode_get_timers_request(vin),
    )
    .await
    {
        let dump = parse_get_timers_response(&bytes);
        if let Some(tid) = existing_id {
            if let Some(found) = dump.timers.iter().chain(dump.pending.iter()).find(|t| t.timer_id == tid) {
                return found.index;
            }
        }
        let used: std::collections::HashSet<u32> = dump
            .timers
            .iter()
            .chain(dump.pending.iter())
            .map(|t| t.index)
            .collect();
        for idx in 0..8 {
            if !used.contains(&idx) {
                return idx;
            }
        }
    }
    0
}

async fn sync_departure_battery_precond(
    channel: tonic::transport::Channel,
    token: &str,
    vin: &str,
    start: bool,
    temp_c: f32,
) {
    use std::sync::atomic::Ordering;
    if start {
        // Do not overwrite an explicit user-scheduled departure timer
        if load_active_departure()
            .as_ref()
            .map(|d| d.mode == "timer")
            .unwrap_or(false)
        {
            return;
        }
        let is_plugged = status_cache()
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|c| {
                c.status.charger_connected == Some(true)
                    || c.status.charging_status.eq_ignore_ascii_case("Charging")
            }))
            .unwrap_or(false);
        if !is_plugged {
            return;
        }
        let _ = c3_unary_call(
            channel.clone(),
            token,
            vin,
            "/chronos.services.v1.ParkingClimateTimerService/SetTimerSettings",
            encode_timer_settings_request(vin, temp_c),
        )
        .await;
        let existing_tid = managed_precond_timer_id().lock().ok().and_then(|g| g.clone());
        let tid = existing_tid.clone().unwrap_or_else(generate_uuid_v4);
        let idx = pick_timer_index(channel.clone(), token, vin, existing_tid.as_deref()).await;
        let target_ts = now_secs() + 45 * 60;
        if let Ok(resp_bytes) = c3_unary_call(
            channel,
            token,
            vin,
            "/chronos.services.v1.ParkingClimateTimerService/SetTimers",
            encode_set_timers_request(vin, Some(target_ts), Some(&tid), idx),
        )
        .await
        {
            let parsed = parse_chronos_status_response(&resp_bytes);
            if parsed.ok {
                if let Ok(mut g) = managed_precond_timer_id().lock() {
                    *g = Some(tid.clone());
                }
                let gen = departure_generation().fetch_add(1, Ordering::SeqCst) + 1;
                departure_timer_active_flag().store(true, Ordering::SeqCst);
                if let Ok(mut guard) = battery_precond_state().lock() {
                    *guard = true;
                }
                if let Ok(mut guard) = status_cache().lock() {
                    if let Some(cached) = guard.as_mut() {
                        cached.status.battery_preconditioning = true;
                    }
                }
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(46 * 60)).await;
                    if departure_generation().load(Ordering::SeqCst) != gen {
                        return;
                    }
                    if departure_timer_active_flag().swap(false, Ordering::SeqCst) {
                        if let Ok((tok, v)) = resolve_token_and_vin().await {
                            if let Ok(ch) = connect_c3_channel(&tok).await {
                                let _ = c3_unary_call(
                                    ch,
                                    &tok,
                                    &v,
                                    "/chronos.services.v1.ParkingClimateTimerService/DeleteTimer",
                                    encode_delete_timer_request(&v, &tid),
                                )
                                .await;
                            }
                        }
                        if let Ok(mut g) = managed_precond_timer_id().lock() {
                            *g = None;
                        }
                        if let Ok(mut guard) = battery_precond_state().lock() {
                            *guard = false;
                        }
                    }
                });
            }
        }
    } else {
        // If an immediate departure was running, clear it when climate stops
        if load_active_departure()
            .as_ref()
            .map(|d| d.mode == "immediate")
            .unwrap_or(false)
        {
            save_active_departure(None);
        }
        // Only clear Chronos timer if it wasn't an explicit scheduled departure timer
        let has_explicit_timer = load_active_departure()
            .as_ref()
            .map(|d| d.mode == "timer")
            .unwrap_or(false);
        if !has_explicit_timer && departure_timer_active_flag().swap(false, Ordering::SeqCst) {
            let tid_opt = managed_precond_timer_id().lock().ok().and_then(|mut g| g.take());
            if let Some(tid) = tid_opt {
                let _ = chronos_delete_timer(channel, token, vin, &tid).await;
            }
            if let Ok(mut guard) = battery_precond_state().lock() {
                *guard = false;
            }
            if let Ok(mut guard) = status_cache().lock() {
                if let Some(cached) = guard.as_mut() {
                    cached.status.battery_preconditioning = false;
                }
            }
        }
    }
}

pub async fn set_departure(
    target_unix: Option<u64>,
    target_temp_c: Option<f32>,
    destination: Option<String>,
) -> Result<InvocationResult, String> {
    use std::sync::atomic::Ordering;
    let _guard = CmdFlightGuard::acquire()?;
    let (token, vin) = resolve_token_and_vin().await?;
    let channel = connect_c3_channel(&token).await?;

    let Some(raw_ts) = target_unix else {
        // Cancel active departure (timer and/or immediate preheat)
        departure_generation().fetch_add(1, Ordering::SeqCst);
        let prev = load_active_departure();
        let was_immediate = prev.as_ref().map(|d| d.mode == "immediate").unwrap_or(false);

        if was_immediate {
            let _ = c3_unary_call(
                channel.clone(),
                &token,
                &vin,
                "/invocation.InvocationService/ClimatizationStop",
                encode_invocation_wrapper(&vin),
            )
            .await;
            if let Ok(mut guard) = status_cache().lock() {
                if let Some(cached) = guard.as_mut() {
                    cached.status.climate = Some(PolestarClimateStatus {
                        running_status: "off".into(),
                        runtime_left_min: None,
                        current_temp_c: cached.status.climate.as_ref().and_then(|c| c.current_temp_c),
                        target_temp_c: None,
                    });
                }
            }
        }

        // Delete our tracked timer via DeleteTimer RPC (string timer_id).
        // Also check GetTimers in case Chronos assigned a server UUID on creation.
        let mut ids_to_delete: Vec<String> = Vec::new();
        if let Some(tid) = prev.as_ref().and_then(|d| d.timer_id.clone()).filter(|s| !s.is_empty()) {
            ids_to_delete.push(tid);
        }
        if let Some(tid) = managed_precond_timer_id().lock().ok().and_then(|mut g| g.take()) {
            if !tid.is_empty() && !ids_to_delete.contains(&tid) {
                ids_to_delete.push(tid);
            }
        }
        if let Some(ref dep) = prev {
            if dep.mode == "timer" {
                if let Ok(bytes) = c3_server_stream_first(
                    channel.clone(),
                    &token,
                    &vin,
                    "/chronos.services.v1.ParkingClimateTimerService/GetTimers",
                    encode_get_timers_request(&vin),
                )
                .await
                {
                    let dump = parse_get_timers_response(&bytes);
                    let (_, _, _, utc_h, utc_m) = utc_ymd_hm(dep.target_unix);
                    for t in dump.timers.iter().chain(dump.pending.iter()) {
                        if t.timer_id.is_empty() || ids_to_delete.contains(&t.timer_id) {
                            continue;
                        }
                        if !t.repeat {
                            if let (Some(th), Some(tm)) = (t.hour, t.minute) {
                                let off = t.offset_minutes.unwrap_or(0);
                                let t_utc_total = ((th as i32) * 60 + (tm as i32) - off).rem_euclid(1440);
                                let dep_utc_total = (utc_h as i32) * 60 + (utc_m as i32);
                                if (t_utc_total - dep_utc_total).abs() <= 1 {
                                    ids_to_delete.push(t.timer_id.clone());
                                }
                            }
                        }
                    }
                }
            }
        }

        let mut delete_res: Option<InvocationResult> = None;
        for tid in ids_to_delete {
            if let Ok(bytes) = chronos_delete_timer(channel.clone(), &token, &vin, &tid).await {
                delete_res = Some(parse_chronos_status_response(&bytes));
            }
        }

        departure_timer_active_flag().store(false, Ordering::SeqCst);
        if let Ok(mut guard) = battery_precond_state().lock() {
            *guard = false;
        }
        if let Ok(mut guard) = status_cache().lock() {
            if let Some(cached) = guard.as_mut() {
                cached.status.battery_preconditioning = false;
            }
        }
        save_active_departure(None);

        return Ok(delete_res.unwrap_or(InvocationResult {
            ok: true,
            status: "CANCELLED".into(),
            message: Some("Departure cleared".into()),
            id: None,
        }));
    };

    let now = now_secs();
    let ts = raw_ts.clamp(now + 60, now + 24 * 3600);
    let lead_secs = ts.saturating_sub(now);
    let temp = target_temp_c.unwrap_or(21.0).clamp(16.0, 28.0);
    let dest = destination
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let is_plugged = status_cache()
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|c| {
            c.status.charger_connected == Some(true)
                || matches!(
                    c.status.charging_status.to_ascii_lowercase().as_str(),
                    "charging" | "complete" | "charged" | "scheduled"
                )
        }))
        .unwrap_or(false);

    let prev = load_active_departure();
    let my_gen = departure_generation().fetch_add(1, Ordering::SeqCst) + 1;

    // Auto-fallback: <= 15m triggers immediate climate preheat; >= 20m sets Chronos departure timer
    if lead_secs <= 15 * 60 + 30 {
        let resp_bytes = c3_unary_call(
            channel.clone(),
            &token,
            &vin,
            "/invocation.InvocationService/ClimatizationStart",
            encode_climatization_start(&vin, true, temp),
        )
        .await?;
        let res = parse_invocation_response(&resp_bytes);
        if res.ok {
            if let Some(old_tid) = prev.as_ref().and_then(|d| d.timer_id.clone()) {
                if !old_tid.is_empty() {
                    let _ = chronos_delete_timer(channel, &token, &vin, &old_tid).await;
                }
            }
            departure_timer_active_flag().store(false, Ordering::SeqCst);
            if let Ok(mut guard) = battery_precond_state().lock() {
                *guard = false;
            }
            let dep = PolestarDepartureState {
                target_unix: ts,
                mode: "immediate".into(),
                target_temp_c: temp,
                battery_conditioning: false,
                destination: dest,
                created_at: now,
                timer_id: None,
                timer_index: None,
            };
            save_active_departure(Some(dep));
            if let Ok(mut guard) = status_cache().lock() {
                if let Some(cached) = guard.as_mut() {
                    cached.status.battery_preconditioning = false;
                    cached.status.climate = Some(PolestarClimateStatus {
                        running_status: "pending".into(),
                        runtime_left_min: Some(((lead_secs + 59) / 60).max(1) as i32),
                        current_temp_c: cached.status.climate.as_ref().and_then(|c| c.current_temp_c),
                        target_temp_c: Some(temp),
                    });
                }
            }
        }
        return Ok(res);
    }

    // Scheduled departure timer (>= 16–20m): configure settings (temp + BP_WHEN_PLUGGED) and upsert our single timer
    let _ = c3_unary_call(
        channel.clone(),
        &token,
        &vin,
        "/chronos.services.v1.ParkingClimateTimerService/SetTimerSettings",
        encode_timer_settings_request(&vin, temp),
    )
    .await;

    let existing_tid = prev.as_ref().and_then(|d| d.timer_id.clone()).filter(|s| !s.is_empty());
    let tid = existing_tid.clone().unwrap_or_else(generate_uuid_v4);
    let idx = pick_timer_index(channel.clone(), &token, &vin, existing_tid.as_deref()).await;

    let set_bytes = c3_server_stream_until_done(
        channel.clone(),
        &token,
        &vin,
        "/chronos.services.v1.ParkingClimateTimerService/SetTimers",
        encode_set_timers_request(&vin, Some(ts), Some(&tid), idx),
    )
    .await?;
    let mut res = parse_chronos_status_response(&set_bytes);
    if !res.ok {
        return Ok(res);
    }

    // Resolve the authoritative timer_id from Chronos (in case server assigned a new UUID on insert)
    let mut stored_tid = tid.clone();
    if let Ok(bytes) = c3_server_stream_first(
        channel,
        &token,
        &vin,
        "/chronos.services.v1.ParkingClimateTimerService/GetTimers",
        encode_get_timers_request(&vin),
    )
    .await
    {
        let dump = parse_get_timers_response(&bytes);
        if let Some(found) = dump
            .pending
            .iter()
            .chain(dump.timers.iter())
            .find(|t| t.timer_id == tid || (!t.repeat && t.index == idx))
        {
            if !found.timer_id.is_empty() {
                stored_tid = found.timer_id.clone();
            }
        }
    }

    departure_timer_active_flag().store(true, Ordering::SeqCst);
    if let Ok(mut guard) = battery_precond_state().lock() {
        *guard = is_plugged;
    }
    let dep = PolestarDepartureState {
        target_unix: ts,
        mode: "timer".into(),
        target_temp_c: temp,
        battery_conditioning: is_plugged,
        destination: dest,
        created_at: now,
        timer_id: Some(stored_tid.clone()),
        timer_index: Some(idx),
    };
    save_active_departure(Some(dep.clone()));
    if let Ok(mut guard) = status_cache().lock() {
        if let Some(cached) = guard.as_mut() {
            cached.status.battery_preconditioning = is_plugged;
        }
    }

    let cleanup_delay = lead_secs.saturating_add(600);
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(cleanup_delay)).await;
        if departure_generation().load(Ordering::SeqCst) != my_gen {
            return;
        }
        if departure_timer_active_flag().swap(false, Ordering::SeqCst) {
            evict_departure_timer(&dep).await;
        }
    });

    if res.message.is_none() {
        res.message = Some(if is_plugged {
            "Cabin + battery departure timer set".into()
        } else {
            "Cabin departure timer set (plug in for battery conditioning)".into()
        });
    }
    Ok(res)
}

/// Resolves the fresh Chronos `timer_id` via `GetTimers` (since Chronos regenerates UUIDs on sync)
/// and deletes the expired departure timer, then clears local departure state.
async fn evict_departure_timer(dep: &PolestarDepartureState) {
    if let Ok((tok, v)) = resolve_token_and_vin().await {
        if let Ok(ch) = connect_c3_channel(&tok).await {
            let mut target_id: Option<String> = None;
            if let Ok(bytes) = c3_server_stream_first(
                ch.clone(),
                &tok,
                &v,
                "/chronos.services.v1.ParkingClimateTimerService/GetTimers",
                encode_get_timers_request(&v),
            )
            .await
            {
                let dump = parse_get_timers_response(&bytes);
                let (_, _, _, utc_h, utc_m) = utc_ymd_hm(dep.target_unix);
                target_id = dump
                    .pending
                    .into_iter()
                    .chain(dump.timers.into_iter())
                    .find(|t| {
                        (!t.timer_id.is_empty() && dep.timer_id.as_deref() == Some(t.timer_id.as_str()))
                            || (!t.repeat && dep.timer_index == Some(t.index))
                            || (!t.repeat && t.hour == Some(utc_h) && t.minute == Some(utc_m))
                    })
                    .map(|t| t.timer_id);
            }
            if let Some(tid) = target_id.or_else(|| dep.timer_id.clone()).filter(|s| !s.is_empty()) {
                let _ = chronos_delete_timer(ch, &tok, &v, &tid).await;
            }
        }
    }
    if let Ok(mut guard) = battery_precond_state().lock() {
        *guard = false;
    }
    if let Ok(mut guard) = status_cache().lock() {
        if let Some(cached) = guard.as_mut() {
            cached.status.battery_preconditioning = false;
        }
    }
    save_active_departure(None);
}

/// Sweeps any expired `polestar_departure.json` on disk (e.g. after a server restart)
/// and deletes its Chronos timer if it hasn't been evicted yet.
pub async fn sweep_expired_departure() {
    let raw = match std::fs::read_to_string(departure_path()) {
        Ok(s) => s,
        Err(_) => return,
    };
    let Ok(dep) = serde_json::from_str::<PolestarDepartureState>(&raw) else {
        let _ = std::fs::remove_file(departure_path());
        return;
    };
    let now = now_secs();
    if now <= dep.target_unix.saturating_add(600) {
        return;
    }
    if dep.mode == "timer" {
        evict_departure_timer(&dep).await;
    } else {
        save_active_departure(None);
    }
}

pub async fn set_climate(start: bool, target_temp_c: Option<f32>) -> Result<InvocationResult, String> {
    let _guard = CmdFlightGuard::acquire()?;
    let (token, vin) = resolve_token_and_vin().await?;
    let channel = connect_c3_channel(&token).await?;
    let (path, payload) = if start {
        let temp = target_temp_c.unwrap_or(21.0).clamp(16.0, 28.0);
        (
            "/invocation.InvocationService/ClimatizationStart",
            encode_climatization_start(&vin, true, temp),
        )
    } else {
        (
            "/invocation.InvocationService/ClimatizationStop",
            encode_invocation_wrapper(&vin),
        )
    };
    let resp_bytes = c3_unary_call(channel.clone(), &token, &vin, path, payload).await?;
    let mut res = parse_invocation_response(&resp_bytes);
    if res.ok {
        let temp = target_temp_c.unwrap_or(21.0).clamp(16.0, 28.0);
        sync_departure_battery_precond(channel, &token, &vin, start, temp).await;
        let mut confirmed: Option<PolestarClimateStatus> = None;
        if res.status != "SUCCESS" {
            if let Ok(Ok(Some(read_tok))) = tokio::task::spawn_blocking(ensure_valid_token).await {
                if let Ok(read_ch) = connect_c3_channel(&read_tok.access_token).await {
                    for _ in 0..4 {
                        tokio::time::sleep(Duration::from_millis(1500)).await;
                        if let Ok(bytes) = c3_unary_call(
                            read_ch.clone(),
                            &read_tok.access_token,
                            &vin,
                            "/services.vehiclestates.parkingclimatization.ParkingClimatizationService/GetLatestParkingClimatization",
                            encode_get_state_proto(&vin),
                        )
                        .await
                        {
                            if let Some(cli) = parse_climate_response(&bytes) {
                                let matches = if start {
                                    cli.running_status == "on" || cli.running_status == "pending"
                                } else {
                                    cli.running_status == "off"
                                };
                                confirmed = Some(cli);
                                if matches {
                                    res.status = "ACKNOWLEDGED".into();
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
        if let Ok(mut guard) = status_cache().lock() {
            if let Some(cached) = guard.as_mut() {
                cached.status.climate = Some(confirmed.unwrap_or_else(|| PolestarClimateStatus {
                    running_status: if start { "pending".into() } else { "off".into() },
                    runtime_left_min: if start { Some(15) } else { None },
                    current_temp_c: cached.status.climate.as_ref().and_then(|c| c.current_temp_c),
                    target_temp_c: if start { Some(target_temp_c.unwrap_or(21.0)) } else { None },
                }));
            }
        }
    }
    Ok(res)
}

pub async fn set_battery_preconditioning(start: bool) -> Result<InvocationResult, String> {
    let _guard = CmdFlightGuard::acquire()?;
    let (token, vin) = resolve_token_and_vin().await?;
    let channel = connect_c3_channel(&token).await?;
    let path = if start {
        "/invocation.InvocationService/ManualBatteryPreconditioningStart"
    } else {
        "/invocation.InvocationService/ManualBatteryPreconditioningStop"
    };
    let resp_bytes = c3_unary_call(channel, &token, &vin, path, encode_invocation_wrapper(&vin)).await?;
    let res = parse_invocation_response(&resp_bytes);
    if res.ok {
        if let Ok(mut guard) = battery_precond_state().lock() {
            *guard = start;
        }
        if let Ok(mut guard) = status_cache().lock() {
            if let Some(cached) = guard.as_mut() {
                cached.status.battery_preconditioning = start;
            }
        }
    }
    Ok(res)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvCharger {
    pub name: String,
    pub operator: String,
    pub lat: f64,
    pub lon: f64,
    pub distance_km: f64,
    pub power_kw: Option<String>,
    pub capacity: Option<u32>,
    pub available: Option<u32>,
    pub price_kwh: Option<f64>,
    pub price_label: Option<String>,
}

#[derive(Deserialize)]
struct NdwConnector {
    max_electric_power: Option<f64>,
    #[serde(default)]
    tariff_ids: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct NdwPriceComponent {
    #[serde(rename = "type")]
    kind: Option<String>,
    price: Option<f64>,
    vat: Option<f64>,
}

#[derive(Deserialize)]
struct NdwTariffElement {
    #[serde(default)]
    price_components: Option<Vec<NdwPriceComponent>>,
}

#[derive(Deserialize)]
struct NdwTariff {
    id: Option<String>,
    currency: Option<String>,
    #[serde(default)]
    elements: Option<Vec<NdwTariffElement>>,
}

#[derive(Deserialize)]
struct NdwEvse {
    status: Option<String>,
    #[serde(default)]
    connectors: Vec<NdwConnector>,
}

#[derive(Deserialize)]
struct NdwCoords {
    latitude: Option<String>,
    longitude: Option<String>,
}

#[derive(Deserialize)]
struct NdwOperator {
    name: Option<String>,
}

#[derive(Deserialize)]
struct NdwLocation {
    name: Option<String>,
    address: Option<String>,
    city: Option<String>,
    operator: Option<NdwOperator>,
    coordinates: Option<NdwCoords>,
    #[serde(default)]
    evses: Vec<NdwEvse>,
}

fn ndw_cache() -> &'static Mutex<Option<(std::time::Instant, Vec<EvCharger>)>> {
    static NDW_CACHE: OnceLock<Mutex<Option<(std::time::Instant, Vec<EvCharger>)>>> =
        OnceLock::new();
    NDW_CACHE.get_or_init(|| Mutex::new(None))
}

fn ndw_tariffs_cache() -> &'static Mutex<Option<(std::time::Instant, HashMap<String, f64>)>> {
    static CACHE: OnceLock<Mutex<Option<(std::time::Instant, HashMap<String, f64>)>>> =
        OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn ndw_tariffs_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn ndw_stations_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn load_ndw_tariffs_with_ttl(ttl_secs: u64) -> HashMap<String, f64> {
    if let Ok(guard) = ndw_tariffs_cache().lock() {
        if let Some((ts, map)) = guard.as_ref() {
            if ts.elapsed() < Duration::from_secs(ttl_secs) {
                return map.clone();
            }
        }
    }
    let _fetch_guard = ndw_tariffs_lock().lock().ok();
    if let Ok(guard) = ndw_tariffs_cache().lock() {
        if let Some((ts, map)) = guard.as_ref() {
            if ts.elapsed() < Duration::from_secs(ttl_secs) {
                return map.clone();
            }
        }
    }

    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(30))
        .build();
    let Ok(resp) = agent
        .get("https://opendata.ndw.nu/charging_point_tariffs_ocpi.json.gz")
        .set("Accept", "application/json")
        .set("User-Agent", "mm-dashboard/0.1 (home-dashboard)")
        .call()
    else {
        return HashMap::new();
    };

    let decoder = flate2::read::GzDecoder::new(std::io::BufReader::with_capacity(
        256 * 1024,
        resp.into_reader(),
    ));
    let reader = std::io::BufReader::with_capacity(256 * 1024, decoder);
    let Ok(tariffs): Result<Vec<NdwTariff>, _> = serde_json::from_reader(reader) else {
        return HashMap::new();
    };

    let mut map = HashMap::with_capacity(tariffs.len());
    for t in tariffs {
        let Some(id) = t.id else { continue };
        if t.currency.as_deref().unwrap_or("EUR") != "EUR" {
            continue;
        }
        let mut best: Option<f64> = None;
        for el in t.elements.iter().flatten() {
            for pc in el.price_components.iter().flatten() {
                if pc.kind.as_deref() == Some("ENERGY") {
                    if let Some(base) = pc.price {
                        if base >= 0.0 {
                            let incl = base * (1.0 + pc.vat.unwrap_or(0.0) / 100.0);
                            best = Some(best.map_or(incl, |b| b.min(incl)));
                        }
                    }
                }
            }
        }
        if let Some(p) = best {
            map.insert(id, (p * 100.0).round() / 100.0);
        }
    }

    if let Ok(mut guard) = ndw_tariffs_cache().lock() {
        *guard = Some((std::time::Instant::now(), map.clone()));
    }
    map
}

fn load_ndw_stations_with_ttl(ttl_secs: u64) -> Result<Vec<EvCharger>, String> {
    if let Ok(guard) = ndw_cache().lock() {
        if let Some((ts, list)) = guard.as_ref() {
            if ts.elapsed() < Duration::from_secs(ttl_secs) {
                return Ok(list.clone());
            }
        }
    }
    let _fetch_guard = ndw_stations_lock().lock().ok();
    if let Ok(guard) = ndw_cache().lock() {
        if let Some((ts, list)) = guard.as_ref() {
            if ts.elapsed() < Duration::from_secs(ttl_secs) {
                return Ok(list.clone());
            }
        }
    }

    let tariffs = load_ndw_tariffs_with_ttl(ttl_secs.max(600));

    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(30))
        .build();
    let resp = agent
        .get("https://opendata.ndw.nu/charging_point_locations_ocpi.json.gz")
        .set("User-Agent", "mm-dashboard/0.1 (home-dashboard)")
        .call()
        .map_err(|e| format!("NDW download error: {e}"))?;

    let decoder = flate2::read::GzDecoder::new(std::io::BufReader::with_capacity(
        256 * 1024,
        resp.into_reader(),
    ));
    let reader = std::io::BufReader::with_capacity(256 * 1024, decoder);
    let locs: Vec<NdwLocation> =
        serde_json::from_reader(reader).map_err(|e| format!("NDW JSON error: {e}"))?;

    let mut stations = Vec::with_capacity(locs.len());
    for loc in locs {
        let Some(coords) = loc.coordinates else {
            continue;
        };
        let Some(lat) = coords.latitude.and_then(|s| s.parse::<f64>().ok()) else {
            continue;
        };
        let Some(lon) = coords.longitude.and_then(|s| s.parse::<f64>().ok()) else {
            continue;
        };
        if loc.evses.is_empty() {
            continue;
        }

        let mut total = 0u32;
        let mut avail = 0u32;
        let mut max_w = 0.0_f64;
        let mut min_price: Option<f64> = None;
        for evse in &loc.evses {
            if evse.status.as_deref() == Some("REMOVED") {
                continue;
            }
            total += 1;
            if evse.status.as_deref() == Some("AVAILABLE") {
                avail += 1;
            }
            for conn in &evse.connectors {
                if let Some(w) = conn.max_electric_power {
                    if w > max_w {
                        max_w = w;
                    }
                }
                for tid in conn.tariff_ids.iter().flatten() {
                    if let Some(&p) = tariffs.get(tid) {
                        min_price = Some(min_price.map_or(p, |m| m.min(p)));
                    }
                }
            }
        }
        if total == 0 {
            continue;
        }

        let operator = loc
            .operator
            .and_then(|o| o.name)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Public Charger".to_string());
        let addr = loc.address.unwrap_or_default().trim().to_string();
        let city = loc.city.unwrap_or_default().trim().to_string();
        let raw_name = loc.name.unwrap_or_default().trim().to_string();
        let name = if !raw_name.is_empty() {
            raw_name
        } else if !addr.is_empty() && !city.is_empty() {
            format!("{addr}, {city}")
        } else if !addr.is_empty() {
            addr
        } else {
            operator.clone()
        };

        let power_kw = if max_w >= 1000.0 {
            Some(format!("{} kW", (max_w / 1000.0).round() as u32))
        } else {
            None
        };

        let price_kwh = min_price;
        let price_label = price_kwh.map(|p| format!("€{:.2}/kWh", p));

        stations.push(EvCharger {
            name,
            operator,
            lat,
            lon,
            distance_km: 0.0,
            power_kw,
            capacity: Some(total),
            available: Some(avail),
            price_kwh,
            price_label,
        });
    }

    if let Ok(mut guard) = ndw_cache().lock() {
        *guard = Some((std::time::Instant::now(), stations.clone()));
    }
    Ok(stations)
}

pub fn warm_ndw_cache() {
    let _ = load_ndw_stations_with_ttl(1200);
}

fn fetch_chargers_ndw(lat: f64, lon: f64, radius_km: f64) -> Result<Vec<EvCharger>, String> {
    let all = load_ndw_stations_with_ttl(120)?;
    let dlat = (radius_km / 111.0).max(0.05);
    let dlon = (radius_km / (111.0 * lat.to_radians().cos().abs().max(0.2))).max(0.08);
    let mut nearby: Vec<EvCharger> = all
        .into_iter()
        .filter(|s| (s.lat - lat).abs() <= dlat && (s.lon - lon).abs() <= dlon)
        .filter_map(|mut s| {
            let d = haversine_km(lat, lon, s.lat, s.lon);
            if d <= radius_km {
                s.distance_km = d;
                Some(s)
            } else {
                None
            }
        })
        .collect();

    nearby.sort_by(|a, b| {
        a.distance_km
            .partial_cmp(&b.distance_km)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    nearby.truncate(80);
    Ok(nearby)
}

fn chargers_cache() -> &'static Mutex<HashMap<String, (std::time::Instant, Vec<EvCharger>)>> {
    static CHARGERS_CACHE: OnceLock<Mutex<HashMap<String, (std::time::Instant, Vec<EvCharger>)>>> =
        OnceLock::new();
    CHARGERS_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn haversine_km(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    let r = 6371.0_f64;
    let dlat = (lat2 - lat1).to_radians();
    let dlon = (lon2 - lon1).to_radians();
    let a = (dlat / 2.0).sin().powi(2)
        + lat1.to_radians().cos() * lat2.to_radians().cos() * (dlon / 2.0).sin().powi(2);
    2.0 * r * a.sqrt().asin()
}

pub fn fetch_nearby_chargers(
    lat: f64,
    lon: f64,
    radius_km: Option<f64>,
    tomtom_key: Option<&str>,
) -> Result<Vec<EvCharger>, String> {
    let radius = radius_km.unwrap_or(6.0).clamp(1.0, 20.0);
    let has_tt = tomtom_key.map(str::trim).filter(|s| !s.is_empty()).is_some();
    let key = format!("{lat:.3},{lon:.3},{radius:.1},{has_tt}");
    if let Ok(guard) = chargers_cache().lock() {
        if let Some((ts, list)) = guard.get(&key) {
            if ts.elapsed() < Duration::from_secs(90) {
                return Ok(list.clone());
            }
        }
    }

    let in_nl = (50.5..=53.8).contains(&lat) && (3.2..=7.3).contains(&lon);
    let mut list = if in_nl {
        match fetch_chargers_ndw(lat, lon, radius) {
            Ok(v) => v,
            Err(e) => {
                eprintln!("[polestar] NDW chargers fallback: {e}");
                Vec::new()
            }
        }
    } else {
        Vec::new()
    };
    if list.is_empty() {
        if let Some(tt_key) = tomtom_key.map(str::trim).filter(|s| !s.is_empty()) {
            list = fetch_chargers_tomtom(lat, lon, radius, tt_key).unwrap_or_default();
        }
    }
    if list.is_empty() {
        list = fetch_chargers_overpass(lat, lon).unwrap_or_default();
        list.truncate(40);
    }
    if list.is_empty() {
        list = fetch_chargers_nominatim(lat, lon)?;
    }

    list.sort_by(|a, b| {
        a.distance_km
            .partial_cmp(&b.distance_km)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    if let Ok(mut guard) = chargers_cache().lock() {
        guard.insert(key, (std::time::Instant::now(), list.clone()));
    }
    Ok(list)
}

fn fetch_chargers_tomtom(
    lat: f64,
    lon: f64,
    radius_km: f64,
    key: &str,
) -> Result<Vec<EvCharger>, String> {
    let radius_m = (radius_km * 1000.0).round() as u32;
    let url = format!(
        "https://api.tomtom.com/search/2/categorySearch/electric%20vehicle%20station.json?lat={lat}&lon={lon}&radius={radius_m}&limit=25&key={key}"
    );
    let resp = ureq::get(&url)
        .timeout(Duration::from_secs(7))
        .set("Accept", "application/json")
        .set("User-Agent", "mm-dashboard/0.1 (home-dashboard)")
        .call()
        .map_err(|e| format!("TomTom chargers error: {e}"))?;
    let val: serde_json::Value = resp
        .into_json()
        .map_err(|e| format!("TomTom chargers JSON error: {e}"))?;
    let mut candidates: Vec<(EvCharger, Option<String>)> = Vec::new();
    if let Some(results) = val["results"].as_array() {
        for item in results {
            let Some(clat) = item["position"]["lat"].as_f64() else {
                continue;
            };
            let Some(clon) = item["position"]["lon"].as_f64() else {
                continue;
            };
            let name = item["poi"]["name"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("EV Charger")
                .to_string();
            let operator = item["poi"]["brands"]
                .as_array()
                .and_then(|arr| arr.first())
                .and_then(|b| b["name"].as_str())
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| name.clone());
            let connectors = item["chargingPark"]["connectors"].as_array();
            let capacity = connectors.map(|c| c.len() as u32).filter(|&n| n > 0);
            let max_kw = connectors.and_then(|arr| {
                arr.iter()
                    .filter_map(|c| c["ratedPowerKW"].as_f64())
                    .fold(None, |acc: Option<f64>, v| Some(acc.map_or(v, |m| m.max(v))))
            });
            let power_kw = max_kw.map(|kw| format!("{:.0} kW", kw));
            let avail_id = item["dataSources"]["chargingAvailability"]["id"]
                .as_str()
                .map(|s| s.to_string());
            candidates.push((
                EvCharger {
                    name,
                    operator,
                    lat: clat,
                    lon: clon,
                    distance_km: haversine_km(lat, lon, clat, clon),
                    power_kw,
                    capacity,
                    available: None,
                    price_kwh: None,
                    price_label: None,
                },
                avail_id,
            ));
        }
    }

    candidates.sort_by(|a, b| {
        a.0.distance_km
            .partial_cmp(&b.0.distance_km)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut probed = 0usize;
    let list = candidates
        .into_iter()
        .map(|(mut ch, avail_id)| {
            if probed < 10 {
                if let Some(id) = avail_id {
                    probed += 1;
                    if let Some((avail, total)) = fetch_tomtom_charger_availability(&id, key) {
                        ch.available = Some(avail);
                        if total > 0 {
                            ch.capacity = Some(total);
                        }
                    }
                }
            }
            ch
        })
        .collect();
    Ok(list)
}

fn fetch_tomtom_charger_availability(avail_id: &str, key: &str) -> Option<(u32, u32)> {
    let url = format!(
        "https://api.tomtom.com/search/2/chargingAvailability.json?chargingAvailability={avail_id}&key={key}"
    );
    let resp = ureq::get(&url)
        .timeout(Duration::from_secs(4))
        .set("Accept", "application/json")
        .set("User-Agent", "mm-dashboard/0.1 (home-dashboard)")
        .call()
        .ok()?;
    let val: serde_json::Value = resp.into_json().ok()?;
    let connectors = val["connectors"].as_array()?;
    let mut total_all = 0u32;
    let mut avail_all = 0u32;
    for c in connectors {
        let total = c["total"].as_u64().unwrap_or(0) as u32;
        let avail = c["availability"]["current"]["available"].as_u64().unwrap_or(0) as u32;
        total_all += total;
        avail_all += avail;
    }
    if total_all > 0 {
        Some((avail_all, total_all))
    } else {
        None
    }
}

fn fetch_chargers_overpass(lat: f64, lon: f64) -> Result<Vec<EvCharger>, String> {
    let query = format!(
        "[out:json][timeout:6];(node[\"amenity\"=\"charging_station\"](around:6000,{lat},{lon});way[\"amenity\"=\"charging_station\"](around:6000,{lat},{lon}););out center 20;"
    );
    let resp = ureq::post("https://overpass-api.de/api/interpreter")
        .timeout(Duration::from_secs(7))
        .set("Accept", "application/json")
        .set("User-Agent", "mm-dashboard/0.1 (home-dashboard)")
        .send_form(&[("data", query.as_str())])
        .map_err(|e| format!("Overpass error: {e}"))?;

    let val: serde_json::Value = resp
        .into_json()
        .map_err(|e| format!("Overpass JSON error: {e}"))?;

    let mut list = Vec::new();
    if let Some(elements) = val["elements"].as_array() {
        for el in elements {
            let c_lat = el["lat"].as_f64().or_else(|| el["center"]["lat"].as_f64());
            let c_lon = el["lon"].as_f64().or_else(|| el["center"]["lon"].as_f64());
            let (Some(clat), Some(clon)) = (c_lat, c_lon) else {
                continue;
            };
            let tags = &el["tags"];
            let operator = tags["operator"]
                .as_str()
                .or_else(|| tags["brand"].as_str())
                .or_else(|| tags["network"].as_str())
                .unwrap_or("EV Charger")
                .to_string();
            let name = tags["name"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| operator.clone());
            let capacity = tags["capacity"]
                .as_str()
                .and_then(|s| s.parse::<u32>().ok());
            let power_kw = tags["socket:type2_combo:output"]
                .as_str()
                .or_else(|| tags["socket:chademo:output"].as_str())
                .or_else(|| tags["socket:type2:output"].as_str())
                .or_else(|| tags["maxpower"].as_str())
                .map(|s| s.to_string());

            list.push(EvCharger {
                name,
                operator,
                lat: clat,
                lon: clon,
                distance_km: haversine_km(lat, lon, clat, clon),
                power_kw,
                capacity,
                available: None,
                price_kwh: None,
                price_label: None,
            });
        }
    }
    Ok(list)
}

fn fetch_chargers_nominatim(lat: f64, lon: f64) -> Result<Vec<EvCharger>, String> {
    let dlat = 0.055;
    let dlon = 0.085;
    let url = format!(
        "https://nominatim.openstreetmap.org/search?q=charging+station&format=jsonv2&extratags=1&limit=12&bounded=1&viewbox={:.4},{:.4},{:.4},{:.4}",
        lon - dlon,
        lat + dlat,
        lon + dlon,
        lat - dlat
    );
    let resp = ureq::get(&url)
        .timeout(Duration::from_secs(8))
        .set("Accept", "application/json")
        .set("User-Agent", "mm-dashboard/0.1 (home-dashboard)")
        .call()
        .map_err(|e| format!("Nominatim error: {e}"))?;

    let arr: Vec<serde_json::Value> = resp
        .into_json()
        .map_err(|e| format!("Nominatim JSON error: {e}"))?;

    let mut list = Vec::new();
    for item in arr {
        let Some(clat) = item["lat"].as_str().and_then(|s| s.parse::<f64>().ok()) else {
            continue;
        };
        let Some(clon) = item["lon"].as_str().and_then(|s| s.parse::<f64>().ok()) else {
            continue;
        };
        let tags = &item["extratags"];
        let operator = tags["operator"]
            .as_str()
            .or_else(|| tags["brand"].as_str())
            .or_else(|| tags["network"].as_str())
            .unwrap_or("EV Charger")
            .to_string();
        let display_short = item["display_name"]
            .as_str()
            .and_then(|s| s.split(',').next())
            .unwrap_or("EV Charger")
            .trim()
            .to_string();
        let name = item["name"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| {
                if operator != "EV Charger" {
                    format!("{operator} · {display_short}")
                } else {
                    display_short
                }
            });
        let capacity = tags["capacity"]
            .as_str()
            .and_then(|s| s.parse::<u32>().ok());
        let power_kw = tags["socket:type2_combo:output"]
            .as_str()
            .or_else(|| tags["socket:chademo:output"].as_str())
            .or_else(|| tags["socket:type2:output"].as_str())
            .or_else(|| tags["maxpower"].as_str())
            .map(|s| s.to_string());

        list.push(EvCharger {
            name,
            operator,
            lat: clat,
            lon: clon,
            distance_km: haversine_km(lat, lon, clat, clon),
            power_kw,
            capacity,
            available: None,
            price_kwh: None,
            price_label: None,
        });
    }
    Ok(list)
}
