use serde::{Deserialize, Serialize};

#[derive(Serialize)]
pub struct PiholeStats {
    pub blocked_pct: String,
    pub total_queries: String,
    pub status: String,
}

#[derive(Deserialize)]
struct PiholeV5Summary {
    ads_percentage_today: Option<f64>,
    dns_queries_today: Option<u64>,
    status: Option<String>,
}

pub fn fetch_pihole_stats(base_url: Option<&str>) -> PiholeStats {
    let Some(url) = base_url else {
        return demo_stats();
    };

    let endpoint = format!("{}/admin/api.php?summaryRaw", url.trim_end_matches('/'));
    match ureq::get(&endpoint)
        .timeout(std::time::Duration::from_secs(3))
        .call()
    {
        Ok(resp) => match resp.into_json::<PiholeV5Summary>() {
            Ok(data) => PiholeStats {
                blocked_pct: format!("{:.1}%", data.ads_percentage_today.unwrap_or(0.0)),
                total_queries: data.dns_queries_today.unwrap_or(0).to_string(),
                status: data.status.unwrap_or_else(|| "Active".into()),
            },
            Err(_) => demo_stats(),
        },
        Err(_) => demo_stats(),
    }
}

fn demo_stats() -> PiholeStats {
    PiholeStats {
        blocked_pct: "24.8%".into(),
        total_queries: "18,420".into(),
        status: "Demo Mode".into(),
    }
}
