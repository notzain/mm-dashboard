use serde::{Deserialize, Serialize};

#[derive(Serialize, Clone)]
pub struct WeatherHour {
    pub time: String,
    pub temp_c: f64,
    pub precip_prob: u32,
    pub kind: String,
    pub description: String,
    pub is_day: bool,
}

#[derive(Serialize, Clone)]
pub struct WeatherDay {
    pub date: String,
    pub temp_min_c: f64,
    pub temp_max_c: f64,
    pub precip_prob: u32,
    pub kind: String,
    pub description: String,
}

#[derive(Serialize)]
pub struct WeatherData {
    pub location: String,
    pub temp_c: String,
    pub description: String,
    pub wind_kmh: String,
    pub kind: String,
    pub is_day: bool,
    pub hourly: Vec<WeatherHour>,
    pub daily: Vec<WeatherDay>,
    pub rain_soon: bool,
    pub rain_soon_time: Option<String>,
    pub frost_risk: bool,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct LocationResult {
    pub name: String,
    #[serde(default)]
    pub admin1: Option<String>,
    #[serde(default)]
    pub country: Option<String>,
    pub latitude: f64,
    pub longitude: f64,
}

#[derive(Deserialize)]
struct GeocodingResponse {
    #[serde(default)]
    results: Vec<LocationResult>,
}

#[derive(Deserialize)]
struct OpenMeteoResponse {
    current: CurrentWeather,
    hourly: Option<HourlyWeather>,
    daily: Option<DailyWeather>,
}

fn default_is_day() -> u32 {
    1
}

#[derive(Deserialize)]
struct CurrentWeather {
    temperature_2m: f64,
    wind_speed_10m: f64,
    weather_code: u32,
    #[serde(default = "default_is_day")]
    is_day: u32,
}

#[derive(Deserialize)]
struct HourlyWeather {
    time: Vec<String>,
    temperature_2m: Vec<f64>,
    #[serde(default)]
    precipitation_probability: Vec<Option<u32>>,
    weather_code: Vec<u32>,
    #[serde(default)]
    is_day: Vec<u32>,
}

#[derive(Deserialize)]
struct DailyWeather {
    time: Vec<String>,
    temperature_2m_max: Vec<f64>,
    temperature_2m_min: Vec<f64>,
    #[serde(default)]
    precipitation_probability_max: Vec<Option<u32>>,
    weather_code: Vec<u32>,
}

pub fn default_location() -> (String, f64, f64) {
    let lat = std::env::var("MM_LAT")
        .ok()
        .and_then(|v| v.parse::<f64>().ok());
    let lon = std::env::var("MM_LON")
        .ok()
        .and_then(|v| v.parse::<f64>().ok());
    let name = std::env::var("MM_LOCATION")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    match (lat, lon) {
        (Some(la), Some(lo)) => (name.unwrap_or_else(|| "Local".to_string()), la, lo),
        _ => (
            name.unwrap_or_else(|| "Stockholm".to_string()),
            59.3293,
            18.0686,
        ),
    }
}

pub fn search_locations(query: &str) -> Vec<LocationResult> {
    let q = query.trim();
    if q.is_empty() {
        return Vec::new();
    }
    match ureq::get("https://geocoding-api.open-meteo.com/v1/search")
        .query("name", q)
        .query("count", "6")
        .query("language", "en")
        .query("format", "json")
        .timeout(std::time::Duration::from_secs(5))
        .call()
    {
        Ok(resp) => resp
            .into_json::<GeocodingResponse>()
            .map(|g| g.results)
            .unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

pub fn fetch_weather(lat: f64, lon: f64, location: &str) -> WeatherData {
    let url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,weather_code,wind_speed_10m,is_day&hourly=temperature_2m,precipitation_probability,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_hours=12&forecast_days=5&timezone=auto"
    );

    match ureq::get(&url)
        .timeout(std::time::Duration::from_secs(5))
        .call()
    {
        Ok(resp) => match resp.into_json::<OpenMeteoResponse>() {
            Ok(data) => {
                let hourly = build_hourly(data.hourly);
                let daily = build_daily(data.daily);
                let rain_soon_time = hourly
                    .iter()
                    .take(8)
                    .find(|h| h.precip_prob >= 50 || matches!(h.kind.as_str(), "rain" | "storm"))
                    .map(|h| h.time.clone());
                let rain_soon = rain_soon_time.is_some();
                let frost_risk = data.current.temperature_2m <= 2.0
                    || hourly.iter().any(|h| h.temp_c <= 2.0);

                WeatherData {
                    location: location.to_string(),
                    temp_c: format!("{:.0}°C", data.current.temperature_2m),
                    description: wmo_description(data.current.weather_code).to_string(),
                    wind_kmh: format!("{:.0} km/h", data.current.wind_speed_10m),
                    kind: wmo_kind(data.current.weather_code).to_string(),
                    is_day: data.current.is_day == 1,
                    hourly,
                    daily,
                    rain_soon,
                    rain_soon_time,
                    frost_risk,
                }
            }
            Err(_) => fallback_weather(location),
        },
        Err(_) => fallback_weather(location),
    }
}

fn build_hourly(hourly: Option<HourlyWeather>) -> Vec<WeatherHour> {
    let Some(h) = hourly else {
        return Vec::new();
    };
    let count = h
        .time
        .len()
        .min(h.temperature_2m.len())
        .min(h.weather_code.len())
        .min(12);
    (0..count)
        .map(|i| {
            let time = h.time[i]
                .split('T')
                .nth(1)
                .unwrap_or(&h.time[i])
                .to_string();
            let code = h.weather_code[i];
            let precip_prob = h
                .precipitation_probability
                .get(i)
                .and_then(|v| *v)
                .unwrap_or(0);
            WeatherHour {
                time,
                temp_c: h.temperature_2m[i].round(),
                precip_prob,
                kind: wmo_kind(code).to_string(),
                description: wmo_description(code).to_string(),
                is_day: h.is_day.get(i).copied().unwrap_or(1) == 1,
            }
        })
        .collect()
}

fn build_daily(daily: Option<DailyWeather>) -> Vec<WeatherDay> {
    let Some(d) = daily else {
        return Vec::new();
    };
    let count = d
        .time
        .len()
        .min(d.temperature_2m_min.len())
        .min(d.temperature_2m_max.len())
        .min(d.weather_code.len())
        .min(5);
    (0..count)
        .map(|i| {
            let code = d.weather_code[i];
            let precip_prob = d
                .precipitation_probability_max
                .get(i)
                .and_then(|v| *v)
                .unwrap_or(0);
            WeatherDay {
                date: d.time[i].clone(),
                temp_min_c: d.temperature_2m_min[i].round(),
                temp_max_c: d.temperature_2m_max[i].round(),
                precip_prob,
                kind: wmo_kind(code).to_string(),
                description: wmo_description(code).to_string(),
            }
        })
        .collect()
}

pub fn fallback_weather(location: &str) -> WeatherData {
    WeatherData {
        location: location.to_string(),
        temp_c: "4°C".into(),
        description: "Offline (Demo)".into(),
        wind_kmh: "12 km/h".into(),
        kind: "cloudy".into(),
        is_day: true,
        hourly: Vec::new(),
        daily: Vec::new(),
        rain_soon: false,
        rain_soon_time: None,
        frost_risk: false,
    }
}

fn wmo_kind(code: u32) -> &'static str {
    match code {
        0 => "clear",
        1..=3 => "cloudy",
        45 | 48 => "fog",
        51..=67 | 80..=82 => "rain",
        71..=77 => "snow",
        95..=99 => "storm",
        _ => "cloudy",
    }
}

fn wmo_description(code: u32) -> &'static str {
    match code {
        0 => "Clear Sky",
        1..=3 => "Partly Cloudy",
        45 | 48 => "Foggy",
        51..=57 => "Drizzle",
        61..=67 => "Rain",
        71..=77 => "Snow",
        80..=82 => "Rain Showers",
        95..=99 => "Thunderstorm",
        _ => "Cloudy",
    }
}
