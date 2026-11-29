use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tokio::sync::{mpsc, RwLock};
use vosk::{DecodingState, LogLevel, Model, Recognizer};

const TARGET_RATE: usize = 16_000;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WakewordStatus {
    pub enabled: bool,
    pub running: bool,
    pub phrase: String,
    pub language: String,
    pub model_ready: bool,
    pub downloading: bool,
    pub download_lang: Option<String>,
    pub download_progress: u8,
    pub download_stage: Option<String>,
    pub last_error: Option<String>,
    pub last_triggered_ms: i64,
    pub mic_rms: f32,
}

#[derive(Debug, Clone, Serialize)]
pub struct VoiceStateUpdate {
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    pub is_final: bool,
}

#[derive(Clone)]
pub struct WakewordService {
    pub status: Arc<RwLock<WakewordStatus>>,
    models: Arc<std::sync::Mutex<HashMap<String, Arc<Model>>>>,
    stop_flag: Arc<std::sync::Mutex<Arc<AtomicBool>>>,
    download_lock: Arc<tokio::sync::Mutex<()>>,
    pub busy: Arc<AtomicBool>,
}

impl WakewordService {
    pub fn new() -> Self {
        let lang = "en".to_string();
        let ready = Self::model_dir_for(&lang).join("conf").exists();
        Self {
            status: Arc::new(RwLock::new(WakewordStatus {
                language: lang,
                model_ready: ready,
                ..Default::default()
            })),
            models: Arc::new(std::sync::Mutex::new(HashMap::new())),
            stop_flag: Arc::new(std::sync::Mutex::new(Arc::new(AtomicBool::new(false)))),
            download_lock: Arc::new(tokio::sync::Mutex::new(())),
            busy: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn model_dir_for(lang: &str) -> PathBuf {
        let folder = if lang.eq_ignore_ascii_case("nl") {
            "model-nl"
        } else {
            "model"
        };
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home).join(".mm-dashboard").join("vosk").join(folder);
        }
        PathBuf::from(format!(".mm-vosk-{}", folder))
    }

    /// Lazily loads and caches the shared Vosk model for the given language ("en" or "nl").
    pub fn get_or_load_model(&self, lang: &str) -> Result<Arc<Model>, String> {
        let key = if lang.eq_ignore_ascii_case("nl") { "nl" } else { "en" };
        if let Ok(guard) = self.models.lock() {
            if let Some(m) = guard.get(key) {
                return Ok(m.clone());
            }
        }
        let dir = Self::model_dir_for(key);
        if !dir.join("conf").exists() {
            return Err(format!(
                "Vosk {} model not found at {}.",
                key,
                dir.display()
            ));
        }
        vosk::set_log_level(LogLevel::Warn);
        let path_str = dir.to_string_lossy().to_string();
        let loaded = Model::new(&path_str)
            .ok_or_else(|| format!("Failed to load Vosk model from {}", path_str))?;
        let arc = Arc::new(loaded);
        if let Ok(mut guard) = self.models.lock() {
            guard.insert(key.to_string(), arc.clone());
        }
        Ok(arc)
    }

    pub async fn ensure_model_downloaded(&self, lang: &str) -> Result<(), String> {
        let key = if lang.eq_ignore_ascii_case("nl") { "nl" } else { "en" };
        let target_dir = Self::model_dir_for(key);
        if target_dir.join("conf").exists() {
            return Ok(());
        }

        let _guard = self.download_lock.lock().await;
        if target_dir.join("conf").exists() {
            return Ok(());
        }

        let (url, extracted_name, label) = if key == "nl" {
            (
                "https://alphacephei.com/vosk/models/vosk-model-small-nl-0.22.zip",
                "vosk-model-small-nl-0.22",
                "Dutch",
            )
        } else {
            (
                "https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip",
                "vosk-model-small-en-us-0.15",
                "English",
            )
        };

        {
            let mut st = self.status.write().await;
            st.downloading = true;
            st.download_lang = Some(key.to_string());
            st.download_progress = 0;
            st.download_stage = Some(format!("Downloading {} speech model…", label));
            st.last_error = None;
        }

        let status_arc = self.status.clone();
        let target_c = target_dir.clone();
        let res = tokio::task::spawn_blocking(move || -> Result<(), String> {
            use std::io::{Read, Write};
            let parent = target_c
                .parent()
                .ok_or_else(|| "Invalid model directory".to_string())?;
            std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create dir: {}", e))?;
            let zip_path = parent.join(format!("{}.zip.part", extracted_name));

            let resp = ureq::get(url)
                .timeout(std::time::Duration::from_secs(180))
                .call()
                .map_err(|e| format!("Download failed: {}", e))?;

            let total_bytes: u64 = resp
                .header("Content-Length")
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(42_000_000);

            let mut reader = resp.into_reader();
            let mut file = std::fs::File::create(&zip_path)
                .map_err(|e| format!("Failed to create temp zip: {}", e))?;
            let mut buf = [0u8; 65536];
            let mut downloaded: u64 = 0;
            let mut last_pct: u8 = 0;

            loop {
                let n = reader
                    .read(&mut buf)
                    .map_err(|e| format!("Download read error: {}", e))?;
                if n == 0 {
                    break;
                }
                file.write_all(&buf[..n])
                    .map_err(|e| format!("Disk write error: {}", e))?;
                downloaded += n as u64;
                let pct = ((downloaded.saturating_mul(88)) / total_bytes.max(1)).min(88) as u8;
                if pct != last_pct {
                    last_pct = pct;
                    let mb_done = downloaded as f32 / (1024.0 * 1024.0);
                    let mb_tot = total_bytes as f32 / (1024.0 * 1024.0);
                    if let Ok(mut st) = status_arc.try_write() {
                        st.download_progress = pct;
                        st.download_stage = Some(format!(
                            "Downloading {} model ({:.1} / {:.1} MB)…",
                            label, mb_done, mb_tot
                        ));
                    }
                }
            }
            drop(file);

            if let Ok(mut st) = status_arc.try_write() {
                st.download_progress = 90;
                st.download_stage = Some(format!("Extracting {} model…", label));
            }

            let zip_file = std::fs::File::open(&zip_path)
                .map_err(|e| format!("Failed to open downloaded zip: {}", e))?;
            let mut archive = zip::ZipArchive::new(zip_file)
                .map_err(|e| format!("Invalid zip archive: {}", e))?;
            let total_entries = archive.len().max(1);

            for i in 0..total_entries {
                let mut entry = archive
                    .by_index(i)
                    .map_err(|e| format!("Zip entry error: {}", e))?;
                let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
                    continue;
                };
                let out_path = parent.join(rel_path);
                if entry.is_dir() {
                    let _ = std::fs::create_dir_all(&out_path);
                } else {
                    if let Some(p) = out_path.parent() {
                        let _ = std::fs::create_dir_all(p);
                    }
                    let mut out_f = std::fs::File::create(&out_path)
                        .map_err(|e| format!("Extract write error: {}", e))?;
                    std::io::copy(&mut entry, &mut out_f)
                        .map_err(|e| format!("Extract copy error: {}", e))?;
                }
                let pct = 90 + ((i * 9) / total_entries) as u8;
                if let Ok(mut st) = status_arc.try_write() {
                    st.download_progress = pct.min(99);
                }
            }

            let extracted_dir = parent.join(extracted_name);
            if target_c.exists() {
                let _ = std::fs::remove_dir_all(&target_c);
            }
            std::fs::rename(&extracted_dir, &target_c)
                .map_err(|e| format!("Failed to finalize model dir: {}", e))?;
            let _ = std::fs::remove_file(&zip_path);
            Ok(())
        })
        .await
        .map_err(|e| format!("Task error: {}", e))?;

        let mut st = self.status.write().await;
        st.downloading = false;
        st.download_lang = None;
        st.download_stage = None;
        match res {
            Ok(()) => {
                st.download_progress = 100;
                st.model_ready = true;
                st.last_error = None;
                Ok(())
            }
            Err(e) => {
                st.download_progress = 0;
                st.last_error = Some(e.clone());
                Err(e)
            }
        }
    }

    pub async fn set_language(&self, lang: &str) -> Result<(), String> {
        let norm = if lang.eq_ignore_ascii_case("nl") { "nl".to_string() } else { "en".to_string() };
        self.ensure_model_downloaded(&norm).await?;
        let svc = self.clone();
        let norm_c = norm.clone();
        tokio::task::spawn_blocking(move || svc.get_or_load_model(&norm_c))
            .await
            .map_err(|e| format!("Task error: {}", e))??;
        let mut st = self.status.write().await;
        st.language = norm;
        st.model_ready = true;
        st.last_error = None;
        Ok(())
    }

    pub async fn set_phrase(&self, phrase: &str) -> Result<(), String> {
        let clean = phrase.trim().to_string();
        if clean.is_empty() {
            return Err("Wake word phrase cannot be empty".to_string());
        }
        let lang = self.status.read().await.language.clone();
        self.ensure_model_downloaded(&lang).await?;
        let svc = self.clone();
        tokio::task::spawn_blocking(move || svc.get_or_load_model(&lang))
            .await
            .map_err(|e| format!("Task error: {}", e))??;

        let mut st = self.status.write().await;
        st.phrase = clean;
        st.model_ready = true;
        st.last_error = None;
        Ok(())
    }

    pub async fn start_listener(
        &self,
        command_tx: mpsc::Sender<String>,
        state_tx: mpsc::Sender<VoiceStateUpdate>,
    ) {
        {
            let mut st = self.status.write().await;
            if st.running {
                st.enabled = true;
                return;
            }
            st.enabled = true;
            st.running = true;
            st.last_error = None;
        }
        let my_stop = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.stop_flag.lock() {
            guard.store(true, Ordering::Relaxed);
            *guard = my_stop.clone();
        }

        let svc = self.clone();
        tokio::task::spawn_blocking(move || {
            if let Err(err) = run_cpal_vosk_loop(svc.clone(), my_stop, command_tx, state_tx) {
                eprintln!("[wakeword] listener error: {}", err);
                let rt = tokio::runtime::Handle::current();
                rt.block_on(async {
                    let mut st = svc.status.write().await;
                    st.running = false;
                    st.last_error = Some(err);
                });
            } else {
                let rt = tokio::runtime::Handle::current();
                rt.block_on(async {
                    svc.status.write().await.running = false;
                });
            }
        });
    }

    pub async fn stop_listener(&self) {
        if let Ok(guard) = self.stop_flag.lock() {
            guard.store(true, Ordering::Relaxed);
        }
        let mut st = self.status.write().await;
        st.enabled = false;
        st.running = false;
    }
}

fn normalize_words(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_alphanumeric() || c.is_whitespace() { c.to_ascii_lowercase() } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn match_wake_phrase(text: &str, phrase: &str) -> Option<String> {
    let norm_text = normalize_words(text);
    let norm_phrase = normalize_words(phrase);
    if norm_phrase.is_empty() || norm_text.is_empty() {
        return None;
    }
    if let Some(pos) = norm_text.find(&norm_phrase) {
        let after = norm_text[pos + norm_phrase.len()..].trim().to_string();
        return Some(after);
    }
    None
}

fn run_cpal_vosk_loop(
    svc: WakewordService,
    stop_flag: Arc<AtomicBool>,
    command_tx: mpsc::Sender<String>,
    state_tx: mpsc::Sender<VoiceStateUpdate>,
) -> Result<(), String> {
    let lang = svc.status.try_read().map(|s| s.language.clone()).unwrap_or_else(|_| "en".to_string());
    let model = svc.get_or_load_model(&lang)?;
    let mut rec = Recognizer::new(&model, TARGET_RATE as f32)
        .ok_or_else(|| "Failed to create Vosk recognizer".to_string())?;

    let host = cpal::default_host();
    let device = host
        .default_input_device()
        .ok_or_else(|| "No microphone input device found".to_string())?;
    let supported = device
        .default_input_config()
        .map_err(|e| format!("Mic config error: {}", e))?;
    let dev_rate = supported.sample_rate().0 as usize;
    let channels = supported.channels() as usize;
    let config: cpal::StreamConfig = supported.clone().into();

    let (audio_tx, audio_rx) = std::sync::mpsc::sync_channel::<Vec<i16>>(64);

    let err_fn = |err| {
        eprintln!("[wakeword] audio stream error: {}", err);
    };

    let stream = match supported.sample_format() {
        cpal::SampleFormat::F32 => device.build_input_stream(
            &config,
            move |data: &[f32], _| {
                let pcm = downsample_to_16k_i16(data, channels, dev_rate);
                let _ = audio_tx.try_send(pcm);
            },
            err_fn,
            None,
        ),
        cpal::SampleFormat::I16 => device.build_input_stream(
            &config,
            move |data: &[i16], _| {
                let floats: Vec<f32> = data.iter().map(|&s| s as f32 / 32768.0).collect();
                let pcm = downsample_to_16k_i16(&floats, channels, dev_rate);
                let _ = audio_tx.try_send(pcm);
            },
            err_fn,
            None,
        ),
        _ => return Err("Unsupported microphone sample format".to_string()),
    }
    .map_err(|e| format!("Failed to open mic stream: {}", e))?;

    stream.play().map_err(|e| format!("Failed to start mic: {}", e))?;

    println!(
        "[wakeword] Vosk mic opened (lang={}): '{}' ({} Hz, {} ch)",
        lang,
        device.name().unwrap_or_else(|_| "default".to_string()),
        dev_rate,
        channels
    );

    let mut recording_cmd = false;
    let mut cmd_prefix = String::new();
    let mut cmd_committed = String::new();
    let mut last_sent_text = String::new();
    let mut cmd_samples: usize = 0;
    let mut quiet_samples: usize = 0;
    let mut samples_since_telemetry: usize = 0;

    while !stop_flag.load(Ordering::Relaxed) {
        let Ok(mut chunk) = audio_rx.recv_timeout(std::time::Duration::from_millis(100)) else {
            continue;
        };
        while let Ok(more) = audio_rx.try_recv() {
            chunk.extend_from_slice(&more);
        }
        if chunk.is_empty() {
            continue;
        }

        let chunk_rms = calc_rms_i16(&chunk);
        samples_since_telemetry += chunk.len();
        if samples_since_telemetry >= TARGET_RATE / 4 {
            samples_since_telemetry = 0;
            if let Ok(mut st) = svc.status.try_write() {
                st.mic_rms = chunk_rms;
            }
        }

        if recording_cmd {
            cmd_samples += chunk.len();
            if cmd_samples > TARGET_RATE && chunk_rms < 0.010 {
                quiet_samples += chunk.len();
            } else if chunk_rms >= 0.012 {
                quiet_samples = 0;
            }

            let state = rec.accept_waveform(&chunk);
            let current_partial = match state {
                Ok(DecodingState::Finalized) => {
                    if let Some(res) = rec.result().single() {
                        let t = res.text.trim();
                        if !t.is_empty() {
                            if !cmd_committed.is_empty() {
                                cmd_committed.push(' ');
                            }
                            cmd_committed.push_str(t);
                        }
                    }
                    String::new()
                }
                Ok(DecodingState::Running) => rec.partial_result().partial.trim().to_string(),
                _ => String::new(),
            };

            let combined = [cmd_prefix.as_str(), cmd_committed.as_str(), current_partial.as_str()]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" ");

            if combined != last_sent_text && !combined.is_empty() {
                last_sent_text = combined.clone();
                let _ = state_tx.blocking_send(VoiceStateUpdate {
                    state: "listening",
                    text: Some(combined.clone()),
                    is_final: false,
                });
            }

            let done = cmd_samples >= TARGET_RATE * 15
                || (!combined.is_empty()
                    && cmd_samples >= (TARGET_RATE * 15) / 10
                    && quiet_samples >= (TARGET_RATE * 22) / 10);

            if done {
                let tail = rec
                    .final_result()
                    .single()
                    .map(|r| r.text.trim().to_string())
                    .unwrap_or_default();
                let final_text = [cmd_prefix.as_str(), cmd_committed.as_str(), tail.as_str()]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" ");

                rec.reset();
                recording_cmd = false;
                cmd_prefix.clear();
                cmd_committed.clear();
                last_sent_text.clear();
                cmd_samples = 0;
                quiet_samples = 0;

                if final_text.is_empty() {
                    svc.busy.store(false, Ordering::Relaxed);
                    let _ = state_tx.blocking_send(VoiceStateUpdate {
                        state: "idle",
                        text: None,
                        is_final: true,
                    });
                } else {
                    println!("[wakeword] final transcript ({}): {:?}", lang, final_text);
                    let _ = state_tx.blocking_send(VoiceStateUpdate {
                        state: "thinking",
                        text: Some(final_text.clone()),
                        is_final: true,
                    });
                    let _ = command_tx.blocking_send(final_text);
                }
            }
            continue;
        }

        if svc.busy.load(Ordering::Relaxed) {
            continue;
        }

        let phrase = svc.status.try_read().map(|s| s.phrase.clone()).unwrap_or_default();
        if phrase.is_empty() {
            continue;
        }

        let matched_after = match rec.accept_waveform(&chunk) {
            Ok(DecodingState::Finalized) => rec
                .result()
                .single()
                .and_then(|r| match_wake_phrase(r.text, &phrase)),
            Ok(DecodingState::Running) => {
                match_wake_phrase(rec.partial_result().partial, &phrase)
            }
            _ => None,
        };

        if let Some(after) = matched_after {
            println!("[wakeword] Vosk TRIGGERED! phrase={:?} after={:?}", phrase, after);
            svc.busy.store(true, Ordering::Relaxed);
            if let Ok(mut st) = svc.status.try_write() {
                st.last_triggered_ms = crate::services::timer::now_ms();
            }
            rec.reset();
            recording_cmd = true;
            cmd_prefix = after;
            cmd_committed.clear();
            last_sent_text = cmd_prefix.clone();
            cmd_samples = 0;
            quiet_samples = 0;
            let _ = state_tx.blocking_send(VoiceStateUpdate {
                state: "listening",
                text: if cmd_prefix.is_empty() { None } else { Some(cmd_prefix.clone()) },
                is_final: false,
            });
        }
    }

    Ok(())
}

fn downsample_to_16k_i16(interleaved: &[f32], channels: usize, src_rate: usize) -> Vec<i16> {
    if channels == 0 || src_rate == 0 {
        return Vec::new();
    }
    let frame_count = interleaved.len() / channels;
    let mut mono = Vec::with_capacity(frame_count);
    for i in 0..frame_count {
        let mut sum = 0.0f32;
        for c in 0..channels {
            sum += interleaved[i * channels + c];
        }
        mono.push(sum / channels as f32);
    }
    if src_rate == TARGET_RATE {
        return mono
            .into_iter()
            .map(|s| (s.clamp(-1.0, 1.0) * 32767.0) as i16)
            .collect();
    }
    let ratio = src_rate as f64 / TARGET_RATE as f64;
    let out_len = ((mono.len() as f64) / ratio) as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let pos = i as f64 * ratio;
        let idx = pos as usize;
        let frac = (pos - idx as f64) as f32;
        let a = mono.get(idx).copied().unwrap_or(0.0);
        let b = mono.get(idx + 1).copied().unwrap_or(a);
        let sample = a + (b - a) * frac;
        out.push((sample.clamp(-1.0, 1.0) * 32767.0) as i16);
    }
    out
}

fn calc_rms_i16(samples: &[i16]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum_sq: f32 = samples
        .iter()
        .map(|&s| {
            let f = s as f32 / 32768.0;
            f * f
        })
        .sum();
    (sum_sq / samples.len() as f32).sqrt()
}
