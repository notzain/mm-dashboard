use serde::{Deserialize, Serialize};
use std::time::Duration;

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

#[derive(Serialize, Clone, Default)]
pub struct CommuteRoute {
    pub duration_min: u32,
    pub distance_km: f64,
    pub summary: String,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub traffic_delay_min: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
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

fn encode_path_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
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

pub fn search_places(query: &str, tomtom_key: Option<&str>) -> Vec<PlaceResult> {
    let q = query.trim();
    if q.is_empty() {
        return Vec::new();
    }
    if let Some(key) = tomtom_key.map(str::trim).filter(|s| !s.is_empty()) {
        let tomtom = search_places_tomtom(q, key);
        if !tomtom.is_empty() {
            return tomtom;
        }
    }
    search_places_nominatim(q)
}

fn search_places_tomtom(q: &str, key: &str) -> Vec<PlaceResult> {
    let encoded = encode_path_segment(q);
    let url = format!(
        "https://api.tomtom.com/search/2/search/{encoded}.json?limit=6&typeahead=true&key={key}"
    );
    let resp = ureq::get(&url)
        .set("User-Agent", "mm-dashboard/0.1")
        .timeout(Duration::from_secs(6))
        .call();

    let Ok(r) = resp else {
        return Vec::new();
    };
    let Ok(val) = r.into_json::<serde_json::Value>() else {
        return Vec::new();
    };
    let Some(results) = val["results"].as_array() else {
        return Vec::new();
    };

    results
        .iter()
        .filter_map(|item| {
            let lat = item["position"]["lat"].as_f64()?;
            let lon = item["position"]["lon"].as_f64()?;
            let freeform = item["address"]["freeformAddress"]
                .as_str()
                .unwrap_or("")
                .trim();
            let poi_name = item["poi"]["name"].as_str().unwrap_or("").trim();
            let name = if !poi_name.is_empty() {
                poi_name.to_string()
            } else if !freeform.is_empty() {
                freeform
                    .split(',')
                    .next()
                    .unwrap_or(freeform)
                    .trim()
                    .to_string()
            } else {
                "Destination".to_string()
            };
            let display_name = if !poi_name.is_empty() && !freeform.is_empty() {
                format!("{poi_name}, {freeform}")
            } else if !freeform.is_empty() {
                freeform.to_string()
            } else {
                name.clone()
            };
            Some(PlaceResult {
                name,
                display_name,
                latitude: lat,
                longitude: lon,
            })
        })
        .collect()
}

fn search_places_nominatim(q: &str) -> Vec<PlaceResult> {
    let resp = ureq::get("https://nominatim.openstreetmap.org/search")
        .set("User-Agent", "mm-dashboard/0.1")
        .query("format", "json")
        .query("limit", "6")
        .query("q", q)
        .timeout(Duration::from_secs(6))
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

pub fn fetch_route(
    from_lat: f64,
    from_lon: f64,
    to_lat: f64,
    to_lon: f64,
    tomtom_key: Option<&str>,
    depart_at: Option<&str>,
) -> CommuteRoute {
    if let Some(key) = tomtom_key.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(route) = fetch_route_tomtom(from_lat, from_lon, to_lat, to_lon, key, depart_at) {
            return route;
        }
    }
    fetch_route_osrm(from_lat, from_lon, to_lat, to_lon)
}

fn fetch_route_tomtom(
    from_lat: f64,
    from_lon: f64,
    to_lat: f64,
    to_lon: f64,
    key: &str,
    depart_at: Option<&str>,
) -> Option<CommuteRoute> {
    let depart_param = depart_at
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 40)
        .map(|s| format!("&departAt={}", encode_path_segment(s)))
        .unwrap_or_default();
    let url = format!(
        "https://api.tomtom.com/routing/1/calculateRoute/{from_lat},{from_lon}:{to_lat},{to_lon}/json?traffic=true&travelMode=car{depart_param}&key={key}"
    );
    let resp = ureq::get(&url)
        .set("User-Agent", "mm-dashboard/0.1")
        .timeout(Duration::from_secs(6))
        .call()
        .ok()?;
    let val: serde_json::Value = resp.into_json().ok()?;
    let summary = &val["routes"][0]["summary"];
    let travel_sec = summary["travelTimeInSeconds"].as_f64()?;
    let length_m = summary["lengthInMeters"].as_f64()?;
    let delay_sec = summary["trafficDelayInSeconds"].as_f64().unwrap_or(0.0);

    let duration_min = (travel_sec / 60.0).round().max(1.0) as u32;
    let distance_km = (length_m / 100.0).round() / 10.0;
    let delay_min = (delay_sec / 60.0).round() as u32;

    Some(CommuteRoute {
        duration_min,
        distance_km,
        summary: if delay_min > 0 {
            format!("Live traffic (+{delay_min}m)")
        } else {
            "Live traffic".to_string()
        },
        ok: true,
        traffic_delay_min: if delay_min > 0 { Some(delay_min) } else { None },
        source: Some("tomtom".to_string()),
    })
}

fn fetch_route_osrm(from_lat: f64, from_lon: f64, to_lat: f64, to_lon: f64) -> CommuteRoute {
    let url = format!(
        "https://router.project-osrm.org/route/v1/driving/{from_lon},{from_lat};{to_lon},{to_lat}?overview=false"
    );
    match ureq::get(&url)
        .set("User-Agent", "mm-dashboard/0.1")
        .timeout(Duration::from_secs(6))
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
                        traffic_delay_min: None,
                        source: Some("osrm".to_string()),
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
    CommuteRoute::default()
}

pub fn probe_tomtom_key(key: &str) -> bool {
    let k = key.trim();
    if k.is_empty() {
        return false;
    }
    let url = format!("https://api.tomtom.com/search/2/search/Stockholm.json?limit=1&key={k}");
    match ureq::get(&url)
        .set("User-Agent", "mm-dashboard/0.1")
        .timeout(Duration::from_secs(5))
        .call()
    {
        Ok(resp) => resp
            .into_json::<serde_json::Value>()
            .map(|v| v["results"].is_array())
            .unwrap_or(false),
        Err(_) => false,
    }
}
