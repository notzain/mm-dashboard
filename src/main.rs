mod services;

use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Redirect,
    },
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::{convert::Infallible, sync::Arc};
use tokio::sync::{broadcast, Mutex, RwLock};
use tokio_stream::{wrappers::BroadcastStream, Stream, StreamExt as _};
use tower_http::services::ServeDir;

#[derive(Clone)]
struct SseMessage {
    event: &'static str,
    data: String,
}

#[derive(Clone)]
struct AppState {
    bambu: Arc<RwLock<services::bambu::BambuState>>,
    bambu_mqtt: Arc<RwLock<Option<services::bambu::BambuMqttClient>>>,
    mqtt_task: Arc<Mutex<Option<tokio::task::JoinHandle<()>>>>,
    network: Arc<RwLock<services::network::NetworkState>>,
    timers: Arc<RwLock<services::timer::TimerManager>>,
    wakeword: services::wakeword::WakewordService,
    wakeword_cmd_tx: tokio::sync::mpsc::Sender<String>,
    wakeword_state_tx: tokio::sync::mpsc::Sender<services::wakeword::VoiceStateUpdate>,
    wakeword_last_seen_ms: Arc<std::sync::atomic::AtomicI64>,
    events_tx: broadcast::Sender<SseMessage>,
}

#[derive(Deserialize)]
struct SearchParams {
    #[serde(default)]
    q: String,
    #[serde(default)]
    offset: usize,
    #[serde(default)]
    cursor: Option<String>,
}

#[derive(Deserialize)]
struct DetailParams {
    id: String,
}

#[derive(Deserialize)]
struct StlParams {
    print_id: String,
    stl_id: String,
}

#[derive(Deserialize)]
struct ColorParams {
    #[serde(default = "default_thunder")]
    color: String,
}

fn default_thunder() -> String {
    "Thunder".into()
}

#[derive(Deserialize)]
struct BambuConnectBody {
    ip: String,
    serial: String,
    access_code: String,
}

#[derive(Deserialize)]
struct BambuPrintBody {
    print_id: String,
    title: String,
    tray_id: u8,
}

#[derive(Deserialize)]
struct BambuControlBody {
    action: String,
    #[serde(default)]
    light_on: Option<bool>,
}

#[derive(Deserialize)]
struct MakerWorldSearchParams {
    #[serde(default)]
    q: String,
    #[serde(default)]
    category: Option<u64>,
    #[serde(default)]
    offset: usize,
    #[serde(default = "default_mw_limit")]
    limit: usize,
}

fn default_mw_limit() -> usize {
    24
}

#[derive(Deserialize)]
struct MakerWorldLoginBody {
    email: String,
    password: String,
}

#[derive(Deserialize)]
struct MakerWorldVerifyBody {
    email: String,
    code: String,
}

#[derive(Deserialize)]
struct MakerWorldTokenBody {
    token: String,
    #[serde(default)]
    email: String,
}

#[derive(Deserialize)]
struct MakerWorldPrintBody {
    instance_id: u64,
    title: String,
    tray_id: u8,
}

#[derive(Deserialize)]
struct SpotifyLoginParams {
    #[serde(default)]
    client_id: String,
}

#[derive(Deserialize)]
struct SpotifyCallbackParams {
    code: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct SpotifyControlParams {
    action: String,
}

#[derive(Deserialize)]
struct SpotifySeekParams {
    position_ms: u64,
}

#[derive(Deserialize)]
struct SpotifyPlaylistParams {
    id: String,
    #[serde(default)]
    offset: usize,
}

#[derive(Deserialize)]
struct SpotifySearchParams {
    #[serde(default)]
    q: String,
}

#[derive(Deserialize)]
struct SpotifyLyricsParams {
    #[serde(default)]
    track: String,
    #[serde(default)]
    artist: String,
    #[serde(default)]
    album: String,
    #[serde(default)]
    duration_ms: u64,
}

#[derive(Deserialize)]
struct SpotifyPlayBody {
    #[serde(default)]
    context_uri: String,
    #[serde(default)]
    offset_uri: Option<String>,
    #[serde(default)]
    uris: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct SpotifyVolumeParams {
    percent: u8,
}

#[derive(Deserialize)]
struct SpotifyShuffleParams {
    state: bool,
}

#[derive(Deserialize)]
struct SpotifyRepeatParams {
    state: String,
}

#[derive(Deserialize)]
struct SpotifyTransferBody {
    device_id: String,
}

#[derive(Deserialize)]
struct SpotifyQueueAddParams {
    uri: String,
}

#[derive(Deserialize)]
struct SpotifyLikedParams {
    track_id: String,
}

#[derive(Deserialize)]
struct SpotifyLikeBody {
    track_id: String,
    saved: bool,
}

#[derive(Serialize)]
struct WifiQrResponse {
    ssid: String,
    svg: String,
}

#[derive(Serialize)]
struct SearchResponse {
    items: Vec<services::printables::PrintablesItem>,
    status: String,
    total_count: Option<u64>,
    next_cursor: Option<String>,
    has_more: bool,
}

#[derive(Deserialize)]
struct WeatherQuery {
    lat: Option<f64>,
    lon: Option<f64>,
    city: Option<String>,
}

#[derive(Deserialize)]
struct LocationSearchQuery {
    q: String,
}

#[derive(Serialize)]
struct LocationSearchResponse {
    results: Vec<services::weather::LocationResult>,
}

async fn api_weather(Query(q): Query<WeatherQuery>) -> Json<services::weather::WeatherData> {
    let (def_city, def_lat, def_lon) = services::weather::default_location();
    let (lat, lon, city) = match (q.lat, q.lon) {
        (Some(la), Some(lo)) => (
            la,
            lo,
            q.city
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| def_city.clone()),
        ),
        _ => (def_lat, def_lon, def_city),
    };
    let city_clone = city.clone();
    let data = tokio::task::spawn_blocking(move || services::weather::fetch_weather(lat, lon, &city_clone))
        .await
        .unwrap_or_else(|_| services::weather::fallback_weather(&city));
    Json(data)
}

async fn api_location_search(Query(q): Query<LocationSearchQuery>) -> Json<LocationSearchResponse> {
    let query = q.q;
    let results = tokio::task::spawn_blocking(move || services::weather::search_locations(&query))
        .await
        .unwrap_or_default();
    Json(LocationSearchResponse { results })
}

#[derive(Deserialize)]
struct CommuteRouteQuery {
    from_lat: f64,
    from_lon: f64,
    to_lat: f64,
    to_lon: f64,
    #[serde(default)]
    depart_at: Option<String>,
}

#[derive(Serialize)]
struct CommuteSearchResponse {
    results: Vec<services::commute::PlaceResult>,
}

fn extract_tomtom_key(headers: &axum::http::HeaderMap) -> Option<String> {
    headers
        .get("x-tomtom-key")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

async fn api_commute_search(
    headers: axum::http::HeaderMap,
    Query(q): Query<LocationSearchQuery>,
) -> Json<CommuteSearchResponse> {
    let query = q.q;
    let tt_key = extract_tomtom_key(&headers);
    let results = tokio::task::spawn_blocking(move || {
        services::commute::search_places(&query, tt_key.as_deref())
    })
    .await
    .unwrap_or_default();
    Json(CommuteSearchResponse { results })
}

async fn api_commute_route(
    headers: axum::http::HeaderMap,
    Query(q): Query<CommuteRouteQuery>,
) -> Json<services::commute::CommuteRoute> {
    let tt_key = extract_tomtom_key(&headers);
    let depart_at = q.depart_at;
    let route = tokio::task::spawn_blocking(move || {
        services::commute::fetch_route(
            q.from_lat,
            q.from_lon,
            q.to_lat,
            q.to_lon,
            tt_key.as_deref(),
            depart_at.as_deref(),
        )
    })
    .await
    .unwrap_or_default();
    Json(route)
}

async fn api_commute_probe(headers: axum::http::HeaderMap) -> Json<serde_json::Value> {
    let Some(key) = extract_tomtom_key(&headers) else {
        return Json(serde_json::json!({ "ok": false }));
    };
    let ok = tokio::task::spawn_blocking(move || services::commute::probe_tomtom_key(&key))
        .await
        .unwrap_or(false);
    Json(serde_json::json!({ "ok": ok }))
}

#[derive(Deserialize)]
struct CalendarSyncBody {
    #[serde(default)]
    urls: Vec<String>,
    #[serde(default)]
    force: bool,
}

async fn api_calendar_sync(Json(body): Json<CalendarSyncBody>) -> Json<services::calendar::CalendarResponse> {
    let urls = body.urls;
    let force = body.force;
    let res = tokio::task::spawn_blocking(move || services::calendar::fetch_calendars(&urls, force))
        .await
        .unwrap_or_else(|_| services::calendar::CalendarResponse {
            ok: false,
            events: Vec::new(),
            error: "Calendar sync failed".to_string(),
        });
    Json(res)
}

#[derive(Deserialize)]
struct FlightStatusQuery {
    flight: String,
    date: String,
    #[serde(default)]
    force: bool,
}

async fn api_flight_status(Query(q): Query<FlightStatusQuery>) -> Json<services::flights::FlightStatus> {
    let flight = q.flight;
    let date = q.date;
    let force = q.force;
    let status = tokio::task::spawn_blocking(move || {
        services::flights::fetch_flight_status(&flight, &date, force)
    })
    .await
    .unwrap_or_else(|_| services::flights::fetch_flight_status("", "", false));
    Json(status)
}

async fn api_network_status(State(st): State<AppState>) -> Json<services::network::NetworkState> {
    let net = st.network.read().await.clone();
    Json(net)
}

async fn api_network_test(State(st): State<AppState>) -> Json<services::network::NetworkState> {
    {
        let mut guard = st.network.write().await;
        if guard.testing {
            return Json(guard.clone());
        }
        guard.testing = true;
        guard.status = "Testing...".into();
        if let Ok(json) = serde_json::to_string(&*guard) {
            let _ = st.events_tx.send(SseMessage {
                event: "network",
                data: json,
            });
        }
    }

    let sample = tokio::task::spawn_blocking(services::network::measure_network)
        .await
        .ok()
        .flatten();

    let mut guard = st.network.write().await;
    guard.testing = false;
    if let Some(s) = sample {
        guard.download_mbps = Some(s.download_mbps);
        guard.ping_ms = Some(s.ping_ms);
        guard.jitter_ms = Some(s.jitter_ms);
        guard.loss_pct = s.loss_pct;
        guard.tested_unix = Some(s.tested_unix);
        guard.status = if s.loss_pct >= 20.0 {
            "Degraded".into()
        } else {
            "Healthy".into()
        };
        guard.history.insert(0, s);
        guard.history.truncate(8);
    } else {
        guard.status = "Offline".into();
    }
    if let Ok(json) = serde_json::to_string(&*guard) {
        let _ = st.events_tx.send(SseMessage {
            event: "network",
            data: json,
        });
    }
    Json(guard.clone())
}

async fn api_pihole() -> Json<services::pihole::PiholeStats> {
    let data = tokio::task::spawn_blocking(|| {
        let url = std::env::var("MM_PIHOLE_URL").ok();
        services::pihole::fetch_pihole_stats(url.as_deref())
    })
    .await
    .unwrap_or_else(|_| services::pihole::PiholeStats {
        blocked_pct: "24.8%".into(),
        total_queries: "18,420".into(),
        status: "Demo Mode".into(),
    });
    Json(data)
}

async fn api_wifi_qr() -> Json<WifiQrResponse> {
    let ssid = std::env::var("MM_WIFI_SSID").unwrap_or_else(|_| "HomeNet_5G".into());
    let pass = std::env::var("MM_WIFI_PASS").unwrap_or_else(|_| "SuperSecret123".into());
    let svg = services::wifi_qr::generate_wifi_qr_svg(&ssid, &pass);
    Json(WifiQrResponse { ssid, svg })
}

#[derive(Deserialize)]
struct PolestarConnectBody {
    email: String,
    password: String,
    #[serde(default)]
    vin: Option<String>,
}

async fn api_polestar_image(Query(params): Query<ColorParams>) -> impl IntoResponse {
    let color = params.color;
    let png = tokio::task::spawn_blocking(move || services::polestar::render_polestar_png(&color))
        .await
        .ok()
        .flatten();

    match png {
        Some(bytes) => (StatusCode::OK, [(header::CONTENT_TYPE, "image/png")], bytes).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn api_polestar_status() -> Json<services::polestar::PolestarStatus> {
    let mut status = tokio::task::spawn_blocking(|| services::polestar::get_status(false))
        .await
        .unwrap_or_default();
    services::polestar::enrich_with_location(&mut status).await;
    Json(status)
}

async fn api_polestar_refresh() -> Json<services::polestar::PolestarStatus> {
    let mut status = tokio::task::spawn_blocking(|| services::polestar::get_status(true))
        .await
        .unwrap_or_default();
    services::polestar::enrich_with_location(&mut status).await;
    Json(status)
}

async fn api_polestar_connect(Json(body): Json<PolestarConnectBody>) -> impl IntoResponse {
    let vin = body.vin.filter(|s| !s.trim().is_empty());
    let res = tokio::task::spawn_blocking(move || {
        services::polestar::connect_polestar(&body.email, &body.password, vin)
    })
    .await
    .unwrap_or_else(|e| Err(format!("Task failed: {e}")));

    match res {
        Ok(mut status) => {
            services::polestar::enrich_with_location(&mut status).await;
            Json(serde_json::json!({ "ok": true, "status": status })).into_response()
        }
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": e })),
        )
            .into_response(),
    }
}

#[derive(Deserialize)]
struct ChargerParams {
    lat: f64,
    lon: f64,
    #[serde(default)]
    radius_km: Option<f64>,
}

async fn api_polestar_chargers(
    headers: axum::http::HeaderMap,
    Query(params): Query<ChargerParams>,
) -> impl IntoResponse {
    let tt_key = extract_tomtom_key(&headers);
    let res = tokio::task::spawn_blocking(move || {
        services::polestar::fetch_nearby_chargers(
            params.lat,
            params.lon,
            params.radius_km,
            tt_key.as_deref(),
        )
    })
    .await
    .unwrap_or_else(|e| Err(format!("Task failed: {e}")));

    match res {
        Ok(chargers) => Json(serde_json::json!({ "ok": true, "chargers": chargers })),
        Err(e) => Json(serde_json::json!({ "ok": false, "chargers": [], "error": e })),
    }
}

async fn api_polestar_disconnect() -> Json<serde_json::Value> {
    tokio::task::spawn_blocking(services::polestar::disconnect_polestar)
        .await
        .ok();
    Json(serde_json::json!({ "ok": true }))
}

#[derive(Deserialize)]
struct PolestarClimateBody {
    action: String,
    target_temp_c: Option<f32>,
    include_battery: Option<bool>,
}

async fn api_polestar_climate(Json(body): Json<PolestarClimateBody>) -> Json<serde_json::Value> {
    let start = body.action.eq_ignore_ascii_case("start") || body.action.eq_ignore_ascii_case("on");
    let climate_res = services::polestar::set_climate(start, body.target_temp_c).await;
    let battery_res = if body.include_battery.unwrap_or(false) {
        Some(services::polestar::set_battery_preconditioning(start).await)
    } else {
        None
    };

    let mut status = tokio::task::spawn_blocking(|| services::polestar::get_status(false))
        .await
        .unwrap_or_else(|_| services::polestar::get_status(false));
    services::polestar::enrich_with_location(&mut status).await;

    match climate_res {
        Ok(res) => Json(serde_json::json!({
            "ok": res.ok,
            "climate": res,
            "battery_preconditioning": battery_res.map(|r| match r {
                Ok(b) => serde_json::to_value(b).unwrap_or_default(),
                Err(e) => serde_json::json!({ "ok": false, "error": e }),
            }),
            "status": status,
        })),
        Err(e) => Json(serde_json::json!({
            "ok": false,
            "error": e,
            "status": status,
        })),
    }
}

#[derive(Deserialize)]
struct PolestarBatteryPrecondBody {
    action: String,
}

#[derive(Deserialize)]
struct PolestarDepartureBody {
    #[serde(default)]
    action: String,
    #[serde(default)]
    minutes: Option<u64>,
    #[serde(default)]
    target_unix: Option<u64>,
    #[serde(default)]
    target_temp_c: Option<f32>,
    #[serde(default)]
    destination: Option<String>,
}

async fn api_polestar_timers() -> Json<serde_json::Value> {
    match services::polestar::get_timers().await {
        Ok(dump) => Json(serde_json::json!({ "ok": true, "data": dump })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

#[derive(Deserialize)]
struct PolestarDeleteTimerBody {
    timer_id: String,
}

async fn api_polestar_timer_delete(
    Json(body): Json<PolestarDeleteTimerBody>,
) -> Json<serde_json::Value> {
    match services::polestar::delete_timer(&body.timer_id).await {
        Ok(res) => Json(serde_json::json!({ "ok": res.ok, "result": res })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_polestar_timers_delete_all() -> Json<serde_json::Value> {
    match services::polestar::delete_all_timers().await {
        Ok(res) => Json(serde_json::json!({ "ok": res.ok, "result": res })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_polestar_departure(
    Json(body): Json<PolestarDepartureBody>,
) -> Json<serde_json::Value> {
    let is_cancel = body.action.eq_ignore_ascii_case("cancel")
        || body.action.eq_ignore_ascii_case("clear")
        || body.action.eq_ignore_ascii_case("stop");

    let target_ts = if is_cancel {
        None
    } else if let Some(ts) = body.target_unix {
        Some(ts)
    } else if let Some(mins) = body.minutes {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        Some(now.saturating_add(mins.clamp(1, 1440) * 60))
    } else {
        None
    };

    let res = services::polestar::set_departure(target_ts, body.target_temp_c, body.destination).await;
    let mut status = tokio::task::spawn_blocking(|| services::polestar::get_status(false))
        .await
        .unwrap_or_else(|_| services::polestar::get_status(false));
    services::polestar::enrich_with_location(&mut status).await;

    match res {
        Ok(r) => Json(serde_json::json!({
            "ok": r.ok,
            "result": r,
            "departure": status.departure,
            "status": status,
        })),
        Err(e) => Json(serde_json::json!({
            "ok": false,
            "error": e,
            "departure": status.departure,
            "status": status,
        })),
    }
}

async fn api_polestar_battery_preconditioning(
    Json(body): Json<PolestarBatteryPrecondBody>,
) -> Json<serde_json::Value> {
    let start = body.action.eq_ignore_ascii_case("start") || body.action.eq_ignore_ascii_case("on");
    let res = services::polestar::set_battery_preconditioning(start).await;
    let mut status = tokio::task::spawn_blocking(|| services::polestar::get_status(false))
        .await
        .unwrap_or_else(|_| services::polestar::get_status(false));
    services::polestar::enrich_with_location(&mut status).await;

    match res {
        Ok(r) => Json(serde_json::json!({
            "ok": r.ok,
            "result": r,
            "status": status,
        })),
        Err(e) => Json(serde_json::json!({
            "ok": false,
            "error": e,
            "status": status,
        })),
    }
}

async fn api_printables_search(Query(params): Query<SearchParams>) -> Json<SearchResponse> {
    let q = params.q;
    let offset = params.offset;
    let cursor = params.cursor;
    let res = tokio::task::spawn_blocking(move || {
        services::printables::search_models(&q, offset, cursor.as_deref())
    })
    .await
    .unwrap_or_else(|_| services::printables::PrintablesSearchResult {
        items: Vec::new(),
        status: "Task error".into(),
        total_count: None,
        next_cursor: None,
        has_more: false,
    });
    Json(SearchResponse {
        items: res.items,
        status: res.status,
        total_count: res.total_count,
        next_cursor: res.next_cursor,
        has_more: res.has_more,
    })
}

async fn api_printables_detail(
    Query(params): Query<DetailParams>,
) -> Result<Json<services::printables::PrintablesDetail>, (StatusCode, String)> {
    let id = params.id;
    let res = tokio::task::spawn_blocking(move || services::printables::fetch_project_detail(&id))
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    res.map(Json)
        .map_err(|e| (StatusCode::BAD_GATEWAY, e))
}

async fn api_printables_stl(Query(params): Query<StlParams>) -> impl IntoResponse {
    let res = tokio::task::spawn_blocking(move || {
        services::printables::fetch_stl_bytes(&params.print_id, &params.stl_id)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);

    match res {
        Ok(bytes) => (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "application/octet-stream")],
            bytes,
        )
            .into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, e).into_response(),
    }
}

async fn api_bambu_status(State(st): State<AppState>) -> Json<services::bambu::BambuState> {
    let guard = st.bambu.read().await;
    Json(guard.clone())
}

async fn api_bambu_discover() -> Json<services::bambu::DiscoveredPrinter> {
    let res = tokio::task::spawn_blocking(|| services::bambu::discover_printer(5500))
        .await
        .unwrap_or_else(|_| services::bambu::DiscoveredPrinter {
            found: false,
            ip: String::new(),
            serial: String::new(),
            model: String::new(),
        });
    Json(res)
}

async fn api_bambu_connect(
    State(st): State<AppState>,
    Json(body): Json<BambuConnectBody>,
) -> Json<serde_json::Value> {
    services::bambu::save_auth(&services::bambu::StoredBambuAuth {
        ip: body.ip.clone(),
        serial: body.serial.clone(),
        access_code: body.access_code.clone(),
    });
    let mut handle_guard = st.mqtt_task.lock().await;
    if let Some(old) = handle_guard.take() {
        old.abort();
    }
    let handle = services::bambu::spawn_mqtt_listener(
        body.ip,
        body.serial,
        body.access_code,
        st.bambu.clone(),
        st.bambu_mqtt.clone(),
    );
    *handle_guard = Some(handle);
    Json(serde_json::json!({ "ok": true }))
}

async fn api_bambu_control(
    State(st): State<AppState>,
    Json(body): Json<BambuControlBody>,
) -> (StatusCode, Json<serde_json::Value>) {
    match services::bambu::send_command(
        &st.bambu_mqtt,
        &st.bambu,
        body.action.trim(),
        body.light_on,
    )
    .await
    {
        Ok(msg) => (
            StatusCode::OK,
            Json(serde_json::json!({ "ok": true, "message": msg })),
        ),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": err })),
        ),
    }
}

async fn api_bambu_print(
    State(st): State<AppState>,
    Json(body): Json<BambuPrintBody>,
) -> Json<serde_json::Value> {
    let mut s = st.bambu.write().await;
    let tray_num = body.tray_id + 1;
    let msg = if s.online {
        format!("Queued #{} ({}) on Slot {}", body.print_id, body.title, tray_num)
    } else {
        format!("Printer offline — saved #{} ({}) for Slot {}", body.print_id, body.title, tray_num)
    };
    s.message = msg.clone();
    Json(serde_json::json!({ "ok": s.online, "message": msg }))
}

async fn api_makerworld_categories() -> Json<Vec<services::makerworld::MakerWorldCategory>> {
    let cats = tokio::task::spawn_blocking(services::makerworld::fetch_categories)
        .await
        .unwrap_or_default();
    Json(cats)
}

async fn api_makerworld_search(
    Query(params): Query<MakerWorldSearchParams>,
) -> Json<services::makerworld::MakerWorldSearchResult> {
    let res = tokio::task::spawn_blocking(move || {
        services::makerworld::search_models(&params.q, params.category, params.offset, params.limit)
    })
    .await
    .unwrap_or_else(|_| services::makerworld::MakerWorldSearchResult {
        total: 0,
        items: Vec::new(),
        status: "Search task failed".into(),
    });
    Json(res)
}

async fn api_makerworld_detail(Query(params): Query<DetailParams>) -> impl IntoResponse {
    match tokio::task::spawn_blocking(move || services::makerworld::fetch_project_detail(&params.id))
        .await
    {
        Ok(Ok(detail)) => (StatusCode::OK, Json(serde_json::json!(detail))).into_response(),
        Ok(Err(e)) => (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": format!("Task error: {e}") })),
        )
            .into_response(),
    }
}

async fn api_makerworld_auth_status() -> Json<services::makerworld::BambuCloudStatus> {
    Json(services::makerworld::cloud_status())
}

async fn api_makerworld_auth_login(
    Json(body): Json<MakerWorldLoginBody>,
) -> Json<services::makerworld::LoginStepResult> {
    let res = tokio::task::spawn_blocking(move || {
        services::makerworld::login_start(&body.email, &body.password)
    })
    .await
    .unwrap_or_else(|e| services::makerworld::LoginStepResult {
        ok: false,
        needs_code: false,
        message: format!("Login task error: {e}"),
    });
    Json(res)
}

async fn api_makerworld_auth_verify(
    Json(body): Json<MakerWorldVerifyBody>,
) -> Json<services::makerworld::LoginStepResult> {
    let res = tokio::task::spawn_blocking(move || {
        services::makerworld::login_verify_code(&body.email, &body.code)
    })
    .await
    .unwrap_or_else(|e| services::makerworld::LoginStepResult {
        ok: false,
        needs_code: true,
        message: format!("Verify task error: {e}"),
    });
    Json(res)
}

async fn api_makerworld_auth_token(
    Json(body): Json<MakerWorldTokenBody>,
) -> Json<services::makerworld::LoginStepResult> {
    let res = tokio::task::spawn_blocking(move || {
        services::makerworld::save_manual_token(&body.token, &body.email)
    })
    .await
    .unwrap_or_else(|e| services::makerworld::LoginStepResult {
        ok: false,
        needs_code: false,
        message: format!("Token save error: {e}"),
    });
    Json(res)
}

async fn api_makerworld_auth_logout() -> Json<serde_json::Value> {
    services::makerworld::clear_cloud_auth();
    Json(serde_json::json!({ "ok": true }))
}

async fn api_makerworld_print(
    State(st): State<AppState>,
    Json(body): Json<MakerWorldPrintBody>,
) -> (StatusCode, Json<serde_json::Value>) {
    let instance_id = body.instance_id;
    let dl_res =
        tokio::task::spawn_blocking(move || services::makerworld::download_profile_3mf(instance_id))
            .await;

    let (path, has_gcode) = match dl_res {
        Ok(Ok(pair)) => pair,
        Ok(Err(err)) => {
            let status = if err.starts_with("AUTH_") {
                StatusCode::UNAUTHORIZED
            } else {
                StatusCode::BAD_REQUEST
            };
            return (status, Json(serde_json::json!({ "ok": false, "error": err })));
        }
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "ok": false, "error": format!("Task error: {e}") })),
            );
        }
    };

    if !has_gcode {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "ok": false,
                "error": "This profile does not contain pre-sliced G-code for direct printing (requires slicer)."
            })),
        );
    }

    let remote_name = format!("mw_{instance_id}.gcode.3mf");
    match services::bambu::start_print_3mf(
        &st.bambu_mqtt,
        &st.bambu,
        &path,
        &remote_name,
        &body.title,
        body.tray_id,
    )
    .await
    {
        Ok(msg) => (
            StatusCode::OK,
            Json(serde_json::json!({ "ok": true, "message": msg })),
        ),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": err })),
        ),
    }
}

async fn api_spotify_status() -> Json<services::spotify::SpotifyStatus> {
    let st = tokio::task::spawn_blocking(services::spotify::get_now_playing)
        .await
        .unwrap_or_default();
    Json(st)
}

async fn api_spotify_login(Query(params): Query<SpotifyLoginParams>) -> impl IntoResponse {
    let cid = if !params.client_id.trim().is_empty() {
        params.client_id.trim().to_string()
    } else if let Some(env_cid) = services::spotify::configured_client_id() {
        env_cid
    } else {
        return (
            StatusCode::BAD_REQUEST,
            "Missing Spotify Client ID (pass ?client_id=... or set MM_SPOTIFY_CLIENT_ID)",
        )
            .into_response();
    };

    let bind = std::env::var("MM_BIND").unwrap_or_else(|_| "127.0.0.1:3000".into());
    let redirect_uri = std::env::var("MM_SPOTIFY_REDIRECT_URI")
        .unwrap_or_else(|_| format!("http://{bind}/api/spotify/callback"));
    let url = services::spotify::build_authorize_url(&cid, &redirect_uri);
    Redirect::temporary(&url).into_response()
}

async fn api_spotify_callback(Query(params): Query<SpotifyCallbackParams>) -> impl IntoResponse {
    if let Some(err) = params.error {
        return (StatusCode::BAD_REQUEST, format!("Spotify auth error: {err}")).into_response();
    }
    let Some(code) = params.code else {
        return (StatusCode::BAD_REQUEST, "Missing code").into_response();
    };
    let res = tokio::task::spawn_blocking(move || services::spotify::exchange_code(&code))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

    match res {
        Ok(()) => Redirect::temporary("/").into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, e).into_response(),
    }
}

async fn api_spotify_control(Query(params): Query<SpotifyControlParams>) -> Json<serde_json::Value> {
    let action = params.action;
    let res = tokio::task::spawn_blocking(move || services::spotify::player_action(&action))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

    match res {
        Ok(()) => Json(serde_json::json!({ "ok": true })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_spotify_seek(Query(params): Query<SpotifySeekParams>) -> Json<serde_json::Value> {
    let pos = params.position_ms;
    let res = tokio::task::spawn_blocking(move || services::spotify::seek_playback(pos))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

    match res {
        Ok(()) => Json(serde_json::json!({ "ok": true })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_spotify_playlists() -> Json<serde_json::Value> {
    let res = tokio::task::spawn_blocking(services::spotify::list_playlists)
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

    match res {
        Ok(playlists) => Json(serde_json::json!({ "ok": true, "playlists": playlists })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_spotify_playlist_tracks(Query(params): Query<SpotifyPlaylistParams>) -> Json<serde_json::Value> {
    let id = params.id;
    let offset = params.offset;
    let res = tokio::task::spawn_blocking(move || services::spotify::get_playlist_tracks(&id, offset))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

    match res {
        Ok(page) => Json(serde_json::json!({
            "ok": true,
            "tracks": page.tracks,
            "total": page.total,
            "next_offset": page.next_offset
        })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_spotify_search(Query(params): Query<SpotifySearchParams>) -> Json<serde_json::Value> {
    let q = params.q;
    let res = tokio::task::spawn_blocking(move || services::spotify::search_tracks(&q))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

    match res {
        Ok(tracks) => Json(serde_json::json!({ "ok": true, "tracks": tracks })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_spotify_play(axum::Json(body): axum::Json<SpotifyPlayBody>) -> Json<serde_json::Value> {
    let res = tokio::task::spawn_blocking(move || {
        services::spotify::play_context(
            &body.context_uri,
            body.offset_uri.as_deref(),
            body.uris.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);

    match res {
        Ok(()) => Json(serde_json::json!({ "ok": true })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_spotify_queue() -> Json<serde_json::Value> {
    let res = tokio::task::spawn_blocking(services::spotify::get_queue)
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

    match res {
        Ok(queue) => Json(serde_json::json!({ "ok": true, "queue": queue })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_spotify_lyrics(Query(params): Query<SpotifyLyricsParams>) -> Json<serde_json::Value> {
    let res = tokio::task::spawn_blocking(move || {
        services::spotify::fetch_lyrics(&params.track, &params.artist, &params.album, params.duration_ms)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);

    match res {
        Ok(lyrics) => Json(serde_json::json!({
            "ok": true,
            "synced_lyrics": lyrics.synced_lyrics,
            "plain_lyrics": lyrics.plain_lyrics
        })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn spotify_ok_res<F>(f: F) -> Json<serde_json::Value>
where
    F: FnOnce() -> Result<(), String> + Send + 'static,
{
    let res = tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(()) => Json(serde_json::json!({ "ok": true })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_spotify_devices() -> Json<serde_json::Value> {
    let res = tokio::task::spawn_blocking(services::spotify::list_devices)
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(devices) => Json(serde_json::json!({ "ok": true, "devices": devices })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_spotify_transfer(axum::Json(body): axum::Json<SpotifyTransferBody>) -> Json<serde_json::Value> {
    spotify_ok_res(move || services::spotify::transfer_playback(&body.device_id)).await
}

async fn api_spotify_volume(Query(params): Query<SpotifyVolumeParams>) -> Json<serde_json::Value> {
    let pct = params.percent;
    spotify_ok_res(move || services::spotify::set_volume(pct)).await
}

async fn api_spotify_shuffle(Query(params): Query<SpotifyShuffleParams>) -> Json<serde_json::Value> {
    let st = params.state;
    spotify_ok_res(move || services::spotify::set_shuffle(st)).await
}

async fn api_spotify_repeat(Query(params): Query<SpotifyRepeatParams>) -> Json<serde_json::Value> {
    let st = params.state;
    spotify_ok_res(move || services::spotify::set_repeat(&st)).await
}

async fn api_spotify_queue_add(Query(params): Query<SpotifyQueueAddParams>) -> Json<serde_json::Value> {
    let uri = params.uri;
    spotify_ok_res(move || services::spotify::add_to_queue(&uri)).await
}

async fn api_spotify_liked(Query(params): Query<SpotifyLikedParams>) -> Json<serde_json::Value> {
    let tid = params.track_id;
    let res = tokio::task::spawn_blocking(move || services::spotify::is_track_saved(&tid))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(saved) => Json(serde_json::json!({ "ok": true, "saved": saved })),
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

async fn api_spotify_like(axum::Json(body): axum::Json<SpotifyLikeBody>) -> Json<serde_json::Value> {
    spotify_ok_res(move || services::spotify::set_track_saved(&body.track_id, body.saved)).await
}

// --- Timers & Gemini Voice Assistant ---

#[derive(Deserialize)]
struct CreateTimerBody {
    seconds: u64,
    #[serde(default)]
    label: Option<String>,
}

#[derive(Deserialize)]
struct TimerActionBody {
    #[serde(default)]
    id: String,
    action: String,
    #[serde(default)]
    seconds: Option<u64>,
}

fn broadcast_timers(st: &AppState, timers: &[services::timer::TimerItem]) {
    if let Ok(payload) = serde_json::to_string(&serde_json::json!({ "ok": true, "timers": timers })) {
        let _ = st.events_tx.send(SseMessage { event: "timer", data: payload });
    }
}

async fn api_timers_get(State(st): State<AppState>) -> Json<serde_json::Value> {
    let timers = st.timers.write().await.snapshot();
    Json(serde_json::json!({ "ok": true, "timers": timers }))
}

async fn api_timers_create(
    State(st): State<AppState>,
    Json(body): Json<CreateTimerBody>,
) -> Json<serde_json::Value> {
    let mut mgr = st.timers.write().await;
    let timer = mgr.create(body.label, body.seconds);
    let timers = mgr.snapshot();
    drop(mgr);
    broadcast_timers(&st, &timers);
    Json(serde_json::json!({ "ok": true, "timer": timer, "timers": timers }))
}

async fn api_timers_action(
    State(st): State<AppState>,
    Json(body): Json<TimerActionBody>,
) -> Json<serde_json::Value> {
    let mut mgr = st.timers.write().await;
    match body.action.as_str() {
        "pause" => { mgr.toggle_pause(&body.id, Some(true)); }
        "resume" => { mgr.toggle_pause(&body.id, Some(false)); }
        "toggle" => { mgr.toggle_pause(&body.id, None); }
        "add" => { mgr.add_seconds(&body.id, body.seconds.unwrap_or(60)); }
        "cancel" => { mgr.cancel(&body.id); }
        "cancel_all" => { mgr.cancel_all(); }
        "clear_finished" => { mgr.clear_finished(); }
        _ => {}
    }
    let timers = mgr.snapshot();
    drop(mgr);
    broadcast_timers(&st, &timers);
    Json(serde_json::json!({ "ok": true, "timers": timers }))
}

#[derive(Deserialize)]
struct VoiceAskBody {
    #[serde(default)]
    audio_base64: Option<String>,
    #[serde(default)]
    mime_type: Option<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    tts: Option<bool>,
    #[serde(default)]
    voice: Option<String>,
    #[serde(default)]
    enabled_tools: Option<Vec<String>>,
    #[serde(default)]
    from_wakeword: Option<bool>,
}

#[derive(Deserialize)]
struct VoiceTestBody {
    #[serde(default)]
    api_key: Option<String>,
}

fn resolve_gemini_api_key() -> Option<String> {
    if let Ok(v) = std::env::var("GEMINI_API_KEY") {
        if !v.trim().is_empty() {
            return Some(v.trim().to_string());
        }
    }
    let cfg = read_dashboard_config();
    cfg.get("mm_gemini_api_key")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn resolve_voice_config_string(key: &str, default_val: &str) -> String {
    let cfg = read_dashboard_config();
    cfg.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default_val.to_string())
}

fn resolve_enabled_tools_from_config() -> Option<Vec<String>> {
    let cfg = read_dashboard_config();
    let raw = cfg.get("mm_voice_tools")?.as_str()?;
    serde_json::from_str::<Vec<String>>(raw).ok()
}

async fn execute_voice_tool(st: &AppState, name: &str, args: &serde_json::Value) -> serde_json::Value {
    match name {
        "set_timer" => {
            let secs = args.get("seconds").and_then(|v| v.as_u64()).unwrap_or(60);
            let label = args.get("label").and_then(|v| v.as_str()).map(|s| s.to_string());
            let mut mgr = st.timers.write().await;
            let timer = mgr.create(label, secs);
            let timers = mgr.snapshot();
            drop(mgr);
            broadcast_timers(st, &timers);
            serde_json::json!({ "ok": true, "timer": timer })
        }
        "control_timer" => {
            let action = args.get("action").and_then(|v| v.as_str()).unwrap_or("list");
            let mut mgr = st.timers.write().await;
            let snap = mgr.snapshot();
            let target_id = args
                .get("id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .or_else(|| snap.first().map(|t| t.id.clone()))
                .unwrap_or_default();
            match action {
                "pause" => { mgr.toggle_pause(&target_id, Some(true)); }
                "resume" => { mgr.toggle_pause(&target_id, Some(false)); }
                "add" => {
                    let secs = args.get("seconds").and_then(|v| v.as_u64()).unwrap_or(60);
                    mgr.add_seconds(&target_id, secs);
                }
                "cancel" => { mgr.cancel(&target_id); }
                "cancel_all" => { mgr.cancel_all(); }
                _ => {}
            }
            let timers = mgr.snapshot();
            drop(mgr);
            broadcast_timers(st, &timers);
            serde_json::json!({ "ok": true, "timers": timers })
        }
        "get_polestar_status" => {
            let mut status = tokio::task::spawn_blocking(|| services::polestar::get_status(false))
                .await
                .unwrap_or_else(|_| services::polestar::get_status(false));
            services::polestar::enrich_with_location(&mut status).await;
            serde_json::to_value(status).unwrap_or_else(|_| serde_json::json!({ "error": "unavailable" }))
        }
        "polestar_preheat" => {
            let action = args.get("action").and_then(|v| v.as_str()).unwrap_or("start");
            let start = !action.eq_ignore_ascii_case("stop") && !action.eq_ignore_ascii_case("off");
            let target_temp = args.get("target_temp_c").and_then(|v| v.as_f64()).map(|v| v as f32);
            match services::polestar::set_climate(start, target_temp).await {
                Ok(c) => serde_json::json!({
                    "ok": c.ok,
                    "action": if start { "start" } else { "stop" },
                    "climate": c,
                }),
                Err(e) => serde_json::json!({ "ok": false, "error": e }),
            }
        }
        "polestar_battery_preconditioning" => {
            let action = args.get("action").and_then(|v| v.as_str()).unwrap_or("start");
            let start = !action.eq_ignore_ascii_case("stop") && !action.eq_ignore_ascii_case("off");
            match services::polestar::set_battery_preconditioning(start).await {
                Ok(r) => serde_json::json!({ "ok": r.ok, "action": if start { "start" } else { "stop" }, "result": r }),
                Err(e) => serde_json::json!({ "ok": false, "error": e }),
            }
        }
        "get_weather" => {
            let (def_city, def_lat, def_lon) = services::weather::default_location();
            let cfg = read_dashboard_config();
            let (city, lat, lon) = cfg
                .get("mm_location")
                .and_then(|v| v.as_str())
                .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
                .map(|loc| {
                    let c = loc.get("name").and_then(|v| v.as_str()).unwrap_or(&def_city).to_string();
                    let la = loc.get("lat").and_then(|v| v.as_f64()).unwrap_or(def_lat);
                    let lo = loc.get("lon").and_then(|v| v.as_f64()).unwrap_or(def_lon);
                    (c, la, lo)
                })
                .unwrap_or((def_city, def_lat, def_lon));
            let w = tokio::task::spawn_blocking(move || services::weather::fetch_weather(lat, lon, &city))
                .await
                .ok();
            serde_json::to_value(w).unwrap_or_else(|_| serde_json::json!({ "error": "weather unavailable" }))
        }
        "get_spotify_status" => {
            let st_sp = tokio::task::spawn_blocking(services::spotify::get_now_playing).await.ok();
            serde_json::to_value(st_sp).unwrap_or_else(|_| serde_json::json!({ "error": "spotify unavailable" }))
        }
        "control_spotify" => {
            let action = args.get("action").and_then(|v| v.as_str()).unwrap_or("pause").to_string();
            let res = tokio::task::spawn_blocking(move || services::spotify::player_action(&action))
                .await
                .unwrap_or_else(|_| Err("task error".to_string()));
            match res {
                Ok(_) => serde_json::json!({ "ok": true }),
                Err(e) => serde_json::json!({ "ok": false, "error": e }),
            }
        }
        "get_bambu_status" => {
            let b = st.bambu.read().await.clone();
            serde_json::to_value(b).unwrap_or_else(|_| serde_json::json!({ "error": "unavailable" }))
        }
        "control_bambu" => {
            let action = args.get("action").and_then(|v| v.as_str()).unwrap_or("");
            let (cmd, light) = match action {
                "light_on" => ("light", Some(true)),
                "light_off" => ("light", Some(false)),
                "pause" => ("pause", None),
                "resume" => ("resume", None),
                other => (other, None),
            };
            match services::bambu::send_command(&st.bambu_mqtt, &st.bambu, cmd, light).await {
                Ok(msg) => serde_json::json!({ "ok": true, "message": msg }),
                Err(e) => serde_json::json!({ "ok": false, "error": e }),
            }
        }
        "get_calendar_events" => {
            let cfg = read_dashboard_config();
            let urls: Vec<String> = cfg
                .get("mm_calendar_ics_urls")
                .and_then(|v| v.as_str())
                .map(|s| s.lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect())
                .unwrap_or_default();
            if urls.is_empty() {
                serde_json::json!({ "configured": false, "events": [] })
            } else {
                let res = tokio::task::spawn_blocking(move || services::calendar::fetch_calendars(&urls, false))
                    .await
                    .ok();
                serde_json::to_value(res).unwrap_or_else(|_| serde_json::json!({ "events": [] }))
            }
        }
        "get_pihole_status" => {
            let url = std::env::var("PIHOLE_URL").ok();
            let stats = tokio::task::spawn_blocking(move || services::pihole::fetch_pihole_stats(url.as_deref()))
                .await
                .ok();
            serde_json::to_value(stats).unwrap_or_else(|_| serde_json::json!({ "error": "pihole unavailable" }))
        }
        "get_network_status" => {
            let net = st.network.read().await.clone();
            serde_json::to_value(net).unwrap_or_else(|_| serde_json::json!({ "error": "unavailable" }))
        }
        "set_screen_dimmed" => {
            let dimmed = args.get("dimmed").and_then(|v| v.as_bool()).unwrap_or(false);
            let _ = st.events_tx.send(SseMessage {
                event: "kiosk",
                data: serde_json::json!({ "dimmed": dimmed }).to_string(),
            });
            serde_json::json!({ "ok": true, "dimmed": dimmed })
        }
        _ => serde_json::json!({ "error": format!("Unknown tool: {}", name) }),
    }
}

#[derive(Deserialize)]
struct WakewordConfigBody {
    #[serde(default)]
    phrase: Option<String>,
    #[serde(default)]
    enabled: Option<bool>,
    #[serde(default)]
    language: Option<String>,
}

async fn api_voice_wakeword(
    State(st): State<AppState>,
    Json(body): Json<WakewordConfigBody>,
) -> (StatusCode, Json<serde_json::Value>) {
    if let Some(ref lang) = body.language {
        let norm = if lang.eq_ignore_ascii_case("nl") { "nl".to_string() } else { "en".to_string() };
        let ready = services::wakeword::WakewordService::model_dir_for(&norm)
            .join("conf")
            .exists();
        if !ready {
            // Kick off async download so UI can poll progress bar immediately
            let ww_svc = st.wakeword.clone();
            let cmd_tx = st.wakeword_cmd_tx.clone();
            let state_tx = st.wakeword_state_tx.clone();
            tokio::spawn(async move {
                let was_running = ww_svc.status.read().await.running;
                if ww_svc.set_language(&norm).await.is_ok() && was_running {
                    ww_svc.stop_listener().await;
                    ww_svc.start_listener(cmd_tx, state_tx).await;
                }
            });
            let ww = st.wakeword.status.read().await.clone();
            return (StatusCode::OK, Json(serde_json::json!({ "ok": true, "wakeword": ww })));
        }
        if let Err(err) = st.wakeword.set_language(&norm).await {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "ok": false, "error": err })),
            );
        }
        // Restart wakeword listener if currently running so it picks up the new language model
        if st.wakeword.status.read().await.running {
            st.wakeword.stop_listener().await;
            st.wakeword
                .start_listener(st.wakeword_cmd_tx.clone(), st.wakeword_state_tx.clone())
                .await;
        }
    }
    if let Some(ref phrase) = body.phrase {
        let clean = phrase.trim();
        if !clean.is_empty() {
            if let Err(err) = st.wakeword.set_phrase(clean).await {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({ "ok": false, "error": err })),
                );
            }
        }
    }
    if let Some(en) = body.enabled {
        if en {
            st.wakeword
                .start_listener(st.wakeword_cmd_tx.clone(), st.wakeword_state_tx.clone())
                .await;
        } else {
            st.wakeword.stop_listener().await;
        }
    }
    let ww = st.wakeword.status.read().await.clone();
    (StatusCode::OK, Json(serde_json::json!({ "ok": true, "wakeword": ww })))
}

#[derive(Deserialize)]
struct VoiceStreamQuery {
    #[serde(default)]
    lang: Option<String>,
}

async fn api_voice_stream(
    ws: axum::extract::ws::WebSocketUpgrade,
    axum::extract::Query(q): axum::extract::Query<VoiceStreamQuery>,
    State(st): State<AppState>,
) -> axum::response::Response {
    let lang = q.lang.unwrap_or_else(|| resolve_voice_config_string("mm_voice_language", "en"));
    ws.on_upgrade(move |socket| handle_voice_ws(socket, st, lang))
}

async fn handle_voice_ws(mut socket: axum::extract::ws::WebSocket, st: AppState, lang: String) {
    use axum::extract::ws::Message;
    use vosk::{DecodingState, Recognizer};

    let model = match tokio::task::spawn_blocking({
        let ww = st.wakeword.clone();
        let lang_c = lang.clone();
        move || ww.get_or_load_model(&lang_c)
    })
    .await
    {
        Ok(Ok(m)) => m,
        Ok(Err(e)) => {
            let _ = socket
                .send(Message::Text(
                    serde_json::json!({ "type": "error", "error": e }).to_string(),
                ))
                .await;
            return;
        }
        Err(e) => {
            let _ = socket
                .send(Message::Text(
                    serde_json::json!({ "type": "error", "error": e.to_string() }).to_string(),
                ))
                .await;
            return;
        }
    };

    let Some(mut rec) = Recognizer::new(&model, 16000.0) else {
        let _ = socket
            .send(Message::Text(
                serde_json::json!({ "type": "error", "error": "Failed to create Vosk recognizer" })
                    .to_string(),
            ))
            .await;
        return;
    };
    println!("[voice] WS STT started (lang={})", lang);

    let mut committed = String::new();
    let mut last_sent = String::new();

    while let Some(Ok(msg)) = socket.recv().await {
        match msg {
            Message::Binary(bytes) => {
                let samples: Vec<i16> = bytes
                    .chunks_exact(2)
                    .map(|c| i16::from_le_bytes([c[0], c[1]]))
                    .collect();
                if samples.is_empty() {
                    continue;
                }
                let partial = match rec.accept_waveform(&samples) {
                    Ok(DecodingState::Finalized) => {
                        if let Some(res) = rec.result().single() {
                            let t = res.text.trim();
                            if !t.is_empty() {
                                if !committed.is_empty() {
                                    committed.push(' ');
                                }
                                committed.push_str(t);
                            }
                        }
                        String::new()
                    }
                    Ok(DecodingState::Running) => rec.partial_result().partial.trim().to_string(),
                    _ => String::new(),
                };
                let combined = [committed.as_str(), partial.as_str()]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" ");
                if combined != last_sent && !combined.is_empty() {
                    last_sent = combined.clone();
                    let _ = socket
                        .send(Message::Text(
                            serde_json::json!({ "type": "partial", "text": combined }).to_string(),
                        ))
                        .await;
                }
            }
            Message::Text(txt) if txt.contains("stop") => {
                let tail = rec
                    .final_result()
                    .single()
                    .map(|r| r.text.trim().to_string())
                    .unwrap_or_default();
                let final_text = [committed.as_str(), tail.as_str()]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" ");
                println!("[voice] WS STT final ({}): {:?}", lang, final_text);
                let _ = socket
                    .send(Message::Text(
                        serde_json::json!({ "type": "done", "text": final_text }).to_string(),
                    ))
                    .await;
                break;
            }
            Message::Close(_) => break,
            _ => {}
        }
    }
}

#[derive(Deserialize)]
struct VoiceBusyBody {
    busy: bool,
}

async fn api_voice_busy(
    State(st): State<AppState>,
    Json(body): Json<VoiceBusyBody>,
) -> Json<serde_json::Value> {
    st.wakeword
        .busy
        .store(body.busy, std::sync::atomic::Ordering::Relaxed);
    Json(serde_json::json!({ "ok": true, "busy": body.busy }))
}

async fn api_voice_status(State(st): State<AppState>) -> Json<serde_json::Value> {
    let has_key = resolve_gemini_api_key().is_some();
    let last_ms = st.wakeword_last_seen_ms.load(std::sync::atomic::Ordering::Relaxed);
    let now_ms = services::timer::now_ms();
    let ww = st.wakeword.status.read().await.clone();
    let wakeword_connected = ww.running || (last_ms > 0 && (now_ms - last_ms) < 30_000);
    Json(serde_json::json!({
        "ok": true,
        "configured": has_key,
        "wakeword_connected": wakeword_connected,
        "wakeword": ww,
    }))
}

async fn api_voice_heartbeat(State(st): State<AppState>) -> Json<serde_json::Value> {
    let now_ms = services::timer::now_ms();
    st.wakeword_last_seen_ms.store(now_ms, std::sync::atomic::Ordering::Relaxed);
    Json(serde_json::json!({ "ok": true, "ts": now_ms }))
}

#[derive(Deserialize)]
struct VoiceTtsTestBody {
    #[serde(default)]
    voice: Option<String>,
    #[serde(default)]
    api_key: Option<String>,
}

async fn api_voice_tts_test(
    Json(body): Json<VoiceTtsTestBody>,
) -> (StatusCode, Json<serde_json::Value>) {
    let key = body
        .api_key
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(resolve_gemini_api_key);
    let Some(api_key) = key else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": "Gemini API key not configured" })),
        );
    };
    let voice_name = body
        .voice
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| resolve_voice_config_string("mm_voice_tts_voice", "Kore"));
    let res = tokio::task::spawn_blocking(move || {
        services::voice::synthesize_tts_wav_base64(&api_key, "Voice assistant is ready.", &voice_name)
    })
    .await
    .unwrap_or_else(|e| Err(format!("Task error: {}", e)));
    match res {
        Ok(b64) => (
            StatusCode::OK,
            Json(serde_json::json!({ "ok": true, "reply": "Voice assistant is ready.", "audio_wav_base64": b64 })),
        ),
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "ok": false, "error": err })),
        ),
    }
}

async fn api_voice_test(Json(body): Json<VoiceTestBody>) -> (StatusCode, Json<serde_json::Value>) {
    let key = body
        .api_key
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(resolve_gemini_api_key);
    let Some(api_key) = key else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": "Gemini API key not configured" })),
        );
    };
    let res = tokio::task::spawn_blocking(move || services::voice::test_api_key(&api_key))
        .await
        .unwrap_or_else(|e| Err(format!("Task error: {}", e)));
    match res {
        Ok(msg) => (StatusCode::OK, Json(serde_json::json!({ "ok": true, "message": msg }))),
        Err(err) => (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "ok": false, "error": err }))),
    }
}

async fn api_voice_ask(
    State(st): State<AppState>,
    Json(body): Json<VoiceAskBody>,
) -> (StatusCode, Json<serde_json::Value>) {
    st.wakeword
        .busy
        .store(true, std::sync::atomic::Ordering::Relaxed);
    if body.from_wakeword.unwrap_or(false) {
        st.wakeword_last_seen_ms
            .store(services::timer::now_ms(), std::sync::atomic::Ordering::Relaxed);
    }

    let Some(api_key) = resolve_gemini_api_key() else {
        st.wakeword.busy.store(false, std::sync::atomic::Ordering::Relaxed);
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": "Gemini API key not configured in Settings -> Voice & Assistant" })),
        );
    };

    let mut user_parts: Vec<serde_json::Value> = Vec::new();
    if let Some(audio_b64) = body.audio_base64.filter(|s| !s.trim().is_empty()) {
        let mime = body.mime_type.unwrap_or_else(|| "audio/webm".to_string());
        println!("[voice] ask received audio ({} bytes b64, mime={})", audio_b64.len(), mime);
        user_parts.push(serde_json::json!({
            "inlineData": {
                "mimeType": mime,
                "data": audio_b64
            }
        }));
    }
    if let Some(txt) = body.text.filter(|s| !s.trim().is_empty()) {
        println!("[voice] ask question: {:?}", txt);
        user_parts.push(serde_json::json!({ "text": txt }));
    }
    if user_parts.is_empty() {
        st.wakeword.busy.store(false, std::sync::atomic::Ordering::Relaxed);
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": "No audio or text provided" })),
        );
    }

    let enabled_tools = body.enabled_tools.or_else(resolve_enabled_tools_from_config);
    let tools = services::voice::build_tool_declarations(enabled_tools.as_deref());
    let mut contents = vec![serde_json::json!({
        "role": "user",
        "parts": user_parts
    })];

    let mut reply_text = String::new();
    let mut called_tools: Vec<String> = Vec::new();

    for _ in 0..4 {
        let key_c = api_key.clone();
        let contents_c = contents.clone();
        let tools_c = tools.clone();
        let turn = tokio::task::spawn_blocking(move || {
            services::voice::call_gemini_chat(&key_c, &contents_c, &tools_c)
        })
        .await
        .unwrap_or_else(|e| Err(format!("Task join error: {}", e)));

        let turn = match turn {
            Ok(t) => t,
            Err(err) => {
                eprintln!("[voice] ask failed: {}", err);
                st.wakeword.busy.store(false, std::sync::atomic::Ordering::Relaxed);
                return (
                    StatusCode::BAD_GATEWAY,
                    Json(serde_json::json!({ "ok": false, "error": err })),
                );
            }
        };

        contents.push(turn.raw_model_content);

        if turn.function_calls.is_empty() {
            reply_text = turn.text.unwrap_or_else(|| "Done.".to_string());
            break;
        }

        let mut fn_resp_parts: Vec<serde_json::Value> = Vec::new();
        for fc in &turn.function_calls {
            called_tools.push(fc.name.clone());
            let result = execute_voice_tool(&st, &fc.name, &fc.args).await;
            fn_resp_parts.push(serde_json::json!({
                "functionResponse": {
                    "name": fc.name,
                    "response": { "result": result }
                }
            }));
        }
        contents.push(serde_json::json!({
            "role": "user",
            "parts": fn_resp_parts
        }));
    }

    if reply_text.is_empty() {
        reply_text = "Done.".to_string();
    }
    println!("[voice] reply={:?} tools={:?}", reply_text, called_tools);

    let want_tts = body.tts.unwrap_or(true);
    let voice_name = body
        .voice
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| resolve_voice_config_string("mm_voice_tts_voice", "Kore"));

    let (audio_wav_b64, tts_error) = if want_tts {
        let key_c = api_key.clone();
        let text_c = reply_text.clone();
        let voice_c = voice_name.clone();
        match tokio::task::spawn_blocking(move || {
            services::voice::synthesize_tts_wav_base64(&key_c, &text_c, &voice_c)
        })
        .await
        {
            Ok(Ok(b64)) => (Some(b64), None),
            Ok(Err(e)) => (None, Some(e)),
            Err(e) => (None, Some(format!("TTS task error: {}", e))),
        }
    } else {
        (None, None)
    };

    let payload = serde_json::json!({
        "ok": true,
        "reply": reply_text,
        "tools": called_tools,
        "audio_wav_base64": audio_wav_b64,
        "tts_error": tts_error,
    });

    if body.from_wakeword.unwrap_or(false) {
        if let Ok(sse_str) = serde_json::to_string(&payload) {
            let _ = st.events_tx.send(SseMessage {
                event: "voice",
                data: sse_str,
            });
        }
    }

    st.wakeword.busy.store(false, std::sync::atomic::Ordering::Relaxed);
    (StatusCode::OK, Json(payload))
}

async fn api_events(
    State(st): State<AppState>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let rx = st.events_tx.subscribe();
    let stream = BroadcastStream::new(rx).filter_map(|res| match res {
        Ok(msg) => Some(Ok(Event::default().event(msg.event).data(msg.data))),
        Err(_) => None,
    });
    Sse::new(stream).keep_alive(KeepAlive::default())
}

fn spawn_sse_broadcaster(st: AppState) {
    tokio::spawn(async move {
        let mut last_bambu = String::new();
        let mut last_spotify = String::new();
        let mut last_pihole = String::new();
        let mut last_polestar = String::new();
        let mut tick: u64 = 0;

        loop {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            if st.events_tx.receiver_count() == 0 {
                continue;
            }

            // Bambu MQTT state (every 2s, zero external network cost)
            {
                let b = st.bambu.read().await;
                if let Ok(json) = serde_json::to_string(&*b) {
                    if json != last_bambu {
                        last_bambu = json.clone();
                        let _ = st.events_tx.send(SseMessage {
                            event: "bambu",
                            data: json,
                        });
                    }
                }
            }

            // Spotify status (every 6s when awake or dimmed-with-motion; skip in deep idle)
            let dimmed = kiosk_is_dimmed();
            if tick % 3 == 0 && (!dimmed || kiosk_has_recent_motion()) {
                if let Ok(sp) = tokio::task::spawn_blocking(move || {
                    services::spotify::get_now_playing_for_state(dimmed)
                })
                .await
                {
                    if let Ok(json) = serde_json::to_string(&sp) {
                        if json != last_spotify {
                            last_spotify = json.clone();
                            let _ = st.events_tx.send(SseMessage {
                                event: "spotify",
                                data: json,
                            });
                        }
                    }
                }
            }

            // Pi-hole stats (every 16s)
            if tick % 8 == 0 {
                if let Ok(ph) = tokio::task::spawn_blocking(|| {
                    let url = std::env::var("MM_PIHOLE_URL").ok();
                    services::pihole::fetch_pihole_stats(url.as_deref())
                })
                .await
                {
                    if let Ok(json) = serde_json::to_string(&ph) {
                        if json != last_pihole {
                            last_pihole = json.clone();
                            let _ = st.events_tx.send(SseMessage {
                                event: "pihole",
                                data: json,
                            });
                        }
                    }
                }
            }

            // Polestar status (every 30s)
            if tick % 15 == 0 {
                if let Ok(mut ps) =
                    tokio::task::spawn_blocking(|| services::polestar::get_status(false)).await
                {
                    services::polestar::enrich_with_location(&mut ps).await;
                    if let Ok(json) = serde_json::to_string(&ps) {
                        if json != last_polestar {
                            last_polestar = json.clone();
                            let _ = st.events_tx.send(SseMessage {
                                event: "polestar",
                                data: json,
                            });
                        }
                    }
                }
            }

            tick = tick.wrapping_add(1);
        }
    });
}

fn kiosk_is_dimmed() -> bool {
    #[cfg(all(target_os = "linux", feature = "linux-kiosk"))]
    {
        services::kiosk_dimmer::is_dimmed()
    }
    #[cfg(not(all(target_os = "linux", feature = "linux-kiosk")))]
    {
        false
    }
}

fn kiosk_has_recent_motion() -> bool {
    #[cfg(all(target_os = "linux", feature = "linux-kiosk"))]
    {
        services::kiosk_dimmer::has_recent_motion()
    }
    #[cfg(not(all(target_os = "linux", feature = "linux-kiosk")))]
    {
        true
    }
}

async fn api_version() -> Json<serde_json::Value> {
    static BOOT_ID: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    let boot_id = BOOT_ID.get_or_init(|| {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        format!("{}-{nanos}", std::process::id())
    });
    let sha = option_env!("MM_BUILD_SHA").unwrap_or("dev");
    let version: String = sha.chars().take(7).collect();
    Json(serde_json::json!({
        "boot_id": boot_id,
        "dimmed": kiosk_is_dimmed(),
        "version": version,
    }))
}

#[derive(Deserialize)]
struct KioskMotionQuery {
    #[serde(default)]
    frame: Option<u8>,
}

#[derive(Deserialize)]
struct KioskMotionUpdate {
    threshold: Option<u8>,
    idle_secs: Option<u64>,
    dim_pct: Option<u8>,
    active_pct: Option<u8>,
    auto_ambient: Option<bool>,
    night_active_pct: Option<u8>,
    preview_pct: Option<u8>,
    activity: Option<bool>,
}

async fn api_kiosk_motion_get(Query(q): Query<KioskMotionQuery>) -> Json<serde_json::Value> {
    #[cfg(all(target_os = "linux", feature = "linux-kiosk"))]
    {
        let include_frame = q.frame.unwrap_or(0) == 1;
        let st = tokio::task::spawn_blocking(move || services::kiosk_dimmer::get_status(include_frame))
            .await
            .ok();
        if let Some(st) = st {
            return Json(serde_json::to_value(st).unwrap_or_else(|_| serde_json::json!({ "available": false })));
        }
    }
    #[cfg(not(all(target_os = "linux", feature = "linux-kiosk")))]
    {
        let _ = q.frame;
    }
    Json(serde_json::json!({
        "available": false,
        "dimmed": false,
        "delta": 0,
        "luma": 128,
        "threshold": 6,
        "idle_secs": 60,
        "dim_pct": 5,
        "active_pct": 80,
        "auto_ambient": true,
        "night_active_pct": 25,
        "frame_b64": null
    }))
}

async fn api_kiosk_motion_post(Json(body): Json<KioskMotionUpdate>) -> impl IntoResponse {
    if body.activity == Some(true) {
        #[cfg(all(target_os = "linux", feature = "linux-kiosk"))]
        services::kiosk_dimmer::record_activity();
        return (StatusCode::OK, Json(serde_json::json!({ "ok": true }))).into_response();
    }

    if let Some(pct) = body.preview_pct {
        #[cfg(all(target_os = "linux", feature = "linux-kiosk"))]
        {
            let _ = tokio::task::spawn_blocking(move || services::kiosk_dimmer::preview_brightness(pct)).await;
        }
        #[cfg(not(all(target_os = "linux", feature = "linux-kiosk")))]
        let _ = pct;
        return (StatusCode::OK, Json(serde_json::json!({ "ok": true }))).into_response();
    }

    let threshold = body.threshold.unwrap_or(6).clamp(1, 100);
    let idle_secs = body.idle_secs.unwrap_or(60).clamp(5, 3600);
    let dim_pct = body.dim_pct.unwrap_or(5).min(100);
    let active_pct = body.active_pct.unwrap_or(80).min(100);
    let auto_ambient = body.auto_ambient.unwrap_or(true);
    let night_active_pct = body.night_active_pct.unwrap_or(25).min(100);

    #[cfg(all(target_os = "linux", feature = "linux-kiosk"))]
    {
        let _ = tokio::task::spawn_blocking(move || {
            services::kiosk_dimmer::apply_settings(
                threshold,
                idle_secs,
                dim_pct,
                active_pct,
                auto_ambient,
                night_active_pct,
            );
        })
        .await;
    }

    let patch = serde_json::json!({
        "kioskMotion": {
            "threshold": threshold,
            "idle_secs": idle_secs,
            "dim_pct": dim_pct,
            "active_pct": active_pct,
            "auto_ambient": auto_ambient,
            "night_active_pct": night_active_pct,
        }
    });
    match tokio::task::spawn_blocking(move || merge_dashboard_config(patch)).await {
        Ok(Ok(_)) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "ok": true,
                "threshold": threshold,
                "idle_secs": idle_secs,
                "dim_pct": dim_pct,
                "active_pct": active_pct,
                "auto_ambient": auto_ambient,
                "night_active_pct": night_active_pct,
            })),
        )
            .into_response(),
        Ok(Err(e)) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_config_get() -> Json<serde_json::Value> {
    let val = tokio::task::spawn_blocking(read_dashboard_config)
        .await
        .unwrap_or_else(|_| serde_json::json!({}));
    Json(val)
}

async fn api_config_post(Json(patch): Json<serde_json::Value>) -> impl IntoResponse {
    match tokio::task::spawn_blocking(move || merge_dashboard_config(patch)).await {
        Ok(Ok(cfg)) => (StatusCode::OK, Json(cfg)).into_response(),
        Ok(Err(e)) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

fn dashboard_config_path() -> std::path::PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        let dir = std::path::PathBuf::from(home).join(".mm-dashboard");
        let _ = std::fs::create_dir_all(&dir);
        return dir.join("config.json");
    }
    std::path::PathBuf::from(".mm-dashboard-config.json")
}

fn read_dashboard_config() -> serde_json::Value {
    let path = dashboard_config_path();
    let Ok(raw) = std::fs::read_to_string(path) else {
        return serde_json::json!({});
    };
    match serde_json::from_str::<serde_json::Value>(&raw) {
        Ok(v) if v.is_object() => v,
        _ => serde_json::json!({}),
    }
}

fn merge_dashboard_config(patch: serde_json::Value) -> Result<serde_json::Value, String> {
    let Some(patch_obj) = patch.as_object() else {
        return Err("Config payload must be a JSON object".into());
    };
    let mut current = read_dashboard_config();
    let Some(obj) = current.as_object_mut() else {
        return Err("Stored config is not a JSON object".into());
    };
    for (k, v) in patch_obj {
        if v.is_null() {
            obj.remove(k);
        } else {
            obj.insert(k.clone(), v.clone());
        }
    }
    let path = dashboard_config_path();
    let json = serde_json::to_string_pretty(&current).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(current)
}

#[tokio::main]
async fn main() {
    let bambu_state = Arc::new(RwLock::new(services::bambu::BambuState::default()));
    let bambu_mqtt = Arc::new(RwLock::new(None));
    let mqtt_task = Arc::new(Mutex::new(None));

    // Auto-connect on startup from env vars or cached ~/.mm-dashboard/bambu_auth.json
    if let (Ok(ip), Ok(serial), Ok(code)) = (
        std::env::var("MM_BAMBU_IP"),
        std::env::var("MM_BAMBU_SERIAL"),
        std::env::var("MM_BAMBU_ACCESS_CODE"),
    ) {
        let handle = services::bambu::spawn_mqtt_listener(
            ip,
            serial,
            code,
            bambu_state.clone(),
            bambu_mqtt.clone(),
        );
        *mqtt_task.lock().await = Some(handle);
    } else if let Some(saved) = services::bambu::load_saved_auth() {
        let handle = services::bambu::spawn_mqtt_listener(
            saved.ip,
            saved.serial,
            saved.access_code,
            bambu_state.clone(),
            bambu_mqtt.clone(),
        );
        *mqtt_task.lock().await = Some(handle);
    }

    let network_state = Arc::new(RwLock::new(services::network::NetworkState::default()));
    let timer_state = Arc::new(RwLock::new(services::timer::TimerManager::default()));
    let wakeword_svc = services::wakeword::WakewordService::new();
    let (wakeword_cmd_tx, mut wakeword_cmd_rx) = tokio::sync::mpsc::channel::<String>(8);
    let (wakeword_state_tx, mut wakeword_state_rx) =
        tokio::sync::mpsc::channel::<services::wakeword::VoiceStateUpdate>(32);
    let wakeword_last_seen_ms = Arc::new(std::sync::atomic::AtomicI64::new(0));
    let (events_tx, _) = broadcast::channel(64);
    #[cfg(all(target_os = "linux", feature = "linux-kiosk"))]
    let events_tx_kiosk = events_tx.clone();
    let state = AppState {
        bambu: bambu_state,
        bambu_mqtt,
        mqtt_task,
        network: network_state,
        timers: timer_state,
        wakeword: wakeword_svc.clone(),
        wakeword_cmd_tx: wakeword_cmd_tx.clone(),
        wakeword_state_tx: wakeword_state_tx.clone(),
        wakeword_last_seen_ms,
        events_tx,
    };

    // Hydrate native wakeword service from saved config
    {
        let cfg = read_dashboard_config();
        let saved_phrase = cfg
            .get("mm_voice_wakeword_phrase")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let saved_lang = cfg
            .get("mm_voice_language")
            .and_then(|v| v.as_str())
            .unwrap_or("en")
            .trim()
            .to_string();
        let saved_enabled = cfg
            .get("mm_voice_wakeword_enabled")
            .and_then(|v| v.as_str())
            .map(|s| s == "on")
            .unwrap_or(false);
        let model_ready = services::wakeword::WakewordService::model_dir_for(&saved_lang)
            .join("conf")
            .exists();
        {
            let mut st = wakeword_svc.status.write().await;
            st.phrase = saved_phrase.clone();
            st.language = if saved_lang.eq_ignore_ascii_case("nl") { "nl".into() } else { "en".into() };
            st.model_ready = model_ready;
        }
        if !model_ready {
            let ww_svc = wakeword_svc.clone();
            let cmd_tx = wakeword_cmd_tx.clone();
            let state_tx = wakeword_state_tx.clone();
            let lang_c = if saved_lang.eq_ignore_ascii_case("nl") { "nl".to_string() } else { "en".to_string() };
            let phrase_c = saved_phrase.clone();
            tokio::spawn(async move {
                if ww_svc.ensure_model_downloaded(&lang_c).await.is_ok() && saved_enabled && !phrase_c.is_empty() {
                    ww_svc.start_listener(cmd_tx, state_tx).await;
                }
            });
        } else if saved_enabled && !saved_phrase.is_empty() {
            wakeword_svc
                .start_listener(wakeword_cmd_tx.clone(), wakeword_state_tx.clone())
                .await;
        }
    }

    // Forward native wakeword state ("listening", "thinking", live transcript) to SSE
    {
        let tx = state.events_tx.clone();
        tokio::spawn(async move {
            while let Some(upd) = wakeword_state_rx.recv().await {
                if let Ok(data) = serde_json::to_string(&upd) {
                    let _ = tx.send(SseMessage {
                        event: "voice_state",
                        data,
                    });
                }
            }
        });
    }

    // Background worker for native wakeword-triggered commands
    {
        let st_ww = state.clone();
        tokio::spawn(async move {
            while let Some(transcript) = wakeword_cmd_rx.recv().await {
                let body = VoiceAskBody {
                    audio_base64: None,
                    mime_type: None,
                    text: Some(transcript.clone()),
                    tts: None,
                    voice: None,
                    enabled_tools: None,
                    from_wakeword: Some(true),
                };
                let (code, Json(val)) = api_voice_ask(State(st_ww.clone()), Json(body)).await;
                st_ww.wakeword.busy.store(false, std::sync::atomic::Ordering::Relaxed);
                let err = if !code.is_success() {
                    val.get("error").and_then(|v| v.as_str()).map(|s| s.to_string())
                } else {
                    None
                };
                let _ = st_ww.events_tx.send(SseMessage {
                    event: "voice_state",
                    data: serde_json::json!({ "state": "idle", "text": transcript, "error": err }).to_string(),
                });
            }
        });
    }
    spawn_sse_broadcaster(state.clone());

    let app = Router::new()
        .route("/api/version", get(api_version))
        .route("/api/kiosk/motion", get(api_kiosk_motion_get).post(api_kiosk_motion_post))
        .route("/api/config", get(api_config_get).post(api_config_post))
        .route("/api/events", get(api_events))
        .route("/api/weather", get(api_weather))
        .route("/api/location/search", get(api_location_search))
        .route("/api/commute/search", get(api_commute_search))
        .route("/api/commute/route", get(api_commute_route))
        .route("/api/commute/probe", get(api_commute_probe))
        .route("/api/calendar", post(api_calendar_sync))
        .route("/api/flights/status", get(api_flight_status))
        .route("/api/network", get(api_network_status))
        .route("/api/network/test", post(api_network_test))
        .route("/api/timers", get(api_timers_get).post(api_timers_create))
        .route("/api/timers/action", post(api_timers_action))
        .route("/api/voice/ask", post(api_voice_ask))
        .route("/api/voice/stream", get(api_voice_stream))
        .route("/api/voice/test", post(api_voice_test))
        .route("/api/voice/tts_test", post(api_voice_tts_test))
        .route("/api/voice/status", get(api_voice_status))
        .route("/api/voice/busy", post(api_voice_busy))
        .route("/api/voice/wakeword", post(api_voice_wakeword))
        .route("/api/voice/heartbeat", post(api_voice_heartbeat))
        .route("/api/pihole", get(api_pihole))
        .route("/api/wifi-qr", get(api_wifi_qr))
        .route("/api/polestar/image", get(api_polestar_image))
        .route("/api/polestar/status", get(api_polestar_status))
        .route("/api/polestar/refresh", post(api_polestar_refresh))
        .route("/api/polestar/connect", post(api_polestar_connect))
        .route("/api/polestar/disconnect", post(api_polestar_disconnect))
        .route("/api/polestar/climate", post(api_polestar_climate))
        .route("/api/polestar/battery-preconditioning", post(api_polestar_battery_preconditioning))
        .route("/api/polestar/departure", post(api_polestar_departure))
        .route("/api/polestar/timers", get(api_polestar_timers))
        .route("/api/polestar/timers/delete", post(api_polestar_timer_delete))
        .route("/api/polestar/timers/delete-all", post(api_polestar_timers_delete_all))
        .route("/api/polestar/chargers", get(api_polestar_chargers))
        .route("/api/printables/search", get(api_printables_search))
        .route("/api/printables/detail", get(api_printables_detail))
        .route("/api/printables/stl", get(api_printables_stl))
        .route("/api/makerworld/categories", get(api_makerworld_categories))
        .route("/api/makerworld/search", get(api_makerworld_search))
        .route("/api/makerworld/detail", get(api_makerworld_detail))
        .route("/api/makerworld/auth/status", get(api_makerworld_auth_status))
        .route("/api/makerworld/auth/login", post(api_makerworld_auth_login))
        .route("/api/makerworld/auth/verify", post(api_makerworld_auth_verify))
        .route("/api/makerworld/auth/token", post(api_makerworld_auth_token))
        .route("/api/makerworld/auth/logout", post(api_makerworld_auth_logout))
        .route("/api/makerworld/print", post(api_makerworld_print))
        .route("/api/bambu/status", get(api_bambu_status))
        .route("/api/bambu/discover", post(api_bambu_discover))
        .route("/api/bambu/connect", post(api_bambu_connect))
        .route("/api/bambu/control", post(api_bambu_control))
        .route("/api/bambu/print", post(api_bambu_print))
        .route("/api/spotify/status", get(api_spotify_status))
        .route("/api/spotify/login", get(api_spotify_login))
        .route("/api/spotify/callback", get(api_spotify_callback))
        .route("/api/spotify/control", post(api_spotify_control))
        .route("/api/spotify/seek", post(api_spotify_seek))
        .route("/api/spotify/queue", get(api_spotify_queue))
        .route("/api/spotify/queue/add", post(api_spotify_queue_add))
        .route("/api/spotify/lyrics", get(api_spotify_lyrics))
        .route("/api/spotify/devices", get(api_spotify_devices))
        .route("/api/spotify/transfer", post(api_spotify_transfer))
        .route("/api/spotify/volume", post(api_spotify_volume))
        .route("/api/spotify/shuffle", post(api_spotify_shuffle))
        .route("/api/spotify/repeat", post(api_spotify_repeat))
        .route("/api/spotify/liked", get(api_spotify_liked))
        .route("/api/spotify/like", post(api_spotify_like))
        .route("/api/spotify/playlists", get(api_spotify_playlists))
        .route("/api/spotify/playlist", get(api_spotify_playlist_tracks))
        .route("/api/spotify/search", get(api_spotify_search))
        .route("/api/spotify/play", post(api_spotify_play))
        .nest_service("/assets", ServeDir::new("assets"))
        .with_state(state)
        .fallback_service(ServeDir::new("frontend"));

    tokio::spawn(async {
        loop {
            let _ = tokio::task::spawn_blocking(services::polestar::warm_ndw_cache).await;
            tokio::time::sleep(std::time::Duration::from_secs(1200)).await;
        }
    });

    tokio::spawn(async {
        loop {
            let _ = tokio::task::spawn_blocking(services::polestar::keep_token_fresh).await;
            services::polestar::sweep_expired_departure().await;
            tokio::time::sleep(std::time::Duration::from_secs(120)).await;
        }
    });

    #[cfg(all(target_os = "linux", feature = "linux-kiosk"))]
    {
        if let Some(km) = read_dashboard_config().get("kioskMotion") {
            let threshold = km.get("threshold").and_then(|v| v.as_u64()).unwrap_or(6) as u8;
            let idle_secs = km.get("idle_secs").and_then(|v| v.as_u64()).unwrap_or(60);
            let dim_pct = km.get("dim_pct").and_then(|v| v.as_u64()).unwrap_or(5) as u8;
            let active_pct = km.get("active_pct").and_then(|v| v.as_u64()).unwrap_or(80) as u8;
            let auto_ambient = km.get("auto_ambient").and_then(|v| v.as_bool()).unwrap_or(true);
            let night_active_pct = km.get("night_active_pct").and_then(|v| v.as_u64()).unwrap_or(25) as u8;
            services::kiosk_dimmer::apply_settings(
                threshold,
                idle_secs,
                dim_pct,
                active_pct,
                auto_ambient,
                night_active_pct,
            );
        }
        services::kiosk_dimmer::start(move |dimmed| {
            let _ = events_tx_kiosk.send(SseMessage {
                event: "kiosk",
                data: serde_json::json!({ "dimmed": dimmed }).to_string(),
            });
        });
        services::self_update::start();
    }

    let addr = std::env::var("MM_BIND").unwrap_or_else(|_| "127.0.0.1:3000".into());
    println!("MM Home running at http://{addr}");
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("Failed to bind address");
    axum::serve(listener, app).await.expect("Server error");
}
