use serde::Serialize;
use std::io::Read;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Serialize, Clone)]
pub struct NetworkSample {
    pub download_mbps: f64,
    pub ping_ms: f64,
    pub jitter_ms: f64,
    pub loss_pct: f64,
    pub tested_unix: u64,
}

#[derive(Serialize, Clone)]
pub struct NetworkState {
    pub download_mbps: Option<f64>,
    pub ping_ms: Option<f64>,
    pub jitter_ms: Option<f64>,
    pub loss_pct: f64,
    pub tested_unix: Option<u64>,
    pub testing: bool,
    pub status: String,
    pub history: Vec<NetworkSample>,
}

impl Default for NetworkState {
    fn default() -> Self {
        Self {
            download_mbps: None,
            ping_ms: None,
            jitter_ms: None,
            loss_pct: 0.0,
            tested_unix: None,
            testing: false,
            status: "Idle".into(),
            history: Vec::new(),
        }
    }
}

pub fn measure_network() -> Option<NetworkSample> {
    let mut pings = Vec::with_capacity(5);
    let mut failures = 0u32;

    for _ in 0..5 {
        let t0 = Instant::now();
        let res = ureq::get("https://speed.cloudflare.com/cdn-cgi/trace")
            .timeout(Duration::from_secs(3))
            .call();
        match res {
            Ok(resp) => {
                let _ = resp.into_string();
                pings.push(t0.elapsed().as_secs_f64() * 1000.0);
            }
            Err(_) => failures += 1,
        }
    }

    if pings.is_empty() {
        return None;
    }

    let mut sorted = pings.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let ping_ms = (sorted[sorted.len() / 2] * 10.0).round() / 10.0;

    let jitter_ms = if pings.len() >= 2 {
        let diffs: f64 = pings.windows(2).map(|w| (w[1] - w[0]).abs()).sum();
        ((diffs / (pings.len() - 1) as f64) * 10.0).round() / 10.0
    } else {
        0.0
    };
    let loss_pct = ((failures as f64 / 5.0) * 100.0).round();

    let dl_start = Instant::now();
    let dl_resp = ureq::get("https://speed.cloudflare.com/__down?bytes=5000000")
        .timeout(Duration::from_secs(10))
        .call();

    let download_mbps = match dl_resp {
        Ok(resp) => {
            let mut reader = resp.into_reader();
            let mut buf = [0u8; 16384];
            let mut total_bytes = 0usize;
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                total_bytes += n;
            }
            let secs = dl_start.elapsed().as_secs_f64().max(0.05);
            let mbps = (total_bytes as f64 * 8.0) / (secs * 1_000_000.0);
            (mbps * 10.0).round() / 10.0
        }
        Err(_) => 0.0,
    };

    let tested_unix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    Some(NetworkSample {
        download_mbps,
        ping_ms,
        jitter_ms,
        loss_pct,
        tested_unix,
    })
}
