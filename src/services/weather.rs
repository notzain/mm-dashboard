use serde::{Deserialize, Serialize};

#[derive(Serialize)]
pub struct WeatherData {
    pub temp_c: String,
    pub description: String,
    pub wind_kmh: String,
    pub kind: String,
}

#[derive(Deserialize)]
struct OpenMeteoResponse {
    current: CurrentWeather,
}

#[derive(Deserialize)]
struct CurrentWeather {
    temperature_2m: f64,
    wind_speed_10m: f64,
    weather_code: u32,
}

pub fn fetch_weather(lat: f64, lon: f64) -> WeatherData {
    let url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,weather_code,wind_speed_10m"
    );

    match ureq::get(&url)
        .timeout(std::time::Duration::from_secs(5))
        .call()
    {
        Ok(resp) => match resp.into_json::<OpenMeteoResponse>() {
            Ok(data) => WeatherData {
                temp_c: format!("{:.0}°C", data.current.temperature_2m),
                description: wmo_description(data.current.weather_code).to_string(),
                wind_kmh: format!("{:.0} km/h", data.current.wind_speed_10m),
                kind: wmo_kind(data.current.weather_code).to_string(),
            },
            Err(_) => fallback_weather(),
        },
        Err(_) => fallback_weather(),
    }
}

fn fallback_weather() -> WeatherData {
    WeatherData {
        temp_c: "4°C".into(),
        description: "Offline (Demo)".into(),
        wind_kmh: "12 km/h".into(),
        kind: "cloudy".into(),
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
