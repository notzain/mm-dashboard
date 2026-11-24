use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StoredBambuCloudAuth {
    pub email: String,
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct BambuCloudStatus {
    pub signed_in: bool,
    pub email: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct MakerWorldCategory {
    pub id: u64,
    pub name: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct MakerWorldItem {
    pub id: String,
    pub title: String,
    pub author: String,
    pub likes: String,
    pub downloads: String,
    pub thumbnail_url: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct MakerWorldSearchResult {
    pub total: usize,
    pub items: Vec<MakerWorldItem>,
    pub status: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct ProfileFilament {
    pub material: String,
    pub color: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct MakerWorldProfile {
    pub id: u64,
    pub title: String,
    pub prediction_secs: u64,
    pub time_label: String,
    pub weight_g: f64,
    pub need_ams: bool,
    pub a1_mini_ready: bool,
    pub filaments: Vec<ProfileFilament>,
}

#[derive(Clone, Debug, Serialize)]
pub struct MakerWorldDetail {
    pub id: String,
    pub title: String,
    pub author: String,
    pub likes: String,
    pub downloads: String,
    pub description: String,
    pub image_urls: Vec<String>,
    pub profiles: Vec<MakerWorldProfile>,
}

fn http_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(6))
        .timeout_read(Duration::from_secs(20))
        .build()
}

fn cloud_auth_path() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        let dir = PathBuf::from(home).join(".mm-dashboard");
        let _ = std::fs::create_dir_all(&dir);
        dir.join("bambu_cloud.json")
    } else {
        PathBuf::from(".mm_bambu_cloud.json")
    }
}

fn cache_dir() -> PathBuf {
    let dir = if let Ok(home) = std::env::var("HOME") {
        PathBuf::from(home).join(".mm-dashboard").join("cache")
    } else {
        PathBuf::from(".mm_cache")
    };
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub fn load_cloud_auth() -> Option<StoredBambuCloudAuth> {
    let raw = std::fs::read_to_string(cloud_auth_path()).ok()?;
    let auth: StoredBambuCloudAuth = serde_json::from_str(&raw).ok()?;
    if auth.access_token.trim().is_empty() {
        return None;
    }
    Some(auth)
}

pub fn save_cloud_auth(auth: &StoredBambuCloudAuth) {
    if let Ok(json) = serde_json::to_string_pretty(auth) {
        let path = cloud_auth_path();
        if std::fs::write(&path, json).is_ok() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
            }
        }
    }
}

pub fn clear_cloud_auth() {
    let _ = std::fs::remove_file(cloud_auth_path());
}

pub fn cloud_status() -> BambuCloudStatus {
    match load_cloud_auth() {
        Some(a) => BambuCloudStatus {
            signed_in: true,
            email: a.email,
        },
        None => BambuCloudStatus {
            signed_in: false,
            email: String::new(),
        },
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct LoginStepResult {
    pub ok: bool,
    pub needs_code: bool,
    pub message: String,
}

pub fn login_start(email: &str, password: &str) -> LoginStepResult {
    let resp = http_agent()
        .post("https://api.bambulab.com/v1/user-service/user/login")
        .set("User-Agent", "Mozilla/5.0")
        .send_json(serde_json::json!({
            "account": email.trim(),
            "password": password,
            "apiError": ""
        }));

    match resp {
        Ok(r) => match r.into_json::<serde_json::Value>() {
            Ok(v) => {
                if let Some(tok) = v.get("accessToken").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                    let refresh = v
                        .get("refreshToken")
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string();
                    save_cloud_auth(&StoredBambuCloudAuth {
                        email: email.trim().to_string(),
                        access_token: tok.to_string(),
                        refresh_token: refresh,
                    });
                    return LoginStepResult {
                        ok: true,
                        needs_code: false,
                        message: "Signed in to Bambu Cloud.".into(),
                    };
                }
                if v.get("loginType").and_then(|x| x.as_str()) == Some("verifyCode") {
                    let _ = http_agent()
                        .post("https://api.bambulab.com/v1/user-service/user/sendemail/code")
                        .set("User-Agent", "Mozilla/5.0")
                        .send_json(serde_json::json!({
                            "email": email.trim(),
                            "type": "codeLogin"
                        }));
                    return LoginStepResult {
                        ok: true,
                        needs_code: true,
                        message: "Verification code sent to your email.".into(),
                    };
                }
                let err = v
                    .get("message")
                    .and_then(|x| x.as_str())
                    .unwrap_or("Login failed");
                LoginStepResult {
                    ok: false,
                    needs_code: false,
                    message: err.to_string(),
                }
            }
            Err(e) => LoginStepResult {
                ok: false,
                needs_code: false,
                message: format!("Parse error: {e}"),
            },
        },
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            LoginStepResult {
                ok: false,
                needs_code: false,
                message: format!("Bambu Cloud returned HTTP {code}: {body}"),
            }
        }
        Err(e) => LoginStepResult {
            ok: false,
            needs_code: false,
            message: format!("Network error: {e}"),
        },
    }
}

pub fn login_verify_code(email: &str, code: &str) -> LoginStepResult {
    let resp = http_agent()
        .post("https://api.bambulab.com/v1/user-service/user/login")
        .set("User-Agent", "Mozilla/5.0")
        .send_json(serde_json::json!({
            "account": email.trim(),
            "code": code.trim(),
        }));

    match resp {
        Ok(r) => match r.into_json::<serde_json::Value>() {
            Ok(v) => {
                if let Some(tok) = v.get("accessToken").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                    let refresh = v
                        .get("refreshToken")
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string();
                    save_cloud_auth(&StoredBambuCloudAuth {
                        email: email.trim().to_string(),
                        access_token: tok.to_string(),
                        refresh_token: refresh,
                    });
                    LoginStepResult {
                        ok: true,
                        needs_code: false,
                        message: "Signed in to Bambu Cloud.".into(),
                    }
                } else {
                    let err = v
                        .get("message")
                        .and_then(|x| x.as_str())
                        .unwrap_or("Invalid verification code");
                    LoginStepResult {
                        ok: false,
                        needs_code: true,
                        message: err.to_string(),
                    }
                }
            }
            Err(e) => LoginStepResult {
                ok: false,
                needs_code: true,
                message: format!("Parse error: {e}"),
            },
        },
        Err(ureq::Error::Status(code_num, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            LoginStepResult {
                ok: false,
                needs_code: true,
                message: format!("HTTP {code_num}: {body}"),
            }
        }
        Err(e) => LoginStepResult {
            ok: false,
            needs_code: true,
            message: format!("Network error: {e}"),
        },
    }
}

pub fn save_manual_token(token: &str, email: &str) -> LoginStepResult {
    let clean = token.trim().strip_prefix("Bearer ").unwrap_or(token.trim());
    if clean.is_empty() {
        return LoginStepResult {
            ok: false,
            needs_code: false,
            message: "Token cannot be empty.".into(),
        };
    }
    save_cloud_auth(&StoredBambuCloudAuth {
        email: if email.trim().is_empty() {
            "Bambu User".into()
        } else {
            email.trim().to_string()
        },
        access_token: clean.to_string(),
        refresh_token: String::new(),
    });
    LoginStepResult {
        ok: true,
        needs_code: false,
        message: "Saved Bambu Cloud token.".into(),
    }
}

pub fn fetch_categories() -> Vec<MakerWorldCategory> {
    static CACHE: OnceLock<Mutex<Option<Vec<MakerWorldCategory>>>> = OnceLock::new();
    let lock = CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = lock.lock() {
        if let Some(cats) = guard.as_ref() {
            return cats.clone();
        }
    }

    let mut result = Vec::new();
    if let Ok(resp) = http_agent()
        .get("https://api.bambulab.com/v1/design-service/design/category")
        .set("User-Agent", "Mozilla/5.0")
        .call()
    {
        if let Ok(json) = resp.into_json::<serde_json::Value>() {
            if let Some(children) = json.get("children").and_then(|v| v.as_array()) {
                for c in children {
                    let id = c.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
                    let name = c.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if id > 0 && !name.is_empty() && id != 2000 {
                        result.push(MakerWorldCategory {
                            id,
                            name: name.to_string(),
                        });
                    }
                }
            }
        }
    }

    if result.is_empty() {
        result = vec![
            MakerWorldCategory { id: 900, name: "3D Printer".into() },
            MakerWorldCategory { id: 100, name: "Art".into() },
            MakerWorldCategory { id: 500, name: "Education".into() },
            MakerWorldCategory { id: 200, name: "Fashion".into() },
            MakerWorldCategory { id: 300, name: "Hobby & DIY".into() },
            MakerWorldCategory { id: 400, name: "Household".into() },
            MakerWorldCategory { id: 600, name: "Miniatures".into() },
            MakerWorldCategory { id: 1000, name: "Props & Cosplays".into() },
            MakerWorldCategory { id: 700, name: "Tools".into() },
            MakerWorldCategory { id: 800, name: "Toys & Games".into() },
        ];
    }

    if let Ok(mut guard) = lock.lock() {
        *guard = Some(result.clone());
    }
    result
}

pub fn search_models(
    query: &str,
    category: Option<u64>,
    offset: usize,
    limit: usize,
) -> MakerWorldSearchResult {
    let q_encoded = url_encode(query.trim());
    let mut url = format!(
        "https://api.bambulab.com/v1/search-service/select/design2?keyword={q_encoded}&order=hot&limit={limit}&offset={offset}"
    );
    if let Some(cat) = category.filter(|&c| c > 0) {
        url.push_str(&format!("&categories={cat}"));
    }

    let resp = match http_agent().get(&url).set("User-Agent", "Mozilla/5.0").call() {
        Ok(r) => r,
        Err(e) => {
            return MakerWorldSearchResult {
                total: 0,
                items: Vec::new(),
                status: format!("MakerWorld error: {e}"),
            };
        }
    };

    let json: serde_json::Value = match resp.into_json() {
        Ok(v) => v,
        Err(e) => {
            return MakerWorldSearchResult {
                total: 0,
                items: Vec::new(),
                status: format!("Parse error: {e}"),
            };
        }
    };

    let total = json.get("total").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
    let hits = json
        .get("hits")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let items: Vec<MakerWorldItem> = hits
        .into_iter()
        .map(|h| {
            let id = h
                .get("id")
                .and_then(|v| v.as_u64())
                .map(|n| n.to_string())
                .unwrap_or_default();
            let title = h
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("Untitled")
                .to_string();
            let author = h
                .pointer("/designCreator/name")
                .and_then(|v| v.as_str())
                .unwrap_or("Maker")
                .to_string();
            let likes = format_count(h.get("likeCount").and_then(|v| v.as_u64()).unwrap_or(0));
            let downloads = format_count(
                h.get("downloadCount")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0),
            );
            let thumbnail_url = h
                .get("cover")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            MakerWorldItem {
                id,
                title,
                author,
                likes,
                downloads,
                thumbnail_url,
            }
        })
        .collect();

    let status = if items.is_empty() {
        "No MakerWorld models found".into()
    } else {
        format!("MakerWorld ({} results)", format_count(total as u64))
    };

    MakerWorldSearchResult {
        total,
        items,
        status,
    }
}

pub fn fetch_project_detail(id: &str) -> Result<MakerWorldDetail, String> {
    let url = format!("https://api.bambulab.com/v1/design-service/design/{id}");
    let resp = http_agent()
        .get(&url)
        .set("User-Agent", "Mozilla/5.0")
        .call()
        .map_err(|e| format!("Network error: {e}"))?;

    let v: serde_json::Value = resp.into_json().map_err(|e| format!("Parse error: {e}"))?;

    let title = v
        .get("title")
        .and_then(|x| x.as_str())
        .unwrap_or("Untitled")
        .to_string();
    let author = v
        .pointer("/designCreator/name")
        .and_then(|x| x.as_str())
        .unwrap_or("Maker")
        .to_string();
    let likes = format_count(v.get("likeCount").and_then(|x| x.as_u64()).unwrap_or(0));
    let downloads = format_count(
        v.get("downloadCount")
            .and_then(|x| x.as_u64())
            .unwrap_or(0),
    );
    let summary_raw = v.get("summary").and_then(|x| x.as_str()).unwrap_or("");
    let description = strip_html(summary_raw);

    let mut image_urls = Vec::new();
    if let Some(cover) = v.get("coverUrl").and_then(|x| x.as_str()) {
        if !cover.is_empty() {
            image_urls.push(cover.to_string());
        }
    }
    if let Some(pics) = v
        .pointer("/designExtension/design_pictures")
        .and_then(|x| x.as_array())
    {
        for p in pics {
            if let Some(u) = p.get("url").and_then(|x| x.as_str()) {
                if !u.is_empty() && !image_urls.contains(&u.to_string()) {
                    image_urls.push(u.to_string());
                }
            }
        }
    }

    let mut profiles = Vec::new();
    if let Some(instances) = v.get("instances").and_then(|x| x.as_array()) {
        for inst in instances {
            let pid = inst.get("id").and_then(|x| x.as_u64()).unwrap_or(0);
            if pid == 0 {
                continue;
            }
            let ptitle = inst
                .get("title")
                .and_then(|x| x.as_str())
                .unwrap_or("Print Profile")
                .to_string();
            let prediction_secs = inst.get("prediction").and_then(|x| x.as_u64()).unwrap_or(0);
            let weight_g = inst.get("weight").and_then(|x| x.as_f64()).unwrap_or(0.0);
            let need_ams = inst.get("needAms").and_then(|x| x.as_bool()).unwrap_or(false);

            let mut filaments = Vec::new();
            if let Some(fils) = inst.get("instanceFilaments").and_then(|x| x.as_array()) {
                for f in fils {
                    let mat = f
                        .get("type")
                        .and_then(|x| x.as_str())
                        .unwrap_or("PLA")
                        .to_string();
                    let col = f
                        .get("color")
                        .and_then(|x| x.as_str())
                        .unwrap_or("#94a3b8")
                        .to_string();
                    filaments.push(ProfileFilament {
                        material: mat,
                        color: col,
                    });
                }
            }

            let title_lower = ptitle.to_ascii_lowercase();
            let is_a1_mini_entry = |obj: &serde_json::Value| -> bool {
                let dev = obj
                    .get("devModelName")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_ascii_uppercase();
                let prod = obj
                    .get("devProductName")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                dev == "N1" || prod.contains("a1 mini")
            };
            let compat_direct = inst
                .pointer("/extention/modelInfo/compatibility")
                .map(is_a1_mini_entry)
                .unwrap_or(false);
            let compat_other = inst
                .pointer("/extention/modelInfo/otherCompatibility")
                .and_then(|x| x.as_array())
                .map(|arr| arr.iter().any(is_a1_mini_entry))
                .unwrap_or(false);
            let compat_variants = inst
                .pointer("/extention/otherCompatibilityModelInfo")
                .and_then(|x| x.as_array())
                .map(|arr| arr.iter().any(is_a1_mini_entry))
                .unwrap_or(false);
            let a1_mini_ready = compat_direct
                || compat_other
                || compat_variants
                || title_lower.contains("a1 mini")
                || title_lower.contains("a1m");

            profiles.push(MakerWorldProfile {
                id: pid,
                title: ptitle,
                prediction_secs,
                time_label: format_duration(prediction_secs),
                weight_g,
                need_ams,
                a1_mini_ready,
                filaments,
            });
        }
    }

    Ok(MakerWorldDetail {
        id: id.to_string(),
        title,
        author,
        likes,
        downloads,
        description,
        image_urls,
        profiles,
    })
}

pub fn download_profile_3mf(instance_id: u64) -> Result<(PathBuf, bool), String> {
    let auth = load_cloud_auth()
        .ok_or_else(|| "AUTH_REQUIRED: Sign in to Bambu Cloud to download MakerWorld profiles.".to_string())?;

    let url = format!(
        "https://api.bambulab.com/v1/design-service/instance/{instance_id}/f3mf?type=download"
    );
    let resp = http_agent()
        .get(&url)
        .set("User-Agent", "Mozilla/5.0")
        .set("Authorization", &format!("Bearer {}", auth.access_token))
        .call()
        .map_err(|e| match e {
            ureq::Error::Status(401 | 403, _) => {
                clear_cloud_auth();
                "AUTH_EXPIRED: Bambu Cloud session expired — please sign in again.".to_string()
            }
            other => format!("Download error: {other}"),
        })?;

    let content_type = resp.content_type().to_ascii_lowercase();
    let out_path = cache_dir().join(format!("mw_{instance_id}.3mf"));

    if content_type.contains("application/json") {
        let v: serde_json::Value = resp.into_json().map_err(|e| format!("Parse error: {e}"))?;
        let dl_url = v
            .get("url")
            .and_then(|x| x.as_str())
            .ok_or_else(|| "MakerWorld did not return a download URL.".to_string())?;
        let bin_resp = http_agent()
            .get(dl_url)
            .set("User-Agent", "Mozilla/5.0")
            .call()
            .map_err(|e| format!("CDN download failed: {e}"))?;
        let mut bytes = Vec::new();
        bin_resp
            .into_reader()
            .take(150 * 1024 * 1024)
            .read_to_end(&mut bytes)
            .map_err(|e| format!("Read error: {e}"))?;
        std::fs::write(&out_path, bytes).map_err(|e| format!("Write error: {e}"))?;
    } else {
        let mut bytes = Vec::new();
        resp.into_reader()
            .take(150 * 1024 * 1024)
            .read_to_end(&mut bytes)
            .map_err(|e| format!("Read error: {e}"))?;
        std::fs::write(&out_path, bytes).map_err(|e| format!("Write error: {e}"))?;
    }

    let has_gcode = check_3mf_has_gcode(&out_path);
    Ok((out_path, has_gcode))
}

fn check_3mf_has_gcode(path: &PathBuf) -> bool {
    let Ok(out) = Command::new("unzip").arg("-l").arg(path).output() else {
        return false;
    };
    let listing = String::from_utf8_lossy(&out.stdout);
    listing.contains("Metadata/plate_") && listing.contains(".gcode")
}

fn format_duration(secs: u64) -> String {
    if secs == 0 {
        return "—".into();
    }
    let mins = (secs + 30) / 60;
    let hrs = mins / 60;
    let rem = mins % 60;
    if hrs > 0 {
        format!("{hrs}h {rem}m")
    } else {
        format!("{mins}m")
    }
}

fn format_count(n: u64) -> String {
    if n >= 1_000_000 {
        format!("{:.1}M", n as f64 / 1_000_000.0)
    } else if n >= 1_000 {
        format!("{:.1}k", n as f64 / 1_000.0)
    } else {
        n.to_string()
    }
}

fn strip_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}
