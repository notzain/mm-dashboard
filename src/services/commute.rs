use serde::{Deserialize, Serialize};

#[derive(Serialize, Clone)]
pub struct PlaceResult {
    pub name: String,
    pub display_name: String,
    pub latitude: f64,
    pub longitude: f64,
}

#[derive(Deserialize)]
struct NominatimItem {
    display_name: String,
    #[serde(default)]
    name: Option<String>,
    lat: String,
    lon: String,
}

#[derive(Serialize, Clone)]
pub struct CommuteRoute {
    pub duration_min: u32,
    pub distance_km: f64,
    pub summary: String,
    pub ok: bool,
}

#[derive(Deserialize)]
struct OsrmResponse {
    #[serde(default)]
    code: String,
    #[serde(default)]
    routes: Vec<OsrmRoute>,
}

#[derive(Deserialize)]
struct OsrmRoute {
    duration: f64,
    distance: f64,
    #[serde(default)]
    legs: Vec<OsrmLeg>,
}

#[derive(Deserialize)]
struct OsrmLeg {
    #[serde(default)]
    summary: String,
}

pub fn search_places(query: &str) -> Vec<PlaceResult> {
    let q = query.trim();
    if q.is_empty() {
        return Vec::new();
    }
    let resp = ureq::get("https://nominatim.openstreetmap.org/search")
        .set("User-Agent", "mm-dashboard/0.1")
        .query("format", "json")
        .query("limit", "6")
        .query("q", q)
        .timeout(std::time::Duration::from_secs(6))
        .call();

    match resp {
        Ok(r) => match r.into_json::<Vec<NominatimItem>>() {
            Ok(items) => items
                .into_iter()
                .filter_map(|item| {
                    let lat = item.lat.parse::<f64>().ok()?;
                    let lon = item.lon.parse::<f64>().ok()?;
                    let name = item
                        .name
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or_else(|| {
                            item.display_name
                                .split(',')
                                .next()
                                .unwrap_or("Destination")
                                .trim()
                                .to_string()
                        });
                    Some(PlaceResult {
                        name,
                        display_name: item.display_name,
                        latitude: lat,
                        longitude: lon,
                    })
                })
                .collect(),
            Err(_) => Vec::new(),
        },
        Err(_) => Vec::new(),
    }
}

pub fn fetch_route(from_lat: f64, from_lon: f64, to_lat: f64, to_lon: f64) -> CommuteRoute {
    let url = format!(
        "https://router.project-osrm.org/route/v1/driving/{from_lon},{from_lat};{to_lon},{to_lat}?overview=false"
    );
    match ureq::get(&url)
        .set("User-Agent", "mm-dashboard/0.1")
        .timeout(std::time::Duration::from_secs(6))
        .call()
    {
        Ok(resp) => match resp.into_json::<OsrmResponse>() {
            Ok(data) if data.code == "Ok" => {
                if let Some(route) = data.routes.into_iter().next() {
                    let duration_min = (route.duration / 60.0).round().max(1.0) as u32;
                    let distance_km = (route.distance / 100.0).round() / 10.0;
                    let summary = route
                        .legs
                        .into_iter()
                        .next()
                        .map(|l| l.summary)
                        .unwrap_or_default();
                    return CommuteRoute {
                        duration_min,
                        distance_km,
                        summary,
                        ok: true,
                    };
                }
                fallback_route()
            }
            _ => fallback_route(),
        },
        Err(_) => fallback_route(),
    }
}

fn fallback_route() -> CommuteRoute {
    CommuteRoute {
        duration_min: 0,
        distance_km: 0.0,
        summary: String::new(),
        ok: false,
    }
}
