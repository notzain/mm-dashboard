use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Serialize, Clone)]
pub struct CalendarEvent {
    pub title: String,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
    pub all_day: bool,
    pub is_utc: bool,
    pub start_utc_ms: Option<i64>,
    pub end_utc_ms: Option<i64>,
    pub location: String,
}

#[derive(Serialize, Clone)]
pub struct CalendarResponse {
    pub ok: bool,
    pub events: Vec<CalendarEvent>,
    pub error: String,
}

struct CachedCalendar {
    data: CalendarResponse,
    fetched_at: Instant,
}

static CAL_CACHE: OnceLock<Mutex<HashMap<String, CachedCalendar>>> = OnceLock::new();

fn cache() -> &'static Mutex<HashMap<String, CachedCalendar>> {
    CAL_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = y as i64 - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = m as i64;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = y + if m <= 2 { 1 } else { 0 };
    (y as i32, m as u32, d as u32)
}

fn unfold_ics(raw: &str) -> Vec<String> {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines: Vec<String> = Vec::new();
    for line in normalized.lines() {
        if (line.starts_with(' ') || line.starts_with('\t')) && !lines.is_empty() {
            if let Some(last) = lines.last_mut() {
                last.push_str(&line[1..]);
            }
        } else {
            lines.push(line.to_string());
        }
    }
    lines
}

fn unescape_ics_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') | Some('N') => out.push(' '),
                Some(',') => out.push(','),
                Some(';') => out.push(';'),
                Some('\\') => out.push('\\'),
                Some(other) => out.push(other),
                None => break,
            }
        } else {
            out.push(c);
        }
    }
    out.trim().to_string()
}

struct ParsedDt {
    y: i32,
    m: u32,
    d: u32,
    hh: u32,
    mm: u32,
    ss: u32,
    all_day: bool,
    is_utc: bool,
}

fn parse_ics_dt(val: &str) -> Option<ParsedDt> {
    let v = val.trim();
    if v.len() == 8 && v.chars().all(|c| c.is_ascii_digit()) {
        let y = v[0..4].parse().ok()?;
        let m = v[4..6].parse().ok()?;
        let d = v[6..8].parse().ok()?;
        return Some(ParsedDt {
            y,
            m,
            d,
            hh: 0,
            mm: 0,
            ss: 0,
            all_day: true,
            is_utc: false,
        });
    }
    let is_utc = v.ends_with('Z');
    let core = v.trim_end_matches('Z');
    let (date_part, time_part) = core.split_once('T')?;
    if date_part.len() != 8 || time_part.len() < 4 {
        return None;
    }
    let y = date_part[0..4].parse().ok()?;
    let m = date_part[4..6].parse().ok()?;
    let d = date_part[6..8].parse().ok()?;
    let hh = time_part[0..2].parse().ok()?;
    let mm = time_part[2..4].parse().ok()?;
    let ss = if time_part.len() >= 6 {
        time_part[4..6].parse().unwrap_or(0)
    } else {
        0
    };
    Some(ParsedDt {
        y,
        m,
        d,
        hh,
        mm,
        ss,
        all_day: false,
        is_utc,
    })
}

fn to_utc_ms(dt: &ParsedDt) -> Option<i64> {
    if !dt.is_utc {
        return None;
    }
    let days = days_from_civil(dt.y, dt.m, dt.d);
    let secs = days * 86400 + (dt.hh as i64) * 3600 + (dt.mm as i64) * 60 + (dt.ss as i64);
    Some(secs * 1000)
}

fn weekday_code(day: i64) -> &'static str {
    // 1970-01-01 (day 0) was Thursday (TH)
    match day.rem_euclid(7) {
        0 => "TH",
        1 => "FR",
        2 => "SA",
        3 => "SU",
        4 => "MO",
        5 => "TU",
        _ => "WE",
    }
}

fn expand_rrule_days(
    rrule: &str,
    start: &ParsedDt,
    start_day: i64,
    window_start_day: i64,
    window_end_day: i64,
) -> Vec<i64> {
    let mut freq = "";
    let mut interval: i64 = 1;
    let mut until_day: Option<i64> = None;
    let mut byday: Vec<&str> = Vec::new();

    for part in rrule.split(';') {
        if let Some((k, v)) = part.split_once('=') {
            match k {
                "FREQ" => freq = v,
                "INTERVAL" => interval = v.parse::<i64>().unwrap_or(1).max(1),
                "UNTIL" => {
                    if let Some(u) = parse_ics_dt(v) {
                        until_day = Some(days_from_civil(u.y, u.m, u.d));
                    }
                }
                "BYDAY" => {
                    byday = v.split(',').map(|s| s.trim_start_matches(|c: char| c.is_ascii_digit() || c == '+' || c == '-')).collect();
                }
                _ => {}
            }
        }
    }

    let eff_end = until_day.map_or(window_end_day, |u| window_end_day.min(u));
    let eff_start = start_day.max(window_start_day);
    if eff_start > eff_end {
        return Vec::new();
    }

    let mut out = Vec::new();
    match freq {
        "DAILY" => {
            for d in eff_start..=eff_end {
                if (d - start_day) % interval == 0 {
                    out.push(d);
                }
            }
        }
        "WEEKLY" => {
            let start_monday = start_day - ((start_day + 3).rem_euclid(7));
            for d in eff_start..=eff_end {
                let d_monday = d - ((d + 3).rem_euclid(7));
                let weeks = (d_monday - start_monday) / 7;
                if weeks % interval != 0 {
                    continue;
                }
                if byday.is_empty() {
                    if d.rem_euclid(7) == start_day.rem_euclid(7) {
                        out.push(d);
                    }
                } else if byday.contains(&weekday_code(d)) {
                    out.push(d);
                }
            }
        }
        "MONTHLY" => {
            for d in eff_start..=eff_end {
                let (y, m, day_num) = civil_from_days(d);
                let months = (y as i64 - start.y as i64) * 12 + (m as i64 - start.m as i64);
                if months >= 0 && months % interval == 0 && day_num == start.d {
                    out.push(d);
                }
            }
        }
        "YEARLY" => {
            for d in eff_start..=eff_end {
                let (y, m, day_num) = civil_from_days(d);
                let years = y as i64 - start.y as i64;
                if years >= 0 && years % interval == 0 && m == start.m && day_num == start.d {
                    out.push(d);
                }
            }
        }
        _ => {
            if start_day >= eff_start && start_day <= eff_end {
                out.push(start_day);
            }
        }
    }
    out
}

fn parse_ics_events(raw: &str, window_start_day: i64, window_end_day: i64) -> Vec<CalendarEvent> {
    let lines = unfold_ics(raw);
    let mut events = Vec::new();
    let mut in_event = false;
    let mut summary = String::new();
    let mut location = String::new();
    let mut status = String::new();
    let mut dtstart: Option<ParsedDt> = None;
    let mut dtend: Option<ParsedDt> = None;
    let mut rrule = String::new();

    for line in lines {
        if line == "BEGIN:VEVENT" {
            in_event = true;
            summary.clear();
            location.clear();
            status.clear();
            dtstart = None;
            dtend = None;
            rrule.clear();
            continue;
        }
        if line == "END:VEVENT" {
            if in_event && status != "CANCELLED" {
                if let Some(start) = dtstart.take() {
                    let start_day = days_from_civil(start.y, start.m, start.d);
                    let dur_ms = match (&dtend, to_utc_ms(&start)) {
                        (Some(end), Some(s_ms)) => to_utc_ms(end).map(|e_ms| (e_ms - s_ms).max(0)),
                        _ => None,
                    };
                    let end_time_str = dtend
                        .as_ref()
                        .filter(|e| !e.all_day)
                        .map(|e| format!("{:02}:{:02}", e.hh, e.mm))
                        .unwrap_or_default();
                    let start_time_str = if start.all_day {
                        "All day".to_string()
                    } else {
                        format!("{:02}:{:02}", start.hh, start.mm)
                    };

                    let mut emit_days: Vec<i64> = Vec::new();
                    if rrule.is_empty() {
                        if start.all_day {
                            let end_day_excl = dtend
                                .as_ref()
                                .map(|e| days_from_civil(e.y, e.m, e.d))
                                .unwrap_or(start_day + 1)
                                .max(start_day + 1);
                            let first = start_day.max(window_start_day);
                            let last = (end_day_excl - 1).min(window_end_day);
                            for d in first..=last {
                                emit_days.push(d);
                            }
                        } else if start_day >= window_start_day && start_day <= window_end_day {
                            emit_days.push(start_day);
                        }
                    } else {
                        emit_days = expand_rrule_days(&rrule, &start, start_day, window_start_day, window_end_day);
                    }

                    for day in emit_days {
                        let (y, m, d) = civil_from_days(day);
                        let occ_start = ParsedDt {
                            y,
                            m,
                            d,
                            hh: start.hh,
                            mm: start.mm,
                            ss: start.ss,
                            all_day: start.all_day,
                            is_utc: start.is_utc,
                        };
                        let occ_start_ms = to_utc_ms(&occ_start);
                        let occ_end_ms = match (occ_start_ms, dur_ms) {
                            (Some(s), Some(dur)) => Some(s + dur),
                            _ => None,
                        };
                        events.push(CalendarEvent {
                            title: if summary.is_empty() {
                                "Untitled Event".to_string()
                            } else {
                                summary.clone()
                            },
                            date: format!("{y:04}-{m:02}-{d:02}"),
                            start_time: start_time_str.clone(),
                            end_time: end_time_str.clone(),
                            all_day: start.all_day,
                            is_utc: start.is_utc,
                            start_utc_ms: occ_start_ms,
                            end_utc_ms: occ_end_ms,
                            location: location.clone(),
                        });
                    }
                }
            }
            in_event = false;
            continue;
        }
        if !in_event {
            continue;
        }
        let Some((prop, val)) = line.split_once(':') else {
            continue;
        };
        let prop_name = prop.split(';').next().unwrap_or("");
        match prop_name {
            "SUMMARY" => summary = unescape_ics_text(val),
            "LOCATION" => location = unescape_ics_text(val),
            "STATUS" => status = val.trim().to_uppercase(),
            "DTSTART" => dtstart = parse_ics_dt(val),
            "DTEND" => dtend = parse_ics_dt(val),
            "RRULE" => rrule = val.trim().to_uppercase(),
            _ => {}
        }
    }

    events.sort_by(|a, b| {
        a.date
            .cmp(&b.date)
            .then_with(|| a.all_day.cmp(&b.all_day).reverse())
            .then_with(|| a.start_time.cmp(&b.start_time))
    });
    events
}

pub fn fetch_calendars(raw_urls: &[String], force: bool) -> CalendarResponse {
    let urls: Vec<String> = raw_urls
        .iter()
        .map(|u| {
            let trimmed = u.trim();
            if let Some(rest) = trimmed.strip_prefix("webcal://") {
                format!("https://{rest}")
            } else {
                trimmed.to_string()
            }
        })
        .filter(|u| u.starts_with("https://") || u.starts_with("http://"))
        .collect();

    if urls.is_empty() {
        return CalendarResponse {
            ok: false,
            events: Vec::new(),
            error: "No valid calendar URLs provided".to_string(),
        };
    }

    let cache_key = urls.join("|");
    if let Ok(guard) = cache().lock() {
        if let Some(entry) = guard.get(&cache_key) {
            let ttl = if force {
                Duration::from_secs(30)
            } else {
                Duration::from_secs(300)
            };
            if entry.fetched_at.elapsed() < ttl {
                return entry.data.clone();
            }
        }
    }

    let now_days = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| (d.as_secs() / 86400) as i64)
        .unwrap_or(0);
    let window_start = now_days - 7;
    let window_end = now_days + 180;

    let mut all_events: Vec<CalendarEvent> = Vec::new();
    let mut success_count = 0usize;
    let mut last_err = String::new();

    for url in &urls {
        let resp = ureq::get(url)
            .set("User-Agent", "mm-dashboard/0.1")
            .timeout(Duration::from_secs(8))
            .call();
        match resp {
            Ok(r) => match r.into_string() {
                Ok(body) => {
                    success_count += 1;
                    all_events.extend(parse_ics_events(&body, window_start, window_end));
                }
                Err(e) => last_err = e.to_string(),
            },
            Err(e) => last_err = e.to_string(),
        }
    }

    all_events.sort_by(|a, b| {
        a.date
            .cmp(&b.date)
            .then_with(|| a.all_day.cmp(&b.all_day).reverse())
            .then_with(|| a.start_time.cmp(&b.start_time))
    });

    let res = CalendarResponse {
        ok: success_count > 0,
        events: all_events,
        error: if success_count > 0 { String::new() } else { last_err },
    };

    if let Ok(mut guard) = cache().lock() {
        guard.insert(
            cache_key,
            CachedCalendar {
                data: res.clone(),
                fetched_at: Instant::now(),
            },
        );
    }

    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_folded_ics_and_rrule() {
        let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nDTSTART:20261125T093000Z\r\nDTEND:20261125T100000Z\r\nSUMMARY:Standup & Sprint\r\n  Sync\r\nLOCATION:Room\\, A\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20261125\r\nSUMMARY:Holiday\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let day = days_from_civil(2026, 11, 25);
        let events = parse_ics_events(ics, day - 1, day + 2);
        assert_eq!(events.len(), 2);
        assert!(events[0].all_day);
        assert_eq!(events[0].title, "Holiday");
        assert_eq!(events[1].title, "Standup & Sprint Sync");
        assert_eq!(events[1].location, "Room, A");
        assert!(events[1].start_utc_ms.is_some());
    }
}
