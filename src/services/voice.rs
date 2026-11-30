use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const GEMINI_CHAT_MODELS: &[&str] = &[
    "gemini-flash-lite-latest",
    "gemini-3.5-flash-lite",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
];
const GEMINI_TTS_MODELS: &[&str] = &[
    "gemini-3.8-flash-tts",
    "gemini-3.1-flash-tts-preview",
    "gemini-2.5-flash-preview-tts",
    "gemini-3.8-flash-lite-tts",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeminiTurnResponse {
    pub text: Option<String>,
    pub function_calls: Vec<GeminiFunctionCall>,
    pub raw_model_content: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeminiFunctionCall {
    pub name: String,
    pub args: Value,
}

pub fn build_tool_declarations(enabled: Option<&[String]>) -> Value {
    let allow = |cat: &str| -> bool {
        match enabled {
            None => true,
            Some(list) => list.iter().any(|x| x == cat),
        }
    };

    let mut decls: Vec<Value> = Vec::new();

    if allow("timers") {
        decls.push(json!({
            "name": "set_timer",
            "description": "Create and start a countdown timer on the dashboard.",
            "parameters": {
                "type": "OBJECT",
                "properties": {
                    "seconds": { "type": "INTEGER", "description": "Duration in seconds (e.g. 600 for 10 minutes)." },
                    "label": { "type": "STRING", "description": "Short label for the timer, e.g. 'Pasta' or 'Tea'." }
                },
                "required": ["seconds"]
            }
        }));
        decls.push(json!({
            "name": "control_timer",
            "description": "List, pause, resume, add time to, or cancel active dashboard timers.",
            "parameters": {
                "type": "OBJECT",
                "properties": {
                    "action": { "type": "STRING", "enum": ["list", "pause", "resume", "cancel", "cancel_all", "add"] },
                    "id": { "type": "STRING", "description": "Optional timer ID; if omitted for pause/resume/cancel, applies to the most recent timer." },
                    "seconds": { "type": "INTEGER", "description": "Seconds to add when action is 'add'." }
                },
                "required": ["action"]
            }
        }));
    }

    if allow("polestar") {
        decls.push(json!({
            "name": "get_polestar_status",
            "description": "Get the Polestar 2 electric car battery percentage, range, charging status, location, climate preheating status, battery preconditioning state, and exterior lock/door/window/hood/tailgate status.",
            "parameters": { "type": "OBJECT", "properties": {} }
        }));
        decls.push(json!({
            "name": "polestar_preheat",
            "description": "Start or stop Polestar 2 cabin climate preheating (and by default also battery preconditioning).",
            "parameters": {
                "type": "OBJECT",
                "properties": {
                    "action": { "type": "STRING", "enum": ["start", "stop"], "description": "Whether to start or stop preheating." },
                    "target_temp_c": { "type": "NUMBER", "description": "Optional target cabin temperature in Celsius (16 to 28, default 21)." },
                    "include_battery": { "type": "BOOLEAN", "description": "Whether to also start/stop HV battery preconditioning (defaults to true)." }
                },
                "required": ["action"]
            }
        }));
        decls.push(json!({
            "name": "polestar_battery_preconditioning",
            "description": "Start or stop Polestar 2 HV battery preconditioning independently.",
            "parameters": {
                "type": "OBJECT",
                "properties": {
                    "action": { "type": "STRING", "enum": ["start", "stop"], "description": "Whether to start or stop battery preconditioning." }
                },
                "required": ["action"]
            }
        }));
    }

    if allow("weather") {
        decls.push(json!({
            "name": "get_weather",
            "description": "Get the current weather, temperature, wind, and forecast for the dashboard location.",
            "parameters": { "type": "OBJECT", "properties": {} }
        }));
    }

    if allow("spotify") {
        decls.push(json!({
            "name": "get_spotify_status",
            "description": "Get the currently playing Spotify track, artist, playback state, and active device.",
            "parameters": { "type": "OBJECT", "properties": {} }
        }));
        decls.push(json!({
            "name": "control_spotify",
            "description": "Control Spotify playback.",
            "parameters": {
                "type": "OBJECT",
                "properties": {
                    "action": { "type": "STRING", "enum": ["play", "pause", "next", "previous"] }
                },
                "required": ["action"]
            }
        }));
    }

    if allow("bambu") {
        decls.push(json!({
            "name": "get_bambu_status",
            "description": "Get the Bambu Lab A1 3D printer status, print progress, remaining minutes, and temperatures.",
            "parameters": { "type": "OBJECT", "properties": {} }
        }));
        decls.push(json!({
            "name": "control_bambu",
            "description": "Control the Bambu Lab A1 3D printer light or pause/resume an active print.",
            "parameters": {
                "type": "OBJECT",
                "properties": {
                    "action": { "type": "STRING", "enum": ["light_on", "light_off", "pause", "resume"] }
                },
                "required": ["action"]
            }
        }));
    }

    if allow("calendar") {
        decls.push(json!({
            "name": "get_calendar_events",
            "description": "Get upcoming calendar events from the dashboard calendar.",
            "parameters": { "type": "OBJECT", "properties": {} }
        }));
    }

    if allow("pihole") {
        decls.push(json!({
            "name": "get_pihole_status",
            "description": "Get Pi-hole DNS blocking stats (queries blocked, block percentage).",
            "parameters": { "type": "OBJECT", "properties": {} }
        }));
    }

    if allow("network") {
        decls.push(json!({
            "name": "get_network_status",
            "description": "Get the latest internet download/upload speed and latency from the Network widget.",
            "parameters": { "type": "OBJECT", "properties": {} }
        }));
    }

    decls.push(json!({
        "name": "set_screen_dimmed",
        "description": "Put the kiosk display into Nightstand/Sleep mode (true) or wake it up (false).",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "dimmed": { "type": "BOOLEAN" }
            },
            "required": ["dimmed"]
        }
    }));

    json!([{ "functionDeclarations": decls }])
}

pub fn call_gemini_chat(
    api_key: &str,
    contents: &[Value],
    tools: &Value,
) -> Result<GeminiTurnResponse, String> {
    let now_str = std::process::Command::new("date")
        .arg("+%A, %Y-%m-%d %H:%M")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    let mut body = json!({
        "systemInstruction": {
            "parts": [{
                "text": format!(
                    "You are the voice assistant for MM Dashboard, a 24/7 smart-home kiosk. \
                     Current local date and time: {}. \
                     Use the provided tools to read or control widgets (timers, Polestar 2, Spotify, weather, Bambu A1, calendar, Pi-hole, network, screen sleep). \
                     Reply in the same language the user spoke, concisely in 1-2 natural sentences with no markdown or bullet points.",
                    now_str
                )
            }]
        },
        "contents": contents,
        "generationConfig": {
            "temperature": 0.4,
            "maxOutputTokens": 512
        }
    });
    if tools.as_array().map(|a| !a.is_empty()).unwrap_or(false) {
        body["tools"] = tools.clone();
    }

    let clean_key: String = api_key.chars().filter(|c| !c.is_whitespace()).collect();
    let payload_str = serde_json::to_string(&body).map_err(|e| format!("JSON encode error: {}", e))?;
    let mut last_err = String::new();
    let mut resp_opt = None;

    for model in GEMINI_CHAT_MODELS {
        let url = format!(
            "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
            model
        );
        println!("[voice] POST {} ({} bytes)", model, payload_str.len());
        let started = std::time::Instant::now();
        let res = ureq::post(&url)
            .set("x-goog-api-key", &clean_key)
            .set("Content-Type", "application/json")
            .set("Accept", "application/json")
            .set("User-Agent", "mm-dashboard/0.1")
            .timeout(std::time::Duration::from_secs(15))
            .send_string(&payload_str);
        match res {
            Ok(r) => {
                println!("[voice] {} responded in {}ms", model, started.elapsed().as_millis());
                resp_opt = Some(r);
                break;
            }
            Err(ureq::Error::Status(code, r)) if matches!(code, 404 | 429 | 500 | 502 | 503 | 504) => {
                let body_txt = r.into_string().unwrap_or_default();
                last_err = format!("{} HTTP {}: {}", model, code, body_txt.chars().take(180).collect::<String>());
                eprintln!("[voice] {} — trying next model...", last_err);
                continue;
            }
            Err(ureq::Error::Status(code, r)) => {
                let body_txt = r.into_string().unwrap_or_default();
                last_err = format!("Gemini API HTTP {}: {}", code, body_txt.chars().take(240).collect::<String>());
                eprintln!("[voice] {}", last_err);
                return Err(last_err);
            }
            Err(ureq::Error::Transport(t)) => {
                last_err = format!("{} transport error: {}", model, t);
                eprintln!("[voice] {} — trying next model...", last_err);
                continue;
            }
        }
    }
    let resp = resp_opt.ok_or_else(|| {
        if last_err.is_empty() {
            "All Gemini models failed".to_string()
        } else {
            last_err
        }
    })?;

    let json: Value = resp
        .into_json()
        .map_err(|e| format!("Failed to parse Gemini JSON: {}", e))?;

    let content = json
        .pointer("/candidates/0/content")
        .cloned()
        .ok_or_else(|| "Gemini returned no candidate content".to_string())?;

    let parts = content
        .get("parts")
        .and_then(|p| p.as_array())
        .cloned()
        .unwrap_or_default();

    let mut text_parts: Vec<String> = Vec::new();
    let mut function_calls: Vec<GeminiFunctionCall> = Vec::new();

    for p in &parts {
        if let Some(t) = p.get("text").and_then(|v| v.as_str()) {
            if !t.trim().is_empty() {
                text_parts.push(t.trim().to_string());
            }
        }
        if let Some(fc) = p.get("functionCall") {
            let name = fc.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let args = fc.get("args").cloned().unwrap_or_else(|| json!({}));
            if !name.is_empty() {
                function_calls.push(GeminiFunctionCall { name, args });
            }
        }
    }

    Ok(GeminiTurnResponse {
        text: if text_parts.is_empty() {
            None
        } else {
            Some(text_parts.join(" "))
        },
        function_calls,
        raw_model_content: content,
    })
}

pub fn synthesize_tts_wav_base64(
    api_key: &str,
    text: &str,
    voice_name: &str,
) -> Result<String, String> {
    let voice = if voice_name.trim().is_empty() {
        "Kore"
    } else {
        voice_name.trim()
    };

    let body = json!({
        "contents": [{
            "parts": [{ "text": text }]
        }],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "voiceConfig": {
                    "prebuiltVoiceConfig": {
                        "voiceName": voice
                    }
                }
            }
        }
    });

    let clean_key: String = api_key.chars().filter(|c| !c.is_whitespace()).collect();
    let payload_str = serde_json::to_string(&body).map_err(|e| format!("JSON encode error: {}", e))?;
    let mut last_err = String::new();
    let mut resp_opt = None;

    for model in GEMINI_TTS_MODELS {
        let url = format!(
            "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
            model
        );
        let res = ureq::post(&url)
            .set("x-goog-api-key", &clean_key)
            .set("Content-Type", "application/json")
            .set("Accept", "application/json")
            .set("User-Agent", "mm-dashboard/0.1")
            .timeout(std::time::Duration::from_secs(18))
            .send_string(&payload_str);
        match res {
            Ok(r) => {
                resp_opt = Some(r);
                break;
            }
            Err(ureq::Error::Status(code, r)) if matches!(code, 404 | 429 | 500 | 502 | 503 | 504) => {
                let body_txt = r.into_string().unwrap_or_default();
                last_err = format!("{} HTTP {}: {}", model, code, body_txt.chars().take(180).collect::<String>());
                eprintln!("[voice] TTS {} — trying next model...", last_err);
                continue;
            }
            Err(ureq::Error::Status(code, r)) => {
                let body_txt = r.into_string().unwrap_or_default();
                let msg = format!("Gemini TTS HTTP {}: {}", code, body_txt.chars().take(240).collect::<String>());
                eprintln!("[voice] {}", msg);
                return Err(msg);
            }
            Err(ureq::Error::Transport(t)) => {
                last_err = format!("{} transport error: {}", model, t);
                eprintln!("[voice] TTS {} — trying next model...", last_err);
                continue;
            }
        }
    }
    let resp = resp_opt.ok_or_else(|| {
        if last_err.is_empty() {
            "All Gemini TTS models failed".to_string()
        } else {
            last_err
        }
    })?;

    let json: Value = resp
        .into_json()
        .map_err(|e| format!("Failed to parse Gemini TTS JSON: {}", e))?;

    let inline = json
        .pointer("/candidates/0/content/parts/0/inlineData")
        .ok_or_else(|| "Gemini TTS returned no audio data".to_string())?;

    let b64 = inline
        .get("data")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing inlineData.data in Gemini TTS response".to_string())?;

    let mime = inline
        .get("mimeType")
        .and_then(|v| v.as_str())
        .unwrap_or("audio/L16;rate=24000");

    let raw_bytes = B64
        .decode(b64)
        .map_err(|e| format!("Invalid base64 audio from Gemini TTS: {}", e))?;

    // Gemini TTS returns raw signed 16-bit little-endian PCM at 24kHz mono.
    if mime.contains("L16") || mime.contains("pcm") {
        let wav = wrap_pcm_in_wav(&raw_bytes, 24000, 1, 16);
        Ok(B64.encode(wav))
    } else {
        Ok(b64.to_string())
    }
}

fn wrap_pcm_in_wav(pcm: &[u8], sample_rate: u32, channels: u16, bits_per_sample: u16) -> Vec<u8> {
    let data_len = pcm.len() as u32;
    let byte_rate = sample_rate * (channels as u32) * (bits_per_sample as u32 / 8);
    let block_align = channels * (bits_per_sample / 8);
    let riff_len = 36 + data_len;

    let mut out = Vec::with_capacity(44 + pcm.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_len.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&channels.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&bits_per_sample.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    out.extend_from_slice(pcm);
    out
}

pub fn test_api_key(api_key: &str) -> Result<String, String> {
    let contents = vec![json!({
        "role": "user",
        "parts": [{ "text": "Reply with exactly: Ready." }]
    })];
    let tools = json!([]);
    let res = call_gemini_chat(api_key, &contents, &tools)?;
    Ok(res.text.unwrap_or_else(|| "Ready.".to_string()))
}
