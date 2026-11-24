use serde::{Deserialize, Serialize};

#[derive(Serialize, Clone)]
pub struct WeatherHour {
    pub time: String,
    pub temp_c: f64,
    pub precip_prob: u32,
    pub kind: String,
    pub description: String,
}

#[derive(Serialize)]
pub struct WeatherData {
    pub temp_c: String,
    pub description: String,
    pub wind_kmh: String,
    pub kind: String,
    pub hourly: Vec<WeatherHour>,
    pub rain_soon: bool,
    pub rain_soon_time: Option<String>,
    pub frost_risk: bool,
}

#[derive(Deserialize)]
struct OpenMeteoResponse {
    current: CurrentWeather,
    hourly: Option<HourlyWeather>,
}

#[derive(Deserialize)]
struct CurrentWeather {
    temperature_2m: f64,
    wind_speed_10m: f64,
    weather_code: u32,
}

#[derive(Deserialize)]
struct HourlyWeather {
    time: Vec<String>,
    temperature_2m: Vec<f64>,
    #[serde(default)]
    precipitation_probability: Vec<Option<u32>>,
    weather_code: Vec<u32>,
}

pub fn fetch_weather(lat: f64, lon: f64) -> WeatherData {
    let url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability,weather_code&forecast_hours=12&timezone=auto"
    );

    match ureq::get(&url)
        .timeout(std::time::Duration::from_secs(5))
        .call()
    {
        Ok(resp) => match resp.into_json::<OpenMeteoResponse>() {
            Ok(data) => {
                let hourly = build_hourly(data.hourly);
                let rain_soon_time = hourly
                    .iter()
                    .take(8)
                    .find(|h| h.precip_prob >= 50 || matches!(h.kind.as_str(), "rain" | "storm"))
                    .map(|h| h.time.clone());
                let rain_soon = rain_soon_time.is_some();
                let frost_risk = data.current.temperature_2m <= 2.0
                    || hourly.iter().any(|h| h.temp_c <= 2.0);

                WeatherData {
                    temp_c: format!("{:.0}°C", data.current.temperature_2m),
                    description: wmo_description(data.current.weather_code).to_string(),
                    wind_kmh: format!("{:.0} km/h", data.current.wind_speed_10m),
                    kind: wmo_kind(data.current.weather_code).to_string(),
                    hourly,
                    rain_soon,
                    rain_soon_time,
                    frost_risk,
                }
            }
            Err(_) => fallback_weather(),
        },
        Err(_) => fallback_weather(),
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
            }
        })
        .collect()
}

pub fn fallback_weather() -> WeatherData {
    WeatherData {
        temp_c: "4°C".into(),
        description: "Offline (Demo)".into(),
        wind_kmh: "12 km/h".into(),
        kind: "cloudy".into(),
        hourly: Vec::new(),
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
