use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TimerItem {
    pub id: String,
    pub label: String,
    pub total_secs: u64,
    pub remaining_secs: u64,
    pub ends_at_ms: Option<i64>,
    pub paused: bool,
    pub finished: bool,
    pub created_at_ms: i64,
}

#[derive(Debug, Default)]
pub struct TimerManager {
    timers: Vec<TimerItem>,
    next_seq: u64,
}

impl TimerManager {
    pub fn refresh_states(&mut self) {
        let now = now_ms();
        for t in &mut self.timers {
            if t.paused {
                continue;
            }
            if let Some(ends) = t.ends_at_ms {
                if ends <= now {
                    t.remaining_secs = 0;
                    t.finished = true;
                } else {
                    t.remaining_secs = ((ends - now + 999) / 1000) as u64;
                    t.finished = false;
                }
            }
        }
    }

    pub fn snapshot(&mut self) -> Vec<TimerItem> {
        self.refresh_states();
        self.timers.clone()
    }

    pub fn create(&mut self, label: Option<String>, seconds: u64) -> TimerItem {
        let secs = seconds.max(1).min(24 * 3600);
        self.next_seq += 1;
        let now = now_ms();
        let clean_label = label
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Timer".to_string());
        let item = TimerItem {
            id: format!("t-{}-{}", now, self.next_seq),
            label: clean_label,
            total_secs: secs,
            remaining_secs: secs,
            ends_at_ms: Some(now + (secs as i64) * 1000),
            paused: false,
            finished: false,
            created_at_ms: now,
        };
        self.timers.insert(0, item.clone());
        item
    }

    pub fn toggle_pause(&mut self, id: &str, force_pause: Option<bool>) -> Option<TimerItem> {
        self.refresh_states();
        let now = now_ms();
        let t = self.timers.iter_mut().find(|x| x.id == id)?;
        if t.finished {
            return Some(t.clone());
        }
        let next_paused = force_pause.unwrap_or(!t.paused);
        if next_paused && !t.paused {
            t.paused = true;
            t.ends_at_ms = None;
        } else if !next_paused && t.paused {
            t.paused = false;
            t.ends_at_ms = Some(now + (t.remaining_secs as i64) * 1000);
        }
        Some(t.clone())
    }

    pub fn add_seconds(&mut self, id: &str, delta_secs: u64) -> Option<TimerItem> {
        self.refresh_states();
        let now = now_ms();
        let t = self.timers.iter_mut().find(|x| x.id == id)?;
        let add = delta_secs.max(1);
        t.remaining_secs = t.remaining_secs.saturating_add(add);
        t.total_secs = t.total_secs.max(t.remaining_secs);
        t.finished = false;
        if !t.paused {
            let base = t.ends_at_ms.filter(|&e| e > now).unwrap_or(now);
            t.ends_at_ms = Some(base + (add as i64) * 1000);
        }
        Some(t.clone())
    }

    pub fn cancel(&mut self, id: &str) -> bool {
        let before = self.timers.len();
        self.timers.retain(|t| t.id != id);
        self.timers.len() != before
    }

    pub fn cancel_all(&mut self) -> usize {
        let n = self.timers.len();
        self.timers.clear();
        n
    }

    pub fn clear_finished(&mut self) -> usize {
        let before = self.timers.len();
        self.refresh_states();
        self.timers.retain(|t| !t.finished);
        before - self.timers.len()
    }
}
