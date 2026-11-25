use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Serialize, Clone)]
pub struct FlightStatus {
    pub ok: bool,
    pub flight_code: String,
    pub date: String,
    pub dep_iata: String,
    pub dep_city: String,
    pub dep_terminal: String,
    pub dep_gate: String,
    pub dep_sched_time: String,
    pub dep_est_time: String,
    pub arr_iata: String,
    pub arr_city: String,
    pub arr_terminal: String,
    pub arr_gate: String,
    pub arr_baggage: String,
    pub arr_sched_time: String,
    pub arr_est_time: String,
    pub status_code: String,
    pub status_text: String,
    pub status_desc: String,
    pub status_color: String,
    pub delay_min: i64,
    pub canceled: bool,
    pub landed: bool,
    pub tracking: bool,
    pub note: String,
    pub last_updated: String,
}

struct CachedFlight {
    data: FlightStatus,
    fetched_at: Instant,
}

static FLIGHT_CACHE: OnceLock<Mutex<HashMap<String, CachedFlight>>> = OnceLock::new();

fn cache() -> &'static Mutex<HashMap<String, CachedFlight>> {
    FLIGHT_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn parse_flight_code(raw: &str) -> Option<(String, String)> {
    let clean: String = raw
        .trim()
        .to_uppercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    if clean.len() < 3 {
        return None;
    }
    let split_idx = clean
        .char_indices()
        .skip(2)
        .find(|&(_, c)| c.is_ascii_digit())
        .map(|(i, _)| i)?;
    let carrier = clean[..split_idx].to_string();
    let number = clean[split_idx..].trim_start_matches('0').to_string();
    if carrier.is_empty() || number.is_empty() || !number.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some((carrier, number))
}

fn parse_date(raw: &str) -> Option<(i32, u32, u32)> {
    let mut parts = raw.trim().split('-');
    let y: i32 = parts.next()?.parse().ok()?;
    let m: u32 = parts.next()?.parse().ok()?;
    let d: u32 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some((y, m, d))
}

/// Howard Hinnant's civil-from-days / days-from-civil algorithm to compute day delta without chrono.
fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = y as i64 - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = m as i64;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn cache_ttl_for_date(y: i32, m: u32, d: u32, ok: bool) -> Duration {
    if !ok {
        return Duration::from_secs(300);
    }
    let now_days = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|dur| (dur.as_secs() / 86400) as i64)
        .unwrap_or(0);
    let target_days = days_from_civil(y, m, d);
    let diff = target_days - now_days;
    if diff <= 0 && diff >= -1 {
        // Day of flight: 5 minutes
        Duration::from_secs(300)
    } else if diff == 1 {
        // 1 day before: 15 minutes
        Duration::from_secs(900)
    } else if diff > 1 {
        // 2+ days out: 2 hours
        Duration::from_secs(7200)
    } else {
        // Older past flights: 6 hours
        Duration::from_secs(21600)
    }
}

fn fallback_status(flight_code: &str, date: &str) -> FlightStatus {
    FlightStatus {
        ok: false,
        flight_code: flight_code.to_string(),
        date: date.to_string(),
        dep_iata: String::new(),
        dep_city: String::new(),
        dep_terminal: String::new(),
        dep_gate: String::new(),
        dep_sched_time: String::new(),
        dep_est_time: String::new(),
        arr_iata: String::new(),
        arr_city: String::new(),
        arr_terminal: String::new(),
        arr_gate: String::new(),
        arr_baggage: String::new(),
        arr_sched_time: String::new(),
        arr_est_time: String::new(),
        status_code: String::new(),
        status_text: String::new(),
        status_desc: String::new(),
        status_color: String::new(),
        delay_min: 0,
        canceled: false,
        landed: false,
        tracking: false,
        note: String::new(),
        last_updated: String::new(),
    }
}

fn str_at(v: &Value, path: &[&str]) -> String {
    let mut cur = v;
    for key in path {
        cur = match cur.get(*key) {
            Some(next) => next,
            None => return String::new(),
        };
    }
    cur.as_str().unwrap_or("").trim().to_string()
}

pub fn fetch_flight_status(raw_flight: &str, raw_date: &str, force: bool) -> FlightStatus {
    let Some((carrier, number)) = parse_flight_code(raw_flight) else {
        return fallback_status(raw_flight.trim(), raw_date.trim());
    };
    let Some((y, m, d)) = parse_date(raw_date) else {
        return fallback_status(&format!("{carrier}{number}"), raw_date.trim());
    };

    let norm_code = format!("{carrier}{number}");
    let norm_date = format!("{y:04}-{m:02}-{d:02}");
    let key = format!("{norm_code}_{norm_date}");

    if let Ok(guard) = cache().lock() {
        if let Some(entry) = guard.get(&key) {
            let ttl = if force {
                Duration::from_secs(30)
            } else {
                cache_ttl_for_date(y, m, d, entry.data.ok)
            };
            if entry.fetched_at.elapsed() < ttl {
                return entry.data.clone();
            }
        }
    }

    let url = format!(
        "https://www.flightstats.com/v2/flight-tracker/{carrier}/{number}?year={y}&month={m}&date={d}"
    );
    let resp = ureq::get(&url)
        .set(
            "User-Agent",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        )
        .set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
        .set("Accept-Language", "en-US,en;q=0.9")
        .timeout(Duration::from_secs(8))
        .call();

    let mut result = fallback_status(&norm_code, &norm_date);
    if let Ok(r) = resp {
        if let Ok(html) = r.into_string() {
            if let Some(parsed) = parse_next_data(&html, &norm_code, &norm_date) {
                result = parsed;
            }
        }
    }

    if let Ok(mut guard) = cache().lock() {
        guard.insert(
            key,
            CachedFlight {
                data: result.clone(),
                fetched_at: Instant::now(),
            },
        );
    }

    result
}

fn parse_next_data(html: &str, norm_code: &str, norm_date: &str) -> Option<FlightStatus> {
    let marker = "__NEXT_DATA__ = ";
    let idx = html.find(marker)?;
    let json_slice = &html[idx + marker.len()..];
    let mut de = serde_json::Deserializer::from_str(json_slice).into_iter::<Value>();
    let root = de.next()?.ok()?;
    let flight = root
        .get("props")?
        .get("initialState")?
        .get("flightTracker")?
        .get("flight")?;
    if flight.is_null() {
        return None;
    }

    let dep = flight.get("departureAirport")?;
    let arr = flight.get("arrivalAirport")?;
    let dep_iata = str_at(dep, &["iata"]);
    let arr_iata = str_at(arr, &["iata"]);
    if dep_iata.is_empty() && arr_iata.is_empty() {
        return None;
    }

    let dep_sched = str_at(dep, &["times", "scheduled", "time24"]);
    let dep_est = str_at(dep, &["times", "estimatedActual", "time24"]);
    let arr_sched = str_at(arr, &["times", "scheduled", "time24"]);
    let arr_est = str_at(arr, &["times", "estimatedActual", "time24"]);

    let status = flight.get("status").unwrap_or(&Value::Null);
    let note = flight.get("flightNote").unwrap_or(&Value::Null);

    let dep_delay = status
        .get("delay")
        .and_then(|x| x.get("departure"))
        .and_then(|x| x.get("minutes"))
        .and_then(|x| x.as_i64())
        .unwrap_or(0);
    let arr_delay = status
        .get("delay")
        .and_then(|x| x.get("arrival"))
        .and_then(|x| x.get("minutes"))
        .and_then(|x| x.as_i64())
        .unwrap_or(0);

    Some(FlightStatus {
        ok: true,
        flight_code: norm_code.to_string(),
        date: norm_date.to_string(),
        dep_iata,
        dep_city: str_at(dep, &["city"]),
        dep_terminal: str_at(dep, &["terminal"]),
        dep_gate: str_at(dep, &["gate"]),
        dep_sched_time: dep_sched.clone(),
        dep_est_time: if dep_est.is_empty() { dep_sched } else { dep_est },
        arr_iata,
        arr_city: str_at(arr, &["city"]),
        arr_terminal: str_at(arr, &["terminal"]),
        arr_gate: str_at(arr, &["gate"]),
        arr_baggage: str_at(arr, &["baggage"]),
        arr_sched_time: arr_sched.clone(),
        arr_est_time: if arr_est.is_empty() { arr_sched } else { arr_est },
        status_code: str_at(status, &["statusCode"]),
        status_text: str_at(status, &["status"]),
        status_desc: str_at(status, &["statusDescription"]),
        status_color: str_at(status, &["color"]),
        delay_min: dep_delay.max(arr_delay),
        canceled: note.get("canceled").and_then(|x| x.as_bool()).unwrap_or(false),
        landed: note.get("landed").and_then(|x| x.as_bool()).unwrap_or(false)
            || flight.get("isLanded").and_then(|x| x.as_bool()).unwrap_or(false),
        tracking: note.get("tracking").and_then(|x| x.as_bool()).unwrap_or(false)
            || flight.get("isTracking").and_then(|x| x.as_bool()).unwrap_or(false),
        note: str_at(note, &["message"]),
        last_updated: str_at(status, &["lastUpdatedText"]),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_flight_codes_and_dates() {
        assert_eq!(parse_flight_code(" kl 1253 "), Some(("KL".into(), "1253".into())));
        assert_eq!(parse_flight_code("U21234"), Some(("U2".into(), "1234".into())));
        assert_eq!(parse_flight_code("KL0042"), Some(("KL".into(), "42".into())));
        assert_eq!(parse_flight_code("12"), None);
        assert_eq!(parse_date("2026-11-25"), Some((2026, 11, 25)));
        assert_eq!(parse_date("2026-13-01"), None);
    }

    #[test]
    fn parses_next_data_payload() {
        let html = r#"<html><script>__NEXT_DATA__ = {"props":{"initialState":{"flightTracker":{"flight":{"flightNote":{"canceled":false,"landed":false,"tracking":false,"message":"Scheduled"},"status":{"statusCode":"S","status":"Scheduled","color":"green","statusDescription":"On time","delay":{"departure":{"minutes":0},"arrival":{"minutes":0}}},"departureAirport":{"iata":"AMS","city":"Amsterdam","terminal":"1","gate":"C12","times":{"scheduled":{"time24":"14:05"}}},"arrivalAirport":{"iata":"HEL","city":"Helsinki","gate":"18","baggage":"3","times":{"scheduled":{"time24":"17:25"},"estimatedActual":{"time24":"17:30"}}}}}}}};</script></html>"#;
        let parsed = parse_next_data(html, "KL1253", "2026-11-25").expect("should parse");
        assert!(parsed.ok);
        assert_eq!(parsed.dep_iata, "AMS");
        assert_eq!(parsed.dep_gate, "C12");
        assert_eq!(parsed.arr_iata, "HEL");
        assert_eq!(parsed.arr_baggage, "3");
        assert_eq!(parsed.arr_est_time, "17:30");
    }
}
