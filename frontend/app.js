import { escapeHtml, formatEtaTime, formatRelativeUnix, fmtMs, getIsoWeek, openModal, closeModal, getInput, setInput, getBtn, getImg, qs, qsa } from "./js/utils.js";
import { liveData, registerWidgetRefresher, getSavedLocation, currentCityName, syncLocationLabels } from "./js/state.js";
import { THEMES, THEME_NAMES, NIGHTSTAND_STYLES, NIGHTSTAND_STYLE_NAMES, initLocalStorageSyncHook, setSuppressConfigSync } from "./js/config.js";
import { applyNetworkStatus, loadNetworkStatus, runNetworkTest, openNetworkModal, renderNetworkModal } from "./js/features/network.js";

initLocalStorageSyncHook();

// --- Theme & Orientation ---

let themeIdx = Math.max(0, THEMES.indexOf(localStorage.getItem("mm_theme") || "midnight"));
function applyTheme() {
  const t = THEMES[themeIdx];
  document.documentElement.setAttribute("data-theme", t);
  const el = document.getElementById("theme-label");
  if (el) el.textContent = "Theme: " + THEME_NAMES[t];
  localStorage.setItem("mm_theme", t);
  if (t !== "daylight" && t !== "paper") {
    localStorage.setItem("mm_night_theme", t);
  }
}
function cycleTheme() {
  themeIdx = (themeIdx + 1) % THEMES.length;
  applyTheme();
}
function isAutoDayNightThemeEnabled() {
  return localStorage.getItem("mm_auto_theme") === "on";
}
function applyAutoDayNightTheme() {
  if (!isAutoDayNightThemeEnabled()) return;
  const w = liveData.weather;
  if (!w || typeof w.is_day !== "boolean") return;
  const target = w.is_day ? "daylight" : (localStorage.getItem("mm_night_theme") || "midnight");
  const idx = THEMES.indexOf(target);
  if (idx >= 0 && idx !== themeIdx) {
    themeIdx = idx;
    applyTheme();
  }
}
function toggleAutoDayNightTheme() {
  const next = !isAutoDayNightThemeEnabled();
  localStorage.setItem("mm_auto_theme", next ? "on" : "off");
  if (next) applyAutoDayNightTheme();
}
applyTheme();

let nightstandStyleIdx = Math.max(0, NIGHTSTAND_STYLES.indexOf(localStorage.getItem("mm_nightstand_style") || "digital"));
function applyNightstandStyle() {
  const s = NIGHTSTAND_STYLES[nightstandStyleIdx];
  document.documentElement.setAttribute("data-nightstand-style", s);
  const el = document.getElementById("nightstand-style-label");
  if (el) el.textContent = "Sleep: " + NIGHTSTAND_STYLE_NAMES[s];
  localStorage.setItem("mm_nightstand_style", s);
}
function cycleNightstandStyle() {
  nightstandStyleIdx = (nightstandStyleIdx + 1) % NIGHTSTAND_STYLES.length;
  applyNightstandStyle();
  document.documentElement.classList.add("is-nightstand-preview");
  setScreenDimmed(true);
}
applyNightstandStyle();

let orientationMode = localStorage.getItem("mm_orientation") || "landscape";
function gridDims(mode = orientationMode) {
  return mode === "portrait" ? { cols: 4, rows: 6 } : { cols: 6, rows: 4 };
}
function applyOrientation() {
  document.documentElement.setAttribute("data-orientation", orientationMode);
  const btn = document.getElementById("btn-rotate");
  if (btn) btn.textContent = orientationMode === "portrait" ? "⟳ Vertical (9:16)" : "⟳ Landscape (16:9)";
  const cornerBtn = document.getElementById("corner-rotate-btn");
  if (cornerBtn) {
    cornerBtn.title = orientationMode === "portrait" ? "Switch to 16:9 Horizontal" : "Switch to 9:16 Vertical";
    cornerBtn.textContent = orientationMode === "portrait" ? "▭" : "▯";
  }
  localStorage.setItem("mm_orientation", orientationMode);
}
function toggleOrientation() {
  const sourceWidgets = currentWidgets();
  orientationMode = orientationMode === "portrait" ? "landscape" : "portrait";
  const savedRaw = localStorage.getItem(layoutStorageKey());
  if (savedRaw) {
    try {
      widgetsByMode[orientationMode] = JSON.parse(savedRaw);
    } catch (e) {
      widgetsByMode[orientationMode] = transferWidgets(sourceWidgets, orientationMode);
      saveWidgets(widgetsByMode[orientationMode]);
    }
  } else {
    widgetsByMode[orientationMode] = transferWidgets(sourceWidgets, orientationMode);
    saveWidgets(widgetsByMode[orientationMode]);
  }
  applyOrientation();
  selection = null;
  renderGrid();
  relayoutMasonry(true);
}
applyOrientation();

// --- Live Data State (imported from ./js/state.js) ---

function updateClockData() {
  const now = new Date();
  const h = now.getHours();
  const hh = String(h).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  liveData.hm = `${hh}:${mm}`;
  liveData.sec = String(now.getSeconds()).padStart(2, "0");
  liveData.date = now.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  qsa("[data-bind='hm']").forEach((el) => (el.textContent = liveData.hm));
  qsa("[data-bind='hh']").forEach((el) => (el.textContent = hh));
  qsa("[data-bind='mm']").forEach((el) => (el.textContent = mm));
  qsa("[data-bind='sec']").forEach((el) => (el.textContent = liveData.sec));
  qsa("[data-bind='date']").forEach((el) => (el.textContent = liveData.date));

  if (window.__mmScreenDimmed) {
    updateNightstandClockHands(now);
  }

  const greetEl = document.getElementById("hero-greeting");
  if (greetEl) {
    const part = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
    greetEl.textContent = part;
  }
  const weekEl = document.getElementById("hero-week");
  if (weekEl) weekEl.textContent = `${now.getFullYear()} · Week ${getIsoWeek(now)}`;
}
updateClockData();
setInterval(updateClockData, 1000);

function weatherIconSvg(kind, isDay = true) {
  if (kind === "clear") {
    if (!isDay) {
      return `<svg viewBox="0 0 24 24" fill="none" stroke="#93c5fd" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z"/></svg>`;
    }
    return `<svg viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z"/></svg>`;
  }
  if (kind === "rain" || kind === "storm") {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="M2.25 15a4.5 4.5 0 004.5 4.5H18a3.75 3.75 0 001.332-7.257 3 3 0 00-3.758-3.848 5.25 5.25 0 00-10.233 2.33A4.502 4.502 0 002.25 15zm5.25 3.75l-1 2.25m4.5-2.25l-1 2.25m4.5-2.25l-1 2.25"/></svg>`;
  }
  if (kind === "snow") {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="#e2e8f0" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="M12 3v18m-6-4l12-10M6 7l12 10"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" fill="none" stroke="#7dd3fc" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="M2.25 15a4.5 4.5 0 004.5 4.5H18a3.75 3.75 0 001.332-7.257 3 3 0 00-3.758-3.848 5.25 5.25 0 00-10.233 2.33A4.502 4.502 0 002.25 15z"/></svg>`;
}

/** @type {any} */
const polestarSceneOverride = {
  minutes: null,
  kind: null,
  lights: "auto",
};
let polestarSceneOpen = false;
/** @type {any} */
let modalPolestar3dViewer = null;

/** @type {{ odo: number | null, lat: number | null, lon: number | null, lastMovedAt: number }} */
const polestarMotionState = {
  odo: null,
  lat: null,
  lon: null,
  lastMovedAt: 0,
};

function isPolestarDriving() {
  const ps = liveData.polestar || {};
  if (!ps.connected || ps.charging_status === "Charging") return false;
  return polestarMotionState.lastMovedAt > 0 && (Date.now() - polestarMotionState.lastMovedAt) < 5 * 60 * 1000;
}

function currentPolestarEnv() {
  const w = liveData.weather || {};
  const ps = liveData.polestar || {};
  const ext = ps.exterior || {};
  const cli = ps.climate || {};
  const isOpen = (v) => v === "open" || v === "ajar";
  return {
    kind: polestarSceneOverride.kind || w.kind || "cloudy",
    isDay: w.is_day !== false,
    charging: Boolean(ps.connected && ps.charging_status === "Charging"),
    preheating: polestarSceneOverride.preheating != null
      ? polestarSceneOverride.preheating
      : Boolean(ps.connected && (cli.running_status === "on" || cli.running_status === "pending")),
    batteryPrecond: polestarSceneOverride.batteryPrecond != null
      ? polestarSceneOverride.batteryPrecond
      : Boolean(ps.connected && ps.battery_preconditioning),
    doorFL: polestarSceneOverride.doorFL != null
      ? polestarSceneOverride.doorFL
      : Boolean(ps.connected && isOpen(ext.front_left_door)),
    doorFR: polestarSceneOverride.doorFR != null
      ? polestarSceneOverride.doorFR
      : Boolean(ps.connected && isOpen(ext.front_right_door)),
    hoodOpen: polestarSceneOverride.hoodOpen != null
      ? polestarSceneOverride.hoodOpen
      : Boolean(ps.connected && isOpen(ext.hood)),
    driving: isPolestarDriving(),
    minutes: polestarSceneOverride.minutes,
    lights: polestarSceneOverride.lights,
  };
}

function syncPolestar3DEnvironment() {
  const env = currentPolestarEnv();
  qsa(".widget-tile").forEach((tile) => {
    if (tile._polestar3d && typeof tile._polestar3d.setEnvironment === "function") {
      tile._polestar3d.setEnvironment(env);
    }
  });
  if (modalPolestar3dViewer && typeof modalPolestar3dViewer.setEnvironment === "function") {
    modalPolestar3dViewer.setEnvironment(env);
  }
}

async function loadWeather() {
  try {
    const saved = getSavedLocation();
    const qs = saved
      ? `?lat=${encodeURIComponent(saved.lat)}&lon=${encodeURIComponent(saved.lon)}&city=${encodeURIComponent(saved.name || "")}`
      : "";
    const res = await fetch(`/api/weather${qs}`);
    const w = await res.json();
    liveData.weather = w;
    if (!w) return;
    applyAutoDayNightTheme();
    const city = currentCityName();
    document.getElementById("weather-backdrop")?.setAttribute("data-kind", w.kind || "cloudy");
    const ht = document.getElementById("hero-weather-temp");
    const hd = document.getElementById("hero-weather-desc");
    const hw = document.getElementById("hero-weather-wind");
    const hi = document.getElementById("hero-weather-icon");
    if (ht) ht.textContent = w.temp_c || "--°C";
    if (hd) hd.textContent = w.description || "";
    if (hw) hw.textContent = `Wind ${w.wind_kmh || "-- km/h"} · ${city}`;
    if (hi) hi.innerHTML = weatherIconSvg(w.kind || "cloudy", w.is_day !== false);
    syncLocationLabels();
    refreshWidgetsOfType("weather");
    syncPolestar3DEnvironment();
    if (window.__mmScreenDimmed) updateNightstandDisplay();
    const weatherModal = document.getElementById("modal-weather");
    if (weatherModal && weatherModal.classList.contains("open")) {
      renderWeatherModal();
    }
  } catch (e) {}
}

function weatherEmoji(kind, isDay = true) {
  switch (kind) {
    case "clear": return isDay ? "☀" : "🌙";
    case "rain": return "🌧";
    case "snow": return "❄";
    case "storm": return "⛈";
    case "fog": return "🌫";
    default: return "⛅";
  }
}

function openWeatherModal() {
  renderWeatherModal();
  openModal("modal-weather");
}

function openLocationPicker() {
  renderWeatherModal();
  openModal("modal-weather");
  toggleLocationDrawer(true);
}

function toggleLocationDrawer(forceOpen) {
  const drawer = document.getElementById("weather-location-drawer");
  if (!drawer) return;
  const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : drawer.style.display === "none";
  drawer.style.display = shouldOpen ? "flex" : "none";
  if (shouldOpen) {
    const input = getInput("location-search-input");
    if (input) {
      input.focus();
      if (!input.value.trim()) {
        const resEl = document.getElementById("weather-location-results");
        if (resEl) {
          resEl.innerHTML = `<div class="muted" style="font-size:12px">Type a city name to search, or use browser location.</div>`;
        }
      }
    }
  }
}

/** @type {any} */
let locationSearchTimer = null;
function onLocationSearchInput(val) {
  clearTimeout(locationSearchTimer);
  const q = (val || "").trim();
  const resEl = document.getElementById("weather-location-results");
  if (!q) {
    if (resEl) resEl.innerHTML = `<div class="muted" style="font-size:12px">Type a city name to search, or use browser location.</div>`;
    return;
  }
  if (resEl) resEl.innerHTML = `<div class="muted" style="font-size:12px">Searching...</div>`;
  locationSearchTimer = setTimeout(() => searchLocationCities(q), 250);
}

async function searchLocationCities(q) {
  const resEl = document.getElementById("weather-location-results");
  if (!resEl) return;
  try {
    const res = await fetch(`/api/location/search?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    const results = Array.isArray(data.results) ? data.results : [];
    if (!results.length) {
      resEl.innerHTML = `<div class="muted" style="font-size:12px">No matching cities found.</div>`;
      return;
    }
    resEl.innerHTML = results
      .map((c) => {
        const meta = [c.admin1, c.country].filter(Boolean).join(", ");
        return `
          <button class="location-city-btn" data-name="${escapeHtml(c.name)}" data-lat="${c.latitude}" data-lon="${c.longitude}" onclick="selectLocationFromEl(this)">
            <span class="location-city-name">${escapeHtml(c.name)}</span>
            <span class="location-city-meta">${escapeHtml(meta || `${c.latitude.toFixed(2)}, ${c.longitude.toFixed(2)}`)}</span>
          </button>
        `;
      })
      .join("");
  } catch (e) {
    resEl.innerHTML = `<div class="muted" style="font-size:12px">Failed to search cities.</div>`;
  }
}

function selectLocationFromEl(btn) {
  const name = btn.dataset.name || "Local";
  const lat = Number(btn.dataset.lat);
  const lon = Number(btn.dataset.lon);
  selectLocation(name, lat, lon);
}

function selectLocation(name, lat, lon) {
  localStorage.setItem("mm_location", JSON.stringify({ name, lat, lon }));
  syncLocationLabels();
  toggleLocationDrawer(false);
  loadWeather();
  loadCommute();
  window.showToast?.(`Location set to ${name}`, "success");
}

function useBrowserLocation() {
  if (!navigator.geolocation) {
    window.showToast?.("Browser geolocation unavailable", "error");
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lat = Number(pos.coords.latitude.toFixed(4));
      const lon = Number(pos.coords.longitude.toFixed(4));
      selectLocation("Current Location", lat, lon);
    },
    () => {
      window.showToast?.("Location permission denied", "error");
    },
    { timeout: 8000 }
  );
}

function formatForecastDay(dateStr, index) {
  if (index === 0) return "Today";
  const parts = String(dateStr || "").split("-");
  if (parts.length !== 3) return dateStr || "";
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return dateStr || "";
  return d.toLocaleDateString("en-US", { weekday: "short" });
}

function renderWeatherModal() {
  const w = liveData.weather || {};
  const eyebrow = document.getElementById("weather-modal-eyebrow");
  const title = document.getElementById("weather-modal-title");
  const sub = document.getElementById("weather-modal-sub");
  const banner = document.getElementById("weather-modal-banner");
  const strip = document.getElementById("weather-hourly-strip");
  const dailyList = document.getElementById("weather-daily-list");
  if (!title || !sub || !banner || !strip) return;

  if (eyebrow) eyebrow.textContent = `${currentCityName().toUpperCase()} · WEATHER OUTLOOK`;
  title.textContent = `${w.temp_c || "--°C"} · ${w.description || "Weather"}`;
  sub.textContent = `Wind ${w.wind_kmh || "-- km/h"} · Next ${(w.hourly || []).length || 0} hours`;

  const hourly = Array.isArray(w.hourly) ? w.hourly : [];
  const pills = [];
  if (w.rain_soon) {
    pills.push(`<span class="weather-pill rain">☔ Rain at ${escapeHtml(w.rain_soon_time || "soon")}</span>`);
  }
  if (w.frost_risk) {
    pills.push(`<span class="weather-pill frost">❄ Frost risk</span>`);
  }

  if (hourly.length > 0) {
    const temps = hourly.map((h) => Number(h.temp_c));
    const minT = Math.min(...temps);
    const maxT = Math.max(...temps);
    banner.style.display = "flex";
    banner.innerHTML = `${pills.join("")}<span class="muted">Min ${minT}°C · Max ${maxT}°C over next ${hourly.length}h</span>`;

    strip.innerHTML = hourly
      .slice(0, 12)
      .map((h) => {
        const isRain = (h.precip_prob ?? 0) >= 50 || h.kind === "rain" || h.kind === "storm";
        const isFrost = Number(h.temp_c) <= 2;
        const cls = isRain ? "rain-risk" : isFrost ? "frost-risk" : "";
        return `
          <div class="weather-hour-cell ${cls}" title="${escapeHtml(h.description || "")}">
            <span class="weather-hour-time">${escapeHtml(h.time)}</span>
            <span class="weather-hour-icon">${weatherEmoji(h.kind, h.is_day !== false)}</span>
            <span class="weather-hour-temp">${escapeHtml(String(h.temp_c))}°</span>
            <span class="weather-hour-pop">${escapeHtml(String(h.precip_prob))}%</span>
          </div>
        `;
      })
      .join("");
  } else {
    banner.style.display = pills.length ? "flex" : "none";
    banner.innerHTML = pills.join("");
    strip.innerHTML = `<div class="muted" style="font-size:12px">Hourly forecast unavailable right now.</div>`;
  }

  if (dailyList) {
    const daily = Array.isArray(w.daily) ? w.daily : [];
    if (daily.length > 0) {
      dailyList.innerHTML = daily
        .map((d, idx) => `
          <div class="weather-daily-row">
            <span class="weather-daily-day">${escapeHtml(formatForecastDay(d.date, idx))}</span>
            <span class="weather-daily-icon">${weatherEmoji(d.kind, true)}</span>
            <span class="weather-daily-desc">${escapeHtml(d.description || "")}</span>
            <span class="weather-daily-pop">${escapeHtml(String(d.precip_prob))}%</span>
            <span class="weather-daily-temps">
              <span class="weather-daily-low">${escapeHtml(String(d.temp_min_c))}°</span>
              <span class="weather-daily-high">${escapeHtml(String(d.temp_max_c))}°</span>
            </span>
          </div>
        `)
        .join("");
    } else {
      dailyList.innerHTML = `<div class="muted" style="font-size:12px">Multi-day forecast unavailable right now.</div>`;
    }
  }
}

function applyPiholeStatus(next) {
  liveData.pihole = next;
  refreshWidgetsOfType("pihole");
}

async function loadPihole() {
  try {
    const res = await fetch("/api/pihole");
    applyPiholeStatus(await res.json());
  } catch (e) {}
}

async function loadWifiQr() {
  try {
    const res = await fetch("/api/wifi-qr");
    liveData.wifi = await res.json();
    const ssidEl = document.getElementById("wifi-ssid");
    const qrBox = document.getElementById("wifi-qr-box");
    if (ssidEl) ssidEl.textContent = liveData.wifi.ssid;
    if (qrBox) qrBox.innerHTML = liveData.wifi.svg;
    refreshWidgetsOfType("wifi");
  } catch (e) {}
}

/** @type {string | null} */
let lastBambuOnlineState = null;

function showDashboardToast({ kind, title, message, autoDismissMs = 0 }) {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const cls = kind === "err" ? "err" : kind === "warn" ? "warn" : "ok";
  const icon = kind === "err" ? "!" : kind === "warn" ? "⏱" : "✓";
  const el = document.createElement("div");
  el.className = `dashboard-toast ${cls}`;
  el.innerHTML = `
    <div class="dashboard-toast-icon">${icon}</div>
    <div class="dashboard-toast-body">
      <div class="dashboard-toast-title">${escapeHtml(title)}</div>
      <div class="dashboard-toast-desc">${escapeHtml(message)}</div>
    </div>
    <button class="dashboard-toast-close" aria-label="Dismiss" onclick="this.parentElement.remove()">✕</button>
  `;
  container.appendChild(el);
  if (autoDismissMs > 0) {
    setTimeout(() => { if (el.parentElement) el.remove(); }, autoDismissMs);
  }
}

const apiCallLog = [];
let polestarClimateRetryLabel = "";
let commuteDepartRetryLabel = "";

function renderSettingsApiLog() {
  const el = document.getElementById("settings-api-log");
  if (!el) return;
  if (!apiCallLog.length) {
    el.innerHTML = `<div class="muted" style="font-size:12px">No API calls recorded yet.</div>`;
    return;
  }
  el.innerHTML = apiCallLog.map((r) => `
    <div class="settings-api-row">
      <div style="min-width:0">
        <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(r.label)}</div>
        <div class="settings-api-detail ${r.state}">${escapeHtml(r.detail)}</div>
      </div>
      <span class="muted" style="font-size:11px;flex-shrink:0">${escapeHtml(r.time)}</span>
    </div>
  `).join("");
}

function clearApiCallLog() {
  apiCallLog.length = 0;
  renderSettingsApiLog();
}

function recordApiCall(state, label, detail) {
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
  apiCallLog.unshift({ state, label, detail, time });
  if (apiCallLog.length > 25) apiCallLog.length = 25;
  if (state === "ok") console.info(`[API OK] ${label} — ${detail}`);
  else if (state === "warn") console.warn(`[API TIMEOUT] ${label} — ${detail}`);
  else console.error(`[API ERR] ${label} — ${detail}`);
  renderSettingsApiLog();
}

async function apiFetchJson(url, options = {}, { label = "", timeoutMs = 20000 } = {}) {
  const method = (options.method || "GET").toUpperCase();
  const tag = label || `${method} ${url}`;
  const t0 = performance.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const ms = Math.round(performance.now() - t0);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data?.error || `HTTP ${res.status}`;
      const timedOut = /timed?\s*out/i.test(msg);
      recordApiCall(timedOut ? "warn" : "err", tag, `${msg} · ${ms}ms`);
      return { ok: false, timedOut, status: res.status, data, error: msg, ms };
    }
    if (data && data.ok === false) {
      const msg = data.error || data.result?.message || data.result?.status || data.climate?.message || data.climate?.status || "Request failed";
      const timedOut = /timed?\s*out/i.test(msg);
      recordApiCall(timedOut ? "warn" : "err", tag, `${msg} · ${ms}ms`);
      return { ok: false, timedOut, status: res.status, data, error: msg, ms };
    }
    const grpcSt = data?.result?.status || data?.climate?.status || "OK";
    recordApiCall("ok", tag, `${grpcSt} · ${ms}ms`);
    return { ok: true, timedOut: false, status: res.status, data, error: null, ms };
  } catch (err) {
    const ms = Math.round(performance.now() - t0);
    const timedOut = err && err.name === "AbortError";
    const msg = timedOut ? `Timed out (${Math.round(timeoutMs / 1000)}s)` : (err?.message || "Network error");
    recordApiCall(timedOut ? "warn" : "err", tag, `${msg} · ${ms}ms`);
    return { ok: false, timedOut, status: 0, data: null, error: msg, ms };
  } finally {
    clearTimeout(timer);
  }
}

function applyBambuStatus(next) {
  if (next && next.online) {
    const prev = lastBambuOnlineState;
    const activePrev = prev === "RUNNING" || prev === "PAUSE" || prev === "PREPARE";
    if (activePrev && next.gcode_state === "FINISH") {
      showDashboardToast({
        kind: "ok",
        title: "Bambu A1 Print Finished",
        message: "Your print reached 100% and is ready to remove from the build plate.",
        autoDismissMs: 30000,
      });
    } else if (prev !== null && prev !== "FAILED" && next.gcode_state === "FAILED") {
      const codeText = next.print_error ? ` (error code ${next.print_error})` : "";
      showDashboardToast({
        kind: "err",
        title: "Bambu A1 Print Error",
        message: `Print stopped with state FAILED${codeText}. Check the printer before restarting.`,
      });
    }
    lastBambuOnlineState = next.gcode_state;
  }
  liveData.bambu = next;
  const bBadge = document.getElementById("bambu-status-badge");
  if (bBadge && next) {
    const shortModel = (next.model || "Printer").replace(/^Bambu Lab\s+/i, "");
    if (!next.online) {
      bBadge.className = "fit-badge warn";
      bBadge.textContent = "● Offline";
    } else if (next.gcode_state === "RUNNING") {
      bBadge.className = "fit-badge ok";
      bBadge.textContent = `● ${shortModel} · ${next.progress_pct}%`;
    } else {
      bBadge.className = "fit-badge ok";
      bBadge.textContent = `● ${shortModel}`;
    }
  }
  renderBambuModal();
  refreshWidgetsOfType("bambu");
  if (window.__mmScreenDimmed) updateNightstandDisplay();
}

async function loadBambuStatus() {
  try {
    const res = await fetch("/api/bambu/status");
    applyBambuStatus(await res.json());
  } catch (e) {}
}

let spotifyAnchorMs = 0;
let spotifyAnchorAt = 0;

function getSpotifyProgressMs() {
  const sp = liveData.spotify;
  if (!sp || !sp.connected) return 0;
  const dur = sp.duration_ms || 0;
  if (!sp.playing) return Math.min(dur || Infinity, spotifyAnchorMs);
  const elapsed = Math.max(0, performance.now() - spotifyAnchorAt);
  return dur > 0 ? Math.min(dur, spotifyAnchorMs + elapsed) : spotifyAnchorMs + elapsed;
}

function applySpotifyStatus(next, rtt = 0) {
  if (next && next.retry_after_secs > 0 && next.track === "Rate limited") {
    const unlockAt = new Date(Date.now() + next.retry_after_secs * 1000);
    const hhmm = unlockAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
    next.artist = `Unlocks at ${hhmm}`;
  }
  liveData.spotify = next;
  if (!spotifyScrubbing) {
    spotifyAnchorMs = (next.progress_ms || 0) + (next.playing ? Math.min(600, rtt * 0.5) : 0);
    spotifyAnchorAt = performance.now();
  }
  syncSpotifyLikedState(next);
  refreshWidgetsOfType("spotify");
  evaluateSpotifyMorph(next);
  syncDiscoScreen();
  if (window.__mmScreenDimmed) updateNightstandDisplay();
}

async function loadSpotifyStatus() {
  try {
    const t0 = performance.now();
    const res = await fetch("/api/spotify/status");
    const next = await res.json();
    applySpotifyStatus(next, performance.now() - t0);
  } catch (e) {}
}

setInterval(() => {
  const sp = liveData.spotify;
  if (!sp || !sp.connected || !sp.playing || spotifyScrubbing) return;
  const pos = getSpotifyProgressMs();
  sp.progress_ms = pos;
  syncSpotifyScrubberUi(pos, sp.duration_ms || 0);
}, 200);

let lastPolestarSig = "";
function applyPolestarStatus(next) {
  if (next && next.connected) {
    if (next.charging_status === "Charging") {
      polestarMotionState.lastMovedAt = 0;
    } else {
      const odoMoved = polestarMotionState.odo != null && next.odometer_km != null && next.odometer_km > polestarMotionState.odo;
      const gpsMoved = polestarMotionState.lat != null && polestarMotionState.lon != null && next.latitude != null && next.longitude != null &&
        (Math.abs(next.latitude - polestarMotionState.lat) > 0.00025 || Math.abs(next.longitude - polestarMotionState.lon) > 0.00025);
      if (odoMoved || gpsMoved) {
        polestarMotionState.lastMovedAt = Date.now();
      }
    }
    if (next.odometer_km != null) polestarMotionState.odo = next.odometer_km;
    if (next.latitude != null && next.longitude != null) {
      polestarMotionState.lat = next.latitude;
      polestarMotionState.lon = next.longitude;
    }
  } else {
    polestarMotionState.lastMovedAt = 0;
  }
  liveData.polestar = next;
  renderPolestarModal();
  syncPolestar3DEnvironment();
  const sig = JSON.stringify([
    next.connected,
    next.model,
    next.battery_pct,
    next.range_km,
    next.charging_status,
    next.charger_connected,
    next.charging_power_kw,
    next.time_to_full_min,
    next.odometer_km,
    next.latitude,
    next.longitude,
    next.location_address,
    next.battery_preconditioning,
    next.climate?.running_status,
    next.departure?.target_unix,
    next.departure?.mode,
  ]);
  if (sig !== lastPolestarSig) {
    const prevCoords = lastPolestarCoords;
    lastPolestarSig = sig;
    lastPolestarCoords = next.latitude != null && next.longitude != null ? `${next.latitude},${next.longitude}` : "";
    refreshWidgetsOfType("polestar");
    refreshWidgetsOfType("commute");
    evaluatePolestarMorph(next);
    if (lastPolestarCoords !== prevCoords && !getCustomCommuteOrigin()) {
      loadCommute();
    }
  }
  if (window.__mmScreenDimmed) updateNightstandDisplay();
}

let lastPolestarCoords = "";

async function loadPolestarStatus() {
  try {
    const res = await fetch("/api/polestar/status");
    applyPolestarStatus(await res.json());
  } catch (e) {}
}

// --- Commute / Drive Time ---
function getCommuteWidgetTitle() {
  const saved = (localStorage.getItem("mm_commute_title") || "").trim();
  return saved || "COMMUTE";
}

function setCommuteWidgetTitle(val) {
  localStorage.setItem("mm_commute_title", (val || "").trim());
  refreshWidgetsOfType("commute");
}

function getCommuteDestinations() {
  try {
    const raw = localStorage.getItem("mm_commute_destinations");
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function saveCommuteDestinations(list) {
  localStorage.setItem("mm_commute_destinations", JSON.stringify(list));
}

function getCustomCommuteOrigin() {
  try {
    const raw = localStorage.getItem("mm_commute_origin");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.lat === "number" && typeof parsed.lon === "number") {
      return parsed;
    }
  } catch (e) {}
  return null;
}

function getCommuteOrigin() {
  const custom = getCustomCommuteOrigin();
  if (custom) {
    return { name: custom.name || "Custom Origin", lat: custom.lat, lon: custom.lon, source: "custom" };
  }
  const ps = liveData.polestar;
  if (ps && ps.connected && ps.latitude != null && ps.longitude != null) {
    return {
      name: ps.location_address || "Car",
      lat: ps.latitude,
      lon: ps.longitude,
      source: "car",
    };
  }
  const saved = getSavedLocation();
  if (saved) {
    return { name: saved.name || currentCityName(), lat: saved.lat, lon: saved.lon, source: "city" };
  }
  return { name: currentCityName(), lat: 59.3293, lon: 18.0686, source: "city" };
}

let commuteLoadSeq = 0;
/** @type {any} */
let commuteRetryTimer = null;

async function loadCommute(forceRefresh = false) {
  const seq = ++commuteLoadSeq;
  if (commuteRetryTimer) {
    clearTimeout(commuteRetryTimer);
    commuteRetryTimer = null;
  }

  const dests = getCommuteDestinations();
  if (!dests.length) {
    liveData.commute = [];
    refreshWidgetsOfType("commute");
    renderCommuteModal();
    return;
  }

  const origin = getCommuteOrigin();
  const fromLat = origin.lat;
  const fromLon = origin.lon;
  const activeDep = getActiveCommuteDeparture();
  const departAtIso = activeDep && activeDep.target_unix * 1000 > Date.now() + 60000
    ? new Date(activeDep.target_unix * 1000).toISOString()
    : "";
  const departBucket = departAtIso ? String(Math.floor(activeDep.target_unix / 300)) : "now";
  const originKey = `${Number(fromLat).toFixed(5)},${Number(fromLon).toFixed(5)}|${departBucket}`;

  const existing = Array.isArray(liveData.commute) ? liveData.commute : [];
  const cachedByCoord = new Map();
  for (const item of existing) {
    if (item && item._originKey === originKey && item.route && item.route.ok) {
      const key = `${Number(item.lat).toFixed(5)},${Number(item.lon).toFixed(5)}`;
      cachedByCoord.set(key, item.route);
    }
  }

  // Sync liveData.commute immediately with current destinations and any valid cached routes
  liveData.commute = dests.map((d) => {
    const key = `${Number(d.lat).toFixed(5)},${Number(d.lon).toFixed(5)}`;
    const cachedRoute = cachedByCoord.get(key);
    return {
      ...d,
      _originKey: originKey,
      route: cachedRoute || null,
    };
  });
  refreshWidgetsOfType("commute");
  renderCommuteModal();

  const updated = await Promise.all(
    dests.map(async (d) => {
      const key = `${Number(d.lat).toFixed(5)},${Number(d.lon).toFixed(5)}`;
      const cachedRoute = cachedByCoord.get(key);
      if (!forceRefresh && cachedRoute) {
        return { ...d, _originKey: originKey, route: cachedRoute };
      }
      try {
        const depQuery = departAtIso ? `&depart_at=${encodeURIComponent(departAtIso)}` : "";
        const res = await fetch(
          `/api/commute/route?from_lat=${encodeURIComponent(fromLat)}&from_lon=${encodeURIComponent(fromLon)}&to_lat=${encodeURIComponent(d.lat)}&to_lon=${encodeURIComponent(d.lon)}${depQuery}`,
          { headers: tomtomHeaders() }
        );
        const route = await res.json();
        if (!route.ok && cachedRoute) {
          return { ...d, _originKey: originKey, route: cachedRoute };
        }
        return { ...d, _originKey: originKey, route };
      } catch (e) {
        if (cachedRoute) {
          return { ...d, _originKey: originKey, route: cachedRoute };
        }
        return { ...d, _originKey: originKey, route: { ok: false, duration_min: 0, distance_km: 0, summary: "" } };
      }
    })
  );

  if (seq !== commuteLoadSeq) return;
  commuteLastRefreshAt = Date.now();
  liveData.commute = updated;
  refreshWidgetsOfType("commute");
  renderCommuteModal();
  scheduleNextCommuteRefresh();

  if (updated.some((item) => !item.route || !item.route.ok)) {
    commuteRetryTimer = setTimeout(() => {
      loadCommute(false);
    }, 4000);
  }
}

const COMMUTE_STEPS = [15, 30, 60, 120, 180];
const COMMUTE_CURVE_PRESETS = {
  commuter: [180,180,180,180,180,120, 30,15,15,30,60,60, 60,60,30,30,15,15, 15,30,60,60,120,180],
  daytime:  [180,180,180,180,180,120, 60,30,30,30,30,30, 30,30,30,30,30,30, 30,60,60,120,120,180],
  flat: Array(24).fill(30),
};
const COMMUTE_IDLE_MODES = ["Off", "30m", "1h", "Pause"];
let commuteKeyProbeState = getTomTomKey() ? "ok" : "none";
let commuteKeyRevealed = false;
/** @type {number | null} */
let commuteCurveHoverHour = null;
let commuteCurveInitDone = false;
/** @type {any} */
let commuteRefreshTimer = null;
let commuteLastRefreshAt = 0;
let commuteLastActivityAt = Date.now();
let commuteWasInactive = false;

function fmtCommuteStep(min) {
  return min >= 60 ? `${min / 60}h` : `${min}m`;
}

function getTomTomKey() {
  return (localStorage.getItem("mm_tomtom_api_key") || "").trim();
}

function tomtomHeaders() {
  const key = getTomTomKey();
  return /** @type {Record<string, string>} */ (key ? { "X-TomTom-Key": key } : {});
}

function getCommuteCurve() {
  try {
    const raw = JSON.parse(localStorage.getItem("mm_commute_curve") || "null");
    if (Array.isArray(raw) && raw.length === 24) {
      return raw.map((v) => (COMMUTE_STEPS.includes(Number(v)) ? Number(v) : 30));
    }
  } catch {}
  return [...COMMUTE_CURVE_PRESETS.commuter];
}

function saveCommuteCurve(curve, preset = "") {
  localStorage.setItem("mm_commute_curve", JSON.stringify(curve));
  localStorage.setItem("mm_commute_preset", preset);
  scheduleNextCommuteRefresh();
}

function getCommutePreset() {
  const p = localStorage.getItem("mm_commute_preset");
  return p === null ? "commuter" : p;
}

function applyCommuteCurvePreset(name) {
  const preset = COMMUTE_CURVE_PRESETS[name] || COMMUTE_CURVE_PRESETS.commuter;
  saveCommuteCurve([...preset], name);
  renderCommuteCurve();
}

function getCommuteIdleMode() {
  const m = localStorage.getItem("mm_commute_idle") || "1h";
  return COMMUTE_IDLE_MODES.includes(m) ? m : "1h";
}

function setCommuteIdleMode(mode) {
  localStorage.setItem("mm_commute_idle", mode);
  renderCommuteIdle();
  scheduleNextCommuteRefresh();
}

function isDashboardInactive() {
  if (document.hidden) return true;
  return Date.now() - commuteLastActivityAt > 5 * 60 * 1000;
}

function effectiveCommuteIntervalMs() {
  const hour = new Date().getHours();
  const baseMin = getCommuteCurve()[hour] || 30;
  if (!isDashboardInactive()) return baseMin * 60000;
  const idle = getCommuteIdleMode();
  if (idle === "Pause") return null;
  if (idle === "30m") return Math.max(baseMin, 30) * 60000;
  if (idle === "1h") return Math.max(baseMin, 60) * 60000;
  return baseMin * 60000;
}

function scheduleNextCommuteRefresh() {
  clearTimeout(commuteRefreshTimer);
  const ms = effectiveCommuteIntervalMs();
  if (ms == null) return;
  commuteRefreshTimer = setTimeout(async () => {
    await loadCommute(true);
    scheduleNextCommuteRefresh();
  }, ms);
}

function noteCommuteUserActivity() {
  const wasInactive = commuteWasInactive;
  commuteLastActivityAt = Date.now();
  commuteWasInactive = false;
  if (wasInactive) {
    const ms = effectiveCommuteIntervalMs();
    if (ms != null && Date.now() - commuteLastRefreshAt >= ms) {
      loadCommute(true);
    }
    scheduleNextCommuteRefresh();
  }
}

["mousemove", "mousedown", "keydown", "touchstart"].forEach((evt) => {
  window.addEventListener(evt, noteCommuteUserActivity, { passive: true });
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    commuteWasInactive = true;
    scheduleNextCommuteRefresh();
  } else {
    noteCommuteUserActivity();
  }
});
setInterval(() => {
  if (!commuteWasInactive && isDashboardInactive()) {
    commuteWasInactive = true;
    scheduleNextCommuteRefresh();
  }
}, 60000);

function setCommuteModalTab(tab) {
  const isSettings = tab === "settings";
  const routesPane = document.getElementById("commute-tab-routes");
  const settingsPane = document.getElementById("commute-tab-settings");
  const routesBtn = document.getElementById("commute-tab-btn-routes");
  const settingsBtn = document.getElementById("commute-tab-btn-settings");
  if (routesPane) routesPane.style.display = isSettings ? "none" : "flex";
  if (settingsPane) settingsPane.style.display = isSettings ? "flex" : "none";
  if (routesBtn) routesBtn.classList.toggle("active", !isSettings);
  if (settingsBtn) settingsBtn.classList.toggle("active", isSettings);
  if (isSettings) {
    initCommuteCurveInteractions();
    renderCommuteSettings();
  }
}

function renderCommuteProbe() {
  const mark = document.getElementById("commute-probe-mark");
  const clearBtn = document.getElementById("commute-tomtom-clear");
  const input = getInput("commute-tomtom-key");
  if (mark) {
    mark.className = "commute-probe-mark";
    if (commuteKeyProbeState === "pending") {
      mark.classList.add("pending");
      mark.textContent = "…";
    } else if (commuteKeyProbeState === "ok") {
      mark.classList.add("ok");
      mark.textContent = "✓";
    } else if (commuteKeyProbeState === "fail") {
      mark.classList.add("fail");
      mark.textContent = "✕";
    } else {
      mark.textContent = "";
    }
  }
  if (clearBtn) {
    const hasVal = Boolean((input ? input.value : getTomTomKey()).trim());
    clearBtn.style.display = hasVal ? "inline-flex" : "none";
  }
}

function renderCommuteCurve() {
  const curve = getCommuteCurve();
  const activePreset = getCommutePreset();
  qsa("#commute-preset-pills .commute-preset-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.preset === activePreset);
  });

  const nowH = new Date().getHours();
  const dispH = commuteCurveHoverHour != null ? commuteCurveHoverHour : nowH;
  const nowEl = document.getElementById("commute-curve-now");
  if (nowEl) {
    nowEl.textContent = `${String(dispH).padStart(2, "0")}:00 · ${fmtCommuteStep(curve[dispH])}`;
  }
  const quotaEl = document.getElementById("commute-curve-quota");
  if (quotaEl) {
    const routeCount = Math.max(1, getCommuteDestinations().length);
    const dailyPerRoute = curve.reduce((sum, m) => sum + 60 / m, 0);
    quotaEl.textContent = `~${Math.round(dailyPerRoute * routeCount)} req/day`;
  }

  const svg = document.getElementById("commute-curve-svg");
  if (!svg) return;
  const W = 432, H = 100, padY = 6, colW = W / 24, barW = colW - 3;
  const guides = COMMUTE_STEPS.map((_, idx) => {
    const y = (padY + (idx / (COMMUTE_STEPS.length - 1)) * (H - padY * 2)).toFixed(1);
    return `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="rgba(148,163,184,0.12)" stroke-width="1" />`;
  }).join("");
  const pts = [];
  const bars = curve.map((m, i) => {
    const idx = COMMUTE_STEPS.indexOf(m);
    const norm = 1 - (idx >= 0 ? idx : 1) / (COMMUTE_STEPS.length - 1);
    const y = padY + (1 - norm) * (H - padY * 2);
    pts.push([i * colW + colW / 2, y]);
    const fill = i === dispH
      ? "var(--accent)"
      : i === nowH
      ? "color-mix(in srgb, var(--accent) 55%, transparent)"
      : "color-mix(in srgb, var(--accent) 24%, transparent)";
    return `<rect x="${(i * colW + 1.5).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${(H - y).toFixed(1)}" rx="3" fill="${fill}" />`;
  }).join("");
  let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const cx = ((pts[i - 1][0] + pts[i][0]) / 2).toFixed(1);
    d += ` C ${cx} ${pts[i - 1][1].toFixed(1)}, ${cx} ${pts[i][1].toFixed(1)}, ${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}`;
  }
  svg.innerHTML = `${guides}${bars}<path d="${d}" fill="none" stroke="var(--accent)" stroke-width="1.8" stroke-linecap="round" opacity="0.85" />`;
}

function initCommuteCurveInteractions() {
  if (commuteCurveInitDone) return;
  const wrap = document.getElementById("commute-curve-wrap");
  if (!wrap) return;
  commuteCurveInitDone = true;
  let dragging = false;

  const pointerHour = (e) => {
    const rect = wrap.getBoundingClientRect();
    const xFrac = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width));
    const yFrac = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    return { hour: Math.floor(xFrac * 24), yFrac };
  };
  const paint = (e) => {
    const { hour, yFrac } = pointerHour(e);
    const curve = getCommuteCurve();
    curve[hour] = COMMUTE_STEPS[Math.round((1 - yFrac) * (COMMUTE_STEPS.length - 1))];
    commuteCurveHoverHour = hour;
    saveCommuteCurve(curve, "");
    renderCommuteCurve();
  };

  wrap.addEventListener("pointerdown", (e) => {
    dragging = true;
    wrap.setPointerCapture(e.pointerId);
    paint(e);
  });
  wrap.addEventListener("pointermove", (e) => {
    if (dragging) paint(e);
    else {
      commuteCurveHoverHour = pointerHour(e).hour;
      renderCommuteCurve();
    }
  });
  wrap.addEventListener("pointerleave", () => {
    if (!dragging) {
      commuteCurveHoverHour = null;
      renderCommuteCurve();
    }
  });
  wrap.addEventListener("pointerup", () => {
    dragging = false;
  });
}

function renderCommuteIdle() {
  const el = document.getElementById("commute-idle-steps");
  if (!el) return;
  const mode = getCommuteIdleMode();
  el.innerHTML = COMMUTE_IDLE_MODES.map(
    (m) => `<button type="button" class="commute-step-btn ${mode === m ? "active" : ""}" onclick="setCommuteIdleMode('${m}')">${m}</button>`
  ).join("");
}

function renderCommuteSettings() {
  const input = getInput("commute-tomtom-key");
  const key = getTomTomKey();
  if (input && document.activeElement !== input) {
    input.value = key;
  }
  renderCommuteProbe();
  renderCommuteCurve();
  renderCommuteIdle();
}

function onTomTomKeyInput() {
  if (commuteKeyProbeState !== "none") {
    commuteKeyProbeState = "none";
  }
  renderCommuteProbe();
}

function toggleTomTomKeyReveal() {
  commuteKeyRevealed = !commuteKeyRevealed;
  const input = getInput("commute-tomtom-key");
  if (input) input.type = commuteKeyRevealed ? "text" : "password";
}

async function saveTomTomKey() {
  if (commuteKeyProbeState === "pending") return;
  const input = getInput("commute-tomtom-key");
  const saveBtn = getBtn("commute-tomtom-save");
  const clearBtn = getBtn("commute-tomtom-clear");
  const next = (input ? input.value : "").trim();
  if (!next) {
    clearTomTomKey();
    return;
  }
  commuteKeyProbeState = "pending";
  if (input) input.disabled = true;
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.innerHTML = `<span class="commute-spinner" aria-hidden="true"></span>`;
  }
  if (clearBtn) clearBtn.disabled = true;
  renderCommuteProbe();
  try {
    const res = await fetch("/api/commute/probe", { headers: { "X-TomTom-Key": next } });
    const data = await res.json();
    if (data && data.ok) {
      localStorage.setItem("mm_tomtom_api_key", next);
      commuteKeyProbeState = "ok";
      renderCommuteProbe();
      loadCommute(true);
    } else {
      commuteKeyProbeState = "fail";
      renderCommuteProbe();
    }
  } catch {
    commuteKeyProbeState = "fail";
    renderCommuteProbe();
  } finally {
    if (input) input.disabled = false;
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save";
    }
    if (clearBtn) clearBtn.disabled = false;
  }
}

function clearTomTomKey() {
  localStorage.removeItem("mm_tomtom_api_key");
  commuteKeyProbeState = "none";
  const input = getInput("commute-tomtom-key");
  if (input) input.value = "";
  renderCommuteProbe();
  loadCommute(true);
}

async function refreshCommuteWidget(btn) {
  if (btn) {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.classList.add("spinning");
  }
  try {
    await loadCommute(true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.classList.remove("spinning");
    }
  }
}

// --- Commute Departure ("Leave In" & Polestar Preheating) ---
const COMMUTE_SLIDER_STOPS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 75, 90, 105, 120, 150, 180];
const COMMUTE_SLIDER_MAJOR = new Set([5, 15, 30, 45, 60, 90, 120, 180]);
const COMMUTE_ZONE_SPLIT_PCT = (2.5 / (COMMUTE_SLIDER_STOPS.length - 1)) * 100;

let commuteDepartPickerMin = 30;
let commuteDepartCustomOpen = false;
let commuteDepartSelectedIdx = 0;
let commuteDepartBusy = false;
/** @type {"" | "set" | "cancel"} */
let commuteDepartPendingAction = "";
let commuteDepartPendingLabel = "";
/** @type {number | null} */
let commuteQuickPopWidgetId = null;
let commuteSliderDragging = false;
/** @type {HTMLElement | null} */
let commuteSliderTrackEl = null;

function isPolestarCommandBusy() {
  return Boolean(polestarActionBusy || commuteDepartBusy);
}

function isPolestarConnected() {
  return Boolean(liveData.polestar && liveData.polestar.connected);
}

function isPolestarPluggedIn() {
  const ps = liveData.polestar;
  if (!ps || !ps.connected) return false;
  if (ps.charger_connected === true) return true;
  const st = String(ps.charging_status || "").toLowerCase();
  return st === "charging" || st === "complete" || st === "charged" || st === "scheduled";
}

function getLocalCommuteDeparture() {
  try {
    const raw = localStorage.getItem("mm_commute_departure");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.target_unix) return null;
    if (Date.now() / 1000 > parsed.target_unix + 600) {
      localStorage.removeItem("mm_commute_departure");
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveLocalCommuteDeparture(dep) {
  try {
    if (dep) localStorage.setItem("mm_commute_departure", JSON.stringify(dep));
    else localStorage.removeItem("mm_commute_departure");
  } catch {}
}

function getActiveCommuteDeparture() {
  if (isPolestarConnected()) {
    const dep = liveData.polestar?.departure || null;
    if (dep && dep.target_unix && Date.now() / 1000 <= dep.target_unix + 600) {
      return dep;
    }
    return null;
  }
  return getLocalCommuteDeparture();
}

function getRemainingDepartureMin(dep) {
  if (!dep || !dep.target_unix) return 0;
  return Math.max(0, Math.ceil((dep.target_unix * 1000 - Date.now()) / 60000));
}

function fmtCommuteDuration(mins) {
  const m = Math.max(0, Math.round(mins));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

function fmtCommuteTickLabel(mins) {
  if (mins < 60) return `${mins}m`;
  if (mins === 90) return "1.5h";
  return `${mins / 60}h`;
}

function fmtClockFromDate(d) {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function fmtClockFromOffset(offsetMin) {
  return fmtClockFromDate(new Date(Date.now() + offsetMin * 60000));
}

function isTomorrowOffset(offsetMin) {
  const now = new Date();
  const target = new Date(now.getTime() + offsetMin * 60000);
  return target.getDate() !== now.getDate() || target.getMonth() !== now.getMonth() || target.getFullYear() !== now.getFullYear();
}

function fmtDepartLabelFromOffset(offsetMin) {
  const clk = fmtClockFromOffset(offsetMin);
  return isTomorrowOffset(offsetMin) ? `Tomorrow ${clk}` : clk;
}

function fmtDepartLabelFromUnix(unixSec) {
  const target = new Date(unixSec * 1000);
  const now = new Date();
  const clk = fmtClockFromDate(target);
  const isTmrw = target.getDate() !== now.getDate() || target.getMonth() !== now.getMonth() || target.getFullYear() !== now.getFullYear();
  return isTmrw ? `Tomorrow ${clk}` : clk;
}

function formatCommuteArrivalTime(durationMin, departUnix) {
  if (!durationMin || durationMin <= 0) return "";
  const baseMs = departUnix && departUnix * 1000 > Date.now() ? departUnix * 1000 : Date.now();
  return fmtClockFromDate(new Date(baseMs + Number(durationMin) * 60000));
}

function commuteSliderPctForMin(mins) {
  if (mins <= COMMUTE_SLIDER_STOPS[0]) return 0;
  const last = COMMUTE_SLIDER_STOPS.length - 1;
  if (mins >= COMMUTE_SLIDER_STOPS[last]) return 100;
  for (let i = 0; i < last; i++) {
    const a = COMMUTE_SLIDER_STOPS[i];
    const b = COMMUTE_SLIDER_STOPS[i + 1];
    if (mins >= a && mins <= b) {
      return ((i + (mins - a) / (b - a)) / last) * 100;
    }
  }
  return 100;
}

function getCommuteConditioningInfo(mins, activeDep = null) {
  if (!isPolestarConnected()) {
    return { kind: "nocar", badge: "No Polestar linked", short: "ETA only", mode: "none", color: "var(--accent)" };
  }
  const temp = activeDep?.target_temp_c ?? polestarClimateTemp;
  if (activeDep ? activeDep.mode === "immediate" : mins <= 15) {
    return {
      kind: "now",
      badge: `Immediate preheat · ${Number(temp).toFixed(1)}°C`,
      short: `Preheating ${Math.round(Number(temp))}°C`,
      mode: "immediate",
      color: "#fb923c",
    };
  }
  const plugged = activeDep ? Boolean(activeDep.battery_conditioning) : isPolestarPluggedIn();
  if (plugged) {
    return {
      kind: "bat",
      badge: `Cabin + Battery · ${Number(temp).toFixed(1)}°C`,
      short: "Cabin + Battery",
      mode: "timer",
      color: "#34d399",
    };
  }
  return {
    kind: "cabin",
    badge: `Cabin timer · ${Number(temp).toFixed(1)}°C (unplugged)`,
    short: "Cabin timer",
    mode: "timer",
    color: "#f59e0b",
  };
}

function openCommuteModal(opts = {}) {
  const activeDep = getActiveCommuteDeparture();
  if (activeDep) {
    const rem = getRemainingDepartureMin(activeDep);
    if (rem >= 5) commuteDepartPickerMin = Math.min(1435, rem);
  }
  if (opts && opts.focusCustomTime) {
    commuteDepartCustomOpen = true;
  }
  commuteQuickPopWidgetId = null;
  setCommuteModalTab("routes");
  renderCommuteModal();
  renderCommuteSettings();
  openModal("modal-commute");
  if (opts && opts.focusCustomTime) {
    setTimeout(() => {
      const inp = getInput("commute-custom-time-input");
      if (inp) inp.focus();
    }, 60);
  }
}

function toggleCommuteQuickPop(widgetId, ev) {
  if (ev) ev.stopPropagation();
  if (isPolestarCommandBusy()) return;
  commuteQuickPopWidgetId = commuteQuickPopWidgetId === widgetId ? null : widgetId;
  refreshWidgetsOfType("commute");
}

function openCommuteCustomTimeFromWidget(ev) {
  if (ev) ev.stopPropagation();
  if (isPolestarCommandBusy()) return;
  commuteQuickPopWidgetId = null;
  refreshWidgetsOfType("commute");
  openCommuteModal({ focusCustomTime: true });
}

function selectCommuteRouteForDeparture(idx) {
  if (isPolestarCommandBusy()) return;
  commuteDepartSelectedIdx = idx;
  renderCommuteModal();
}

function toggleCommuteCustomTime() {
  if (isPolestarCommandBusy()) return;
  commuteDepartCustomOpen = !commuteDepartCustomOpen;
  renderCommuteDepartureCard();
  if (commuteDepartCustomOpen) {
    const inp = getInput("commute-custom-time-input");
    if (inp) inp.focus();
  }
}

function adjustCommuteDepartureTemp(delta) {
  if (isPolestarCommandBusy()) return;
  adjustPolestarTemp(delta);
  renderCommuteDepartureCard();
}

function updateCommuteDepartureInPlace(mins, fromTimeInput = false) {
  commuteDepartPickerMin = Math.max(5, Math.min(1435, Math.round(mins)));
  const m = commuteDepartPickerMin;
  const pct = commuteSliderPctForMin(m);
  const exactIdx = COMMUTE_SLIDER_STOPS.indexOf(m);
  const info = getCommuteConditioningInfo(m);
  const items = liveData.commute.length ? liveData.commute : getCommuteDestinations();
  const primary = items[commuteDepartSelectedIdx] || items[0] || null;
  const activeDep = getActiveCommuteDeparture();
  const activeRem = activeDep ? getRemainingDepartureMin(activeDep) : null;

  const card = document.getElementById("commute-depart-card");
  if (!card) return;

  const fill = /** @type {HTMLElement | null} */ (card.querySelector("#commute-slider-fill"));
  const thumb = /** @type {HTMLElement | null} */ (card.querySelector("#commute-slider-thumb"));
  if (fill) {
    fill.style.width = `${pct.toFixed(3)}%`;
    fill.style.background = info.color;
  }
  if (thumb) {
    thumb.style.left = `${pct.toFixed(3)}%`;
    thumb.style.borderColor = info.color;
  }

  const durEl = card.querySelector('[data-live="c-dur"]');
  const clkEl = card.querySelector('[data-live="c-clock"]');
  const pillEl = card.querySelector('[data-live="c-pill"]');
  const overEl = /** @type {HTMLElement | null} */ (card.querySelector('[data-live="c-over"]'));
  const dayEl = /** @type {HTMLElement | null} */ (card.querySelector('[data-live="c-day"]'));
  const laEl = card.querySelector('[data-live="c-leave-arrive"]');
  const ctaEl = card.querySelector('[data-live="c-cta"]');
  const timeInp = getInput("commute-custom-time-input");

  const depLabel = fmtDepartLabelFromOffset(m);
  if (durEl) durEl.textContent = fmtCommuteDuration(m);
  if (clkEl) clkEl.textContent = `Leave ${depLabel}`;
  if (pillEl) {
    pillEl.className = `commute-mode-pill ${info.kind}`;
    pillEl.textContent = info.badge;
  }
  if (overEl) overEl.style.display = m > 180 ? "inline" : "none";
  if (dayEl) {
    const tmrw = isTomorrowOffset(m);
    dayEl.textContent = tmrw ? "Tomorrow" : "Today";
    dayEl.style.color = tmrw ? "#f59e0b" : "var(--muted)";
  }
  if (laEl) {
    const r = primary?.route;
    const arr = r && r.ok ? fmtClockFromOffset(m + r.duration_min) : "";
    laEl.textContent = arr ? `Leave ${depLabel} → Arrive ${arr}` : `Leave ${depLabel}`;
  }
  if (ctaEl) {
    ctaEl.textContent = commuteDepartBusy
      ? "Saving..."
      : commuteDepartRetryLabel
        ? commuteDepartRetryLabel
        : activeDep != null
          ? (activeRem != null && Math.abs(activeRem - m) <= 1 ? "Scheduled" : "Update")
          : (m <= 15 && isPolestarConnected() ? "Preheat Now" : "Set Departure");
    ctaEl.classList.toggle("ps-retry", Boolean(!commuteDepartBusy && commuteDepartRetryLabel));
  }
  if (timeInp && !fromTimeInput) {
    timeInp.value = fmtClockFromOffset(m);
  }
  const [hhStr, mmStr] = fmtClockFromOffset(m).split(":");
  const hhEl = document.getElementById("commute-custom-hh");
  const mmEl = document.getElementById("commute-custom-mm");
  if (hhEl) hhEl.textContent = hhStr;
  if (mmEl) mmEl.textContent = mmStr;

  card.querySelectorAll("[data-stop-idx]").forEach((el) => {
    el.classList.toggle("active", Number(el.getAttribute("data-stop-idx")) === exactIdx);
  });
  card.querySelectorAll("[data-tick-idx]").forEach((el) => {
    el.classList.toggle("active", Number(el.getAttribute("data-tick-idx")) === exactIdx);
  });

  document.querySelectorAll("[data-commute-arr-idx]").forEach((el) => {
    const idx = Number(el.getAttribute("data-commute-arr-idx"));
    const item = items[idx];
    if (item && item.route && item.route.ok) {
      el.textContent = `Arrive ${fmtClockFromOffset(m + item.route.duration_min)}`;
    }
  });
}

function setCommuteSliderStop(idx) {
  if (isPolestarCommandBusy()) return;
  const val = COMMUTE_SLIDER_STOPS[idx];
  if (val != null) updateCommuteDepartureInPlace(val, false);
}

function onCommuteCustomTimeChange(hhmm) {
  if (isPolestarCommandBusy()) return;
  if (!hhmm || !hhmm.includes(":")) return;
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return;
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
  let diffMin = Math.round((target.getTime() - now.getTime()) / 60000);
  if (diffMin < 5) diffMin += 1440;
  updateCommuteDepartureInPlace(diffMin, true);
}

function stepCommuteCustomMinutes(delta) {
  if (isPolestarCommandBusy()) return;
  updateCommuteDepartureInPlace(commuteDepartPickerMin + delta, false);
}

function stepCommuteCustomHour(delta) {
  if (isPolestarCommandBusy()) return;
  const [hStr] = fmtClockFromOffset(commuteDepartPickerMin).split(":");
  const curH = Number(hStr);
  const nextH = (curH + delta + 24) % 24;
  let nextOffset = commuteDepartPickerMin + (nextH - curH) * 60;
  if (nextOffset < 5) nextOffset += 1440;
  if (nextOffset > 1435) nextOffset -= 1440;
  updateCommuteDepartureInPlace(nextOffset, false);
}

function stepCommuteCustomClockMinute(delta) {
  if (isPolestarCommandBusy()) return;
  const [, mStr] = fmtClockFromOffset(commuteDepartPickerMin).split(":");
  const curM = Number(mStr);
  const nextM = (curM + delta + 60) % 60;
  let nextOffset = commuteDepartPickerMin + (nextM - curM);
  if (nextOffset < 5) nextOffset += 1440;
  if (nextOffset > 1435) nextOffset -= 1440;
  updateCommuteDepartureInPlace(nextOffset, false);
}

function commuteSliderIdxFromPointer(e, track) {
  const rect = track.getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
  return Math.round(frac * (COMMUTE_SLIDER_STOPS.length - 1));
}

function startCommuteSliderDrag(e) {
  if (isPolestarCommandBusy()) return;
  const track = /** @type {HTMLElement} */ (e.currentTarget);
  commuteSliderDragging = true;
  commuteSliderTrackEl = track;
  track.classList.add("dragging");
  try { track.setPointerCapture(e.pointerId); } catch {}
  const idx = commuteSliderIdxFromPointer(e, track);
  updateCommuteDepartureInPlace(COMMUTE_SLIDER_STOPS[idx], false);
}

window.addEventListener("pointermove", (e) => {
  if (commuteSliderDragging && commuteSliderTrackEl) {
    const idx = commuteSliderIdxFromPointer(e, commuteSliderTrackEl);
    updateCommuteDepartureInPlace(COMMUTE_SLIDER_STOPS[idx], false);
  }
});

window.addEventListener("pointerup", () => {
  if (commuteSliderDragging) {
    commuteSliderDragging = false;
    if (commuteSliderTrackEl) commuteSliderTrackEl.classList.remove("dragging");
    commuteSliderTrackEl = null;
  }
});

function renderCommuteDepartureCard() {
  const card = document.getElementById("commute-depart-card");
  if (!card) return;

  const busy = isPolestarCommandBusy();
  const disAttr = busy ? "disabled" : "";
  card.classList.toggle("is-busy", busy);
  card.setAttribute("aria-busy", busy ? "true" : "false");

  const m = commuteDepartPickerMin;
  const pct = commuteSliderPctForMin(m);
  const exactIdx = COMMUTE_SLIDER_STOPS.indexOf(m);
  const info = getCommuteConditioningInfo(m);
  const activeDep = getActiveCommuteDeparture();
  const activeRem = activeDep ? getRemainingDepartureMin(activeDep) : null;
  const items = liveData.commute.length ? liveData.commute : getCommuteDestinations();
  if (commuteDepartSelectedIdx >= items.length) commuteDepartSelectedIdx = 0;
  const primary = items[commuteDepartSelectedIdx] || items[0] || null;
  const depLabel = fmtDepartLabelFromOffset(m);
  const arrText = primary && primary.route && primary.route.ok ? fmtClockFromOffset(m + primary.route.duration_min) : "";
  const delayText = primary && primary.route && primary.route.traffic_delay_min > 0 ? ` (+${primary.route.traffic_delay_min}m traffic)` : "";
  const subText = primary
    ? `${primary.name}${primary.route && primary.route.ok ? ` · ${primary.route.duration_min}m${delayText}` : ""}`
    : (isPolestarConnected() ? "Polestar departure timer" : "Add a destination below");
  const overSlider = m > 180;
  const isTmrw = isTomorrowOffset(m);
  const isSetting = commuteDepartBusy && commuteDepartPendingAction === "set";
  const isCancelling = commuteDepartBusy && commuteDepartPendingAction === "cancel";
  const spinnerHtml = `<span class="commute-spinner" aria-hidden="true"></span>`;
  const ctaHtml = isSetting
    ? `${spinnerHtml}<span>${escapeHtml(m <= 15 && isPolestarConnected() ? "Preheating…" : "Setting…")}</span>`
    : (busy && !isCancelling)
      ? `${spinnerHtml}<span>Waiting…</span>`
      : commuteDepartRetryLabel
        ? escapeHtml(commuteDepartRetryLabel)
        : escapeHtml(
            activeDep != null
              ? (activeRem != null && Math.abs(activeRem - m) <= 1 ? "Scheduled" : "Update")
              : (m <= 15 && isPolestarConnected() ? "Preheat Now" : "Set Departure")
          );
  const cancelHtml = isCancelling ? `${spinnerHtml}<span>Cancelling…</span>` : "Cancel";

  const notchesHtml = COMMUTE_SLIDER_STOPS.map((v, i) => {
    const p = (i / (COMMUTE_SLIDER_STOPS.length - 1)) * 100;
    const isMajor = COMMUTE_SLIDER_MAJOR.has(v);
    const isActive = i === exactIdx;
    return `<span class="commute-step-notch ${isMajor ? "major" : ""} ${isActive ? "active" : ""}" data-stop-idx="${i}" style="left:${p.toFixed(3)}%"></span>`;
  }).join("");

  const labelsHtml = COMMUTE_SLIDER_STOPS.map((v, i) => {
    if (!COMMUTE_SLIDER_MAJOR.has(v)) return "";
    const p = (i / (COMMUTE_SLIDER_STOPS.length - 1)) * 100;
    const isActive = i === exactIdx;
    return `<button type="button" class="commute-tick-btn ${isActive ? "active" : ""}" data-tick-idx="${i}" ${disAttr} style="left:${p.toFixed(3)}%" onclick="setCommuteSliderStop(${i})">${fmtCommuteTickLabel(v)}</button>`;
  }).join("");

  card.innerHTML = `
    <div class="commute-depart-top">
      <div class="commute-depart-readout">
        <span class="commute-depart-dur" data-live="c-dur">${fmtCommuteDuration(m)}</span>
        <button type="button" class="commute-custom-time-btn ${commuteDepartCustomOpen ? "open" : ""}" ${disAttr} onclick="toggleCommuteCustomTime()" title="Set exact departure time">
          <span data-live="c-clock">Leave ${escapeHtml(depLabel)}</span>
          <span class="commute-custom-caret">${commuteDepartCustomOpen ? "▴" : "✎"}</span>
        </button>
      </div>
      <span class="commute-mode-pill ${info.kind}" data-live="c-pill">${escapeHtml(info.badge)}</span>
    </div>

    <div class="commute-slider-root${busy ? " disabled" : ""}">
      <div class="commute-zone-labels">
        <span style="position:absolute;left:0;color:#fb923c">≤15m Preheat</span>
        <span style="position:absolute;left:${(COMMUTE_ZONE_SPLIT_PCT + 1.5).toFixed(2)}%;color:#34d399">20m+ Departure Timer</span>
        <span data-live="c-over" style="position:absolute;right:0;color:var(--accent);display:${overSlider ? "inline" : "none"}">&gt;3h custom</span>
      </div>
      <div class="commute-track-hit" id="commute-slider-track" onpointerdown="startCommuteSliderDrag(event)">
        <div class="commute-track-rail">
          <div class="commute-zone-preheat" style="width:${COMMUTE_ZONE_SPLIT_PCT.toFixed(3)}%"></div>
          <div class="commute-zone-timer" style="left:${COMMUTE_ZONE_SPLIT_PCT.toFixed(3)}%"></div>
          <div class="commute-zone-fill" id="commute-slider-fill" style="width:${pct.toFixed(3)}%;background:${info.color}"></div>
        </div>
        ${notchesHtml}
        <div class="commute-slider-thumb" id="commute-slider-thumb" style="left:${pct.toFixed(3)}%;border-color:${info.color}"></div>
      </div>
      <div class="commute-labels-row">${labelsHtml}</div>
    </div>

    ${commuteDepartCustomOpen ? `
      <div class="commute-custom-time-bar">
        <div class="commute-custom-time-left">
          <div class="commute-touch-pickers">
            <div class="commute-touch-col">
              <button type="button" class="commute-touch-step" ${disAttr} onclick="stepCommuteCustomHour(1)" aria-label="Increase hour">▲</button>
              <div id="commute-custom-hh" class="commute-touch-digit">${fmtClockFromOffset(m).split(":")[0]}</div>
              <button type="button" class="commute-touch-step" ${disAttr} onclick="stepCommuteCustomHour(-1)" aria-label="Decrease hour">▼</button>
            </div>
            <div class="commute-touch-colon">:</div>
            <div class="commute-touch-col">
              <button type="button" class="commute-touch-step" ${disAttr} onclick="stepCommuteCustomClockMinute(1)" aria-label="Increase minute">▲</button>
              <div id="commute-custom-mm" class="commute-touch-digit">${fmtClockFromOffset(m).split(":")[1]}</div>
              <button type="button" class="commute-touch-step" ${disAttr} onclick="stepCommuteCustomClockMinute(-1)" aria-label="Decrease minute">▼</button>
            </div>
          </div>
          <span data-live="c-day" style="font-size:11px;font-weight:700;color:${isTmrw ? "#f59e0b" : "var(--muted)"}">${isTmrw ? "Tomorrow" : "Today"}</span>
        </div>
        <div class="commute-custom-time-steps">
          <button type="button" class="commute-fine-btn" ${disAttr} onclick="stepCommuteCustomMinutes(-15)">−15m</button>
          <button type="button" class="commute-fine-btn" ${disAttr} onclick="stepCommuteCustomMinutes(15)">+15m</button>
          <button type="button" class="commute-fine-btn" ${disAttr} onclick="stepCommuteCustomMinutes(-5)">−5m</button>
          <button type="button" class="commute-fine-btn" ${disAttr} onclick="stepCommuteCustomMinutes(5)">+5m</button>
        </div>
      </div>
    ` : ""}

    <div class="commute-depart-foot">
      <div class="commute-depart-summary">
        <div class="commute-depart-la" data-live="c-leave-arrive">${arrText ? `Leave ${escapeHtml(depLabel)} → Arrive ${escapeHtml(arrText)}` : `Leave ${escapeHtml(depLabel)}`}</div>
        <div class="commute-depart-sub muted">${escapeHtml(subText)}</div>
      </div>
      <div class="commute-depart-actions">
        ${isPolestarConnected() ? `
          <div class="commute-temp-mini">
            <button type="button" ${disAttr} onclick="adjustCommuteDepartureTemp(-0.5)" aria-label="Decrease cabin temp">−</button>
            <span>${polestarClimateTemp.toFixed(1)}°</span>
            <button type="button" ${disAttr} onclick="adjustCommuteDepartureTemp(0.5)" aria-label="Increase cabin temp">+</button>
          </div>
        ` : ""}
        ${activeDep ? `<button type="button" class="commute-btn-cancel" ${disAttr} onclick="cancelCommuteDeparture()">${cancelHtml}</button>` : ""}
        <button type="button" class="btn-primary commute-btn-set${!busy && commuteDepartRetryLabel ? " ps-retry" : ""}" data-live="c-cta" ${disAttr} onclick="scheduleCommuteDeparture()">${ctaHtml}</button>
      </div>
    </div>
  `;
}

async function scheduleCommuteDeparture(minutesOverride = null, ev = null) {
  if (ev) ev.stopPropagation();
  if (isPolestarCommandBusy()) return;
  const mins = Math.max(5, Math.min(1435, Math.round(minutesOverride != null ? minutesOverride : commuteDepartPickerMin)));
  commuteDepartPickerMin = mins;
  commuteQuickPopWidgetId = null;

  const targetUnix = Math.floor(Date.now() / 1000) + mins * 60;
  const items = liveData.commute.length ? liveData.commute : getCommuteDestinations();
  const primary = items[commuteDepartSelectedIdx] || items[0] || null;
  const destName = primary?.name || null;

  if (!isPolestarConnected()) {
    saveLocalCommuteDeparture({
      target_unix: targetUnix,
      mode: "local",
      target_temp_c: polestarClimateTemp,
      battery_conditioning: false,
      destination: destName,
      created_at: Math.floor(Date.now() / 1000),
    });
    showDashboardToast({
      kind: "ok",
      title: "Commute",
      message: `Departure set for ${fmtDepartLabelFromUnix(targetUnix)}`,
      autoDismissMs: 3000,
    });
    refreshWidgetsOfType("commute");
    renderCommuteModal();
    if (getTomTomKey()) loadCommute(true);
    return;
  }

  commuteDepartBusy = true;
  commuteDepartRetryLabel = "";
  commuteDepartPendingAction = "set";
  commuteDepartPendingLabel = mins <= 15
    ? "Starting preheat…"
    : `Setting ${fmtDepartLabelFromUnix(targetUnix)}…`;
  refreshWidgetsOfType("commute");
  refreshWidgetsOfType("polestar");
  renderCommuteDepartureCard();
  renderPolestarModal();
  try {
    const res = await apiFetchJson(
      "/api/polestar/departure",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set",
          target_unix: targetUnix,
          target_temp_c: polestarClimateTemp,
          destination: destName,
        }),
      },
      { label: "POST /api/polestar/departure (set)", timeoutMs: 22000 }
    );
    const data = res.data;
    if (data && data.status) liveData.polestar = data.status;
    if (res.ok) {
      commuteDepartRetryLabel = "";
      const modeLabel = mins <= 15
        ? `Preheating cabin (${polestarClimateTemp.toFixed(1)}°C)`
        : (isPolestarPluggedIn()
            ? `Cabin + battery ready at ${fmtDepartLabelFromUnix(targetUnix)}`
            : `Cabin timer set for ${fmtDepartLabelFromUnix(targetUnix)} (unplugged)`);
      showDashboardToast({
        kind: "ok",
        title: "Polestar Departure",
        message: `${modeLabel} · ${res.ms}ms`,
        autoDismissMs: 4000,
      });
      if (getTomTomKey()) loadCommute(true);
    } else {
      commuteDepartRetryLabel = res.timedOut ? "Timed out · Retry" : "Failed · Retry";
      showDashboardToast({
        kind: res.timedOut ? "warn" : "err",
        title: "Polestar Departure",
        message: res.error || "Failed to set departure",
        autoDismissMs: 5500,
      });
    }
  } finally {
    commuteDepartBusy = false;
    commuteDepartPendingAction = "";
    commuteDepartPendingLabel = "";
    syncPolestar3DEnvironment();
    refreshWidgetsOfType("commute");
    refreshWidgetsOfType("polestar");
    renderCommuteModal();
    renderPolestarModal();
  }
}

async function cancelCommuteDeparture(ev = null) {
  if (ev) ev.stopPropagation();
  if (isPolestarCommandBusy()) return;
  commuteQuickPopWidgetId = null;

  if (!isPolestarConnected()) {
    saveLocalCommuteDeparture(null);
    refreshWidgetsOfType("commute");
    renderCommuteModal();
    if (getTomTomKey()) loadCommute(true);
    return;
  }

  commuteDepartBusy = true;
  commuteDepartRetryLabel = "";
  commuteDepartPendingAction = "cancel";
  commuteDepartPendingLabel = "Cancelling departure…";
  refreshWidgetsOfType("commute");
  refreshWidgetsOfType("polestar");
  renderCommuteDepartureCard();
  renderPolestarModal();
  try {
    const res = await apiFetchJson(
      "/api/polestar/departure",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      },
      { label: "POST /api/polestar/departure (cancel)", timeoutMs: 22000 }
    );
    const data = res.data;
    if (data && data.status) liveData.polestar = data.status;
    saveLocalCommuteDeparture(null);
    if (res.ok) {
      showDashboardToast({ kind: "ok", title: "Polestar Departure", message: `Departure cancelled · ${res.ms}ms`, autoDismissMs: 2600 });
      if (getTomTomKey()) loadCommute(true);
    } else {
      showDashboardToast({
        kind: res.timedOut ? "warn" : "err",
        title: "Polestar Departure",
        message: res.error || "Cancel failed",
        autoDismissMs: 5000,
      });
    }
  } finally {
    commuteDepartBusy = false;
    commuteDepartPendingAction = "";
    commuteDepartPendingLabel = "";
    syncPolestar3DEnvironment();
    refreshWidgetsOfType("commute");
    refreshWidgetsOfType("polestar");
    renderCommuteModal();
    renderPolestarModal();
  }
}

// Keep active departure countdowns fresh on the Commute & Polestar widgets
setInterval(() => {
  const dep = getActiveCommuteDeparture();
  if (dep) {
    refreshWidgetsOfType("commute");
    refreshWidgetsOfType("polestar");
  }
}, 15000);

// formatEtaTime imported from ./js/utils.js

function renderCommuteModal() {
  const originEl = document.getElementById("commute-origin-label");
  const titleInput = getInput("commute-title-input");
  const originInput = getInput("commute-origin-input");
  const originReset = document.getElementById("commute-origin-reset");
  const listEl = document.getElementById("commute-saved-list");
  const origin = getCommuteOrigin();
  if (originEl) {
    const tag = origin.source === "car" ? "Car" : origin.source === "custom" ? "Custom" : "City";
    originEl.textContent = `${origin.name} · ${tag}`;
  }
  if (originInput && document.activeElement !== originInput) {
    const custom = getCustomCommuteOrigin();
    originInput.value = custom ? custom.name : "";
    originInput.placeholder = origin.source === "car"
      ? `Auto (Car: ${origin.name}) — search to override...`
      : `Auto (${origin.name}) — search to override...`;
  }
  if (originReset) {
    originReset.style.display = getCustomCommuteOrigin() ? "inline-flex" : "none";
  }
  if (titleInput && document.activeElement !== titleInput) {
    titleInput.value = localStorage.getItem("mm_commute_title") || "";
  }

  renderCommuteDepartureCard();

  if (!listEl) return;

  const items = liveData.commute.length ? liveData.commute : getCommuteDestinations();
  if (!items.length) {
    listEl.innerHTML = `<div class="muted" style="font-size:12px">No destinations yet. Search above to add Work, Airport, or any address.</div>`;
    return;
  }
  const previewOffset = commuteDepartPickerMin;
  listEl.innerHTML = items
    .map((d, idx) => {
      const r = d.route;
      const ok = r && r.ok;
      const eta = ok ? fmtClockFromOffset(previewOffset + r.duration_min) : "";
      const delay = ok && r.traffic_delay_min > 0 ? `+${r.traffic_delay_min}m` : "";
      const durText = ok ? `${r.duration_min} min` : "--";
      const isSelected = idx === commuteDepartSelectedIdx;
      return `
        <div class="commute-dest-card ${isSelected ? "selected" : ""}" onclick="selectCommuteRouteForDeparture(${idx})">
          <div class="commute-dest-left">
            <input
              class="commute-name-input"
              type="text"
              value="${escapeHtml(d.name)}"
              aria-label="Destination name"
              onclick="event.stopPropagation()"
              onchange="renameCommuteDestination(${idx}, this.value)"
            />
            <div class="commute-dest-meta">
              <span>${ok ? `${r.distance_km} km` : "Route pending"}</span>
              ${delay ? `<span>·</span><span class="commute-delay-badge">${delay}</span>` : ""}
              ${eta ? `<span>·</span><span data-commute-arr-idx="${idx}" style="color:#34d399;font-weight:600">Arrive ${eta}</span>` : ""}
            </div>
          </div>
          <div class="commute-dest-right">
            <span class="commute-route-eta" style="font-size:15px">${escapeHtml(durText)}</span>
            <button class="commute-remove-btn" title="Remove" aria-label="Remove destination" onclick="event.stopPropagation(); removeCommuteDestination(${idx})">✕</button>
          </div>
        </div>
      `;
    })
    .join("");
}

function renameCommuteDestination(idx, nextName) {
  const trimmed = (nextName || "").trim();
  if (!trimmed) return;
  const list = getCommuteDestinations();
  if (!list[idx]) return;
  list[idx].name = trimmed;
  saveCommuteDestinations(list);
  if (liveData.commute[idx]) liveData.commute[idx].name = trimmed;
  refreshWidgetsOfType("commute");
}

/** @type {any} */
let commuteSearchTimer = null;
function onCommuteSearchInput(val) {
  clearTimeout(commuteSearchTimer);
  const q = (val || "").trim();
  const resEl = document.getElementById("commute-search-results");
  if (!q) {
    if (resEl) {
      resEl.innerHTML = "";
      resEl.style.display = "none";
    }
    return;
  }
  if (resEl) {
    resEl.style.display = "flex";
    resEl.innerHTML = `<div class="muted" style="font-size:12px;padding:10px 12px">Searching places...</div>`;
  }
  commuteSearchTimer = setTimeout(() => searchCommutePlaces(q), 300);
}

async function searchCommutePlaces(q) {
  const resEl = document.getElementById("commute-search-results");
  if (!resEl) return;
  try {
    const res = await fetch(`/api/commute/search?q=${encodeURIComponent(q)}`, { headers: tomtomHeaders() });
    const data = await res.json();
    const results = Array.isArray(data.results) ? data.results : [];
    resEl.style.display = "flex";
    if (!results.length) {
      resEl.innerHTML = `<div class="muted" style="font-size:12px;padding:10px 12px">No places found.</div>`;
      return;
    }
    resEl.innerHTML = results
      .map(
        (p) => `
          <button class="commute-dropdown-item" data-name="${escapeHtml(p.name)}" data-lat="${p.latitude}" data-lon="${p.longitude}" onclick="addCommuteDestinationFromEl(this)">
            <span class="location-city-name">${escapeHtml(p.name)}</span>
            <span class="location-city-meta">${escapeHtml(p.display_name)}</span>
          </button>
        `
      )
      .join("");
  } catch (e) {
    resEl.style.display = "flex";
    resEl.innerHTML = `<div class="muted" style="font-size:12px;padding:10px 12px">Search failed.</div>`;
  }
}

function addCommuteDestinationFromEl(btn) {
  const list = getCommuteDestinations();
  list.push({
    name: btn.dataset.name || "Destination",
    lat: Number(btn.dataset.lat),
    lon: Number(btn.dataset.lon),
  });
  saveCommuteDestinations(list);
  const input = getInput("commute-search-input");
  const resEl = document.getElementById("commute-search-results");
  if (input) input.value = "";
  if (resEl) {
    resEl.innerHTML = "";
    resEl.style.display = "none";
  }
  loadCommute();
}

/** @type {any} */
let commuteOriginTimer = null;
function onCommuteOriginInput(val) {
  clearTimeout(commuteOriginTimer);
  const q = (val || "").trim();
  const resEl = document.getElementById("commute-origin-results");
  if (!q) {
    if (resEl) {
      resEl.innerHTML = "";
      resEl.style.display = "none";
    }
    return;
  }
  if (resEl) {
    resEl.style.display = "flex";
    resEl.innerHTML = `<div class="muted" style="font-size:12px;padding:10px 12px">Searching places...</div>`;
  }
  commuteOriginTimer = setTimeout(() => searchCommuteOriginPlaces(q), 300);
}

async function searchCommuteOriginPlaces(q) {
  const resEl = document.getElementById("commute-origin-results");
  if (!resEl) return;
  try {
    const res = await fetch(`/api/commute/search?q=${encodeURIComponent(q)}`, { headers: tomtomHeaders() });
    const data = await res.json();
    const results = Array.isArray(data.results) ? data.results : [];
    resEl.style.display = "flex";
    if (!results.length) {
      resEl.innerHTML = `<div class="muted" style="font-size:12px;padding:10px 12px">No places found.</div>`;
      return;
    }
    resEl.innerHTML = results
      .map(
        (p) => `
          <button class="commute-dropdown-item" data-name="${escapeHtml(p.name)}" data-lat="${p.latitude}" data-lon="${p.longitude}" onclick="setCommuteOriginFromEl(this)">
            <span class="location-city-name">${escapeHtml(p.name)}</span>
            <span class="location-city-meta">${escapeHtml(p.display_name)}</span>
          </button>
        `
      )
      .join("");
  } catch (e) {
    resEl.style.display = "flex";
    resEl.innerHTML = `<div class="muted" style="font-size:12px;padding:10px 12px">Search failed.</div>`;
  }
}

function setCommuteOriginFromEl(btn) {
  localStorage.setItem(
    "mm_commute_origin",
    JSON.stringify({
      name: btn.dataset.name || "Custom Origin",
      lat: Number(btn.dataset.lat),
      lon: Number(btn.dataset.lon),
    })
  );
  const resEl = document.getElementById("commute-origin-results");
  if (resEl) {
    resEl.innerHTML = "";
    resEl.style.display = "none";
  }
  loadCommute();
}

function resetCommuteOrigin() {
  localStorage.removeItem("mm_commute_origin");
  const resEl = document.getElementById("commute-origin-results");
  if (resEl) {
    resEl.innerHTML = "";
    resEl.style.display = "none";
  }
  loadCommute();
}

function removeCommuteDestination(idx) {
  const list = getCommuteDestinations();
  if (idx < 0 || idx >= list.length) return;
  list.splice(idx, 1);
  saveCommuteDestinations(list);
  if (Array.isArray(liveData.commute) && idx < liveData.commute.length) {
    liveData.commute.splice(idx, 1);
  }
  refreshWidgetsOfType("commute");
  renderCommuteModal();
  loadCommute(false);
}

// --- Calendar (.ics Sync) & Pinned Flight Tracker ---
function getCalendarIcsUrls() {
  const raw = localStorage.getItem("mm_calendar_ics_urls") || "";
  return raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function saveCalendarIcsUrls() {
  const el = getInput("calendar-ics-input");
  const raw = el ? el.value : "";
  localStorage.setItem("mm_calendar_ics_urls", raw.trim());
  loadCalendar(true);
  window.showToast?.("Calendar feed saved", "success");
}

function syncCalendarNow() {
  const el = getInput("calendar-ics-input");
  if (el) {
    localStorage.setItem("mm_calendar_ics_urls", el.value.trim());
  }
  const statusEl = document.getElementById("calendar-feed-status");
  if (statusEl) statusEl.textContent = "Syncing...";
  loadCalendar(true);
}

function refreshCalendarAndFlights() {
  loadCalendar(true);
  loadFlights(true);
}

async function loadCalendar(forceRefresh = false) {
  const urls = getCalendarIcsUrls();
  if (!urls.length) {
    liveData.calendar = { configured: false, ok: false, events: [], error: "" };
    refreshWidgetsOfType("calendar");
    renderCalendarModal();
    return;
  }
  try {
    const res = await fetch("/api/calendar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls, force: forceRefresh }),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    liveData.calendar = {
      configured: true,
      ok: Boolean(data.ok),
      events: Array.isArray(data.events) ? data.events : [],
      error: data.error || "",
    };
  } catch (e) {
    liveData.calendar = {
      configured: true,
      ok: false,
      events: liveData.calendar.events || [],
      error: `Sync failed (${e instanceof Error ? e.message : "network error"})`,
    };
  }
  refreshWidgetsOfType("calendar");
  renderCalendarModal();
  updateHeroNextEvent();
  if (window.__mmScreenDimmed) updateNightstandDisplay();
}

function updateHeroNextEvent() {
  const btn = document.getElementById("hero-next-event");
  const timeEl = document.getElementById("hero-next-time");
  const titleEl = document.getElementById("hero-next-title");
  if (!btn || !timeEl || !titleEl) return;
  if (!liveData.calendar?.configured) {
    btn.style.display = "none";
    return;
  }
  const nextEv = getNextUpcomingCalendarEvent();
  if (!nextEv) {
    btn.style.display = "none";
    return;
  }
  timeEl.textContent = nextEv.allDay ? "Today" : nextEv.time;
  titleEl.textContent = nextEv.title;
  btn.style.display = "";
}

function normalizeCalendarEvent(ev) {
  let date = ev.date;
  let time = ev.start_time;
  let dur = "";
  if (!ev.all_day && ev.is_utc && ev.start_utc_ms != null) {
    const start = new Date(ev.start_utc_ms);
    const y = start.getFullYear();
    const m = String(start.getMonth() + 1).padStart(2, "0");
    const d = String(start.getDate()).padStart(2, "0");
    date = `${y}-${m}-${d}`;
    time = `${String(start.getHours()).padStart(2, "0")}:${String(start.getMinutes()).padStart(2, "0")}`;
    if (ev.end_utc_ms != null && ev.end_utc_ms > ev.start_utc_ms) {
      const mins = Math.round((ev.end_utc_ms - ev.start_utc_ms) / 60000);
      dur = mins >= 60 ? `${Math.round(mins / 60)}h` : `${mins}m`;
    }
  }
  return {
    title: ev.title || "Untitled Event",
    date,
    time: ev.all_day ? "All day" : time,
    allDay: Boolean(ev.all_day),
    dur,
    location: ev.location || "",
  };
}

function getCalendarEventsForDay(offsetDays = 0) {
  const targetIso = localDateIso(offsetDays);
  const events = (liveData.calendar && liveData.calendar.events) || [];
  return events
    .map(normalizeCalendarEvent)
    .filter((ev) => ev.date === targetIso)
    .sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.time.localeCompare(b.time);
    });
}

let calViewYear = new Date().getFullYear();
let calViewMonth = new Date().getMonth();
let calSelectedIso = localDateIso(0);

function shiftCalendarMonth(delta) {
  const d = new Date(calViewYear, calViewMonth + delta, 1);
  calViewYear = d.getFullYear();
  calViewMonth = d.getMonth();
  renderCalendarModal();
}

function jumpCalendarToday() {
  const now = new Date();
  calViewYear = now.getFullYear();
  calViewMonth = now.getMonth();
  calSelectedIso = localDateIso(0);
  renderCalendarModal();
}

function selectCalendarDay(iso) {
  calSelectedIso = iso;
  const parts = iso.split("-").map(Number);
  if (parts.length === 3) {
    calViewYear = parts[0];
    calViewMonth = parts[1] - 1;
  }
  renderCalendarModal();
}

function getCalendarEventsByDate() {
  const events = (liveData.calendar && liveData.calendar.events) || [];
  const map = new Map();
  for (const raw of events) {
    const ev = normalizeCalendarEvent(raw);
    if (!map.has(ev.date)) map.set(ev.date, []);
    map.get(ev.date).push(ev);
  }
  for (const list of map.values()) {
    list.sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.time.localeCompare(b.time);
    });
  }
  return map;
}

function setCalendarModalTab(tab) {
  qsa("#modal-calendar .cal-tab-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.calTab === tab);
  });
  ["schedule", "flights", "feeds"].forEach((t) => {
    const panel = document.getElementById(`cal-tab-${t}`);
    if (panel) panel.style.display = t === tab ? "flex" : "none";
  });
}

function getTrackedFlights() {
  try {
    const raw = localStorage.getItem("mm_tracked_flights");
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function saveTrackedFlights(list) {
  localStorage.setItem("mm_tracked_flights", JSON.stringify(list));
}

function localDateIso(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function flightDayDelta(dateStr) {
  if (!dateStr) return 999;
  const parts = String(dateStr).split("-").map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return 999;
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function formatFlightDayBadge(dateStr, short = false) {
  const diff = flightDayDelta(dateStr);
  if (diff === 0) return "TODAY";
  if (diff === 1) return short ? "TMRW" : "TOMORROW";
  if (diff < 0) return short ? "PAST" : `${Math.abs(diff)}D AGO`;
  if (short) return `IN ${diff}D`;
  const parts = String(dateStr).split("-").map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const dayLabel = d.toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" }).toUpperCase();
  return `${dayLabel} · IN ${diff}D`;
}

let flightLoadSeq = 0;
/** @type {any} */
let flightPollTimer = null;

async function loadFlights(forceRefresh = false) {
  const seq = ++flightLoadSeq;
  if (flightPollTimer) {
    clearTimeout(flightPollTimer);
    flightPollTimer = null;
  }

  const list = getTrackedFlights().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (!list.length) {
    liveData.flights = [];
    refreshWidgetsOfType("calendar");
    renderCalendarModal();
    return;
  }

  const existing = Array.isArray(liveData.flights) ? liveData.flights : [];
  const prevById = new Map(existing.map((f) => [f.id || `${f.flight}_${f.date}`, f.status]));

  liveData.flights = list.map((item) => ({
    ...item,
    status: prevById.get(item.id || `${item.flight}_${item.date}`) || null,
  }));
  refreshWidgetsOfType("calendar");
  renderCalendarModal();

  const updated = await Promise.all(
    list.map(async (item) => {
      const key = item.id || `${item.flight}_${item.date}`;
      const prevStatus = prevById.get(key);
      try {
        const res = await fetch(
          `/api/flights/status?flight=${encodeURIComponent(item.flight)}&date=${encodeURIComponent(item.date)}${forceRefresh ? "&force=true" : ""}`
        );
        const status = await res.json();
        if (!status.ok && prevStatus && prevStatus.ok) {
          return { ...item, status: prevStatus };
        }
        return { ...item, status };
      } catch (e) {
        return { ...item, status: prevStatus || null };
      }
    })
  );

  if (seq !== flightLoadSeq) return;
  liveData.flights = updated;
  evaluateCalendarMorph();
  refreshWidgetsOfType("calendar");
  renderCalendarModal();

  // Adaptive polling: 5m on day-of, 15m 1 day before, 2h when 2+ days out
  const minDiff = updated.reduce((min, f) => {
    const d = flightDayDelta(f.date);
    return d >= 0 ? Math.min(min, d) : min;
  }, 999);
  if (minDiff < 999) {
    const intervalMs = minDiff === 0 ? 300000 : minDiff === 1 ? 900000 : 7200000;
    flightPollTimer = setTimeout(() => loadFlights(false), intervalMs);
  }
}

function getPinnedFlight() {
  const list = Array.isArray(liveData.flights) && liveData.flights.length
    ? liveData.flights
    : getTrackedFlights();
  const upcoming = list
    .filter((f) => flightDayDelta(f.date) >= 0)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return upcoming[0] || null;
}

function openCalendarModal() {
  const dateInput = getInput("flight-date-input");
  if (dateInput && !dateInput.value) {
    dateInput.value = localDateIso(0);
  }
  const icsInput = getInput("calendar-ics-input");
  if (icsInput && document.activeElement !== icsInput) {
    icsInput.value = localStorage.getItem("mm_calendar_ics_urls") || "";
  }
  const now = new Date();
  calViewYear = now.getFullYear();
  calViewMonth = now.getMonth();
  calSelectedIso = localDateIso(0);
  setCalendarModalTab("schedule");
  renderCalendarModal();
  openModal("modal-calendar");
}

function addTrackedFlight() {
  const titleEl = getInput("flight-title-input");
  const codeEl = getInput("flight-code-input");
  const dateEl = getInput("flight-date-input");
  const rawCode = (codeEl ? codeEl.value : "").trim().toUpperCase().replace(/\s+/g, "");
  const dateVal = (dateEl ? dateEl.value : "") || localDateIso(0);
  if (!rawCode) {
    window.showToast?.("Enter a flight number (e.g. KL1253)", "error");
    return;
  }
  const title = (titleEl ? titleEl.value : "").trim();
  const list = getTrackedFlights();
  list.push({
    id: `${rawCode}_${dateVal}_${Date.now()}`,
    title,
    flight: rawCode,
    date: dateVal,
  });
  saveTrackedFlights(list);
  if (titleEl) titleEl.value = "";
  if (codeEl) codeEl.value = "";
  loadFlights(true);
}

function renameTrackedFlight(idx, nextTitle) {
  const list = getTrackedFlights();
  if (!list[idx]) return;
  list[idx].title = (nextTitle || "").trim();
  saveTrackedFlights(list);
  if (liveData.flights[idx]) liveData.flights[idx].title = list[idx].title;
  refreshWidgetsOfType("calendar");
}

function removeTrackedFlight(idx) {
  const list = getTrackedFlights();
  if (idx < 0 || idx >= list.length) return;
  list.splice(idx, 1);
  saveTrackedFlights(list);
  if (Array.isArray(liveData.flights) && idx < liveData.flights.length) {
    liveData.flights.splice(idx, 1);
  }
  evaluateCalendarMorph();
  refreshWidgetsOfType("calendar");
  renderCalendarModal();
  loadFlights(false);
}

function describeFlightState(f) {
  const st = f.status;
  const diff = flightDayDelta(f.date);
  const isToday = diff === 0;
  const ok = st && st.ok;
  const isWarn = ok && (st.delay_min > 0 || st.status_color === "yellow");
  const isDanger = ok && (st.canceled || st.status_color === "red");

  const route = ok && st.dep_iata && st.arr_iata ? `${st.dep_iata}→${st.arr_iata}` : "";
  const isArrivalAms = ok && st.arr_iata === "AMS";
  const timeVal = ok
    ? (isArrivalAms ? (st.arr_est_time || st.arr_sched_time) : (st.dep_est_time || st.dep_sched_time))
    : "";
  const gateOrBelt = ok
    ? (st.arr_baggage ? `Belt ${st.arr_baggage}` : st.dep_gate ? `Gate ${st.dep_gate}` : st.dep_terminal ? `T${st.dep_terminal}` : "")
    : "";

  let pillClass = isToday ? "ok" : "future";
  if (isWarn) pillClass = "warn";
  if (isDanger) pillClass = "danger";

  let statusLabel = formatFlightDayBadge(f.date, false);
  if (isToday && ok) {
    if (st.canceled) statusLabel = "TODAY · CANCELED";
    else if (st.landed) statusLabel = `TODAY · LANDED${st.arr_baggage ? ` · BELT ${st.arr_baggage}` : ""}`;
    else if (st.delay_min > 0) statusLabel = `TODAY · DELAYED +${st.delay_min}M`;
    else if (st.dep_gate) statusLabel = `TODAY · ${st.status_desc || "ON TIME"} · ${st.dep_gate}`;
    else statusLabel = `TODAY · ${st.status_desc || st.status_text || "ON TIME"}`;
  }

  let shortPill = formatFlightDayBadge(f.date, true);
  if (isToday && ok) {
    if (st.canceled) shortPill = "CANCELED";
    else if (st.delay_min > 0) shortPill = `+${st.delay_min}M`;
    else if (st.arr_baggage) shortPill = `BELT ${st.arr_baggage}`;
    else if (st.dep_gate) shortPill = st.dep_gate;
    else shortPill = "TODAY";
  }

  return {
    isToday,
    isWarn,
    isDanger,
    ok,
    route,
    timeVal,
    gateOrBelt,
    pillClass,
    statusLabel,
    shortPill,
    headline: f.title ? `${f.title} · ${f.flight}` : (route ? `${f.flight} · ${route}` : f.flight),
    detail: [route, gateOrBelt, ok && st.status_desc && !isToday ? st.status_desc : ""].filter(Boolean).join(" · ") || "Waiting for schedule",
  };
}

function renderFlightAccent(f, compact = false) {
  if (!f) return "";
  const info = describeFlightState(f);
  const st = f.status || {};
  const tone = !info.isToday
    ? "future"
    : info.isDanger
      ? "danger"
      : info.isWarn
        ? "warn"
        : "";
  const dayLabel = formatFlightDayBadge(f.date, compact);
  const route = info.ok && st.dep_iata && st.arr_iata ? `${st.dep_iata} → ${st.arr_iata}` : "";
  const titleText = f.title || route || f.flight;

  if (compact) {
    return `
      <div class="cal-flight-accent ${tone}" style="padding:5px 8px">
        <div style="min-width:0;flex:1">
          <div style="font-size:9px;font-weight:800;letter-spacing:0.05em;text-transform:uppercase;color:${info.isToday ? "var(--accent)" : "var(--muted)"}">${escapeHtml(dayLabel)} · ${escapeHtml(f.flight)}</div>
          <div style="font-size:11px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(titleText)}</div>
        </div>
        <span style="font-size:12px;font-weight:700;flex-shrink:0">${escapeHtml(info.timeVal || "--:--")}</span>
      </div>
    `;
  }

  const subParts = [route, info.gateOrBelt, info.ok && st.dep_terminal ? `T${st.dep_terminal}` : ""].filter(Boolean);
  return `
    <div class="cal-flight-accent ${tone}">
      <div style="min-width:0;flex:1">
        <div style="display:flex;align-items:center;gap:6px">
          <span style="font-size:9.5px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:${info.isToday ? "var(--accent)" : "var(--muted)"}">${escapeHtml(dayLabel)}</span>
          <span class="muted" style="font-size:10px">· ${escapeHtml(f.flight)}</span>
        </div>
        <div style="font-size:12.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(titleText)}${f.title && route ? ` · ${escapeHtml(route)}` : ""}</div>
      </div>
      <div style="text-align:right;flex-shrink:0">
        <div style="font-size:14px;font-weight:700;line-height:1.05">${escapeHtml(info.timeVal || "--:--")}</div>
        ${subParts.length ? `<div class="muted" style="font-size:10px;margin-top:2px">${escapeHtml(info.gateOrBelt || subParts[subParts.length - 1])}</div>` : ""}
      </div>
    </div>
  `;
}

function renderAgendaRows(events, maxRows, compact = false, emptyText = "No events") {
  if (!events.length) {
    return `<div class="muted" style="font-size:11px;padding:2px 0">${escapeHtml(emptyText)}</div>`;
  }
  const dots = ["#60a5fa", "#34d399", "#fbbf24", "#a78bfa"];
  return events
    .slice(0, maxRows)
    .map(
      (ev, i) => `
      <div class="cal-widget-row" style="${compact ? "padding:2px 0;font-size:11px" : ""}">
        <span class="cal-agenda-dot" style="background:${dots[i % dots.length]}"></span>
        <span class="cal-widget-time">${escapeHtml(ev.time)}</span>
        <span class="cal-widget-title">${escapeHtml(ev.title)}</span>
        ${compact || !ev.dur ? "" : `<span class="muted" style="font-size:11px;flex-shrink:0">${escapeHtml(ev.dur)}</span>`}
      </div>
    `
    )
    .join("");
}

function renderCalendarModal() {
  const cal = liveData.calendar || {};
  const feedStatusEl = document.getElementById("calendar-feed-status");
  if (feedStatusEl) {
    feedStatusEl.textContent = cal.configured
      ? (cal.ok ? "● Synced" : `● ${cal.error || "Sync error"}`)
      : "";
  }

  const monthTitleEl = document.getElementById("cal-month-title");
  const gridEl = document.getElementById("cal-month-grid");
  const dayLabelEl = document.getElementById("cal-selected-day-label");
  const pinnedEl = document.getElementById("modal-pinned-flight");
  const agendaEl = document.getElementById("cal-selected-day-agenda");

  const todayIso = localDateIso(0);
  const eventsByDate = getCalendarEventsByDate();
  const flights = Array.isArray(liveData.flights) && liveData.flights.length
    ? liveData.flights
    : getTrackedFlights();
  const flightsByDate = new Map();
  for (const f of flights) {
    if (!flightsByDate.has(f.date)) flightsByDate.set(f.date, []);
    flightsByDate.get(f.date).push(f);
  }

  if (monthTitleEl) {
    monthTitleEl.textContent = new Date(calViewYear, calViewMonth, 1).toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
    });
  }

  if (gridEl) {
    const first = new Date(calViewYear, calViewMonth, 1);
    const startOffset = (first.getDay() + 6) % 7;
    const cursor = new Date(calViewYear, calViewMonth, 1 - startOffset);
    const dotColors = ["#60a5fa", "#34d399", "#fbbf24"];
    let html = "";
    for (let i = 0; i < 42; i++) {
      const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
      const inMonth = cursor.getMonth() === calViewMonth;
      const dayEvs = eventsByDate.get(iso) || [];
      const dayFlights = flightsByDate.get(iso) || [];
      const cls = [
        "cal-day-cell",
        inMonth ? "" : "muted",
        iso === todayIso ? "today" : "",
        iso === calSelectedIso ? "selected" : "",
      ].filter(Boolean).join(" ");
      const dots = [
        ...dayFlights.slice(0, 1).map(() => `<span class="cal-dot" style="background:var(--accent)"></span>`),
        ...dayEvs.slice(0, dayFlights.length ? 2 : 3).map((_, idx) => `<span class="cal-dot" style="background:${dotColors[idx % dotColors.length]}"></span>`),
      ].join("");
      html += `<button class="${cls}" onclick="selectCalendarDay('${iso}')"><span>${cursor.getDate()}</span><span class="cal-dot-row">${dots}</span></button>`;
      cursor.setDate(cursor.getDate() + 1);
    }
    gridEl.innerHTML = html;
  }

  if (dayLabelEl) {
    const parts = calSelectedIso.split("-").map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    dayLabelEl.textContent = calSelectedIso === todayIso
      ? `Today · ${d.toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" })}`
      : d.toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  }

  if (pinnedEl) {
    const dayFlights = flightsByDate.get(calSelectedIso) || [];
    const flightToShow = dayFlights[0] || (calSelectedIso === todayIso ? getPinnedFlight() : null);
    pinnedEl.innerHTML = renderFlightAccent(flightToShow, false);
  }

  if (agendaEl) {
    if (!cal.configured) {
      agendaEl.innerHTML = `<div class="muted" style="font-size:12px">No .ics feed configured. Add one in Feeds.</div>`;
    } else if (!cal.ok && cal.error) {
      agendaEl.innerHTML = `<div class="muted" style="font-size:12px">${escapeHtml(cal.error)}</div>`;
    } else {
      agendaEl.innerHTML = renderAgendaRows(eventsByDate.get(calSelectedIso) || [], 30, false, "Nothing scheduled");
    }
  }

  const listEl = document.getElementById("flight-saved-list");
  if (!listEl) return;
  const items = Array.isArray(liveData.flights) && liveData.flights.length
    ? liveData.flights
    : getTrackedFlights();
  if (!items.length) {
    listEl.innerHTML = `<div class="muted" style="font-size:12px">No flights tracked. Add a flight number above to pin it on top of your Calendar.</div>`;
    return;
  }
  listEl.innerHTML = items
    .map((f, idx) => {
      const info = describeFlightState(f);
      const st = f.status;
      const meta = info.ok
        ? `${f.flight} · ${st.dep_iata} → ${st.arr_iata} · ${f.date} · ${info.timeVal || "--:--"}${info.gateOrBelt ? ` · ${info.gateOrBelt}` : ""} · ${st.status_desc || st.status_text}`
        : `${f.flight} · ${f.date} · ${info.isToday ? "Checking FlightStats..." : formatFlightDayBadge(f.date, false)}`;
      return `
        <div class="commute-dest-card">
          <div class="commute-dest-left">
            <input
              class="commute-name-input"
              type="text"
              value="${escapeHtml(f.title || "")}"
              placeholder="${escapeHtml(f.flight)} (tap to add title)"
              aria-label="Flight title"
              onchange="renameTrackedFlight(${idx}, this.value)"
            />
            <div class="commute-dest-meta">
              <span>${escapeHtml(meta)}</span>
            </div>
          </div>
          <div class="commute-dest-right">
            <span class="cal-flight-pill ${info.pillClass}">${escapeHtml(info.shortPill)}</span>
            <button class="commute-remove-btn" title="Remove" aria-label="Remove flight" onclick="removeTrackedFlight(${idx})">✕</button>
          </div>
        </div>
      `;
    })
    .join("");
}

// --- Network Speed & Latency (imported from ./js/features/network.js) ---

// --- Customizable Widget Grid Engine ---
const DEFAULT_LANDSCAPE = [
  { id: 1, type: "spotify",    c: 1, r: 1, cs: 4, rs: 2 },
  { id: 2, type: "polestar",   c: 5, r: 1, cs: 2, rs: 4 },
  { id: 3, type: "printables", c: 1, r: 3, cs: 2, rs: 2 },
  { id: 4, type: "bambu",      c: 3, r: 3, cs: 1, rs: 2 },
  { id: 5, type: "pihole",     c: 4, r: 3, cs: 1, rs: 2 },
];

const DEFAULT_PORTRAIT = [
  { id: 1, type: "polestar",   c: 1, r: 1, cs: 4, rs: 2 },
  { id: 2, type: "spotify",    c: 1, r: 3, cs: 4, rs: 1 },
  { id: 3, type: "printables", c: 1, r: 4, cs: 2, rs: 2 },
  { id: 4, type: "bambu",      c: 3, r: 4, cs: 2, rs: 1 },
  { id: 5, type: "pihole",     c: 3, r: 5, cs: 2, rs: 1 },
];

function transferWidgets(sourceList, targetMode) {
  const { cols, rows } = gridDims(targetMode);
  const occupied = Array.from({ length: rows + 1 }, () => Array(cols + 1).fill(false));

  function canPlace(c, r, cs, rs) {
    if (c < 1 || r < 1 || c + cs - 1 > cols || r + rs - 1 > rows) return false;
    for (let rr = r; rr < r + rs; rr++) {
      for (let cc = c; cc < c + cs; cc++) {
        if (occupied[rr][cc]) return false;
      }
    }
    return true;
  }

  function markPlaced(c, r, cs, rs) {
    for (let rr = r; rr < r + rs; rr++) {
      for (let cc = c; cc < c + cs; cc++) {
        occupied[rr][cc] = true;
      }
    }
  }

  function findSlot(cs, rs) {
    for (let r = 1; r <= rows - rs + 1; r++) {
      for (let c = 1; c <= cols - cs + 1; c++) {
        if (canPlace(c, r, cs, rs)) return { c, r };
      }
    }
    return null;
  }

  const ordered = [...(sourceList || [])].sort((a, b) => a.r - b.r || a.c - b.c);
  const placed = [];

  for (const w of ordered) {
    let targetCs = Math.min(w.cs, cols);
    let targetRs = Math.min(w.rs, rows);
    if (targetMode === "portrait" && w.type === "polestar" && w.cs === 2 && w.rs >= 2) {
      targetCs = 4;
      targetRs = 2;
    } else if (targetMode === "landscape" && w.type === "polestar" && w.cs === 4 && w.rs === 2) {
      targetCs = 2;
      targetRs = 4;
    }

    /** @type {import("./js/types.d.ts").WidgetConfig | null} */
    let chosen = null;
    for (let tryCs = targetCs; tryCs >= 1 && !chosen; tryCs--) {
      for (let tryRs = targetRs; tryRs >= 1 && !chosen; tryRs--) {
        const slot = findSlot(tryCs, tryRs);
        if (slot) {
          chosen = { id: w.id, type: w.type, c: slot.c, r: slot.r, cs: tryCs, rs: tryRs };
        }
      }
    }

    if (chosen) {
      markPlaced(chosen.c, chosen.r, chosen.cs, chosen.rs);
      placed.push(chosen);
    }
  }

  return placed;
}

function layoutStorageKey() {
  return `mm_widgets_v2_${orientationMode}`;
}
function loadWidgets() {
  try {
    const raw = localStorage.getItem(layoutStorageKey());
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return JSON.parse(JSON.stringify(orientationMode === "portrait" ? DEFAULT_PORTRAIT : DEFAULT_LANDSCAPE));
}
function saveWidgets(list) {
  localStorage.setItem(layoutStorageKey(), JSON.stringify(list));
}

let editMode = false;
let dragging = false;
/** @type {any} */
let dragStart = null;
/** @type {any} */
let selection = null;
/** @type {any} */
let widgetDrag = null;
let widgetsByMode = {
  landscape: null,
  portrait: null,
};

function currentWidgets() {
  if (!widgetsByMode[orientationMode]) {
    widgetsByMode[orientationMode] = loadWidgets();
  }
  return widgetsByMode[orientationMode];
}

let spotifyMorphMode = localStorage.getItem("mm_spotify_morph_mode") || "auto"; // "minimized" | "maximized" | "auto"
if (!["minimized", "maximized", "auto"].includes(spotifyMorphMode)) spotifyMorphMode = "auto";
let spotifyMorphActive = false;
/** @type {any} */
let spotifyMorphGraceTimer = null;
let spotifyMorphGraceSec = 0;
const SPOTIFY_MORPH_GRACE_TOTAL = 10;

function setSpotifyMorphMode(mode) {
  if (!["minimized", "maximized", "auto"].includes(mode)) return;
  spotifyMorphMode = mode;
  localStorage.setItem("mm_spotify_morph_mode", mode);
  evaluateSpotifyMorph(liveData.spotify);
  refreshWidgetsOfType("spotify");
}

function cycleSpotifyMorphMode() {
  const order = ["minimized", "maximized", "auto"];
  setSpotifyMorphMode(order[(order.indexOf(spotifyMorphMode) + 1) % order.length]);
}

const WIDGET_MORPH_META = {
  minimized: {
    title: "Minimized (normal grid)",
    icon: `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="2"/><line x1="2" y1="8" x2="14" y2="8"/></svg>`,
  },
  maximized: {
    title: "Maximized (expanded stage)",
    icon: `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><line x1="7" y1="2.5" x2="7" y2="13.5"/></svg>`,
  },
  auto: {
    title: "Auto (expands on trigger)",
    icon: `<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1.5l1.45 3.85L13.3 6.8l-3.85 1.45L8 12.1 6.55 8.25 2.7 6.8l3.85-1.45L8 1.5zm4.5 8.5l.75 1.95 1.95.75-1.95.75-.75 1.95-.75-1.95-1.95-.75 1.95-.75.75-1.95z"/></svg>`,
  },
};

function renderMorphModeBtn(mode, handlerName) {
  const meta = WIDGET_MORPH_META[mode] || { title: "Switch layout mode", icon: "✦" };
  return `<button type="button" class="chip sp-morph-mode-btn mode-${mode}" title="${meta.title}" aria-label="${meta.title}" onclick="event.stopPropagation(); ${handlerName}()">${meta.icon}</button>`;
}

function renderSpotifyMorphModeBtn() {
  return renderMorphModeBtn(spotifyMorphMode, "cycleSpotifyMorphMode");
}

function toggleWidgetActionDock(btn) {
  const dock = btn && btn.closest(".widget-action-dock");
  if (!dock) return;
  const willOpen = !dock.classList.contains("is-open");
  qsa(".widget-action-dock.is-open").forEach((d) => {
    if (d !== dock) d.classList.remove("is-open");
  });
  dock.classList.toggle("is-open", willOpen);
}

document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element) || !e.target.closest(".widget-action-dock")) {
    qsa(".widget-action-dock.is-open").forEach((d) => d.classList.remove("is-open"));
  }
});

async function refreshWidgetWithSpin(btn, fn) {
  if (btn) btn.classList.add("spinning");
  try {
    await fn();
  } finally {
    if (btn && btn.isConnected) btn.classList.remove("spinning");
  }
}

/**
 * Render an inconspicuous slide-out action pill for widget headers.
 * Actions: { kind: "refresh" | "morph" | "expand" | "reset3d", title?, onclick?, mode?, handler? }
 */
function renderWidgetActionDock(actions) {
  if (editMode || !actions || !actions.length) return "";
  const icons = {
    refresh: `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.67"/><path d="M13.5 2.5v2.75h-2.75"/></svg>`,
    expand: `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2.5h3.5V6M6 13.5H2.5V10M13.5 2.5L9.5 6.5M2.5 13.5l4-4"/></svg>`,
  };
  const buttonsHtml = actions
    .map((a) => {
      if (a.kind === "morph") {
        const segBtns = ["minimized", "maximized", "auto"]
          .map((m) => {
            const meta = WIDGET_MORPH_META[m];
            const activeCls = a.mode === m ? ` is-active mode-${m}` : "";
            return `<button type="button" class="widget-action-btn${activeCls}" title="${escapeHtml(meta.title)}" aria-label="${escapeHtml(meta.title)}" onclick="event.stopPropagation(); ${a.handler}('${m}')">${meta.icon}</button>`;
          })
          .join("");
        const sizeBtn = a.widgetType
          ? `<button type="button" class="widget-action-btn" title="Morphed size" aria-label="Morphed size" onclick="event.stopPropagation(); openMorphSizePopover('${a.widgetType}', this)"><svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="2"/><line x1="2" y1="8" x2="14" y2="8"/><line x1="8" y1="2" x2="8" y2="14"/></svg></button>`
          : "";
        return `<div class="widget-action-morph-seg">${segBtns}</div>${sizeBtn}`;
      }
      const icon = icons[a.kind] || "";
      const title = escapeHtml(a.title || "");
      return `<button type="button" class="widget-action-btn" title="${title}" aria-label="${title}" onclick="event.stopPropagation(); ${a.onclick}">${icon}</button>`;
    })
    .join("");
  return `
    <div class="widget-action-dock" onclick="event.stopPropagation()">
      <div class="widget-action-pill">
        <div class="widget-action-tray">${buttonsHtml}</div>
        <button type="button" class="widget-action-trigger" title="Widget actions" aria-label="Widget actions" onclick="event.stopPropagation(); toggleWidgetActionDock(this)">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="12.5" cy="8" r="1.25"/></svg>
        </button>
      </div>
    </div>
  `;
}

let polestarMorphMode = localStorage.getItem("mm_polestar_morph_mode") || "auto";
if (!["minimized", "maximized", "auto"].includes(polestarMorphMode)) polestarMorphMode = "auto";
let polestarMorphActive = false;
let polestarLowThreshold = Number(localStorage.getItem("mm_polestar_threshold") || 20);
if (Number.isNaN(polestarLowThreshold) || polestarLowThreshold < 5 || polestarLowThreshold > 50) {
  polestarLowThreshold = 20;
}

function setPolestarMorphMode(mode) {
  if (!["minimized", "maximized", "auto"].includes(mode)) return;
  polestarMorphMode = mode;
  localStorage.setItem("mm_polestar_morph_mode", mode);
  evaluatePolestarMorph(liveData.polestar);
  refreshWidgetsOfType("polestar");
}

function cyclePolestarMorphMode() {
  const order = ["minimized", "maximized", "auto"];
  setPolestarMorphMode(order[(order.indexOf(polestarMorphMode) + 1) % order.length]);
}

function setPolestarThreshold(val) {
  const n = Math.max(5, Math.min(50, Number(val) || 20));
  polestarLowThreshold = n;
  localStorage.setItem("mm_polestar_threshold", String(n));
  const slider = getInput("ps-modal-threshold");
  const label = document.getElementById("ps-modal-threshold-val");
  if (slider && Number(slider.value) !== n) slider.value = String(n);
  if (label) label.textContent = `${n}%`;
  evaluatePolestarMorph(liveData.polestar);
  refreshWidgetsOfType("polestar");
}

function evaluatePolestarMorph(ps) {
  if (editMode) return;
  const hasCard = currentWidgets().some((w) => w.type === "polestar");
  if (!hasCard) {
    if (polestarMorphActive) {
      polestarMorphActive = false;
      morphGridWithFlip();
    }
    return;
  }

  let nextActive = false;
  if (polestarMorphMode === "maximized") {
    nextActive = true;
  } else if (polestarMorphMode === "auto") {
    const connected = ps && ps.connected;
    const pct = connected && ps.battery_pct != null ? Number(ps.battery_pct) : null;
    nextActive = Boolean(connected && pct != null && pct <= polestarLowThreshold && ps.charging_status !== "Charging");
  }

  if (nextActive !== polestarMorphActive) {
    polestarMorphActive = nextActive;
    morphGridWithFlip();
  }
}

function clearSpotifyMorphGrace() {
  if (spotifyMorphGraceTimer) {
    clearInterval(spotifyMorphGraceTimer);
    spotifyMorphGraceTimer = null;
  }
  spotifyMorphGraceSec = 0;
}

function updateHeroMorphPill() {
  const bar = document.getElementById("spotify-morph-stage-bar");
  if (!bar) return;
  if (!spotifyMorphActive || editMode) {
    bar.style.display = "none";
    bar.classList.remove("active", "maximized", "reverting");
    bar.innerHTML = "";
    return;
  }
  bar.style.display = "block";
  if (spotifyMorphMode === "maximized") {
    bar.classList.remove("reverting", "active");
    bar.classList.add("maximized");
    bar.innerHTML = "";
    return;
  }
  if (spotifyMorphGraceTimer) {
    const pct = Math.max(0, Math.min(1, spotifyMorphGraceSec / SPOTIFY_MORPH_GRACE_TOTAL));
    const rightClip = ((1 - pct) * 100).toFixed(1);
    bar.classList.remove("active", "maximized");
    bar.classList.add("reverting");
    bar.innerHTML = `<span class="stage-bar-progress" style="clip-path:inset(0 ${rightClip}% 0 0)"></span>`;
  } else {
    bar.classList.remove("reverting", "maximized");
    bar.classList.add("active");
    bar.innerHTML = "";
  }
}

function rectsOverlap(a, b) {
  return (
    a.c < b.c + b.cs &&
    a.c + a.cs > b.c &&
    a.r < b.r + b.rs &&
    a.r + a.rs > b.r
  );
}

function buildAnchoredMorphedLayout(base, targetWidget, targetCs, targetRs) {
  if (!targetWidget) return base;
  const { cols, rows } = gridDims();
  const cs = Math.min(cols, targetCs);
  const rs = Math.min(rows, targetRs);
  const newC = targetWidget.c + cs - 1 <= cols ? targetWidget.c : Math.max(1, cols - cs + 1);
  const newR = targetWidget.r + rs - 1 <= rows ? targetWidget.r : Math.max(1, rows - rs + 1);
  const expanded = { ...targetWidget, c: newC, r: newR, cs, rs };

  const occupied = Array.from({ length: rows + 1 }, () => Array(cols + 1).fill(false));
  const mark = (w) => {
    for (let r = w.r; r < w.r + w.rs; r++) {
      for (let c = w.c; c < w.c + w.cs; c++) {
        if (r >= 1 && r <= rows && c >= 1 && c <= cols) occupied[r][c] = true;
      }
    }
  };
  const canFit = (c, r, wCs, wRs) => {
    if (c < 1 || r < 1 || c + wCs - 1 > cols || r + wRs - 1 > rows) return false;
    for (let rr = r; rr < r + wRs; rr++) {
      for (let cc = c; cc < c + wCs; cc++) {
        if (occupied[rr][cc]) return false;
      }
    }
    return true;
  };
  const findSpot = (wCs, wRs) => {
    for (let r = 1; r <= rows - wRs + 1; r++) {
      for (let c = 1; c <= cols - wCs + 1; c++) {
        if (canFit(c, r, wCs, wRs)) return { c, r, cs: wCs, rs: wRs };
      }
    }
    return null;
  };

  mark(expanded);
  const morphed = [expanded];
  const displaced = [];

  for (const w of base) {
    if (w.id === targetWidget.id) continue;
    if (!rectsOverlap(w, expanded) && canFit(w.c, w.r, w.cs, w.rs)) {
      mark(w);
      morphed.push(w);
    } else {
      displaced.push(w);
    }
  }

  // Pack displaced widgets into any remaining empty grid space
  for (const w of displaced) {
    const candidates = [
      [Math.min(cols, w.cs), Math.min(rows, w.rs)],
      [Math.min(2, cols), Math.min(2, rows)],
      [Math.min(2, cols), 1],
      [1, Math.min(2, rows)],
      [1, 1],
    ];
    for (const [tryCs, tryRs] of candidates) {
      const spot = findSpot(tryCs, tryRs);
      if (spot) {
        const placed = { ...w, ...spot };
        mark(placed);
        morphed.push(placed);
        break;
      }
    }
  }

  return morphed;
}

let lastCalendarMorphKey = "none";

function getCalendarMorphTarget(baseWidget) {
  if (!baseWidget) return null;
  const f = getPinnedFlight();
  const diff = f ? flightDayDelta(f.date) : 999;
  if (diff < 0 || diff > 5) return null;
  const isPort = orientationMode === "portrait";
  const targetCs = isPort ? 4 : Math.max(baseWidget.cs, diff === 0 ? 3 : 2);
  const targetRs = Math.max(baseWidget.rs, 2);
  if (targetCs <= baseWidget.cs && targetRs <= baseWidget.rs) return null;
  return { cs: targetCs, rs: targetRs, key: diff === 0 ? "today" : "future" };
}

function evaluateCalendarMorph() {
  if (editMode) return;
  const calWidget = currentWidgets().find((w) => w.type === "calendar");
  const target = getCalendarMorphTarget(calWidget);
  const nextKey = target ? `${target.key}:${target.cs}x${target.rs}` : "none";
  if (nextKey !== lastCalendarMorphKey) {
    lastCalendarMorphKey = nextKey;
    morphGridWithFlip();
  }
}

function displayedWidgets() {
  const base = currentWidgets();
  if (editMode) return base;

  const isPort = orientationMode === "portrait";
  const psWidget = polestarMorphActive ? base.find((w) => w.type === "polestar") : null;
  const spWidget = spotifyMorphActive ? base.find((w) => w.type === "spotify") : null;

  if (psWidget && (polestarMorphMode === "maximized" || !spWidget || spotifyMorphMode !== "maximized")) {
    const span = getEffectiveMorphSpan("polestar", isPort);
    return buildAnchoredMorphedLayout(base, psWidget, span.cs, span.rs);
  }
  if (spWidget) {
    const span = getEffectiveMorphSpan("spotify", isPort);
    return buildAnchoredMorphedLayout(base, spWidget, span.cs, span.rs);
  }

  const calWidget = base.find((w) => w.type === "calendar");
  const calTarget = getCalendarMorphTarget(calWidget);
  if (calWidget && calTarget) {
    return buildAnchoredMorphedLayout(base, calWidget, calTarget.cs, calTarget.rs);
  }
  return base;
}

function shrinkSpotifyMorphNow() {
  clearSpotifyMorphGrace();
  if (!spotifyMorphActive) return;
  spotifyMorphActive = false;
  updateHeroMorphPill();
  morphGridWithFlip();
}

function evaluateSpotifyMorph(sp) {
  if (editMode) return;
  const hasSpotifyCard = currentWidgets().some((w) => w.type === "spotify");
  if (!hasSpotifyCard) {
    clearSpotifyMorphGrace();
    if (spotifyMorphActive) {
      spotifyMorphActive = false;
      updateHeroMorphPill();
      renderGrid();
    }
    return;
  }

  if (spotifyMorphMode === "minimized") {
    clearSpotifyMorphGrace();
    if (spotifyMorphActive) {
      spotifyMorphActive = false;
      updateHeroMorphPill();
      morphGridWithFlip();
    } else {
      updateHeroMorphPill();
    }
    return;
  }

  if (spotifyMorphMode === "maximized") {
    clearSpotifyMorphGrace();
    if (!spotifyMorphActive) {
      spotifyMorphActive = true;
      updateHeroMorphPill();
      morphGridWithFlip();
    } else {
      updateHeroMorphPill();
    }
    return;
  }

  const isPlaying = Boolean(sp && sp.connected && sp.playing);
  if (isPlaying) {
    clearSpotifyMorphGrace();
    if (!spotifyMorphActive) {
      spotifyMorphActive = true;
      updateHeroMorphPill();
      morphGridWithFlip();
    } else {
      updateHeroMorphPill();
    }
    return;
  }

  if (spotifyMorphActive && !spotifyMorphGraceTimer) {
    spotifyMorphGraceSec = SPOTIFY_MORPH_GRACE_TOTAL;
    updateHeroMorphPill();
    spotifyMorphGraceTimer = setInterval(() => {
      spotifyMorphGraceSec -= 1;
      if (spotifyMorphGraceSec <= 0) {
        shrinkSpotifyMorphNow();
      } else {
        updateHeroMorphPill();
      }
    }, 1000);
  }
}

function morphGridWithFlip() {
  const grid = document.getElementById("widget-grid");
  if (!grid) return;
  const gridRect = grid.getBoundingClientRect();
  const firstRects = new Map();
  const prevTiles = qsa(".widget-tile", grid);

  prevTiles.forEach((el) => {
    const id = el.dataset.widgetId;
    if (id) firstRects.set(id, el.getBoundingClientRect());
  });

  const nextIds = new Set(displayedWidgets().map((w) => String(w.id)));
  /** @type {HTMLElement[]} */
  const exitingClones = [];
  prevTiles.forEach((el) => {
    const id = el.dataset.widgetId;
    if (id && !nextIds.has(id)) {
      const r = firstRects.get(id);
      if (!r) return;
      const clone = /** @type {HTMLElement} */ (el.cloneNode(true));
      clone.classList.add("widget-exiting-clone");
      clone.style.top = `${r.top - gridRect.top}px`;
      clone.style.left = `${r.left - gridRect.left}px`;
      clone.style.width = `${r.width}px`;
      clone.style.height = `${r.height}px`;
      exitingClones.push(clone);
    }
  });

  renderGrid();

  exitingClones.forEach((clone) => grid.appendChild(clone));

  const dur = 480;
  qsa(".widget-tile", grid).forEach((el) => {
    const id = el.dataset.widgetId;
    const first = id ? firstRects.get(id) : null;
    if (first) {
      const last = el.getBoundingClientRect();
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      const sx = last.width > 0 ? first.width / last.width : 1;
      const sy = last.height > 0 ? first.height / last.height : 1;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || Math.abs(sx - 1) > 0.02 || Math.abs(sy - 1) > 0.02) {
        el.style.transformOrigin = "top left";
        el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
        el.style.transition = "none";
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            el.style.transition = `transform ${dur}ms cubic-bezier(0.22, 1, 0.36, 1)`;
            el.style.transform = "";
            setTimeout(() => {
              el.style.transformOrigin = "";
              el.style.transition = "";
            }, dur + 30);
          });
        });
      }
    } else {
      el.classList.add("widget-morph-enter");
    }
  });

  requestAnimationFrame(() => {
    exitingClones.forEach((clone) => clone.classList.add("fade-out"));
  });
  setTimeout(() => {
    exitingClones.forEach((clone) => clone.remove());
  }, dur + 40);
}

function toggleEditMode(on) {
  editMode = on;
  if (editMode) {
    clearSpotifyMorphGrace();
    spotifyMorphActive = false;
    polestarMorphActive = false;
    updateHeroMorphPill();
  }
  selection = null;
  document.getElementById("edit-toolbar")?.classList.toggle("open", editMode);
  const cornerActions = document.getElementById("corner-actions");
  if (cornerActions) cornerActions.classList.toggle("hidden-mode", editMode);
  if (!editMode) {
    document.getElementById("picker-bar")?.classList.remove("open");
  }
  renderGrid();
  if (!editMode) {
    if (liveData.spotify) evaluateSpotifyMorph(liveData.spotify);
    if (liveData.polestar) evaluatePolestarMorph(liveData.polestar);
  }
}

function clearWidgets() {
  widgetsByMode[orientationMode] = [];
  saveWidgets([]);
  selection = null;
  renderGrid();
}

function resetPreset() {
  const def = orientationMode === "portrait" ? DEFAULT_PORTRAIT : DEFAULT_LANDSCAPE;
  widgetsByMode[orientationMode] = JSON.parse(JSON.stringify(def));
  saveWidgets(widgetsByMode[orientationMode]);
  selection = null;
  renderGrid();
}

function isCellOccupied(c, r, excludeId = null) {
  return currentWidgets().some(
    (w) => w.id !== excludeId && c >= w.c && c < w.c + w.cs && r >= w.r && r < w.r + w.rs
  );
}

function canPlaceRect(c, r, cs, rs, excludeId = null) {
  const { cols, rows } = gridDims();
  if (c < 1 || r < 1 || c + cs - 1 > cols || r + rs - 1 > rows) return false;
  for (let rr = r; rr < r + rs; rr++) {
    for (let cc = c; cc < c + cs; cc++) {
      if (isCellOccupied(cc, rr, excludeId)) return false;
    }
  }
  return true;
}

function pointerToGridCell(clientX, clientY) {
  const grid = document.getElementById("widget-grid");
  if (!grid) return { c: 1, r: 1 };
  const rect = grid.getBoundingClientRect();
  const { cols, rows } = gridDims();
  const relX = Math.max(0, Math.min(rect.width - 1, clientX - rect.left));
  const relY = Math.max(0, Math.min(rect.height - 1, clientY - rect.top));
  const c = Math.max(1, Math.min(cols, Math.floor((relX / rect.width) * cols) + 1));
  const r = Math.max(1, Math.min(rows, Math.floor((relY / rect.height) * rows) + 1));
  return { c, r };
}

function updateWidgetDropPreview() {
  const grid = document.getElementById("widget-grid");
  if (!grid) return;
  let preview = document.getElementById("grid-drop-preview");
  if (!widgetDrag) {
    if (preview) preview.remove();
    return;
  }
  if (!preview) {
    preview = document.createElement("div");
    preview.id = "grid-drop-preview";
    grid.appendChild(preview);
  }
  preview.className = widgetDrag.valid ? "grid-drop-preview" : "grid-drop-preview invalid";
  preview.style.gridColumn = `${widgetDrag.targetC} / span ${widgetDrag.targetCs}`;
  preview.style.gridRow = `${widgetDrag.targetR} / span ${widgetDrag.targetRs}`;
}

function isInSelection(c, r) {
  if (!selection) return false;
  const minC = Math.min(selection.c1, selection.c2), maxC = Math.max(selection.c1, selection.c2);
  const minR = Math.min(selection.r1, selection.r2), maxR = Math.max(selection.r1, selection.r2);
  return c >= minC && c <= maxC && r >= minR && r <= maxR;
}

function placeSelectedWidget(type) {
  if (!selection) return;
  const c = Math.min(selection.c1, selection.c2);
  const r = Math.min(selection.r1, selection.r2);
  const cs = Math.abs(selection.c2 - selection.c1) + 1;
  const rs = Math.abs(selection.r2 - selection.r1) + 1;

  // Prevent overlapping existing widgets
  const list = currentWidgets();
  for (let rr = r; rr < r + rs; rr++) {
    for (let cc = c; cc < c + cs; cc++) {
      if (isCellOccupied(cc, rr)) {
        alert("Selection overlaps an existing widget.");
        return;
      }
    }
  }
  list.push({ id: Date.now(), type, c, r, cs, rs });
  saveWidgets(list);
  selection = null;
  renderGrid();
}

function removeWidget(id) {
  widgetsByMode[orientationMode] = currentWidgets().filter((w) => w.id !== id);
  saveWidgets(widgetsByMode[orientationMode]);
  renderGrid();
}

function renderGrid() {
  const grid = document.getElementById("widget-grid");
  if (!grid) return;
  grid.innerHTML = "";
  const { cols, rows } = gridDims();

  if (editMode) {
    for (let r = 1; r <= rows; r++) {
      for (let c = 1; c <= cols; c++) {
        if (isCellOccupied(c, r)) continue;
        const slot = document.createElement("div");
        const sel = isInSelection(c, r);
        slot.className = sel ? "grid-slot selected" : "grid-slot";
        slot.style.gridColumn = `${c} / span 1`;
        slot.style.gridRow = `${r} / span 1`;
        slot.textContent = sel ? "✓" : "+";
        slot.onpointerdown = (e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          e.preventDefault();
          dragging = true;
          dragStart = { c, r };
          selection = { c1: c, r1: r, c2: c, r2: r };
          renderGrid();
        };
        grid.appendChild(slot);
      }
    }
  }

  for (const w of displayedWidgets()) {
    const tile = document.createElement("div");
    tile.className = "widget-tile";
    tile.dataset.widgetId = String(w.id);
    tile.dataset.widgetType = w.type;
    tile.style.gridColumn = `${w.c} / span ${w.cs}`;
    tile.style.gridRow = `${w.r} / span ${w.rs}`;
    populateWidgetContent(tile, w);
    if (editMode) {
      tile.onpointerdown = (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (!(e.target instanceof Element) || e.target.closest(".widget-remove, .widget-resize-handle, .widget-action-dock")) return;
        e.preventDefault();
        const cell = pointerToGridCell(e.clientX, e.clientY);
        widgetDrag = {
          mode: "move",
          widgetId: w.id,
          grabOffsetC: cell.c - w.c,
          grabOffsetR: cell.r - w.r,
          targetC: w.c,
          targetR: w.r,
          targetCs: w.cs,
          targetRs: w.rs,
          valid: true,
        };
        tile.classList.add("dragging-widget");
        updateWidgetDropPreview();
      };
      const handle = document.createElement("div");
      handle.className = "widget-resize-handle";
      handle.title = "Drag to resize";
      handle.textContent = "↘";
      handle.onpointerdown = (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        widgetDrag = {
          mode: "resize",
          widgetId: w.id,
          baseC: w.c,
          baseR: w.r,
          targetC: w.c,
          targetR: w.r,
          targetCs: w.cs,
          targetRs: w.rs,
          valid: true,
        };
        tile.classList.add("resizing-widget");
        updateWidgetDropPreview();
      };
      tile.appendChild(handle);
    }
    grid.appendChild(tile);
  }

  const picker = document.getElementById("picker-bar");
  if (picker) {
    if (editMode && selection) {
      const cs = Math.abs(selection.c2 - selection.c1) + 1;
      const rs = Math.abs(selection.r2 - selection.r1) + 1;
      const selInfo = document.getElementById("sel-info");
      if (selInfo) selInfo.textContent = `Selected ${cs}×${rs}`;
      picker.classList.add("open");
    } else {
      picker.classList.remove("open");
    }
  }
}

function refreshWidgetsOfType(type) {
  qsa(`.widget-tile[data-widget-type="${type}"]`).forEach((tile) => {
    const id = Number(tile.dataset.widgetId);
    const w = displayedWidgets().find((item) => item.id === id);
    if (w) populateWidgetContent(tile, w);
  });
}

/** @type {any} */
let widgetLyricsState = {
  key: "",
  loading: false,
  synced: [],
  plain: "",
  activeIdx: -1,
};

async function ensureWidgetLyrics(sp) {
  if (!sp || !sp.track || sp.track === "Nothing playing") return;
  const key = `${sp.track}|${sp.artist}|${sp.album}`;
  if (widgetLyricsState.key === key) return;
  /** @type {any} */
  const nextLyricsState = { key, loading: true, synced: [], plain: "", activeIdx: -1 };
  widgetLyricsState = nextLyricsState;
  try {
    const qs = new URLSearchParams({
      track: sp.track || "",
      artist: sp.artist || "",
      album: sp.album || "",
      duration_ms: String(sp.duration_ms || 0),
    });
    const res = await fetch(`/api/spotify/lyrics?${qs.toString()}`);
    const data = await res.json();
    if (widgetLyricsState.key !== key) return;
    widgetLyricsState.loading = false;
    if (data.ok && data.synced_lyrics) {
      widgetLyricsState.synced = parseLrc(data.synced_lyrics);
    } else if (data.ok && data.plain_lyrics) {
      widgetLyricsState.plain = data.plain_lyrics;
    }
    refreshWidgetsOfType("spotify");
  } catch (e) {
    if (widgetLyricsState.key === key) {
      widgetLyricsState.loading = false;
      refreshWidgetsOfType("spotify");
    }
  }
}

function getWidgetLyricActiveIdx(posMs) {
  const lines = widgetLyricsState.synced;
  if (!lines.length) return -1;
  const sp = liveData.spotify;
  const offset = sp ? (getLyricsOffsetMap()[getLyricsOffsetKey(sp)] || 0) : 0;
  const targetMs = posMs + offset;
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (targetMs >= lines[i].ms) idx = i;
    else break;
  }
  return idx;
}

function renderWidgetLyricsHtml(sp) {
  if (!spotifyMorphActive || !sp || !sp.track || sp.track === "Nothing playing") return "";
  ensureWidgetLyrics(sp);
  if (widgetLyricsState.loading) {
    return `<div class="spotify-morph-lyrics"><div class="muted" style="font-size:12px">Loading lyrics…</div></div>`;
  }
  if (widgetLyricsState.synced.length) {
    const activeIdx = getWidgetLyricActiveIdx(getSpotifyProgressMs());
    widgetLyricsState.activeIdx = activeIdx;
    return `
      <div class="spotify-morph-lyrics">
        <div class="spotify-morph-lyrics-head">Synced Lyrics</div>
        <div class="spotify-morph-lyrics-lines" id="spotify-morph-lyrics-lines">
          ${widgetLyricsState.synced
            .map((l, idx) => {
              const cls = idx === activeIdx ? "active" : idx < activeIdx ? "past" : "upcoming";
              return `<button type="button" class="spotify-morph-lyric-line ${cls}" data-idx="${idx}" onclick="event.stopPropagation(); seekDiscoTo(${l.ms})">${escapeHtml(l.text)}</button>`;
            })
            .join("")}
        </div>
      </div>
    `;
  }
  if (widgetLyricsState.plain) {
    return `
      <div class="spotify-morph-lyrics">
        <div class="spotify-morph-lyrics-head">Lyrics</div>
        <div class="spotify-morph-lyrics-plain">${escapeHtml(widgetLyricsState.plain)}</div>
      </div>
    `;
  }
  return `<div class="spotify-morph-lyrics"><div class="muted" style="font-size:12px">No lyrics available for this track</div></div>`;
}

function updateWidgetKaraokeLines(posMs) {
  if (!spotifyMorphActive || !widgetLyricsState.synced.length) return;
  const nextIdx = getWidgetLyricActiveIdx(posMs);
  if (nextIdx === widgetLyricsState.activeIdx) return;
  widgetLyricsState.activeIdx = nextIdx;

  const container = document.getElementById("spotify-morph-lyrics-lines");
  if (!container) return;
  const lines = container.querySelectorAll(".spotify-morph-lyric-line");
  lines.forEach((el, idx) => {
    el.classList.toggle("active", idx === nextIdx);
    el.classList.toggle("past", idx < nextIdx);
    el.classList.toggle("upcoming", idx > nextIdx);
  });
  const activeEl = lines[nextIdx];
  if (activeEl) {
    activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

/** @type {any} */
let polestarChargersState = {
  key: "",
  fetchedAt: 0,
  loading: false,
  chargers: [],
  selectedIdx: 0,
  popoverOpen: false,
  lat: null,
  lon: null,
};

/** @type {{ lat: number | null, lon: number | null, zoom: number, userMoved: boolean }} */
let polestarMapView = {
  lat: null,
  lon: null,
  zoom: 16,
  userMoved: false,
};
/** @type {any} */
let polestarMapFetchTimer = null;

function getPolestarTargetCoords(ps) {
  if (ps && ps.latitude != null && ps.longitude != null) {
    return { lat: Number(ps.latitude), lon: Number(ps.longitude) };
  }
  const saved = getSavedLocation();
  if (saved) return { lat: saved.lat, lon: saved.lon };
  return { lat: null, lon: null };
}

function mapRadiusForZoom(zoom) {
  if (zoom <= 11) return 18;
  if (zoom === 12) return 10;
  if (zoom === 13) return 6;
  if (zoom === 14) return 3.5;
  return 2.0;
}

/**
 * @param {any} ps
 * @param {{ lat: number, lon: number } | null} [forceCenter]
 */
async function ensurePolestarChargers(ps, forceCenter = null) {
  const carCoords = getPolestarTargetCoords(ps);
  const target = forceCenter || carCoords;
  if (target.lat == null || target.lon == null || Number.isNaN(target.lat) || Number.isNaN(target.lon)) return;
  if (polestarMapView.lat == null || !polestarMapView.userMoved) {
    polestarMapView.lat = carCoords.lat;
    polestarMapView.lon = carCoords.lon;
  }
  const radiusKm = mapRadiusForZoom(polestarMapView.zoom);
  const key = `${target.lat.toFixed(3)},${target.lon.toFixed(3)},${radiusKm}`;
  const isStale = Date.now() - (polestarChargersState.fetchedAt || 0) >= 120_000;
  if (polestarChargersState.key === key && !isStale) return;
  const firstLoad = !polestarChargersState.chargers.length;
  polestarChargersState = {
    key,
    fetchedAt: Date.now(),
    loading: firstLoad,
    chargers: polestarChargersState.chargers,
    selectedIdx: polestarChargersState.selectedIdx || 0,
    popoverOpen: polestarChargersState.popoverOpen,
    lat: target.lat,
    lon: target.lon,
  };
  if (firstLoad) refreshWidgetsOfType("polestar");
  try {
    const res = await fetch(`/api/polestar/chargers?lat=${target.lat}&lon=${target.lon}&radius_km=${radiusKm}`, { headers: tomtomHeaders() });
    const data = await res.json();
    if (polestarChargersState.key !== key) return;
    polestarChargersState.loading = false;
    polestarChargersState.fetchedAt = Date.now();
    polestarChargersState.chargers = Array.isArray(data.chargers) ? data.chargers : [];
    if (!polestarMapView.userMoved && polestarChargersState.chargers.length) {
      const refDist = polestarChargersState.chargers[Math.min(2, polestarChargersState.chargers.length - 1)]?.distance_km ?? 1.5;
      polestarMapView.zoom = refDist <= 0.8 ? 16 : refDist <= 2.0 ? 15 : 14;
    }
    if (firstLoad) {
      if (polestarMapLibreState.map && document.getElementById("polestar-charger-map-gl")) {
        if (!polestarMapView.userMoved) {
          polestarMapLibreState.map.easeTo({ zoom: polestarMapView.zoom, duration: 220 });
        }
        syncPolestarMapLibreMarkers();
      } else {
        refreshWidgetsOfType("polestar");
      }
    } else {
      updatePolestarMapDom();
      if (polestarChargersState.popoverOpen) updatePolestarPopoverDom(null);
    }
  } catch (e) {
    if (polestarChargersState.key === key) {
      polestarChargersState.loading = false;
      refreshWidgetsOfType("polestar");
    }
  }
}

setInterval(() => {
  if (!polestarMorphActive || editMode) return;
  const homeActive = document.getElementById("screen-home")?.classList.contains("active");
  const mapOpen = Boolean(document.getElementById("polestar-charger-map"));
  if (!homeActive || !mapOpen) return;
  if (polestarMapView.lat != null && polestarMapView.lon != null) {
    ensurePolestarChargers(liveData.polestar, { lat: polestarMapView.lat, lon: polestarMapView.lon });
  }
}, 120_000);

/**
 * @param {number} idx
 * @param {HTMLElement | null} [badgeEl]
 */
function selectPolestarCharger(idx, badgeEl = null) {
  const prevRect = badgeEl ? badgeEl.getBoundingClientRect() : null;
  polestarChargersState.selectedIdx = idx;
  polestarChargersState.popoverOpen = true;
  updatePolestarMapDom();
  updatePolestarPopoverDom(prevRect);
}

function closePolestarChargerPopover() {
  polestarChargersState.popoverOpen = false;
  updatePolestarMapDom();
  updatePolestarPopoverDom(null);
}
window.closePolestarChargerPopover = closePolestarChargerPopover;

function latLonToTileXY(lat, lon, zoom) {
  const n = Math.pow(2, zoom);
  const x = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

function tileXYToLatLon(x, y, zoom) {
  const n = Math.pow(2, zoom);
  const lon = (x / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
  return { lat: (latRad * 180) / Math.PI, lon };
}

/** @type {any} */
let polestarZoomAnimId = null;
/** @type {any} */
let polestarMapLibreState = {
  map: null,
  container: null,
  carMarker: null,
  chargerMarkers: [],
  fallbackUsed: false,
  programmaticMove: false,
};

function polestarOsmRasterStyle() {
  return {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        attribution: "© OpenStreetMap",
      },
    },
    layers: [{ id: "osm", type: "raster", source: "osm" }],
  };
}

function polestarMapLibreStyle() {
  const key = getTomTomKey();
  if (!key) return { style: polestarOsmRasterStyle(), isOsm: true };
  const theme = document.documentElement.getAttribute("data-theme") || "";
  const isLight = theme === "daylight" || theme === "paper";
  const mapStyle = isLight ? "2/basic_street-light" : "2/basic_street-dark";
  return {
    style: `https://api.tomtom.com/style/1/style/22.2.1-9?key=${encodeURIComponent(key)}&map=${mapStyle}`,
    isOsm: false,
  };
}

function chargerPriceContext(list) {
  const prices = (list || [])
    .map((c) => c && typeof c.price_kwh === "number" ? c.price_kwh : null)
    .filter((p) => p !== null && Number.isFinite(p));
  if (!prices.length) return { count: 0, min: 0, max: 0, avg: 0 };
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
  return { count: prices.length, min, max, avg };
}

function chargerPriceInfo(c, ctx) {
  if (!c || typeof c.price_kwh !== "number" || !Number.isFinite(c.price_kwh)) return null;
  const p = c.price_kwh;
  const short = `€${p.toFixed(2)}`;
  const full = c.price_label || `${short}/kWh`;
  if (!ctx || ctx.count < 2 || ctx.max - ctx.min < 0.01) {
    return { tier: "mid", short, full, cmpText: "" };
  }
  let tier = "mid";
  if (p <= ctx.min + 0.015 || p <= ctx.avg * 0.93) tier = "cheap";
  else if (p >= ctx.avg * 1.08) tier = "high";

  let cmpText = "";
  if (p <= ctx.min + 0.004) {
    cmpText = "Cheapest nearby";
  } else if (ctx.avg > 0) {
    const pct = Math.round(((p - ctx.avg) / ctx.avg) * 100);
    if (pct <= -3) cmpText = `${pct}% vs area`;
    else if (pct >= 3) cmpText = `+${pct}% vs area`;
    else cmpText = "Area avg";
  }
  return { tier, short, full, cmpText };
}

function syncPolestarMapLibreMarkers() {
  const map = polestarMapLibreState.map;
  if (!map || !window.maplibregl) return;

  if (polestarMapLibreState.carMarker) {
    polestarMapLibreState.carMarker.remove();
    polestarMapLibreState.carMarker = null;
  }
  const car = getPolestarTargetCoords(liveData.polestar);
  if (car.lat != null && car.lon != null) {
    const el = document.createElement("div");
    el.className = "car-map-pin";
    el.title = "Polestar 2 Location";
    polestarMapLibreState.carMarker = new window.maplibregl.Marker({ element: el, anchor: "center" })
      .setLngLat([car.lon, car.lat])
      .addTo(map);
  }

  polestarMapLibreState.chargerMarkers.forEach((m) => m.remove());
  polestarMapLibreState.chargerMarkers = [];

  const list = polestarChargersState.chargers || [];
  const priceCtx = chargerPriceContext(list);
  const selIdx = Math.min(polestarChargersState.selectedIdx || 0, Math.max(0, list.length - 1));
  list.forEach((c, idx) => {
    const hasAvail = c.available != null && c.capacity != null;
    const dotColor = hasAvail ? (c.available > 0 ? "#4ade80" : "#f59e0b") : "#4ade80";
    const availLabel = hasAvail ? `${c.available}/${c.capacity}` : (c.capacity ? `${c.capacity}⚡` : "EV");
    const pInfo = chargerPriceInfo(c, priceCtx);
    const tierClass = pInfo ? `price-${pInfo.tier}` : "";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `charger-pin ${tierClass} ${idx === selIdx && polestarChargersState.popoverOpen ? "selected" : ""}`;
    btn.title = pInfo ? `${c.name || "EV Charger"} · ${pInfo.full}${pInfo.cmpText ? ` (${pInfo.cmpText})` : ""}` : (c.name || "EV Charger");
    btn.innerHTML = `<span class="pin-dot" style="background:${dotColor}"></span><span>${escapeHtml(availLabel)}</span>${pInfo ? `<span class="pin-price ${tierClass}">${escapeHtml(pInfo.short)}</span>` : ""}`;
    btn.onclick = (e) => {
      e.stopPropagation();
      selectPolestarCharger(idx, btn);
    };
    const marker = new window.maplibregl.Marker({ element: btn, anchor: "center" })
      .setLngLat([c.lon, c.lat])
      .addTo(map);
    polestarMapLibreState.chargerMarkers.push(marker);
  });
}

function mountPolestarMapLibre() {
  const container = document.getElementById("polestar-charger-map-gl");
  if (!container || !window.maplibregl) return;
  if (polestarMapLibreState.map && polestarMapLibreState.container === container) {
    polestarMapLibreState.map.resize();
    syncPolestarMapLibreMarkers();
    return;
  }
  if (polestarMapLibreState.map) {
    try { polestarMapLibreState.map.remove(); } catch {}
    polestarMapLibreState.map = null;
  }
  const car = getPolestarTargetCoords(liveData.polestar);
  const viewLat = polestarMapView.lat ?? car.lat;
  const viewLon = polestarMapView.lon ?? car.lon;
  if (viewLat == null || viewLon == null) return;

  polestarMapLibreState.fallbackUsed = false;
  polestarMapLibreState.programmaticMove = true;
  polestarMapLibreState.container = container;
  const styleInfo = polestarMapLibreStyle();
  container.classList.toggle("osm-fallback", styleInfo.isOsm);
  const map = new window.maplibregl.Map({
    container,
    style: styleInfo.style,
    center: [viewLon, viewLat],
    zoom: polestarMapView.zoom,
    minZoom: 10,
    maxZoom: 18,
    attributionControl: true,
    dragRotate: false,
    pitchWithRotate: false,
  });
  polestarMapLibreState.map = map;

  map.on("error", (ev) => {
    const status = ev?.error?.status;
    const fatal = !map.isStyleLoaded() || status === 401 || status === 403 || status === 404;
    if (fatal && !polestarMapLibreState.fallbackUsed && getTomTomKey()) {
      polestarMapLibreState.fallbackUsed = true;
      container.classList.add("osm-fallback");
      map.setStyle(polestarOsmRasterStyle());
    }
  });
  map.on("move", () => {
    if (polestarChargersState.popoverOpen) positionPolestarPopover();
  });
  map.on("moveend", () => {
    const c = map.getCenter();
    polestarMapView.lat = c.lat;
    polestarMapView.lon = c.lng;
    polestarMapView.zoom = map.getZoom();
    if (!polestarMapLibreState.programmaticMove) {
      polestarMapView.userMoved = true;
      scheduleChargersRefetch();
    }
    polestarMapLibreState.programmaticMove = false;
  });
  map.on("load", () => {
    syncPolestarMapLibreMarkers();
    if (polestarChargersState.popoverOpen) positionPolestarPopover();
  });
  syncPolestarMapLibreMarkers();
}

function setPolestarMapZoom(nextZoom) {
  polestarMapView.zoom = Math.max(11, Math.min(18, nextZoom));
  polestarMapView.userMoved = true;
  if (polestarMapLibreState.map) {
    polestarMapLibreState.map.zoomTo(polestarMapView.zoom, { duration: 180 });
    return;
  }
  updatePolestarMapDom();
  scheduleChargersRefetch();
}

function zoomPolestarMap(delta) {
  if (polestarMapLibreState.map) {
    const target = Math.max(10, Math.min(18, polestarMapLibreState.map.getZoom() + delta));
    polestarMapView.userMoved = true;
    polestarMapLibreState.map.zoomTo(target, { duration: 220 });
    return;
  }
  if (polestarZoomAnimId) cancelAnimationFrame(polestarZoomAnimId);
  const startZoom = polestarMapView.zoom;
  const targetZoom = Math.max(11, Math.min(18, startZoom + delta));
  const startTime = performance.now();
  const duration = 180;
  const step = (now) => {
    const t = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    polestarMapView.zoom = startZoom + (targetZoom - startZoom) * eased;
    polestarMapView.userMoved = true;
    updatePolestarMapDom();
    if (t < 1) {
      polestarZoomAnimId = requestAnimationFrame(step);
    } else {
      polestarZoomAnimId = null;
      scheduleChargersRefetch();
    }
  };
  polestarZoomAnimId = requestAnimationFrame(step);
}

function recenterPolestarMap() {
  const car = getPolestarTargetCoords(liveData.polestar);
  if (car.lat == null || car.lon == null) return;
  polestarMapView.lat = car.lat;
  polestarMapView.lon = car.lon;
  polestarMapView.zoom = 15.5;
  polestarMapView.userMoved = false;
  if (polestarMapLibreState.map) {
    polestarMapLibreState.programmaticMove = true;
    polestarMapLibreState.map.flyTo({ center: [car.lon, car.lat], zoom: 15.5, duration: 400 });
    ensurePolestarChargers(liveData.polestar, car);
    return;
  }
  updatePolestarMapDom();
  ensurePolestarChargers(liveData.polestar, car);
}

function scheduleChargersRefetch() {
  clearTimeout(polestarMapFetchTimer);
  polestarMapFetchTimer = setTimeout(() => {
    if (polestarMapView.lat != null && polestarMapView.lon != null) {
      ensurePolestarChargers(liveData.polestar, { lat: polestarMapView.lat, lon: polestarMapView.lon });
    }
  }, 280);
}

function startPolestarMapPan(ev) {
  if (ev.button !== 0 || ev.target.closest(".charger-pin, .charger-map-ctrl-btn")) return;
  ev.preventDefault();
  ev.stopPropagation();
  const mapEl = ev.currentTarget;
  const startX = ev.clientX;
  const startY = ev.clientY;
  const startCenter = latLonToTileXY(polestarMapView.lat, polestarMapView.lon, polestarMapView.zoom);
  mapEl.classList.add("panning");

  const onMove = (moveEv) => {
    const dxPx = moveEv.clientX - startX;
    const dyPx = moveEv.clientY - startY;
    const nextPt = tileXYToLatLon(
      startCenter.x - dxPx / 256,
      startCenter.y - dyPx / 256,
      polestarMapView.zoom
    );
    polestarMapView.lat = Math.max(-85, Math.min(85, nextPt.lat));
    polestarMapView.lon = nextPt.lon;
    polestarMapView.userMoved = true;
    updatePolestarMapDom();
  };

  const onUp = () => {
    mapEl.classList.remove("panning");
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    scheduleChargersRefetch();
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

function onPolestarMapWheel(ev) {
  ev.preventDefault();
  ev.stopPropagation();
  if (polestarZoomAnimId) {
    cancelAnimationFrame(polestarZoomAnimId);
    polestarZoomAnimId = null;
  }
  const raw = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
  const step = Math.max(-0.14, Math.min(0.14, -raw * (ev.ctrlKey ? 0.008 : 0.0022)));
  if (Math.abs(step) > 0.0005) {
    setPolestarMapZoom(polestarMapView.zoom + step);
  }
}

function polestarMapTileInfo(z, x, y) {
  const key = getTomTomKey();
  if (key) {
    const theme = document.documentElement.getAttribute("data-theme") || "";
    const style = theme === "daylight" || theme === "paper" ? "main" : "night";
    return {
      url: `https://api.tomtom.com/map/1/tile/basic/${style}/${z}/${x}/${y}.png?key=${encodeURIComponent(key)}`,
      isOsm: false,
    };
  }
  return {
    url: `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    isOsm: true,
  };
}

function polestarMapTileFallback(img, z, x, y) {
  if (!img || img.dataset.osmFallback) return;
  img.dataset.osmFallback = "1";
  img.classList.add("osm-tile");
  img.src = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  const attr = img.closest(".charger-map")?.querySelector(".charger-map-attr");
  if (attr) attr.textContent = "© OpenStreetMap";
}

function buildPolestarMapInnerHtml(viewLat, viewLon, zoom) {
  const car = getPolestarTargetCoords(liveData.polestar);
  const tileZ = Math.round(zoom);
  const scale = Math.pow(2, zoom - tileZ);
  const tileCenter = latLonToTileXY(viewLat, viewLon, tileZ);
  const center = latLonToTileXY(viewLat, viewLon, zoom);
  const baseTileX = Math.floor(tileCenter.x);
  const baseTileY = Math.floor(tileCenter.y);
  const fracX = (tileCenter.x - baseTileX) * 256;
  const fracY = (tileCenter.y - baseTileY) * 256;

  let innerTiles = "";
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const tx = baseTileX + dx;
      const ty = baseTileY + dy;
      const leftPx = (dx * 256 - fracX).toFixed(1);
      const topPx = (dy * 256 - fracY).toFixed(1);
      const tile = polestarMapTileInfo(tileZ, tx, ty);
      const cls = tile.isOsm ? "charger-map-tile osm-tile" : "charger-map-tile";
      const onErr = tile.isOsm ? "" : ` onerror="polestarMapTileFallback(this,${tileZ},${tx},${ty})"`;
      innerTiles += `<img class="${cls}" data-tile="${tileZ}/${tx}/${ty}" src="${tile.url}"${onErr} alt="" draggable="false" style="left:calc(50% + ${leftPx}px);top:calc(50% + ${topPx}px)" />`;
    }
  }
  const tilesHtml = `<div class="charger-map-tile-layer" data-z="${tileZ}" style="z-index:1;transform:scale(${scale.toFixed(4)})">${innerTiles}</div>`;

  let carPinHtml = "";
  if (car.lat != null && car.lon != null) {
    const carPt = latLonToTileXY(car.lat, car.lon, zoom);
    const carDx = ((carPt.x - center.x) * 256).toFixed(1);
    const carDy = ((carPt.y - center.y) * 256).toFixed(1);
    carPinHtml = `<div class="car-map-pin" style="left:calc(50% + ${carDx}px);top:calc(50% + ${carDy}px)" title="Polestar 2 Location"></div>`;
  }

  const list = polestarChargersState.chargers || [];
  const selIdx = Math.min(polestarChargersState.selectedIdx || 0, Math.max(0, list.length - 1));
  const pinsHtml = list
    .map((c, idx) => {
      const pt = latLonToTileXY(c.lat, c.lon, zoom);
      const dxPx = ((pt.x - center.x) * 256).toFixed(1);
      const dyPx = ((pt.y - center.y) * 256).toFixed(1);
      const hasAvail = c.available != null && c.capacity != null;
      const dotColor = hasAvail ? (c.available > 0 ? "#4ade80" : "#f59e0b") : "#4ade80";
      const label = hasAvail ? `${c.available}/${c.capacity}` : (c.capacity ? `${c.capacity}⚡` : "EV");
      return `<button type="button" class="charger-pin ${idx === selIdx && polestarChargersState.popoverOpen ? "selected" : ""}" style="left:calc(50% + ${dxPx}px);top:calc(50% + ${dyPx}px)" onclick="event.stopPropagation(); selectPolestarCharger(${idx}, this)" title="${escapeHtml(c.name)}"><span class="pin-dot" style="background:${dotColor}"></span>${escapeHtml(label)}</button>`;
    })
    .join("");

  return { tilesHtml, carPinHtml, pinsHtml, tileScale: scale };
}

function updatePolestarMapDom() {
  const mapEl = document.getElementById("polestar-charger-map");
  if (!mapEl || polestarMapView.lat == null || polestarMapView.lon == null) return;
  if (polestarMapLibreState.map && document.getElementById("polestar-charger-map-gl")) {
    syncPolestarMapLibreMarkers();
    if (polestarChargersState.popoverOpen) positionPolestarPopover();
    return;
  }
  const viewLat = polestarMapView.lat;
  const viewLon = polestarMapView.lon;
  const zoom = polestarMapView.zoom;
  const tileZ = Math.round(zoom);
  const scale = Math.pow(2, zoom - tileZ);
  const center = latLonToTileXY(viewLat, viewLon, tileZ);
  const baseTileX = Math.floor(center.x);
  const baseTileY = Math.floor(center.y);
  const fracX = (center.x - baseTileX) * 256;
  const fracY = (center.y - baseTileY) * 256;

  // Cross-fade LOD layers: keep previous tileZ layer underneath until active tileZ tiles finish loading
  const tilesLayer = mapEl.querySelector(".charger-map-tiles");
  if (tilesLayer) {
    // Drop any stale layers other than the current active layer and the new tileZ
    const allLayers = qsa(".charger-map-tile-layer", tilesLayer);
    let activeLayer = allLayers.find((l) => Number(l.dataset.z) === tileZ);
    allLayers.forEach((l) => {
      const lz = Number(l.dataset.z);
      if (lz === tileZ) return;
      // Keep at most one background layer; remove older ones
      if (l.dataset.role === "bg") {
        // Keep if it's the most recent other layer and we're creating a new one
        if (activeLayer) l.remove();
      } else {
        l.dataset.role = "bg";
        l.style.zIndex = "0";
      }
    });
    // Ensure at most one background layer exists
    const bgLayers = qsa('.charger-map-tile-layer[data-role="bg"]', tilesLayer);
    while (bgLayers.length > 1) {
      bgLayers.shift()?.remove();
    }
    // Reposition & rescale any remaining background layer to match current viewLat/viewLon/zoom
    qsa('.charger-map-tile-layer[data-role="bg"]', tilesLayer).forEach((bg) => {
      const bgZ = Number(bg.dataset.z);
      const bgScale = Math.pow(2, zoom - bgZ);
      bg.style.transform = `scale(${bgScale.toFixed(4)})`;
      const bgCenter = latLonToTileXY(viewLat, viewLon, bgZ);
      const bgBx = Math.floor(bgCenter.x);
      const bgBy = Math.floor(bgCenter.y);
      const bgFx = (bgCenter.x - bgBx) * 256;
      const bgFy = (bgCenter.y - bgBy) * 256;
      qsa(".charger-map-tile", bg).forEach((img) => {
        const parts = (img.dataset.tile || "").split("/");
        if (parts.length === 3) {
          const dx = Number(parts[1]) - bgBx;
          const dy = Number(parts[2]) - bgBy;
          img.style.left = `calc(50% + ${(dx * 256 - bgFx).toFixed(1)}px)`;
          img.style.top = `calc(50% + ${(dy * 256 - bgFy).toFixed(1)}px)`;
        }
      });
    });

    if (!activeLayer) {
      activeLayer = document.createElement("div");
      activeLayer.className = "charger-map-tile-layer";
      activeLayer.dataset.z = String(tileZ);
      activeLayer.style.zIndex = "1";
      tilesLayer.appendChild(activeLayer);
    }
    delete activeLayer.dataset.role;
    activeLayer.style.zIndex = "1";
    activeLayer.style.transform = `scale(${scale.toFixed(4)})`;

    const needed = new Map();
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const tx = baseTileX + dx;
        const ty = baseTileY + dy;
        const key = `${tileZ}/${tx}/${ty}`;
        needed.set(key, {
          tx,
          ty,
          left: `calc(50% + ${(dx * 256 - fracX).toFixed(1)}px)`,
          top: `calc(50% + ${(dy * 256 - fracY).toFixed(1)}px)`,
        });
      }
    }
    const existing = new Map();
    qsa(".charger-map-tile", activeLayer).forEach((img) => {
      const k = img.dataset.tile;
      if (!needed.has(k)) {
        img.remove();
      } else {
        existing.set(k, img);
      }
    });

    const checkCleanupBg = () => {
      if (!activeLayer) return;
      const imgs = /** @type {HTMLImageElement[]} */ (qsa(".charger-map-tile", activeLayer));
      if (imgs.length && imgs.every((im) => im.complete)) {
        setTimeout(() => {
          if (Math.round(polestarMapView.zoom) === tileZ) {
            qsa('.charger-map-tile-layer[data-role="bg"]', tilesLayer).forEach((bg) => bg.remove());
          }
        }, 380);
      }
    };

    needed.forEach((info, key) => {
      let img = existing.get(key);
      if (!img) {
        const tile = polestarMapTileInfo(tileZ, info.tx, info.ty);
        img = document.createElement("img");
        img.className = tile.isOsm ? "charger-map-tile osm-tile" : "charger-map-tile";
        img.dataset.tile = key;
        img.style.opacity = "0";
        img.onload = () => {
          requestAnimationFrame(() => {
            img.style.opacity = "1";
          });
          checkCleanupBg();
        };
        if (!tile.isOsm) {
          img.onerror = () => polestarMapTileFallback(img, tileZ, info.tx, info.ty);
        }
        img.src = tile.url;
        img.alt = "";
        img.draggable = false;
        activeLayer.appendChild(img);
      }
      img.style.left = info.left;
      img.style.top = info.top;
    });
    checkCleanupBg();
  }

  const pinsLayer = mapEl.querySelector(".charger-map-pins");
  if (pinsLayer) {
    const { carPinHtml, pinsHtml } = buildPolestarMapInnerHtml(viewLat, viewLon, zoom);
    pinsLayer.innerHTML = carPinHtml + pinsHtml;
  }
  if (polestarChargersState.popoverOpen) {
    positionPolestarPopover();
  }
}

function positionPolestarPopover() {
  const mapEl = document.getElementById("polestar-charger-map");
  const pop = document.getElementById("polestar-charger-popover");
  if (!mapEl || !pop || !polestarChargersState.popoverOpen) return;
  const list = polestarChargersState.chargers || [];
  const c = list[Math.min(polestarChargersState.selectedIdx || 0, Math.max(0, list.length - 1))];
  if (!c || polestarMapView.lat == null || polestarMapView.lon == null) return;

  const mapW = mapEl.clientWidth || 400;
  const mapH = mapEl.clientHeight || 300;
  let pinX, pinY;
  if (polestarMapLibreState.map && document.getElementById("polestar-charger-map-gl")) {
    const projected = polestarMapLibreState.map.project([c.lon, c.lat]);
    pinX = projected.x;
    pinY = projected.y;
  } else {
    const center = latLonToTileXY(polestarMapView.lat, polestarMapView.lon, polestarMapView.zoom);
    const pt = latLonToTileXY(c.lat, c.lon, polestarMapView.zoom);
    pinX = mapW / 2 + (pt.x - center.x) * 256;
    pinY = mapH / 2 + (pt.y - center.y) * 256;
  }

  const popW = pop.offsetWidth || 250;
  const popH = pop.offsetHeight || 112;
  const left = Math.max(10, Math.min(mapW - popW - 10, pinX - popW / 2));
  const top = Math.max(10, Math.min(mapH - popH - 10, pinY - popH / 2));
  pop.style.left = `${left.toFixed(1)}px`;
  pop.style.top = `${top.toFixed(1)}px`;
}

/** @param {DOMRect | null} [fromRect] */
function updatePolestarPopoverDom(fromRect = null) {
  const mapEl = document.getElementById("polestar-charger-map");
  if (!mapEl) return;
  let pop = document.getElementById("polestar-charger-popover");
  if (!polestarChargersState.popoverOpen) {
    if (pop) pop.remove();
    return;
  }
  const html = renderPolestarChargerPopover();
  if (!html) {
    if (pop) pop.remove();
    return;
  }
  const temp = document.createElement("div");
  temp.innerHTML = html.trim();
  const nextPop = /** @type {HTMLElement | null} */ (temp.firstElementChild);
  if (!nextPop) return;
  if (pop) pop.replaceWith(nextPop);
  else mapEl.appendChild(nextPop);
  pop = nextPop;
  positionPolestarPopover();

  if (fromRect && pop instanceof HTMLElement) {
    const pEl = pop;
    const last = pEl.getBoundingClientRect();
    const dx = fromRect.left + fromRect.width / 2 - (last.left + last.width / 2);
    const dy = fromRect.top + fromRect.height / 2 - (last.top + last.height / 2);
    const sx = Math.max(0.18, fromRect.width / Math.max(1, last.width));
    const sy = Math.max(0.2, fromRect.height / Math.max(1, last.height));
    pEl.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
    pEl.style.opacity = "0.55";
    pEl.style.transition = "none";
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        pEl.style.transition = "transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease";
        pEl.style.transform = "";
        pEl.style.opacity = "1";
      });
    });
  }
}

function fmtDurationMins(mins) {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

function renderPolestarChargerPopover() {
  if (!polestarChargersState.popoverOpen) return "";
  const list = polestarChargersState.chargers || [];
  const priceCtx = chargerPriceContext(list);
  const c = list[Math.min(polestarChargersState.selectedIdx || 0, Math.max(0, list.length - 1))];
  if (!c) return "";
  const hasAvail = c.available != null && c.capacity != null;
  const availClass = hasAvail && c.available === 0 ? "full" : "";
  const availText = hasAvail
    ? `${c.available}/${c.capacity} available`
    : (c.capacity ? `${c.capacity} stalls` : "Public EV");
  const pInfo = chargerPriceInfo(c, priceCtx);
  const opText = c.operator && c.operator !== c.name ? c.operator : "Public Charger";
  return `
    <div id="polestar-charger-popover" class="charger-popover" onclick="event.stopPropagation()">
      <div class="popover-head">
        <div class="popover-title">${escapeHtml(c.name)}</div>
        <button type="button" class="popover-close" onclick="event.stopPropagation(); closePolestarChargerPopover()" aria-label="Close">×</button>
      </div>
      <div class="popover-meta">
        <span class="avail-pill ${availClass}">${escapeHtml(availText)}</span>
        ${pInfo ? `<span class="price-pill price-${pInfo.tier}">${escapeHtml(pInfo.full)}${pInfo.cmpText ? ` · ${escapeHtml(pInfo.cmpText)}` : ""}</span>` : ""}
        ${c.power_kw ? `<span>${escapeHtml(c.power_kw)}</span>` : ""}
        <span class="muted">· ${c.distance_km.toFixed(2)} km</span>
      </div>
      <div class="popover-foot">
        <span class="muted">${escapeHtml(opText)}</span>
        <a class="maps-btn" href="https://www.google.com/maps/search/?api=1&query=${c.lat},${c.lon}" target="_blank" rel="noopener">Open in Maps ↗</a>
      </div>
    </div>
  `;
}

function renderPolestarChargersPanel(ps) {
  ensurePolestarChargers(ps);
  const car = getPolestarTargetCoords(ps);
  const viewLat = polestarMapView.lat ?? car.lat;
  const viewLon = polestarMapView.lon ?? car.lon;
  if (viewLat == null || viewLon == null) {
    return `<div class="charger-map-empty muted">Locating car…</div>`;
  }
  if (window.maplibregl) {
    return `
      <div id="polestar-charger-map" class="charger-map">
        <div id="polestar-charger-map-gl" class="charger-map-canvas"></div>
        <div class="charger-map-controls">
          <button type="button" class="charger-map-ctrl-btn" title="Zoom in" onclick="event.stopPropagation(); zoomPolestarMap(0.75)">+</button>
          <button type="button" class="charger-map-ctrl-btn" title="Zoom out" onclick="event.stopPropagation(); zoomPolestarMap(-0.75)">−</button>
          <button type="button" class="charger-map-ctrl-btn" title="Center on car" onclick="event.stopPropagation(); recenterPolestarMap()">⌖</button>
        </div>
        ${renderPolestarChargerPopover()}
      </div>
    `;
  }
  const { tilesHtml, carPinHtml, pinsHtml } = buildPolestarMapInnerHtml(viewLat, viewLon, polestarMapView.zoom);

  return `
    <div id="polestar-charger-map" class="charger-map" onpointerdown="startPolestarMapPan(event)" onwheel="onPolestarMapWheel(event)">
      <div class="charger-map-tiles" aria-hidden="true">${tilesHtml}</div>
      <div class="charger-map-pins">${carPinHtml}${pinsHtml}</div>
      <div class="charger-map-controls">
        <button type="button" class="charger-map-ctrl-btn" title="Zoom in" onclick="event.stopPropagation(); zoomPolestarMap(1)">+</button>
        <button type="button" class="charger-map-ctrl-btn" title="Zoom out" onclick="event.stopPropagation(); zoomPolestarMap(-1)">−</button>
        <button type="button" class="charger-map-ctrl-btn" title="Center on car" onclick="event.stopPropagation(); recenterPolestarMap()">⌖</button>
      </div>
      ${renderPolestarChargerPopover()}
      <span class="charger-map-attr">${getTomTomKey() ? "© TomTom" : "© OpenStreetMap"}</span>
    </div>
  `;
}

function positionPopoverAfterRender() {
  requestAnimationFrame(positionPolestarPopover);
}

function populateWidgetContent(tile, w) {
  const removeBtn = editMode
    ? `<button class="widget-remove" onclick="event.stopPropagation(); removeWidget(${w.id})">×</button>`
    : "";

  const header = (label, extra = "") => `
    <div class="widget-head">
      <span class="label">${label}</span>
      <div class="widget-head-extra">${extra}${removeBtn}</div>
    </div>
  `;

  if (w.type === "clock") {
    tile.innerHTML = `
      ${header("LOCAL TIME")}
      <div class="clock-body" style="margin:auto 0;min-width:0">
        <div><span class="w-clock-time" data-bind="hm">${liveData.hm}</span><span class="w-clock-sec" data-bind="sec">${liveData.sec}</span></div>
        <div class="w-clock-date" data-bind="date">${liveData.date}</div>
      </div>
      <div></div>
    `;
  } else if (w.type === "weather") {
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) openWeatherModal(); };
    const wData = liveData.weather || {};
    const warningPills = [];
    if (wData.rain_soon) {
      warningPills.push(`<span class="weather-pill rain">☔ ${escapeHtml(wData.rain_soon_time || "Rain")}</span>`);
    }
    if (wData.frost_risk) {
      warningPills.push(`<span class="weather-pill frost">❄ Frost</span>`);
    }
    const weatherDock = renderWidgetActionDock([
      { kind: "expand", title: "Hourly outlook", onclick: "openWeatherModal()" },
      { kind: "refresh", title: "Refresh weather", onclick: "refreshWidgetWithSpin(this, () => loadWeather())" },
    ]);
    tile.innerHTML = `
      ${header("WEATHER", `${warningPills.join("")}${weatherDock}`)}
      <div class="w-weather-body">
        <div class="w-weather-temp">${escapeHtml(wData.temp_c || "--°C")}</div>
        <div class="w-weather-meta">
          <div class="w-weather-desc muted">${escapeHtml(wData.description || "")}</div>
          <div class="w-weather-wind muted">Wind ${escapeHtml(wData.wind_kmh || "-- km/h")}</div>
        </div>
      </div>
      <div class="w-weather-foot muted">${escapeHtml(currentCityName())} · Tap for hourly outlook</div>
    `;
  } else if (w.type === "polestar") {
    const ps = liveData.polestar;
    const connected = ps && ps.connected;
    const title = connected && ps.model ? ps.model.toUpperCase() : "POLESTAR 2";
    const socPct = connected && ps.battery_pct != null ? Math.max(0, Math.min(100, Number(ps.battery_pct))) : 78;
    const isLowBattery = Boolean(connected && ps && ps.battery_pct != null && socPct <= 20 && ps.charger_connected !== true);
    const isChargeComplete = Boolean(
      connected && ps &&
      (ps.charging_status === "Complete" ||
        (ps.charger_connected === true &&
          !["Charging", "Scheduled", "Fault"].includes(ps.charging_status || "")))
    );

    tile.classList.remove("polestar-alert-low", "polestar-alert-complete");
    if (isLowBattery && ps?.charging_status !== "Charging") {
      tile.classList.add("polestar-alert-low");
    } else if (isChargeComplete) {
      tile.classList.add("polestar-alert-complete");
    }

    const socText = connected && ps?.battery_pct != null ? `${ps.battery_pct}% SoC` : "78% SoC";
    const rangeStr = connected && ps?.range_km != null ? `${ps.range_km} km range` : "342 km range";
    let locHtml = `<span class="muted">Demo Mode</span>`;
    if (connected && ps) {
      if (ps.latitude != null && ps.longitude != null) {
        const locLabel = ps.location_address || `${ps.latitude.toFixed(4)}, ${ps.longitude.toFixed(4)}`;
        locHtml = `<button class="polestar-loc-link" onclick="event.stopPropagation(); openPolestarMapModal()">📍 ${escapeHtml(locLabel)}</button>`;
      } else {
        locHtml = `<span class="muted">Connected</span>`;
      }
    }
    const odoHtml = connected && ps.odometer_km != null
      ? `<span class="polestar-odo">${escapeHtml(ps.odometer_km.toLocaleString())} km</span>`
      : "";

    let badgeText = "Demo · Connect";
    let badgeClass = "";
    if (connected) {
      if (ps.charging_status === "Charging") {
        const parts = ["Charging"];
        if (ps.charging_power_kw != null) parts.push(`${ps.charging_power_kw} kW`);
        if (ps.time_to_full_min) parts.push(`Ready at ${formatEtaTime(ps.time_to_full_min)}`);
        badgeText = parts.join(" · ");
      } else if (isLowBattery) {
        badgeText = "⚠ Low Battery";
        badgeClass = "low";
      } else if (isChargeComplete) {
        badgeText = "✓ Charged";
        badgeClass = "complete";
      } else {
        badgeText = ps.charging_status || "Connected";
      }
    }

    const colors = [
      { name: "Thunder", hex: "#768698" },
      { name: "Snow", hex: "#eef2f6" },
      { name: "Void", hex: "#262a30" },
      { name: "Midnight", hex: "#2e4a6c" },
      { name: "Jupiter", hex: "#b6a696" },
    ];
    const swatches = colors
      .map(
        (c) =>
          `<button class="swatch ${liveData.polestarColor === c.name ? "active" : ""}" style="background:${c.hex}" title="${c.name}" onclick="event.stopPropagation(); setPolestarColor('${c.name}')"></button>`
      )
      .join("");
    const socFillClass = isLowBattery ? "low" : isChargeComplete ? "complete" : "";
    const isLowThreshold = Boolean(connected && ps.battery_pct != null && socPct <= polestarLowThreshold);
    const polestarMorphDock = renderWidgetActionDock([
      { kind: "morph", mode: polestarMorphMode, handler: "setPolestarMorphMode", widgetType: "polestar" },
      { kind: "expand", title: "Polestar Details", onclick: "openPolestarModal()" },
      { kind: "refresh", title: "Refresh telemetry", onclick: "refreshWidgetWithSpin(this, () => refreshPolestar())" },
    ]);
    const polestarNormalDock = polestarMorphDock;

    if (polestarMorphActive && !editMode) {
      const stageClass = polestarMorphMode === "maximized" && !isLowThreshold ? "maximized" : "active";
      const odoShort = connected && ps.odometer_km != null ? `${ps.odometer_km.toLocaleString()} km` : "-- km";
      const plugText = connected ? (isChargeComplete ? "Charged" : (ps.charging_status || "Unplugged")) : "Demo";
      const locShort = connected && ps.location_address ? ps.location_address : currentCityName();
      const topStripHtml = `
        <div class="car-strip-head">
          <div class="car-strip-main">
            <span class="widget-title">${escapeHtml(title)}</span>
            <span class="car-morph-soc" style="${isLowThreshold ? "color:#fbbf24" : ""}">${socPct}%</span>
            <span class="muted" style="font-size:12px">· ${escapeHtml(rangeStr.replace(" range", ""))}</span>
            <span class="car-inline-status muted">· ${escapeHtml(plugText)}</span>
          </div>
          <div class="car-strip-meta">
            <span class="muted" style="font-size:11px">${escapeHtml(odoShort)}</span>
            <span class="muted" style="font-size:11px">·</span>
            <span class="muted car-strip-loc" title="${escapeHtml(locShort)}">${escapeHtml(locShort)}</span>
            ${polestarMorphDock}
          </div>
        </div>
        <div class="soc-bar-track" style="height:4px;margin:0"><div class="soc-bar-fill ${socFillClass}" style="width:${socPct}%"></div></div>
      `;
      const existingGl = tile.querySelector("#polestar-charger-map-gl");
      if (polestarMapLibreState.map && existingGl && polestarMapLibreState.container === existingGl) {
        const stripEl = tile.querySelector(".car-morph-top-strip");
        if (stripEl) stripEl.innerHTML = topStripHtml;
        const barEl = tile.querySelector(".spotify-morph-stage-bar");
        if (barEl) barEl.className = `spotify-morph-stage-bar ${stageClass}`;
        syncPolestarMapLibreMarkers();
        return;
      }
      tile.innerHTML = `
        <div class="car-morph-split">
          <div class="car-morph-top-strip">
            ${topStripHtml}
          </div>
          <div class="car-morph-right">
            ${renderPolestarChargersPanel(ps)}
          </div>
        </div>
        <div class="spotify-morph-stage-bar ${stageClass}"></div>
      `;
      if (polestarChargersState.popoverOpen) positionPopoverAfterRender();
      requestAnimationFrame(() => mountPolestarMapLibre());
      return;
    }

    const ext = connected && ps.exterior ? ps.exterior : null;
    const cli = connected && ps.climate ? ps.climate : null;
    const isPreheating = Boolean(cli && (cli.running_status === "on" || cli.running_status === "pending"));
    const isBatPre = Boolean(connected && ps.battery_preconditioning);
    const isOpenPart = (v) => v === "open" || v === "ajar";
    const openLabels = [];
    if (ext) {
      if (isOpenPart(ext.front_left_door)) openLabels.push("FL Door");
      if (isOpenPart(ext.front_right_door)) openLabels.push("FR Door");
      if (isOpenPart(ext.rear_left_door)) openLabels.push("RL Door");
      if (isOpenPart(ext.rear_right_door)) openLabels.push("RR Door");
      if (isOpenPart(ext.hood)) openLabels.push("Hood");
      if (isOpenPart(ext.tailgate)) openLabels.push("Trunk");
      if (isOpenPart(ext.sunroof)) openLabels.push("Sunroof");
      if ([ext.front_left_window, ext.front_right_window, ext.rear_left_window, ext.rear_right_window].some(isOpenPart)) {
        openLabels.push("Window");
      }
    }
    const lockPillHtml = ext && ext.central_lock !== "unknown"
      ? `<span class="ps-ext-pill ${ext.central_lock === "locked" ? "ok" : "open"}">${ext.central_lock === "locked" ? "Locked" : "Unlocked"}</span>`
      : "";
    const openAlertHtml = openLabels.length
      ? `<span class="ps-ext-pill open" title="${escapeHtml(openLabels.join(", "))}">${openLabels.length} Open</span>`
      : "";
    const dep = connected && ps.departure && Date.now() / 1000 <= ps.departure.target_unix + 600 ? ps.departure : null;
    const depTimeText = dep ? fmtDepartLabelFromUnix(dep.target_unix) : "";
    const stageBadges = [];
    if (dep) {
      stageBadges.push(
        `<span class="ps-ext-pill ${dep.mode === "immediate" ? "open" : "precond"}">${dep.mode === "immediate" ? `Leave ${escapeHtml(depTimeText)}` : `Ready ${escapeHtml(depTimeText)}`}</span>`
      );
    }
    if (isPreheating) stageBadges.push(`<span class="ps-ext-pill open">Heating${cli.target_temp_c ? ` ${Math.round(cli.target_temp_c)}°C` : ""}</span>`);
    if (isBatPre) stageBadges.push(`<span class="ps-ext-pill precond">Battery Precond</span>`);
    if (ext && isOpenPart(ext.rear_left_door)) stageBadges.push(`<span class="ps-ext-pill open">RL Open</span>`);
    if (ext && isOpenPart(ext.rear_right_door)) stageBadges.push(`<span class="ps-ext-pill open">RR Open</span>`);
    if (ext && isOpenPart(ext.tailgate)) stageBadges.push(`<span class="ps-ext-pill open">Trunk Open</span>`);

    const preheatWaveSvg = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 14c-1.5-2 1.5-4 0-6"/><path d="M12 14c-1.5-2 1.5-4 0-6"/><path d="M16 14c-1.5-2 1.5-4 0-6"/><path d="M5 18h14"/></svg>`;
    const carBusy = isPolestarCommandBusy();
    const preheatLabel = carBusy
      ? (commuteDepartBusy && commuteDepartPendingLabel ? commuteDepartPendingLabel : "Waiting…")
      : (polestarClimateRetryLabel || (isPreheating ? "Heating" : "Preheat"));
    const preheatIconHtml = carBusy ? `<span class="commute-spinner" aria-hidden="true"></span>` : preheatWaveSvg;
    const preheatBtnHtml = connected
      ? `<button type="button" class="ps-preheat-pill ${isPreheating ? "active" : ""}${carBusy ? " busy" : ""}${!carBusy && polestarClimateRetryLabel ? " ps-retry" : ""}" ${carBusy ? "disabled aria-busy=\"true\"" : ""} onclick="event.stopPropagation(); togglePolestarPreheat()" title="Preheat cabin">${preheatIconHtml}<span>${escapeHtml(preheatLabel)}</span></button>`
      : "";

    const batPrePillHtml = isBatPre
      ? `<span class="ps-ext-pill precond">Battery Precond</span>`
      : "";

    tile.innerHTML = `
      ${header(title, `${batPrePillHtml}${lockPillHtml}${openAlertHtml}<button class="charge-badge ${badgeClass}" style="border:none;cursor:pointer" onclick="event.stopPropagation(); openPolestarModal()">${escapeHtml(badgeText)}</button>${polestarNormalDock}`)}
      <div class="polestar-body">
        <div class="polestar-visual">
          <div class="w-polestar-img polestar-stage">${stageBadges.length ? `<div class="ps-stage-badges">${stageBadges.join("")}</div>` : ""}<canvas class="polestar-3d-canvas" style="width:100%;height:100%;display:block"></canvas><button type="button" class="polestar-3d-reset-btn" title="Reset 3D view" aria-label="Reset 3D view" onclick="event.stopPropagation(); resetPolestarView(this)">↺</button></div>
          <div class="polestar-colors">
            <span class="muted">${escapeHtml(liveData.polestarColor)}</span>
            <div class="swatches">${swatches}</div>
          </div>
        </div>
        <div class="polestar-telemetry">
          <div class="polestar-soc-group">
            <div class="polestar-foot">
              <strong class="${isLowBattery ? "polestar-soc-low" : ""}">${escapeHtml(socText)}</strong>
              <span class="polestar-range">${escapeHtml(rangeStr)}</span>
            </div>
            <div class="soc-bar-track"><div class="soc-bar-fill ${socFillClass}" style="width:${socPct}%"></div></div>
          </div>
          <div class="polestar-meta">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0">
              <div style="min-width:0;overflow:hidden;text-overflow:ellipsis">${locHtml}</div>
              ${preheatBtnHtml}
            </div>
            ${odoHtml}
          </div>
        </div>
      </div>
    `;
    const canvas = tile.querySelector(".polestar-3d-canvas");
    if (canvas && window.Polestar3DViewer) {
      if (tile._polestar3d) tile._polestar3d.destroy();
      tile._polestar3d = new window.Polestar3DViewer(canvas, liveData.polestarColor, currentPolestarEnv());
    }
  } else if (w.type === "spotify") {
    const sp = liveData.spotify;
    if (!sp || !sp.connected) {
      const showInput = !sp || !sp.configured;
      tile.innerHTML = `
        ${header("SPOTIFY")}
        <div class="spotify-setup">
          <span class="muted" style="font-size:12px">Connect Spotify for Now Playing &amp; controls</span>
          <div class="spotify-setup-actions">
            ${showInput ? `<input id="spotify-client-id" type="text" placeholder="Spotify Client ID" onclick="event.stopPropagation()" />` : ""}
            <button class="btn-success" onclick="event.stopPropagation(); connectSpotify()">Connect</button>
          </div>
        </div>
      `;
    } else {
      ensureSpotifyQuickPlaylists();
      const hasTrack = Boolean(sp.track && sp.track.trim() && sp.track !== "Nothing playing");
      const spDur = sp.duration_ms || 0;
      const pct = spDur > 0 ? Math.min(100, ((sp.progress_ms || 0) / spDur) * 100) : 0;
      const eqHtml = hasTrack
        ? `<span class="spotify-eq ${sp.playing ? "" : "paused"}" aria-hidden="true"><span></span><span></span><span></span><span></span></span>`
        : "";
      const subParts = [];
      if (sp.artist) subParts.push(escapeHtml(sp.artist));
      else if (!hasTrack) subParts.push("Start Spotify on any device");
      const nextLine = hasTrack && sp.next_track
        ? `<div class="spotify-subline"><span class="sp-next-label">Next:</span> ${escapeHtml(sp.next_track)}${sp.next_artist ? " · " + escapeHtml(sp.next_artist) : ""}</div>`
        : "";
      const deviceBadge = sp.device_name
        ? `<span class="sp-device-dot">● ${escapeHtml(sp.device_name)}</span>`
        : "";

      const playlists = (spotifyPlaylistsCache || []).slice(0, 4);
      const quickPlayHtml = playlists.length
        ? `
          <div class="spotify-quick-play">
            <div class="spotify-qp-label">Quick Play</div>
            <div class="spotify-qp-list">
              ${playlists
                .map((p) => {
                  const icon = p.id === "__liked__" ? "♥" : "♫";
                  const arg = escapeHtml(p.uri || p.id);
                  return `<button class="spotify-qp-btn ${p.id === "__liked__" ? "liked" : ""}" onclick="event.stopPropagation(); playQuickPlaylist('${arg}')" title="${escapeHtml(p.name)}"><span class="spotify-qp-name">${icon} ${escapeHtml(p.name)}</span><span class="spotify-qp-play">▶</span></button>`;
                })
                .join("")}
            </div>
          </div>
        `
        : "";

      const spotifyDock = renderWidgetActionDock([
        { kind: "morph", mode: spotifyMorphMode, handler: "setSpotifyMorphMode", widgetType: "spotify" },
        { kind: "expand", title: "Full Spotify View", onclick: "openDiscoMode()" },
        { kind: "refresh", title: "Refresh Spotify", onclick: "refreshWidgetWithSpin(this, () => loadSpotifyStatus())" },
      ]);

      if (spotifyMorphActive) {
        const artHtml = hasTrack && sp.album_art
          ? `<img class="spotify-morph-art" src="${sp.album_art}" alt="" />`
          : `<div class="spotify-morph-art spotify-art-placeholder" aria-hidden="true">♫</div>`;
        const nextFooter = hasTrack && sp.next_track
          ? `Up Next: ${escapeHtml(sp.next_track)}${sp.next_artist ? " — " + escapeHtml(sp.next_artist) : ""}`
          : hasTrack ? "Queue synced" : "Start Spotify on any device";
        tile.innerHTML = `
          <div class="spotify-ambient-glow" aria-hidden="true"></div>
          <div class="spotify-morph-split">
            <div class="spotify-morph-left">
              <div class="spotify-morph-top">
                <span class="sp-device-pill">● ${escapeHtml(sp.device_name || "Spotify Connect")}</span>
                <div style="display:flex;align-items:center;gap:6px">
                  ${spotifyDock}
                </div>
              </div>
              <div class="spotify-morph-hero">
                ${artHtml}
                <div class="spotify-morph-track">${escapeHtml(sp.track || "Nothing playing")}</div>
                <div class="muted spotify-morph-artist">${hasTrack ? `${escapeHtml(sp.artist || "")}${sp.album ? " · " + escapeHtml(sp.album) : ""}` : "Ready on Spotify Connect"}</div>
              </div>
              ${hasTrack ? `
              <div class="spotify-morph-bottom">
                <div class="spotify-scrub-row">
                  <span class="spotify-pos-time">${fmtMs(sp.progress_ms)}</span>
                  <input
                    type="range"
                    class="spotify-scrubber"
                    min="0"
                    max="${Math.max(1, sp.duration_ms || 0)}"
                    value="${Math.min(sp.progress_ms || 0, Math.max(1, sp.duration_ms || 0))}"
                    style="--pct:${pct.toFixed(1)}%"
                    onclick="event.stopPropagation()"
                    onmousedown="event.stopPropagation()"
                    oninput="event.stopPropagation(); onSpotifyScrubInput(this)"
                    onchange="event.stopPropagation(); onSpotifyScrubCommit(this)"
                  />
                  <span class="spotify-dur-time">${fmtMs(sp.duration_ms)}</span>
                </div>
                <div class="spotify-morph-transport">
                  <button class="chip sp-sec-btn ${sp.shuffle_state ? "is-on" : ""}" title="Shuffle" onclick="event.stopPropagation(); toggleDiscoShuffle()">⇄</button>
                  <button class="ctrl-btn" onclick="event.stopPropagation(); spotifyControl('prev')">⏮</button>
                  <button class="ctrl-btn primary" onclick="event.stopPropagation(); spotifyControl('${sp.playing ? "pause" : "play"}')">${sp.playing ? "⏸" : "▶"}</button>
                  <button class="ctrl-btn" onclick="event.stopPropagation(); spotifyControl('next')">⏭</button>
                  <button class="chip sp-sec-btn ${discoTrackLiked ? "is-liked" : ""}" title="Save to Liked Songs" onclick="event.stopPropagation(); toggleDiscoLike()">${discoTrackLiked ? "♥" : "♡"}</button>
                </div>
              </div>
              ` : `<div></div>`}
            </div>
            <div class="spotify-morph-right">
              ${hasTrack ? renderWidgetLyricsHtml(sp) : `<div class="spotify-morph-lyrics"><div class="spotify-morph-lyrics-head">Synced Lyrics</div><div class="muted" style="font-size:13px;margin:auto 0">Play a song on any Spotify device to see live lyrics here.</div></div>`}
              <div class="spotify-morph-footer muted">${nextFooter}</div>
            </div>
          </div>
          <div id="spotify-morph-stage-bar" class="spotify-morph-stage-bar" style="display:none"></div>
        `;
        applySpotifyTileColors(tile, sp.album_art || "");
        updateHeroMorphPill();
        const activeLyric = tile.querySelector(".spotify-morph-lyric-line.active");
        if (activeLyric) activeLyric.scrollIntoView({ block: "center" });
        return;
      }

      tile.innerHTML = `
        <div class="spotify-ambient-glow" aria-hidden="true"></div>
        <div class="spotify-head-mini">
          <div class="spotify-head-left">
            <span class="widget-title">SPOTIFY ${eqHtml}</span>
            ${deviceBadge}
          </div>
          <div class="spotify-head-right">
            ${spotifyDock}
            ${removeBtn}
          </div>
        </div>
        <div class="spotify-player">
          <div class="spotify-top-row">
            <div class="spotify-left">
              ${
                hasTrack && sp.album_art
                  ? `<img class="spotify-art" src="${sp.album_art}" alt="" />`
                  : `<div class="spotify-art spotify-art-placeholder" aria-hidden="true">♫</div>`
              }
              <div class="spotify-meta">
                <div class="spotify-title-row">
                  <span class="dot-online" style="background:${sp.playing ? "#34d399" : "#64748b"}"></span>
                  <span class="spotify-track">${escapeHtml(sp.track || "Nothing playing")}</span>
                </div>
                <div class="muted spotify-artist">${subParts.join(" · ")}</div>
                ${nextLine}
              </div>
            </div>
            <div class="spotify-actions-wrap">
              ${
                hasTrack
                  ? `
                  <button class="chip sp-sec-btn ${sp.shuffle_state ? "is-on" : ""}" title="Shuffle" onclick="event.stopPropagation(); toggleDiscoShuffle()">⇄</button>
                  <div class="spotify-controls">
                    <button class="ctrl-btn" onclick="event.stopPropagation(); spotifyControl('prev')">⏮</button>
                    <button class="ctrl-btn primary" onclick="event.stopPropagation(); spotifyControl('${sp.playing ? "pause" : "play"}')">${sp.playing ? "⏸" : "▶"}</button>
                    <button class="ctrl-btn" onclick="event.stopPropagation(); spotifyControl('next')">⏭</button>
                  </div>
                  <button class="chip sp-sec-btn ${discoTrackLiked ? "is-liked" : ""}" title="Save to Liked Songs" onclick="event.stopPropagation(); toggleDiscoLike()">${discoTrackLiked ? "♥" : "♡"}</button>
                  `
                  : ""
              }
            </div>
          </div>
          ${
            hasTrack
              ? `
              <div class="spotify-scrub-row">
                <span class="spotify-pos-time">${fmtMs(sp.progress_ms)}</span>
                <input
                  type="range"
                  class="spotify-scrubber"
                  min="0"
                  max="${Math.max(1, sp.duration_ms || 0)}"
                  value="${Math.min(sp.progress_ms || 0, Math.max(1, sp.duration_ms || 0))}"
                  style="--pct:${pct.toFixed(1)}%"
                  onclick="event.stopPropagation()"
                  onmousedown="event.stopPropagation()"
                  oninput="event.stopPropagation(); onSpotifyScrubInput(this)"
                  onchange="event.stopPropagation(); onSpotifyScrubCommit(this)"
                />
                <span class="spotify-dur-time">${fmtMs(sp.duration_ms)}</span>
              </div>
              `
              : ""
          }
          ${renderWidgetLyricsHtml(sp)}
          ${quickPlayHtml}
        </div>
      `;
      applySpotifyTileColors(tile, hasTrack ? sp.album_art || "" : "");
    }
  } else if (w.type === "bambu") {
    const b = liveData.bambu;
    const online = b && b.online;
    const printing = online && b.gcode_state === "RUNNING";
    const pct = printing && b.progress_pct != null ? Math.max(0, Math.min(100, Number(b.progress_pct))) : 0;
    const statusText = online
      ? (printing ? `Printing ${pct}%` : b.gcode_state)
      : "Offline";
    const trays = (online && Array.isArray(b.trays) && b.trays.length)
      ? b.trays.slice(0, 4).map((t) => `<span class="bambu-ams-dot" style="background:${escapeHtml(t.color || "#64748b")}" title="${escapeHtml(t.material || "Filament")}"></span>`).join("")
      : `<span class="bambu-ams-dot" style="background:#fb923c"></span><span class="bambu-ams-dot" style="background:#e2e8f0"></span><span class="bambu-ams-dot" style="background:#38bdf8"></span><span class="bambu-ams-dot" style="background:#334155"></span>`;
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) openBambuModal(); };
    tile.innerHTML = `
      ${header((b && b.model ? b.model : "Bambu Lab").toUpperCase(), `<span class="fit-badge ${online ? "ok" : "warn"}">${online ? "● Online" : "● Offline"}</span>`)}
      <div class="bambu-center">
        <div class="bambu-status">${escapeHtml(statusText)}</div>
        ${printing ? `<div class="bambu-progress-track"><div class="bambu-progress-fill" style="width:${pct}%"></div></div>` : ""}
      </div>
      <div class="bambu-foot">
        <div class="bambu-ams-dots" title="AMS Lite">${trays}</div>
        <div class="bambu-temps muted">${online && b ? `${(b.nozzle_temp ?? 0).toFixed(0)}° / ${(b.bed_temp ?? 0).toFixed(0)}°` : "Tap to scan"}</div>
      </div>
    `;
  } else if (w.type === "pihole") {
    const rawPct = parseFloat(String(liveData.pihole.blocked_pct).replace("%", "")) || 0;
    const clampedPct = Math.max(0, Math.min(100, rawPct));
    const dashOffset = (88 * (1 - clampedPct / 100)).toFixed(1);
    tile.innerHTML = `
      ${header("PI-HOLE DNS", `<span class="live-dot"></span>`)}
      <div class="pihole-ring-row">
        <svg class="pihole-donut" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="14" fill="none" stroke="rgba(148,163,184,0.18)" stroke-width="4"></circle>
          <circle cx="18" cy="18" r="14" fill="none" stroke="#34d399" stroke-width="4" stroke-dasharray="88" stroke-dashoffset="${dashOffset}" stroke-linecap="round"></circle>
        </svg>
        <div style="min-width:0">
          <div class="pihole-pct">${escapeHtml(liveData.pihole.blocked_pct)}</div>
          <div class="pihole-sub muted">Blocked</div>
        </div>
      </div>
      <div class="pihole-queries muted">${escapeHtml(liveData.pihole.total_queries)} queries today</div>
    `;
  } else if (w.type === "calendar") {
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) openCalendarModal(); };
    const pinned = getPinnedFlight();
    const todayEvents = getCalendarEventsForDay(0);
    const tomorrowEvents = getCalendarEventsForDay(1);
    const calState = liveData.calendar || {};
    const isExpanded = w.rs >= 2;
    const isFullStrip = w.cs >= 4 && w.rs === 1;
    const isCompact = w.cs === 1 && w.rs === 1;

    const info = pinned ? describeFlightState(pinned) : null;
    const badgeHtml = info
      ? `<span class="cal-flight-pill ${info.pillClass}">${escapeHtml(isCompact ? info.shortPill : (info.ok ? (pinned.status.status_desc || info.statusLabel) : info.shortPill))}</span>`
      : `<span class="cal-flight-pill future">${calState.configured ? `${todayEvents.length} TODAY` : "SETUP"}</span>`;

    const agendaBody = (maxToday, maxTmrw, compact) => {
      if (!calState.configured) {
        return `<div class="muted" style="font-size:11px">Add .ics feed in Feeds</div>`;
      }
      if (isCompact) {
        return pinned
          ? renderAgendaRows(todayEvents, 2, true, "No events today")
          : `
            <div class="cal-sec-label">Today</div>
            ${renderAgendaRows(todayEvents, 2, true, "Clear")}
            <div class="cal-sec-label" style="margin-top:4px">Tomorrow</div>
            ${renderAgendaRows(tomorrowEvents, 1, true, "Clear")}
          `;
      }
      if (!isExpanded && pinned) {
        return renderAgendaRows(todayEvents, maxToday, compact, "No events today");
      }
      if (!isExpanded && !pinned && w.cs >= 2) {
        return `
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:start">
            <div>
              <div class="cal-sec-label">Today</div>
              ${renderAgendaRows(todayEvents, 3, true, "Clear")}
            </div>
            <div style="border-left:1px solid var(--border);padding-left:10px">
              <div class="cal-sec-label">Tomorrow</div>
              ${renderAgendaRows(tomorrowEvents, 3, true, "Clear")}
            </div>
          </div>
        `;
      }
      return `
        <div class="cal-cols">
          <div style="min-width:0">
            <div class="cal-sec-label">Today</div>
            ${renderAgendaRows(todayEvents, maxToday, compact, "Clear")}
          </div>
          <div class="cal-tomorrow-col" style="min-width:0">
            <div class="cal-sec-label">Tomorrow</div>
            ${renderAgendaRows(tomorrowEvents, maxTmrw, compact, "Clear")}
          </div>
        </div>
      `;
    };

    const calendarDock = renderWidgetActionDock([
      { kind: "expand", title: "Calendar details", onclick: "openCalendarModal()" },
      { kind: "refresh", title: "Refresh calendar & flights", onclick: "refreshWidgetWithSpin(this, () => Promise.all([loadCalendar(true), loadFlights(true)]))" },
    ]);

    if (isFullStrip && pinned) {
      tile.innerHTML = `
        ${header("CALENDAR", `${badgeHtml}${calendarDock}`)}
        <div style="display:grid;grid-template-columns:4fr 4fr 4fr;gap:12px;align-items:center;flex:1;min-height:0">
          ${renderFlightAccent(pinned, false)}
          <div style="border-left:1px solid var(--border);padding-left:10px">
            <div class="cal-sec-label">Today</div>
            ${renderAgendaRows(todayEvents, 2, true, "Clear")}
          </div>
          <div style="border-left:1px solid var(--border);padding-left:10px">
            <div class="cal-sec-label">Tomorrow</div>
            ${renderAgendaRows(tomorrowEvents, 2, true, "Clear")}
          </div>
        </div>
      `;
    } else {
      tile.innerHTML = `
        ${header("CALENDAR", `${badgeHtml}${calendarDock}`)}
        ${renderFlightAccent(pinned, isCompact)}
        <div class="cal-widget-agenda">
          ${agendaBody(pinned ? 2 : 3, 2, isCompact)}
        </div>
      `;
    }
  } else if (w.type === "wifi") {
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) openModal("modal-wifi"); };
    tile.innerHTML = `
      ${header("WI-FI QR")}
      <div class="w-wifi-body">
        <div class="w-qr-mini">${liveData.wifi.svg}</div>
        <div class="w-wifi-info">
          <div class="w-wifi-ssid muted">${escapeHtml(liveData.wifi.ssid)}</div>
          <div class="w-wifi-hint muted">Scan camera to join network</div>
        </div>
      </div>
    `;
  } else if (w.type === "printables") {
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) showScreen("printables"); };
    tile.innerHTML = `
      ${header("3D MODELS", `<span class="link-accent printables-browse">Browse →</span>`)}
      <div class="printables-body">
        <div class="printables-icon-box" aria-hidden="true">
          <svg width="52%" height="52%" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9"/></svg>
        </div>
        <div class="printables-text">
          <div class="printables-title">Browse 3D Models</div>
          <div class="printables-sub muted">MakerWorld &amp; Printables</div>
        </div>
      </div>
    `;
  } else if (w.type === "commute") {
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) openCommuteModal(); };
    const routes = liveData.commute || [];
    const primary = routes[0];
    const secondary = routes.slice(1);
    const originName = getCommuteOrigin().name;
    const activeDep = getActiveCommuteDeparture();
    const depRemMin = activeDep ? getRemainingDepartureMin(activeDep) : null;
    const depInfo = activeDep ? getCommuteConditioningInfo(depRemMin || 0, activeDep) : null;
    const depLabel = activeDep ? fmtDepartLabelFromUnix(activeDep.target_unix) : "";
    const depUnix = activeDep ? activeDep.target_unix : null;

    const cs = w.cs || 2;
    const rs = w.rs || 1;
    const isCompact1x1 = cs === 1 && rs === 1;
    const isWideStrip = cs >= 3 && rs === 1;
    const isTall = rs >= 2;
    const carBusy = isPolestarCommandBusy();
    const disAttr = carBusy ? "disabled" : "";
    const isQuickOpen = !carBusy && commuteQuickPopWidgetId === w.id;

    const renderRouteItem = (rItem, isPrimary) => {
      const ok = rItem.route && rItem.route.ok;
      const eta = ok ? formatCommuteArrivalTime(rItem.route.duration_min, depUnix) : "";
      const delay = ok && rItem.route.traffic_delay_min > 0 ? ` · +${rItem.route.traffic_delay_min}m` : "";
      return `
        <div class="commute-item ${isPrimary ? "" : "secondary"}">
          <div class="commute-item-left">
            <span class="${isPrimary ? "commute-p-name" : "commute-s-name"}">${escapeHtml(rItem.name)}</span>
            <span class="${isPrimary ? "commute-p-dist" : "commute-s-dist"}">${ok ? `${rItem.route.distance_km} km${delay}` : "Route pending"}</span>
          </div>
          <div class="commute-item-right">
            <span class="${isPrimary ? "commute-p-eta" : "commute-s-eta"}">${ok ? `${rItem.route.duration_min} min` : "--"}</span>
            ${eta ? `<span class="${isPrimary ? "commute-p-arr" : "commute-s-arr"}">Arrive ${eta}</span>` : ""}
          </div>
        </div>
      `;
    };

    const quickPopHtml = isQuickOpen ? `
      <div class="commute-quick-pop" onclick="event.stopPropagation()">
        <div class="commute-quick-pop-head">
          <span>Leave in</span>
          <button type="button" class="commute-depart-cancel" ${disAttr} onclick="toggleCommuteQuickPop(${w.id}, event)" aria-label="Close quick picker">✕</button>
        </div>
        <div class="commute-quick-pop-grid">
          ${[10, 15, 30, 45, 60].map((m) => `
            <button type="button" class="commute-preset-chip" ${disAttr} onclick="scheduleCommuteDeparture(${m}, event)">${fmtCommuteDuration(m)}</button>
          `).join("")}
          <button type="button" class="commute-preset-chip accent" ${disAttr} onclick="openCommuteCustomTimeFromWidget(event)">Time…</button>
        </div>
        <div class="commute-quick-pop-foot muted">
          <span>${isPolestarConnected() ? (isPolestarPluggedIn() ? "⚡ Plugged · Cabin+Bat" : "Unplugged · Cabin") : "No car linked"}</span>
          <span>${fmtClockFromOffset(0)}</span>
        </div>
      </div>
    ` : "";

    const busyLabel = commuteDepartPendingLabel || "Updating car…";
    const compactBusyLabel = commuteDepartPendingAction === "cancel" ? "Cancelling…" : "Setting…";
    const statusBarHtml = carBusy ? `
      <div class="commute-depart-active-bar loading${isCompact1x1 ? " compact" : ""}" aria-busy="true" onclick="event.stopPropagation()">
        <div class="commute-depart-active-main">
          <span class="commute-spinner" aria-hidden="true"></span>
          <span class="commute-depart-active-txt">${escapeHtml(isCompact1x1 ? compactBusyLabel : busyLabel)}</span>
        </div>
      </div>
    ` : activeDep ? `
      <div class="commute-depart-active-bar ${depInfo && depInfo.mode === "immediate" ? "immediate" : ""}${isCompact1x1 ? " compact" : ""}" onclick="event.stopPropagation(); openCommuteModal()">
        <div class="commute-depart-active-main">
          <span class="commute-depart-dot"></span>
          <span class="commute-depart-active-txt">
            ${isCompact1x1
              ? `${escapeHtml(fmtClockFromDate(new Date(activeDep.target_unix * 1000)))} · ${fmtCommuteDuration(depRemMin || 0)}`
              : `Leave ${escapeHtml(depLabel)} (${fmtCommuteDuration(depRemMin || 0)})${depInfo ? ` · <span class="muted" style="font-weight:500">${escapeHtml(depInfo.short)}</span>` : ""}`
            }
          </span>
        </div>
        <button type="button" class="commute-depart-cancel" ${disAttr} onclick="cancelCommuteDeparture(event)" title="Cancel departure" aria-label="Cancel departure">✕</button>
      </div>
    ` : "";

    const inlinePresetsHtml = `
      <div class="commute-inline-presets" onclick="event.stopPropagation()">
        <span class="commute-inline-label muted">Leave in</span>
        <div class="commute-inline-chips">
          ${[15, 30, 45, 60].map((m) => `
            <button type="button" class="commute-preset-chip mini" ${disAttr} onclick="scheduleCommuteDeparture(${m}, event)">${fmtCommuteDuration(m)}</button>
          `).join("")}
          <button type="button" class="commute-preset-chip mini accent" ${disAttr} onclick="openCommuteCustomTimeFromWidget(event)">Time…</button>
        </div>
      </div>
    `;

    const commuteDock = renderWidgetActionDock([
      { kind: "expand", title: "Edit routes", onclick: "openCommuteModal()" },
      { kind: "refresh", title: "Refresh routes", onclick: "refreshCommuteWidget(this)" },
    ]);

    let bodyHtml = "";
    if (!primary) {
      bodyHtml = `
        <div style="margin:auto 0">
          <div style="font-size:15px;font-weight:600">Add a destination</div>
          <div class="muted" style="font-size:12px;margin-top:4px">Track drive time from ${escapeHtml(originName)}</div>
        </div>
        ${statusBarHtml || `
          <div class="commute-foot">
            <span class="commute-foot-origin">From ${escapeHtml(originName)}</span>
            <button type="button" class="commute-depart-trigger" ${disAttr} onclick="toggleCommuteQuickPop(${w.id}, event)">⏱ Leave in…</button>
          </div>
        `}
      `;
    } else if (isWideStrip) {
      const ok = primary.route && primary.route.ok;
      const eta = ok ? formatCommuteArrivalTime(primary.route.duration_min, depUnix) : "";
      const delay = ok && primary.route.traffic_delay_min > 0 ? ` · +${primary.route.traffic_delay_min}m` : "";
      bodyHtml = `
        <div class="commute-wide-body">
          <div class="commute-wide-route">
            <div class="commute-item-left">
              <span class="commute-p-name">${escapeHtml(primary.name)}</span>
              <span class="commute-p-dist">${ok ? `${primary.route.distance_km} km${delay}` : "Route pending"}</span>
            </div>
            <div class="commute-item-right">
              <span class="commute-p-eta">${ok ? `${primary.route.duration_min} min` : "--"}</span>
              ${eta ? `<span class="commute-p-arr">Arrive ${eta}</span>` : ""}
            </div>
          </div>
          <div class="commute-wide-divider"></div>
          <div class="commute-wide-depart">
            ${statusBarHtml || inlinePresetsHtml}
          </div>
        </div>
      `;
    } else if (isTall) {
      bodyHtml = `
        <div class="commute-routes">
          <div class="commute-primary-wrap">
            ${renderRouteItem(primary, true)}
          </div>
          ${secondary.length ? `<div class="commute-secondary-scroll">${secondary.map((s) => renderRouteItem(s, false)).join("")}</div>` : ""}
        </div>
        <div class="commute-tall-depart">
          ${statusBarHtml || inlinePresetsHtml}
          <div class="commute-foot">
            <span class="commute-foot-origin">From ${escapeHtml(originName)}</span>
            <span class="commute-foot-tap" style="flex-shrink:0">${isPolestarConnected() ? (isPolestarPluggedIn() ? "⚡ Plugged" : "Polestar") : "Tap to edit"}</span>
          </div>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="commute-routes">
          <div class="commute-primary-wrap">
            ${renderRouteItem(primary, true)}
          </div>
          ${!isCompact1x1 && secondary.length ? `<div class="commute-secondary-scroll">${secondary.map((s) => renderRouteItem(s, false)).join("")}</div>` : ""}
        </div>
        ${statusBarHtml || `
          <div class="commute-foot">
            <span class="commute-foot-origin">${isCompact1x1 ? escapeHtml(originName) : `From ${escapeHtml(originName)}`}</span>
            <button type="button" class="commute-depart-trigger${isCompact1x1 ? " compact" : ""}" ${disAttr} onclick="toggleCommuteQuickPop(${w.id}, event)">${isCompact1x1 ? "⏱ Leave" : "⏱ Leave in…"}</button>
          </div>
        `}
      `;
    }

    tile.innerHTML = `
      ${quickPopHtml}
      ${header(isWideStrip ? `COMMUTE · ${originName.toUpperCase()}` : "COMMUTE", commuteDock)}
      ${bodyHtml}
    `;
  } else if (w.type === "network") {
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) openNetworkModal(); };
    const n = liveData.network || {};
    const statusCls = n.status === "Healthy" ? "complete" : n.status === "Offline" || n.status === "Degraded" ? "low" : "";
    const networkDock = renderWidgetActionDock([
      { kind: "expand", title: "Network details", onclick: "openNetworkModal()" },
      { kind: "refresh", title: "Refresh network status", onclick: "refreshWidgetWithSpin(this, () => loadNetworkStatus())" },
    ]);
    tile.innerHTML = `
      ${header("NETWORK SPEED", `<span class="charge-badge ${statusCls}" style="font-size:10px">${escapeHtml(n.status || "Idle")}</span>${networkDock}`)}
      <div class="net-body">
        <div class="net-hero">
          <div class="commute-big">${n.download_mbps != null ? n.download_mbps : "--"}<span class="commute-unit">Mbps</span></div>
          <div class="net-tested muted">${n.testing ? "Testing now..." : escapeHtml(formatRelativeUnix(n.tested_unix))}</div>
        </div>
        <div class="net-metrics-grid">
          <div class="net-metric-box">
            <div class="net-metric-label">Ping</div>
            <div class="net-metric-val">${n.ping_ms != null ? `${n.ping_ms} ms` : "--"}</div>
          </div>
          <div class="net-metric-box">
            <div class="net-metric-label">Jitter</div>
            <div class="net-metric-val">${n.jitter_ms != null ? `${n.jitter_ms} ms` : "--"}</div>
          </div>
          <div class="net-metric-box">
            <div class="net-metric-label">Loss</div>
            <div class="net-metric-val">${n.loss_pct != null ? `${n.loss_pct}%` : "--"}</div>
          </div>
        </div>
      </div>
    `;
  } else if (w.type === "timer") {
    const timers = Array.isArray(liveData.timers) ? liveData.timers : [];
    const active = timers[0] || null;
    const rem = active ? getTimerRemainingSecs(active) : 0;
    const total = active ? Math.max(1, active.total_secs || 1) : 1;
    const pct = active ? Math.max(0, Math.min(1, rem / total)) : 0;
    const circ = 213.6;
    const dashOffset = (circ * (1 - pct)).toFixed(1);
    const isFinished = Boolean(active && (active.finished || rem === 0));
    const endLabel = active && !active.paused && !isFinished && active.ends_at_ms
      ? `Ends ${new Date(active.ends_at_ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      : active?.paused ? "Paused" : isFinished ? "Time's up!" : "Tap a preset to start";
    const extraRow = timers.length > 1
      ? `<div class="timer-queue-row"><span>${escapeHtml(timers[1].label || "Timer")}</span><span class="tabular-nums muted">${formatTimerClock(getTimerRemainingSecs(timers[1]))}</span></div>`
      : "";
    tile.innerHTML = `
      ${header("TIMER", active ? `<span class="muted" style="font-size:11px">${timers.length} active</span>` : `<span class="muted" style="font-size:11px">Ready</span>`)}
      <div class="timer-body">
        <div class="timer-main">
          <div class="timer-ring-wrap">
            <svg viewBox="0 0 80 80">
              <circle class="timer-ring-track" cx="40" cy="40" r="34" stroke-width="5"></circle>
              <circle class="timer-ring-fill ${isFinished ? "is-finished" : ""}" cx="40" cy="40" r="34" stroke-width="5" stroke-dasharray="${circ}" stroke-dashoffset="${dashOffset}"></circle>
            </svg>
            <span class="timer-digits">${active ? formatTimerClock(rem) : "00:00"}</span>
          </div>
          <div class="timer-info">
            <div class="timer-label">${escapeHtml(active ? (active.label || "Timer") : "No Active Timer")}</div>
            <div class="timer-sub">${escapeHtml(endLabel)}</div>
            ${active ? `
              <div class="timer-actions" onclick="event.stopPropagation()">
                <button type="button" class="timer-btn" onclick="timerAction('${escapeHtml(active.id)}', 'add', 60)">+1m</button>
                ${isFinished ? "" : `<button type="button" class="timer-btn" onclick="timerAction('${escapeHtml(active.id)}', 'toggle')">${active.paused ? "Resume" : "Pause"}</button>`}
                <button type="button" class="timer-btn" onclick="timerAction('${escapeHtml(active.id)}', 'cancel')">✕</button>
              </div>
            ` : ""}
          </div>
        </div>
        ${extraRow}
        <div class="timer-presets" onclick="event.stopPropagation()">
          <button type="button" class="timer-btn" onclick="createTimer(300, '5m Timer')">+ 5m</button>
          <button type="button" class="timer-btn" onclick="createTimer(600, '10m Timer')">+ 10m</button>
          <button type="button" class="timer-btn" onclick="createTimer(900, '15m Timer')">+ 15m</button>
          <button type="button" class="timer-btn" onclick="createTimer(1800, '30m Timer')">+ 30m</button>
        </div>
      </div>
    `;
  }
}

function handleEditGridPointerMove(e) {
  if (dragging && dragStart && !widgetDrag) {
    const cell = pointerToGridCell(e.clientX, e.clientY);
    if (!selection || selection.c2 !== cell.c || selection.r2 !== cell.r) {
      selection = { c1: dragStart.c, r1: dragStart.r, c2: cell.c, r2: cell.r };
      renderGrid();
    }
    return;
  }
  if (!widgetDrag) return;
  const { cols, rows } = gridDims();
  const cell = pointerToGridCell(e.clientX, e.clientY);
  if (widgetDrag.mode === "move") {
    widgetDrag.targetC = Math.max(1, Math.min(cols - widgetDrag.targetCs + 1, cell.c - widgetDrag.grabOffsetC));
    widgetDrag.targetR = Math.max(1, Math.min(rows - widgetDrag.targetRs + 1, cell.r - widgetDrag.grabOffsetR));
  } else {
    widgetDrag.targetCs = Math.max(1, Math.min(cols - widgetDrag.baseC + 1, cell.c - widgetDrag.baseC + 1));
    widgetDrag.targetRs = Math.max(1, Math.min(rows - widgetDrag.baseR + 1, cell.r - widgetDrag.baseR + 1));
  }
  widgetDrag.valid = canPlaceRect(
    widgetDrag.targetC,
    widgetDrag.targetR,
    widgetDrag.targetCs,
    widgetDrag.targetRs,
    widgetDrag.widgetId
  );
  updateWidgetDropPreview();
}

function handleEditGridPointerEnd() {
  dragging = false;
  dragStart = null;
  if (!widgetDrag) return;
  const drag = widgetDrag;
  widgetDrag = null;
  updateWidgetDropPreview();
  if (drag.valid) {
    const list = currentWidgets();
    const target = list.find((w) => w.id === drag.widgetId);
    if (target) {
      target.c = drag.targetC;
      target.r = drag.targetR;
      target.cs = drag.targetCs;
      target.rs = drag.targetRs;
      saveWidgets(list);
    }
  }
  renderGrid();
}

window.addEventListener("pointermove", handleEditGridPointerMove);
window.addEventListener("pointerup", handleEditGridPointerEnd);
window.addEventListener("pointercancel", handleEditGridPointerEnd);

function resetPolestarView(btn) {
  const tile = btn.closest(".widget-tile");
  if (tile && tile._polestar3d) tile._polestar3d.resetView();
}

function setPolestarColor(color) {
  liveData.polestarColor = color;
  localStorage.setItem("mm_polestar_color", color);
  qsa(`.widget-tile[data-widget-type="polestar"]`).forEach((tile) => {
    if (tile._polestar3d) tile._polestar3d.setColor(color);
    const label = tile.querySelector(".polestar-colors .muted");
    if (label) label.textContent = color;
    qsa(".swatch", tile).forEach((b) => {
      b.classList.toggle("active", b.title === color);
    });
  });
}

// --- Top-Right Corner Controls (hover / tap to expand) ---
function toggleCornerActions() {
  document.getElementById("corner-actions")?.classList.toggle("is-open");
}
window.toggleCornerActions = toggleCornerActions;
window.addEventListener("pointerdown", (e) => {
  const actions = document.getElementById("corner-actions");
  if (actions && !actions.contains(/** @type {Node} */ (e.target))) {
    actions.classList.remove("is-open");
  }
}, { passive: true });

// --- Navigation & Modals ---
let modelSource = localStorage.getItem("mm_model_source") || "makerworld";
let mwCategoryId = 0;
let mwCategoriesLoaded = false;
/** @type {any[]} */
let mwCategories = [];
let mwNeedsVerifyCode = false;
let modelsLoaded = false;

function showScreen(name) {
  qsa(".screen").forEach((s) => s.classList.remove("active"));
  document.getElementById(`screen-${name}`)?.classList.add("active");
  if (name === "printables" && !modelsLoaded) {
    modelsLoaded = true;
    initModelsBrowser();
  }
}
// openModal / closeModal imported from ./js/utils.js

// --- Printables Grid & Detail ---
let printablesQuery = "";
let printablesOffset = 0;
/** @type {any} */
let printablesCursor = null;
let printablesHasMore = false;
/** @type {number | null} */
let printablesTotalCount = null;
let printablesLoadedCount = 0;
let printablesLoading = false;
let printablesRequestId = 0;
/** @type {IntersectionObserver | null} */
let printablesObserver = null;
/** @type {any[]} */
let printablesCols = [];
/** @type {any[]} */
let printablesCards = [];
let printablesLastColCount = 0;
let printablesGridPref = localStorage.getItem("mm_printables_cols") || "auto";

function getMasonryColumnCount() {
  if (printablesGridPref !== "auto") {
    const parsed = parseInt(printablesGridPref, 10);
    if (parsed >= 1 && parsed <= 6) return parsed;
  }
  if (window.innerWidth <= 640) return 1;
  if (orientationMode === "portrait" || window.innerWidth <= 1000) return 2;
  return 3;
}

function updateGridSizeButtons() {
  qsa(".grid-size-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.cols === printablesGridPref);
  });
}

function setPrintablesGridSize(size) {
  printablesGridPref = size;
  localStorage.setItem("mm_printables_cols", size);
  updateGridSizeButtons();
  relayoutMasonry(true);
}

function relayoutMasonry(force = false) {
  const count = getMasonryColumnCount();
  if (!force && count === printablesLastColCount) return;
  const grid = document.getElementById("printables-grid");
  if (!grid || printablesCards.length === 0) return;
  initMasonryColumns(grid);
  appendCardsToMasonry(printablesCards);
}

function initMasonryColumns(grid) {
  const count = getMasonryColumnCount();
  printablesLastColCount = count;
  printablesCols = [];
  grid.innerHTML = "";
  for (let i = 0; i < count; i++) {
    const col = document.createElement("div");
    col.className = "masonry-col";
    grid.appendChild(col);
    printablesCols.push(col);
  }
}

function appendCardsToMasonry(cards) {
  if (!printablesCols.length) return;
  for (const card of cards) {
    let shortest = printablesCols[0];
    for (let i = 1; i < printablesCols.length; i++) {
      if (printablesCols[i].offsetHeight < shortest.offsetHeight) {
        shortest = printablesCols[i];
      }
    }
    shortest.appendChild(card);
  }
}

window.addEventListener("resize", () => relayoutMasonry(false));
updateGridSizeButtons();

function quickSearch(q) {
  setInput("search-input", q);
  searchPrintables();
}

function ensurePrintablesObserver() {
  if (printablesObserver) return;
  const sentinel = document.getElementById("printables-sentinel");
  const grid = document.getElementById("printables-grid");
  if (!sentinel || !grid) return;

  printablesObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting) && printablesHasMore && !printablesLoading) {
        loadNextPrintablesBatch();
      }
    },
    { root: grid.parentElement, rootMargin: "600px 0px" }
  );
  printablesObserver.observe(sentinel);
}

function updatePrintablesStatus() {
  const statusEl = document.getElementById("search-status");
  const sentinel = document.getElementById("printables-sentinel");

  if (statusEl) {
    if (printablesTotalCount !== null) {
      statusEl.textContent = `Showing ${printablesLoadedCount.toLocaleString()} of ${printablesTotalCount.toLocaleString()} results`;
    } else {
      statusEl.textContent = `Live Printables (${printablesLoadedCount.toLocaleString()} shown)`;
    }
  }

  if (!sentinel) return;
  if (printablesLoadedCount === 0 && !printablesHasMore) {
    sentinel.style.display = "none";
  } else if (printablesHasMore) {
    sentinel.style.display = "flex";
    sentinel.textContent = printablesLoading ? "Loading more models..." : "Scroll for more...";
  } else {
    sentinel.style.display = "flex";
    sentinel.textContent = "All results loaded";
  }
}

function createModelCard(item) {
  const card = document.createElement("div");
  card.className = "model-card";
  card.onclick = () => openProjectDetail(item.id);
  const thumb = item.cover_url || item.thumbnail_url || "";
  const statsText = item.stats || `♥ ${item.likes || 0} · ↓ ${item.downloads || 0}`;
  card.innerHTML = `
    <div class="model-thumb">
      <img src="${thumb}" alt="" decoding="async" referrerpolicy="no-referrer" />
    </div>
    <div class="model-body">
      <div class="model-title">${escapeHtml(item.title)}</div>
      <div class="muted" style="font-size:12px">by ${escapeHtml(item.author)}</div>
      <div class="model-foot">
        <span class="muted">${escapeHtml(statsText)}</span>
        <span class="link-accent">View Details →</span>
      </div>
    </div>
  `;
  return card;
}

async function initModelsBrowser() {
  refreshBambuCloudStatus();
  if (!mwCategoriesLoaded) {
    mwCategoriesLoaded = true;
    try {
      const res = await fetch("/api/makerworld/categories");
      mwCategories = await res.json();
    } catch (e) {
      mwCategories = [];
    }
  }
  setModelSource(modelSource, true);
}

function setModelSource(src, forceSearch = false) {
  const changed = modelSource !== src;
  modelSource = src;
  localStorage.setItem("mm_model_source", src);
  const tabMw = document.getElementById("tab-makerworld");
  const tabPr = document.getElementById("tab-printables");
  if (tabMw) tabMw.classList.toggle("active", src === "makerworld");
  if (tabPr) tabPr.classList.toggle("active", src === "printables");

  const input = getInput("search-input");
  if (input) {
    input.placeholder = src === "makerworld"
      ? "Search MakerWorld models..."
      : "Search Printables models (e.g. Pi 5 case, Gridfinity, Polestar)...";
  }
  const authPill = document.getElementById("mw-auth-pill");
  if (authPill) authPill.style.display = src === "makerworld" ? "inline-flex" : "none";

  renderSourceChips();
  if (changed || forceSearch) {
    searchModels();
  }
}

function renderSourceChips() {
  const wrap = document.getElementById("model-chips");
  if (!wrap) return;
  if (modelSource === "makerworld") {
    const cats = [{ id: 0, name: "Trending" }, ...mwCategories];
    wrap.innerHTML = cats.map((c) => `
      <button type="button" class="chip ${mwCategoryId === c.id ? "active" : ""}" onclick="selectMakerWorldCategory(${c.id})">${escapeHtml(c.name)}</button>
    `).join("");
  } else {
    const quick = [
      { label: "Trending", q: "" },
      { label: "Raspberry Pi", q: "Raspberry Pi" },
      { label: "Gridfinity", q: "Gridfinity" },
      { label: "Polestar", q: "Polestar" },
      { label: "Bambu A1", q: "Bambu A1" },
    ];
    wrap.innerHTML = quick.map((c) => `
      <button type="button" class="chip" onclick="quickSearch('${c.q}')">${escapeHtml(c.label)}</button>
    `).join("");
  }
}

function selectMakerWorldCategory(catId) {
  mwCategoryId = catId;
  renderSourceChips();
  searchModels();
}

function searchModels() {
  return searchPrintables();
}

async function searchPrintables() {
  const q = (getInput("search-input")?.value ?? "").trim();
  const grid = document.getElementById("printables-grid");
  const sentinel = document.getElementById("printables-sentinel");

  printablesRequestId += 1;
  printablesQuery = q;
  printablesOffset = 0;
  printablesCursor = null;
  printablesHasMore = false;
  printablesTotalCount = null;
  printablesLoadedCount = 0;
  printablesLoading = false;
  printablesCards = [];

  initMasonryColumns(grid);
  if (grid && grid.parentElement) grid.parentElement.scrollTop = 0;
  if (sentinel) sentinel.style.display = "none";
  const _ss = document.getElementById("search-status"); if (_ss) _ss.textContent =
    modelSource === "makerworld" ? "Searching MakerWorld..." : "Searching Printables...";

  ensurePrintablesObserver();
  await loadNextPrintablesBatch();
}

async function loadNextPrintablesBatch() {
  if (printablesLoading) return;
  printablesLoading = true;
  const reqId = printablesRequestId;

  const sentinel = document.getElementById("printables-sentinel");
  if (sentinel && printablesLoadedCount > 0) {
    sentinel.style.display = "flex";
    sentinel.textContent = "Loading more models...";
  }

  let url;
  if (modelSource === "makerworld") {
    url = `/api/makerworld/search?q=${encodeURIComponent(printablesQuery)}&category=${mwCategoryId}&offset=${printablesOffset}&limit=24`;
  } else {
    url = `/api/printables/search?q=${encodeURIComponent(printablesQuery)}&offset=${printablesOffset}`;
    if (!printablesQuery && printablesCursor) {
      url += `&cursor=${encodeURIComponent(printablesCursor)}`;
    }
  }

  try {
    const res = await fetch(url);
    const data = await res.json();
    if (reqId !== printablesRequestId) return;

    const items = Array.isArray(data.items) ? data.items : [];
    if (items.length > 0) {
      const newCards = items.map(createModelCard);
      printablesCards.push(...newCards);
      appendCardsToMasonry(newCards);
    }

    printablesLoadedCount += items.length;
    printablesOffset += items.length;
    if (modelSource === "makerworld") {
      const total = typeof data.total === "number" ? data.total : 0;
      printablesTotalCount = total;
      printablesHasMore = printablesLoadedCount < total && items.length > 0;
    } else {
      printablesCursor = data.next_cursor || null;
      printablesHasMore = Boolean(data.has_more);
      if (typeof data.total_count === "number") {
        printablesTotalCount = data.total_count;
      }
    }

    printablesLoading = false;
    updatePrintablesStatus();

    if (printablesObserver && sentinel && printablesHasMore) {
      printablesObserver.unobserve(sentinel);
      printablesObserver.observe(sentinel);
    }
  } catch (e) {
    if (reqId !== printablesRequestId) return;
    printablesLoading = false;
    const statusEl = document.getElementById("search-status");
    if (statusEl) {
      statusEl.textContent = printablesLoadedCount > 0 ? "Failed to load more" : "Search failed";
    }
    if (sentinel && printablesLoadedCount > 0) {
      sentinel.textContent = "Failed to load more";
    }
  }
}

/** @type {any} */
let selectedMakerWorldProfile = null;

async function openProjectDetail(id) {
  showScreen("detail");
  selectedMakerWorldProfile = null;
  const setTxt = (elId, txt) => {
    const el = document.getElementById(elId);
    if (el) el.textContent = txt;
  };
  setTxt("detail-title", "Loading project...");
  setTxt("detail-author", "");
  setTxt("detail-stats", "");
  setTxt("detail-description", "Fetching project details...");
  const stlsEl = document.getElementById("detail-stls");
  if (stlsEl) stlsEl.innerHTML = "";
  const thumbsReset = document.getElementById("detail-thumbs");
  if (thumbsReset) thumbsReset.innerHTML = "";
  const mainImgReset = getImg("detail-main-img");
  if (mainImgReset) mainImgReset.src = "";

  const isMW = modelSource === "makerworld";
  const filesLabel = document.getElementById("detail-files-label");
  if (filesLabel) filesLabel.textContent = isMW ? "PRINT PROFILES" : "INCLUDED FILES";

  try {
    const endpoint = isMW
      ? `/api/makerworld/detail?id=${encodeURIComponent(id)}`
      : `/api/printables/detail?id=${encodeURIComponent(id)}`;
    const res = await fetch(endpoint);
    const d = await res.json();
    if (d.error) throw new Error(d.error);

    setTxt("detail-title", d.title);
    setTxt("detail-author", `by ${d.author} · Model #${d.id}`);
    setTxt("detail-stats", d.stats || `♥ ${d.likes || 0} · ↓ ${d.downloads || 0}`);
    setTxt("detail-description", d.description || "No description.");

    const mainImg = getImg("detail-main-img");
    const thumbs = document.getElementById("detail-thumbs");
    if (Array.isArray(d.image_urls) && d.image_urls.length > 0) {
      if (mainImg) mainImg.src = d.image_urls[0];
      d.image_urls.forEach((url, idx) => {
        const div = document.createElement("div");
        div.className = "thumb-item" + (idx === 0 ? " active" : "");
        div.innerHTML = `<img src="${url}" alt="" referrerpolicy="no-referrer" />`;
        div.onclick = () => {
          if (mainImg) mainImg.src = url;
          if (thumbs) qsa(".thumb-item", thumbs).forEach((el) => el.classList.remove("active"));
          div.classList.add("active");
        };
        if (thumbs) thumbs.appendChild(div);
      });
    }

    const listEl = document.getElementById("detail-stls");
    const queueBtn = document.getElementById("btn-queue-print");
    if (isMW) {
      const profiles = Array.isArray(d.profiles) ? d.profiles : [];
      if (profiles.length === 0) {
        if (listEl) listEl.innerHTML = `<div class="muted" style="font-size:12px">No print profiles available.</div>`;
      } else {
        selectedMakerWorldProfile = profiles.find((p) => p.a1_mini_ready) || profiles[0];
        profiles.forEach((p) => {
          const row = document.createElement("div");
          row.className = "mw-profile-row" + (selectedMakerWorldProfile && selectedMakerWorldProfile.id === p.id ? " selected" : "");
          const dots = (p.filaments || []).map((f) => `<span class="mw-color-dot" style="background:${escapeHtml(f.color)}" title="${escapeHtml(f.material)}"></span>`).join("");
          row.innerHTML = `
            <div class="mw-profile-top">
              <span class="mw-profile-title">${escapeHtml(p.title)}</span>
              <span class="fit-badge ${p.a1_mini_ready ? "ok" : "warn"}">${p.a1_mini_ready ? "A1 mini ✓" : "Other Printer"}</span>
            </div>
            <div class="mw-profile-meta">
              <span>⏱ ${escapeHtml(p.time_label)}</span>
              <span>⚖ ${p.weight_g ? `${p.weight_g.toFixed(1)} g` : "—"}</span>
              ${p.need_ams ? `<span>AMS</span>` : ""}
              <span class="mw-color-dots">${dots}</span>
            </div>
          `;
          row.onclick = () => {
            selectedMakerWorldProfile = p;
            if (listEl) qsa(".mw-profile-row", listEl).forEach((el) => el.classList.remove("selected"));
            row.classList.add("selected");
          };
          if (listEl) listEl.appendChild(row);
        });
      }
      if (queueBtn) queueBtn.onclick = () => openPrintModal(d.id, d.title, "makerworld", selectedMakerWorldProfile);
    } else {
      for (const s of d.stls || []) {
        const row = document.createElement("div");
        row.className = "stl-row";
        row.innerHTML = `
          <div class="stl-info">
            <span class="stl-name">• ${escapeHtml(s.name)}</span>
            <span class="muted">${escapeHtml(s.size_label)}</span>
          </div>
          <button class="btn-view-3d">View 3D</button>
        `;
        const viewBtn = qs(".btn-view-3d", row);
        if (viewBtn) viewBtn.onclick = () => loadStlPreview(d.id, s.id, s.name);
        if (listEl) listEl.appendChild(row);
      }
      if (queueBtn) queueBtn.onclick = () => openPrintModal(d.id, d.title, "printables", null);
    }
  } catch (e) {
    setTxt("detail-title", "Failed to load project");
  }
}

/** @type {any} */
let stlViewer = null;
async function loadStlPreview(printId, stlId, name) {
  openModal("modal-stl");
  const stlTitle = document.getElementById("stl-modal-title");
  if (stlTitle) stlTitle.textContent = name;
  const badge = document.getElementById("stl-fit-badge");
  if (badge) {
    badge.className = "fit-badge";
    badge.textContent = "Loading STL...";
  }

  if (!stlViewer) {
    stlViewer = new window.StlBuildPlateViewer(document.getElementById("stl-canvas"));
  } else {
    stlViewer.render();
  }

  try {
    const res = await fetch(`/api/printables/stl?print_id=${encodeURIComponent(printId)}&stl_id=${encodeURIComponent(stlId)}`);
    if (!res.ok) throw new Error("Download failed");
    const buf = await res.arrayBuffer();
    const info = stlViewer.loadStlBuffer(buf);
    if (!info) {
      if (badge) {
        badge.className = "fit-badge warn";
        badge.textContent = "Could not parse STL mesh";
      }
      return;
    }
    const dims = `${info.sizeX.toFixed(1)} × ${info.sizeY.toFixed(1)} × ${info.sizeZ.toFixed(1)} mm`;
    if (badge) {
      if (info.fits) {
        badge.className = "fit-badge ok";
        badge.textContent = `Fits Bambu A1 · ${dims}`;
      } else {
        badge.className = "fit-badge warn";
        badge.textContent = `Exceeds 256 mm plate · ${dims}`;
      }
    }
  } catch (e) {
    if (badge) {
      badge.className = "fit-badge warn";
      badge.textContent = "Failed to load STL";
    }
  }
}

// --- Bambu Modals ---
let selectedTrayId = 0;
/** @type {any} */
let pendingPrint = { id: "", title: "" };

function renderBambuModal() {
  const b = liveData.bambu;
  if (!b) return;
  const modelEl = document.getElementById("bambu-modal-model");
  if (modelEl) modelEl.textContent = b.model || "Bambu Lab A1";
  const addrEl = document.getElementById("bambu-modal-addr");
  if (addrEl) addrEl.textContent = b.ip ? `${b.ip} · SN ${b.serial || "—"}` : "Not configured";
  const badge = document.getElementById("bambu-online-badge");
  const printBadge = document.getElementById("print-online-badge");
  const label = b.online ? `● Online · ${b.gcode_state}` : "● Offline";
  if (badge) {
    badge.className = `fit-badge ${b.online ? "ok" : "warn"}`;
    badge.textContent = label;
  }
  if (printBadge) {
    printBadge.className = `fit-badge ${b.online ? "ok" : "warn"}`;
    printBadge.textContent = label;
  }
  const nozEl = document.getElementById("bambu-nozzle");
  if (nozEl) nozEl.textContent = b.online ? `${(b.nozzle_temp ?? 0).toFixed(0)}°C` : "--°C";
  const bedEl = document.getElementById("bambu-bed");
  if (bedEl) bedEl.textContent = b.online ? `${(b.bed_temp ?? 0).toFixed(0)}°C` : "--°C";
  const progEl = document.getElementById("bambu-progress");
  if (progEl) {
    progEl.textContent = b.online
      ? (b.gcode_state === "RUNNING" ? `${b.progress_pct}% (${b.remaining_mins}m)` : b.gcode_state)
      : "Offline";
  }

  const traysEl = document.getElementById("bambu-trays");
  if (!traysEl) return;
  traysEl.innerHTML = "";
  for (const t of b.trays || []) {
    const div = document.createElement("div");
    div.className = "tray-item";
    div.innerHTML = `
      <span class="tray-dot" style="background:${t.color_hex}"></span>
      <div>
        <div style="font-weight:600">${escapeHtml(t.label)} · ${escapeHtml(t.material)}</div>
        <div class="muted">${t.remain_pct >= 0 ? `${t.remain_pct}% left` : "Loaded"}</div>
      </div>
    `;
    traysEl.appendChild(div);
  }

  const activePrint = b.online && (b.gcode_state === "RUNNING" || b.gcode_state === "PAUSE");
  const btnPR = getBtn("bambu-ctrl-pause-resume");
  const iconPR = document.getElementById("bambu-pause-icon");
  const labelPR = document.getElementById("bambu-pause-label");
  const btnStop = getBtn("bambu-ctrl-stop");
  const btnLight = getBtn("bambu-ctrl-light");
  const lightLabel = document.getElementById("bambu-light-label");

  if (btnPR && iconPR && labelPR) {
    btnPR.disabled = !activePrint;
    if (b.gcode_state === "PAUSE") {
      iconPR.textContent = "▶";
      labelPR.textContent = "Resume";
      btnPR.className = "bambu-ctrl-btn resume";
    } else {
      iconPR.textContent = "⏸";
      labelPR.textContent = "Pause";
      btnPR.className = "bambu-ctrl-btn pause";
    }
  }
  if (btnStop) {
    btnStop.disabled = !activePrint;
    if (!activePrint) cancelBambuStop();
  }
  if (btnLight && lightLabel) {
    btnLight.disabled = !b.online;
    if (b.chamber_light === true) {
      btnLight.className = "bambu-ctrl-btn light-on";
      lightLabel.textContent = "Light: ON";
    } else if (b.chamber_light === false) {
      btnLight.className = "bambu-ctrl-btn light-off";
      lightLabel.textContent = "Light: OFF";
    } else {
      btnLight.className = "bambu-ctrl-btn light-off";
      lightLabel.textContent = "Light";
    }
  }
}

function armBambuStop() {
  const btn = document.getElementById("bambu-ctrl-stop");
  const box = document.getElementById("bambu-stop-confirm");
  if (btn) btn.style.display = "none";
  if (box) box.classList.add("active");
}

function cancelBambuStop() {
  const btn = document.getElementById("bambu-ctrl-stop");
  const box = document.getElementById("bambu-stop-confirm");
  if (btn) btn.style.display = "inline-flex";
  if (box) box.classList.remove("active");
}

async function confirmBambuStop() {
  cancelBambuStop();
  await sendBambuControl("stop");
}

async function toggleBambuPauseResume() {
  const paused = liveData.bambu && liveData.bambu.gcode_state === "PAUSE";
  await sendBambuControl(paused ? "resume" : "pause");
}

async function toggleBambuLight() {
  const nextOn = !(liveData.bambu && liveData.bambu.chamber_light === true);
  await sendBambuControl("light", nextOn);
}

/**
 * @param {string} action
 * @param {boolean | null} [lightOn]
 */
async function sendBambuControl(action, lightOn = null) {
  const fb = document.getElementById("bambu-control-feedback");
  if (fb) fb.textContent = `Sending ${action}...`;
  try {
    const body = lightOn === null ? { action } : { action, light_on: lightOn };
    const res = await fetch("/api/bambu/control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (fb) {
      fb.textContent = data.ok ? (data.message || "Sent") : (data.error || "Command failed");
    }
    setTimeout(loadBambuStatus, 400);
  } catch (e) {
    if (fb) fb.textContent = "Request failed";
  }
}

function openBambuModal() {
  if (liveData.bambu) {
    if (liveData.bambu.ip) setInput("bambu-ip", liveData.bambu.ip);
    if (liveData.bambu.serial) setInput("bambu-serial", liveData.bambu.serial);
  }
  const details = document.getElementById("bambu-connect-details");
  if (details) {
    const detected = Boolean(liveData.bambu && (liveData.bambu.online || (liveData.bambu.ip && liveData.bambu.serial)));
    if (details instanceof HTMLDetailsElement) details.open = !detected;
  }
  renderBambuModal();
  openModal("modal-bambu");
}

function setBambuConnectBusy(busy) {
  for (const id of ["bambu-ip", "bambu-serial", "bambu-code", "bambu-scan-btn", "bambu-connect-btn"]) {
    const el = getBtn(id);
    if (el) el.disabled = busy;
  }
  const bar = document.getElementById("bambu-busy-bar");
  if (bar) bar.hidden = !busy;
}

async function discoverBambu() {
  const msg = document.getElementById("bambu-scan-msg");
  if (msg) msg.textContent = "Scanning local network...";
  setBambuConnectBusy(true);
  try {
    const res = await fetch("/api/bambu/discover", { method: "POST" });
    const d = await res.json();
    if (d.found) {
      setInput("bambu-ip", d.ip);
      setInput("bambu-serial", d.serial);
      if (msg) msg.textContent = `Found ${d.model} at ${d.ip}`;
    } else {
      if (msg) msg.textContent = "No printer detected — enter IP & Serial manually.";
    }
  } catch (e) {
    if (msg) msg.textContent = "Network scan failed — enter IP & Serial manually.";
  } finally {
    setBambuConnectBusy(false);
  }
}

async function connectBambu() {
  const ip = (getInput("bambu-ip")?.value ?? "").trim();
  const serial = (getInput("bambu-serial")?.value ?? "").trim();
  const access_code = (getInput("bambu-code")?.value ?? "").trim();
  const msg = document.getElementById("bambu-scan-msg");
  if (!ip || !serial || !access_code) {
    if (msg) msg.textContent = "Enter IP, Serial, and 8-digit Access Code.";
    return;
  }
  if (msg) msg.textContent = "Connecting to printer...";
  setBambuConnectBusy(true);
  try {
    await fetch("/api/bambu/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ip, serial, access_code }),
    });
    await new Promise((r) => setTimeout(r, 1000));
    await loadBambuStatus();
    if (msg) {
      msg.textContent = liveData.bambu && liveData.bambu.online
        ? "Connected to printer."
        : (liveData.bambu && liveData.bambu.message ? liveData.bambu.message : "Connection requested.");
    }
  } catch (e) {
    if (msg) msg.textContent = "Connection request failed.";
  } finally {
    setBambuConnectBusy(false);
  }
}

/**
 * @param {string | number} printId
 * @param {string} title
 * @param {string} [source]
 * @param {any} [profile]
 */
function openPrintModal(printId, title, source = "printables", profile = null) {
  pendingPrint = { id: printId, title, source, profile };
  const titleEl = document.getElementById("print-modal-title");
  if (titleEl) titleEl.textContent = profile ? `${title} (${profile.title})` : title;
  const metaEl = document.getElementById("print-modal-meta");
  if (metaEl) {
    metaEl.textContent = profile
      ? `Est. ${profile.time_label}${profile.weight_g ? ` · ${profile.weight_g.toFixed(1)} g` : ""}`
      : "";
  }
  const fbEl = document.getElementById("print-modal-feedback");
  if (fbEl) fbEl.textContent = "";
  const list = document.getElementById("print-slot-list");
  if (!list) return;
  list.innerHTML = "";
  const trays = (liveData.bambu && liveData.bambu.trays && liveData.bambu.trays.length)
    ? liveData.bambu.trays
    : [{ id: 0, label: "External Spool", material: "PLA", color_hex: "#94a3b8", remain_pct: -1 }];

  selectedTrayId = trays[0].id;
  trays.forEach((t, idx) => {
    const btn = document.createElement("button");
    btn.className = "slot-btn" + (idx === 0 ? " active" : "");
    btn.innerHTML = `
      <div class="stl-info">
        <span class="tray-dot" style="background:${t.color_hex}"></span>
        <div>
          <div style="font-weight:600">${escapeHtml(t.label)} · ${escapeHtml(t.material)}</div>
          <div class="muted" style="font-size:11px">${t.remain_pct >= 0 ? `${t.remain_pct}% remaining` : "Ready"}</div>
        </div>
      </div>
      <span class="link-accent">${idx === 0 ? "Selected" : "Select"}</span>
    `;
    btn.onclick = () => {
      selectedTrayId = t.id;
      list.querySelectorAll(".slot-btn").forEach((el) => {
        el.classList.remove("active");
        if (el.lastElementChild) el.lastElementChild.textContent = "Select";
      });
      btn.classList.add("active");
      if (btn.lastElementChild) btn.lastElementChild.textContent = "Selected";
    };
    list.appendChild(btn);
  });
  renderBambuModal();
  openModal("modal-print");
}

async function confirmBambuPrint() {
  const fbEl = document.getElementById("print-modal-feedback");
  const btn = getBtn("btn-confirm-print");
  if (pendingPrint.source === "makerworld") {
    if (!pendingPrint.profile || !pendingPrint.profile.id) {
      if (fbEl) fbEl.textContent = "Select a print profile first.";
      return;
    }
    if (btn) btn.disabled = true;
    if (fbEl) fbEl.textContent = "Downloading profile and sending to printer...";
    try {
      const res = await fetch("/api/makerworld/print", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instance_id: pendingPrint.profile.id,
          title: pendingPrint.title,
          tray_id: selectedTrayId,
        }),
      });
      const data = await res.json();
      if (res.status === 401) {
        closeModal("modal-print");
        openBambuCloudModal();
        return;
      }
      if (!data.ok) {
        if (fbEl) fbEl.textContent = data.error || "Failed to start print.";
        return;
      }
      const bPill = document.getElementById("bambu-status");
      if (bPill) bPill.textContent = data.message;
      closeModal("modal-print");
      showDashboardToast({ kind: "ok", title: "Print Started", message: data.message, autoDismissMs: 12000 });
    } catch (e) {
      if (fbEl) fbEl.textContent = "Request failed.";
    } finally {
      if (btn) btn.disabled = false;
    }
    return;
  }

  const res = await fetch("/api/bambu/print", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ print_id: pendingPrint.id, title: pendingPrint.title, tray_id: selectedTrayId }),
  });
  const data = await res.json();
  const bPill = document.getElementById("bambu-status");
  if (bPill) bPill.textContent = data.message;
  closeModal("modal-print");
}

// --- Bambu Cloud Auth (for MakerWorld) ---
async function refreshBambuCloudStatus() {
  try {
    const res = await fetch("/api/makerworld/auth/status");
    const st = await res.json();
    const pill = document.getElementById("mw-auth-pill");
    const badge = document.getElementById("mw-cloud-badge");
    const sub = document.getElementById("mw-cloud-sub");
    const loginBox = document.getElementById("mw-cloud-login-box");
    const signedBox = document.getElementById("mw-cloud-signedin-box");

    if (pill) {
      pill.classList.toggle("signed-in", Boolean(st.signed_in));
      pill.textContent = st.signed_in ? `● ${st.email || "Bambu Cloud"}` : "Sign in (Bambu)";
    }
    if (badge) {
      badge.className = `fit-badge ${st.signed_in ? "ok" : "warn"}`;
      badge.textContent = st.signed_in ? "● Signed in" : "● Signed out";
    }
    if (sub) {
      sub.textContent = st.signed_in
        ? `Signed in as ${st.email || "Bambu User"}`
        : "Sign in to download MakerWorld print profiles";
    }
    if (loginBox) loginBox.style.display = st.signed_in ? "none" : "flex";
    if (signedBox) signedBox.style.display = st.signed_in ? "flex" : "none";
  } catch (e) {}
}

function openBambuCloudModal() {
  mwNeedsVerifyCode = false;
  const codeInput = getInput("mw-cloud-code");
  const btn = getBtn("mw-cloud-submit-btn");
  const msg = document.getElementById("mw-cloud-msg");
  if (codeInput) {
    codeInput.style.display = "none";
    codeInput.value = "";
  }
  if (btn) btn.textContent = "Sign In";
  if (msg) msg.textContent = "";
  refreshBambuCloudStatus();
  openModal("modal-bambu-cloud");
}

async function submitBambuCloudLogin() {
  const email = (getInput("mw-cloud-email")?.value ?? "").trim();
  const password = (getInput("mw-cloud-pass")?.value ?? "");
  const code = (getInput("mw-cloud-code")?.value ?? "").trim();
  const msg = document.getElementById("mw-cloud-msg");
  const btn = getBtn("mw-cloud-submit-btn");

  if (!email) {
    if (msg) msg.textContent = "Enter your Bambu Lab email.";
    return;
  }
  if (btn) btn.disabled = true;
  try {
    let data;
    if (mwNeedsVerifyCode) {
      if (msg) msg.textContent = "Verifying code...";
      const res = await fetch("/api/makerworld/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code }),
      });
      data = await res.json();
    } else {
      if (msg) msg.textContent = "Signing in...";
      const res = await fetch("/api/makerworld/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      data = await res.json();
    }
    if (msg) msg.textContent = data.message || "";
    if (data.needs_code) {
      mwNeedsVerifyCode = true;
      const codeEl = document.getElementById("mw-cloud-code");
      if (codeEl) codeEl.style.display = "block";
      if (btn) btn.textContent = "Verify Code";
    } else if (data.ok) {
      await refreshBambuCloudStatus();
      closeModal("modal-bambu-cloud");
    }
  } catch (e) {
    if (msg) msg.textContent = "Login request failed.";
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function saveBambuCloudToken() {
  const token = (getInput("mw-cloud-token")?.value ?? "").trim();
  const email = (getInput("mw-cloud-email")?.value ?? "").trim();
  const msg = document.getElementById("mw-cloud-msg");
  const res = await fetch("/api/makerworld/auth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, email }),
  });
  const data = await res.json();
  if (msg) msg.textContent = data.message || "";
  if (data.ok) {
    await refreshBambuCloudStatus();
    closeModal("modal-bambu-cloud");
  }
}

async function logoutBambuCloud() {
  await fetch("/api/makerworld/auth/logout", { method: "POST" });
  await refreshBambuCloudStatus();
}

// --- Polestar Helpers ---
let lastPolestarEmbedCoords = "";
let polestarClimateTemp = 21.0;
let polestarLinkBattery = localStorage.getItem("mm_polestar_link_battery") !== "0";
let polestarActionBusy = false;

function adjustPolestarTemp(delta) {
  if (isPolestarCommandBusy()) return;
  polestarClimateTemp = Math.min(28, Math.max(16, Math.round((polestarClimateTemp + delta) * 2) / 2));
  const el = document.getElementById("ps-modal-temp-val");
  if (el) el.textContent = `${polestarClimateTemp.toFixed(1)}°C`;
}

function togglePolestarBatteryLink(checked) {
  polestarLinkBattery = typeof checked === "boolean" ? checked : !polestarLinkBattery;
  try { localStorage.setItem("mm_polestar_link_battery", polestarLinkBattery ? "1" : "0"); } catch {}
  renderPolestarModal();
}

async function sendPolestarClimate(start, includeBattery) {
  if (isPolestarCommandBusy()) return;
  polestarActionBusy = true;
  polestarClimateRetryLabel = "";
  refreshWidgetsOfType("polestar");
  refreshWidgetsOfType("commute");
  renderPolestarModal();
  renderCommuteDepartureCard();
  try {
    const res = await apiFetchJson(
      "/api/polestar/climate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: start ? "start" : "stop",
          target_temp_c: polestarClimateTemp,
          include_battery: Boolean(includeBattery),
        }),
      },
      { label: `POST /api/polestar/climate (${start ? "start" : "stop"})`, timeoutMs: 22000 }
    );
    const data = res.data;
    if (data && data.status) liveData.polestar = data.status;
    if (!res.ok) {
      polestarClimateRetryLabel = res.timedOut ? "Timed out · Retry" : "Failed · Retry";
      showDashboardToast({
        kind: res.timedOut ? "warn" : "err",
        title: "Polestar Climate",
        message: res.error || "Climate command failed",
        autoDismissMs: 5500,
      });
    } else {
      polestarClimateRetryLabel = "";
      const st = data?.climate?.status || "SENT";
      showDashboardToast({
        kind: "ok",
        title: "Polestar",
        message: `${start ? "Preheat started" : "Preheat stopped"} (${st}) · ${res.ms}ms`,
        autoDismissMs: 3200,
      });
      if (data?.status?.climate?.running_status === "pending") {
        setTimeout(() => refreshPolestar(), 8000);
      }
    }
  } finally {
    polestarActionBusy = false;
    syncPolestar3DEnvironment();
    refreshWidgetsOfType("polestar");
    refreshWidgetsOfType("commute");
    renderPolestarModal();
    renderCommuteDepartureCard();
  }
}

function togglePolestarPreheat() {
  if (isPolestarCommandBusy()) return;
  const cli = liveData.polestar?.climate;
  const isOn = Boolean(cli && (cli.running_status === "on" || cli.running_status === "pending"));
  sendPolestarClimate(!isOn, false);
}

function togglePolestarClimateOnly() {
  if (isPolestarCommandBusy()) return;
  const cli = liveData.polestar?.climate;
  const isOn = Boolean(cli && (cli.running_status === "on" || cli.running_status === "pending"));
  sendPolestarClimate(!isOn, false);
}

async function togglePolestarBatteryOnly() {
  if (isPolestarCommandBusy()) return;
  polestarActionBusy = true;
  const next = !Boolean(liveData.polestar?.battery_preconditioning);
  refreshWidgetsOfType("polestar");
  refreshWidgetsOfType("commute");
  renderPolestarModal();
  renderCommuteDepartureCard();
  try {
    const res = await fetch("/api/polestar/battery-preconditioning", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: next ? "start" : "stop" }),
    });
    const data = await res.json();
    if (data && data.status) liveData.polestar = data.status;
    if (data && !data.ok) {
      showDashboardToast({
        kind: "err",
        title: "Polestar Battery",
        message: data.error || data.result?.message || data.result?.status || "Battery preconditioning failed",
        autoDismissMs: 5000,
      });
    }
  } catch {
    showDashboardToast({ kind: "err", title: "Polestar Battery", message: "Failed to reach Polestar battery API", autoDismissMs: 5000 });
  } finally {
    polestarActionBusy = false;
    syncPolestar3DEnvironment();
    refreshWidgetsOfType("polestar");
    refreshWidgetsOfType("commute");
    renderPolestarModal();
    renderCommuteDepartureCard();
  }
}

function renderPolestarModal() {
  const ps = liveData.polestar;
  const badge = document.getElementById("polestar-online-badge");
  const title = document.getElementById("polestar-modal-title");
  const vinEl = document.getElementById("polestar-modal-vin");
  const telemetryWrap = document.getElementById("polestar-telemetry-wrap");
  const details = document.getElementById("polestar-modal-details");
  const cachedBox = document.getElementById("polestar-cached-box");
  const cachedMsg = document.getElementById("polestar-cached-msg");
  const form = document.getElementById("polestar-connect-form");
  const actions = document.getElementById("polestar-connected-actions");
  if (!badge || !form || !actions) return;

  const threshSlider = getInput("ps-modal-threshold");
  const threshLabel = document.getElementById("ps-modal-threshold-val");
  if (threshSlider) threshSlider.value = String(polestarLowThreshold);
  if (threshLabel) threshLabel.textContent = `${polestarLowThreshold}%`;

  if (ps && ps.connected) {
    badge.className = "fit-badge ok";
    badge.textContent = "● Connected";
    if (title) title.textContent = ps.model || "Polestar 2";
    if (vinEl) vinEl.textContent = ps.vin ? `VIN ${ps.vin}` : "";
    if (details) {
      const extraParts = [];
      if (ps.charger_connected === true) extraParts.push("Cable: Plugged In");
      else if (ps.charger_connected === false) extraParts.push("Cable: Unplugged");
      if (ps.avg_consumption_kwh_per_100km != null) {
        extraParts.push(`Avg: ${ps.avg_consumption_kwh_per_100km} kWh/100 km`);
      }
      if (ps.days_to_service != null || ps.distance_to_service_km != null) {
        const svc = [];
        if (ps.days_to_service != null) svc.push(`${ps.days_to_service}d`);
        if (ps.distance_to_service_km != null) svc.push(`${ps.distance_to_service_km.toLocaleString()} km`);
        extraParts.push(`Service: ${svc.join(" / ")}`);
      }
      if (ps.service_warning) extraParts.push(`⚠ ${ps.service_warning}`);
      details.textContent = extraParts.join(" · ");
    }
    if (telemetryWrap) telemetryWrap.style.display = "flex";

    const soc = ps.battery_pct != null ? Math.max(0, Math.min(100, Number(ps.battery_pct))) : null;
    const socEl = document.getElementById("ps-modal-soc");
    const socBar = document.getElementById("ps-modal-soc-bar");
    const rangeEl = document.getElementById("ps-modal-range");
    const odoEl = document.getElementById("ps-modal-odo");
    const stripEl = document.getElementById("ps-modal-status-strip");
    const mapCard = document.getElementById("ps-modal-map-card");
    const addrEl = document.getElementById("ps-modal-address");
    const mapFrame = document.getElementById("ps-modal-map-frame");

    if (socEl) socEl.textContent = soc != null ? `${soc}%` : "--%";
    if (socBar) socBar.style.width = `${soc != null ? soc : 0}%`;
    if (rangeEl) rangeEl.textContent = ps.range_km != null ? `${ps.range_km} km` : "-- km";
    if (odoEl) odoEl.textContent = ps.odometer_km != null ? `${ps.odometer_km.toLocaleString()} km` : "-- km";

    const statusPill = document.getElementById("polestar-modal-status-pill");
    const charging = (ps.charging_status || "").toLowerCase().includes("charging") && !(ps.charging_status || "").toLowerCase().includes("not");
    if (statusPill) {
      statusPill.style.display = "inline-block";
      statusPill.className = `ps-status-pill${charging ? " charging" : ""}`;
      statusPill.textContent = charging ? "⚡ Charging" : (ps.charging_status || "Parked");
    }

    if (stripEl) {
      if (charging) {
        const powerText = ps.charging_power_kw ? ` · ${ps.charging_power_kw} kW` : "";
        const minsLeft = ps.time_to_full_min || ps.charging_mins;
        const etaText = minsLeft ? `Ready at ${formatEtaTime(minsLeft)}` : "";
        stripEl.style.display = "flex";
        stripEl.className = "ps-status-strip charging";
        stripEl.innerHTML = `
          <span>⚡ ${escapeHtml(ps.charging_status || "Charging")}${escapeHtml(powerText)}</span>
          <span class="muted" style="font-size:12px">${escapeHtml(etaText)}</span>
        `;
      } else {
        stripEl.style.display = "none";
      }
    }

    // Climate, Battery Preconditioning & Exterior Status in modal
    const cli = ps.climate || null;
    const isCliOn = Boolean(cli && (cli.running_status === "on" || cli.running_status === "pending"));
    const carBusy = isPolestarCommandBusy();
    const cliBtn = getBtn("ps-modal-climate-btn");
    const cliState = document.getElementById("ps-modal-climate-state");
    const tempVal = document.getElementById("ps-modal-temp-val");
    if (tempVal) {
      tempVal.textContent = `${polestarClimateTemp.toFixed(1)}°C`;
      const tempStepper = tempVal.closest(".ps-temp-stepper");
      if (tempStepper) {
        tempStepper.querySelectorAll("button").forEach((b) => { b.disabled = carBusy; });
      }
    }
    if (cliBtn) {
      cliBtn.disabled = carBusy;
      cliBtn.setAttribute("aria-busy", carBusy ? "true" : "false");
      cliBtn.className = `ps-action-btn${isCliOn ? " climate-on" : ""}${carBusy ? " busy" : ""}`;
    }
    if (cliState) {
      cliState.innerHTML = carBusy
        ? `<span class="commute-spinner" aria-hidden="true"></span><span>${escapeHtml(commuteDepartBusy ? "Busy…" : "Waiting…")}</span>`
        : escapeHtml(isCliOn ? (cli.running_status === "pending" ? "Pending" : "Heating") : "Off");
    }

    const isBatOn = Boolean(ps.battery_preconditioning);
    const batPill = document.getElementById("ps-modal-battery-pill");
    if (batPill) {
      batPill.className = `ps-ext-pill ${isBatOn ? "precond" : ""}`;
      batPill.textContent = isBatOn ? "Battery: Precond" : "Battery: Idle";
    }

    const depRow = document.getElementById("ps-modal-departure-row");
    if (depRow) {
      const dep = ps.departure && Date.now() / 1000 <= ps.departure.target_unix + 600 ? ps.departure : null;
      if (commuteDepartBusy) {
        depRow.style.display = "flex";
        depRow.className = "commute-depart-active-bar loading";
        depRow.setAttribute("aria-busy", "true");
        depRow.innerHTML = `
          <div class="commute-depart-active-main">
            <span class="commute-spinner" aria-hidden="true"></span>
            <span class="commute-depart-active-txt">${escapeHtml(commuteDepartPendingLabel || "Updating departure…")}</span>
          </div>
        `;
      } else if (dep) {
        const rem = getRemainingDepartureMin(dep);
        const info = getCommuteConditioningInfo(rem, dep);
        const destPart = dep.destination ? ` · ${dep.destination}` : "";
        depRow.style.display = "flex";
        depRow.setAttribute("aria-busy", "false");
        depRow.className = `commute-depart-active-bar${info.mode === "immediate" ? " immediate" : ""}`;
        depRow.innerHTML = `
          <div class="commute-depart-active-main">
            <span class="commute-depart-dot"></span>
            <span class="commute-depart-active-txt">Depart ${escapeHtml(fmtDepartLabelFromUnix(dep.target_unix))} (${fmtCommuteDuration(rem)})${escapeHtml(destPart)} · <span class="muted" style="font-weight:500">${escapeHtml(info.short)}</span></span>
          </div>
          <button type="button" class="commute-depart-cancel" ${carBusy ? "disabled" : ""} onclick="cancelCommuteDeparture(event)" title="Cancel departure" aria-label="Cancel departure">✕</button>
        `;
      } else {
        depRow.style.display = "none";
        depRow.innerHTML = "";
      }
    }

    const extBox = document.getElementById("ps-modal-ext-box");
    const extSum = document.getElementById("ps-modal-ext-summary");
    const extPills = document.getElementById("ps-modal-ext-pills");
    const extLock = document.getElementById("ps-modal-lock-pill");
    if (extBox && extSum && extPills) {
      if (ps.exterior) {
        const ext = ps.exterior;
        extBox.style.display = "block";
        if (extLock) {
          const locked = ext.central_lock === "locked";
          extLock.className = `ps-ext-pill ${ext.central_lock === "unknown" ? "" : (locked ? "ok" : "open")}`;
          extLock.textContent = ext.central_lock === "unknown" ? "Lock: --" : (locked ? "Locked" : "Unlocked");
        }
        const isOpen = (v) => v === "open" || v === "ajar";
        const winOpen = [ext.front_left_window, ext.front_right_window, ext.rear_left_window, ext.rear_right_window].some(isOpen);
        const openItems = [];
        if (isOpen(ext.front_left_door)) openItems.push("FL Door");
        if (isOpen(ext.front_right_door)) openItems.push("FR Door");
        if (isOpen(ext.rear_left_door)) openItems.push("RL Door");
        if (isOpen(ext.rear_right_door)) openItems.push("RR Door");
        if (isOpen(ext.hood)) openItems.push("Hood");
        if (isOpen(ext.tailgate)) openItems.push("Tailgate");
        if (winOpen) openItems.push("Windows");
        if (isOpen(ext.sunroof)) openItems.push("Sunroof");

        if (openItems.length) {
          extSum.textContent = "";
          extPills.innerHTML = openItems.map((lbl) => `<span class="ps-ext-pill open">${escapeHtml(lbl)} Open</span>`).join("");
        } else {
          extSum.textContent = "All doors, windows & hatches closed";
          extPills.innerHTML = "";
        }
      } else {
        extBox.style.display = "none";
      }
    }

    if (mapCard && ps.latitude != null && ps.longitude != null) {
      mapCard.style.display = "block";
      const lat = Number(ps.latitude);
      const lon = Number(ps.longitude);
      if (addrEl) {
        addrEl.textContent = ps.location_address || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
      }
      const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
      if (mapFrame && lastPolestarEmbedCoords !== key) {
        lastPolestarEmbedCoords = key;
        setPolestarIframeMap(mapFrame, lat, lon, 15);
      }
    } else if (mapCard) {
      mapCard.style.display = "none";
    }

    if (cachedBox) cachedBox.style.display = "none";
    form.style.display = "none";
    actions.style.display = "flex";
  } else {
    const statusPill = document.getElementById("polestar-modal-status-pill");
    if (statusPill) statusPill.style.display = "none";
    badge.className = "fit-badge warn";
    badge.textContent = ps && ps.configured ? "● Token Cached" : "● Demo";
    if (title) title.textContent = "Polestar 2";
    if (vinEl) vinEl.textContent = "";
    if (telemetryWrap) telemetryWrap.style.display = "none";
    if (details) details.textContent = ps && ps.error ? `Last error: ${ps.error}` : "";
    if (cachedBox) {
      if (ps && ps.configured) {
        cachedBox.style.display = "flex";
        if (cachedMsg) {
          cachedMsg.textContent = ps.email
            ? `Cached OAuth session for ${ps.email}. Retry without re-entering credentials.`
            : "Cached OAuth session found. Retry without re-entering credentials.";
        }
      } else {
        cachedBox.style.display = "none";
      }
    }
    form.style.display = "flex";
    actions.style.display = "none";
  }
}

function openPolestarModal() {
  polestarSceneOpen = false;
  syncPolestarScenePaneVisibility();
  renderPolestarModal();
  openModal("modal-polestar");
}

let polestarDeparturesOpen = false;
let polestarTimersData = null;
let polestarTimersBusy = false;
let polestarTimerAddHour = 8;
let polestarTimerAddMin = 30;

function syncPolestarScenePaneVisibility() {
  const overview = document.getElementById("polestar-overview-pane");
  const departures = document.getElementById("polestar-departures-pane");
  const scene = document.getElementById("polestar-scene-pane");
  const sceneBtn = document.getElementById("polestar-scene-btn");
  const depBtn = document.getElementById("polestar-departures-btn");
  if (overview) overview.style.display = (polestarSceneOpen || polestarDeparturesOpen) ? "none" : "flex";
  if (departures) departures.style.display = polestarDeparturesOpen ? "flex" : "none";
  if (scene) scene.style.display = polestarSceneOpen ? "flex" : "none";
  if (depBtn) {
    depBtn.textContent = polestarDeparturesOpen ? "← Back" : "Departures";
    depBtn.classList.toggle("active", polestarDeparturesOpen);
  }
  if (sceneBtn) {
    sceneBtn.textContent = polestarSceneOpen ? "← Back" : "✦ Scene";
    sceneBtn.classList.toggle("active", polestarSceneOpen);
  }
  if (polestarSceneOpen) {
    const canvas = document.getElementById("polestar-modal-scene-canvas");
    if (canvas && window.Polestar3DViewer) {
      if (modalPolestar3dViewer) modalPolestar3dViewer.destroy();
      modalPolestar3dViewer = new window.Polestar3DViewer(canvas, liveData.polestarColor, currentPolestarEnv());
    }
  } else if (modalPolestar3dViewer) {
    modalPolestar3dViewer.destroy();
    modalPolestar3dViewer = null;
  }
}

function togglePolestarScenePane() {
  polestarSceneOpen = !polestarSceneOpen;
  if (polestarSceneOpen) polestarDeparturesOpen = false;
  syncPolestarScenePaneVisibility();
}

function togglePolestarDeparturesPane() {
  polestarDeparturesOpen = !polestarDeparturesOpen;
  if (polestarDeparturesOpen) {
    polestarSceneOpen = false;
    renderPolestarTimerPicker();
    loadPolestarTimers();
  }
  syncPolestarScenePaneVisibility();
}

function renderPolestarTimerPicker() {
  const hh = document.getElementById("ps-dep-hh");
  const mm = document.getElementById("ps-dep-mm");
  if (hh) hh.textContent = String(polestarTimerAddHour).padStart(2, "0");
  if (mm) mm.textContent = String(polestarTimerAddMin).padStart(2, "0");
}

function stepPolestarTimerHour(delta) {
  polestarTimerAddHour = (polestarTimerAddHour + delta + 24) % 24;
  renderPolestarTimerPicker();
}

function stepPolestarTimerMin(delta) {
  polestarTimerAddMin = (polestarTimerAddMin + delta + 60) % 60;
  renderPolestarTimerPicker();
}

function renderPolestarTimersList() {
  const listEl = document.getElementById("ps-departures-list");
  const countEl = document.getElementById("ps-dep-count");
  if (!listEl) return;
  const d = polestarTimersData;
  if (!d) {
    if (countEl) countEl.textContent = "0";
    listEl.innerHTML = `<div class="muted" style="font-size:12px;text-align:center;padding:10px">${polestarTimersBusy ? "Loading timers…" : "No timers loaded."}</div>`;
    return;
  }
  const pendingList = (d.pending || []).map((t) => ({ ...t, _state: "Pending", _cls: "pend" }));
  const pendingIdx = new Set(pendingList.map((t) => t.index));
  const syncedList = (d.timers || [])
    .filter((t) => !pendingIdx.has(t.index))
    .map((t) => ({ ...t, _state: t.activated ? "Active" : "Inactive", _cls: t.activated ? "on" : "off" }));
  const rows = [...pendingList, ...syncedList];
  if (countEl) countEl.textContent = String(rows.length);
  if (!rows.length) {
    listEl.innerHTML = `<div class="muted" style="font-size:12px;text-align:center;padding:10px">No departure timers on vehicle.</div>`;
    return;
  }
  listEl.innerHTML = rows.map((t) => {
    const timeStr = `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;
    const meta = `Slot ${t.index} · ${t.repeat ? "Repeat" : (t.start_date || "One-off")}`;
    return `
      <div class="ps-timer-row">
        <div style="display:flex;align-items:center;gap:8px;min-width:0">
          <strong style="font-size:15px;font-variant-numeric:tabular-nums">${timeStr}</strong>
          <span class="ps-timer-pill ${t._cls}">${t._state}</span>
          <span class="muted" style="font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(meta)}</span>
        </div>
        <button type="button" class="ps-btn-danger" ${polestarTimersBusy ? "disabled" : ""} onclick="deletePolestarTimer('${escapeHtml(t.timer_id)}')">Delete</button>
      </div>
    `;
  }).join("");
}

async function loadPolestarTimers() {
  polestarTimersBusy = true;
  renderPolestarTimersList();
  try {
    const res = await apiFetchJson("/api/polestar/timers", {}, { label: "GET /api/polestar/timers", timeoutMs: 15000 });
    if (res.ok && res.data?.data) {
      polestarTimersData = res.data.data;
    } else if (!res.ok) {
      showDashboardToast({
        kind: res.timedOut ? "warn" : "err",
        title: "Polestar Timers",
        message: res.error || "Failed to load timers",
        autoDismissMs: 4500,
      });
    }
  } finally {
    polestarTimersBusy = false;
    renderPolestarTimersList();
  }
}

async function addPolestarTimer() {
  if (polestarTimersBusy || isPolestarCommandBusy()) return;
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), polestarTimerAddHour, polestarTimerAddMin, 0, 0);
  if (target.getTime() <= now.getTime() + 5 * 60000) {
    target.setDate(target.getDate() + 1);
  }
  const targetUnix = Math.floor(target.getTime() / 1000);
  polestarTimersBusy = true;
  renderPolestarTimersList();
  try {
    const res = await apiFetchJson(
      "/api/polestar/departure",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set", target_unix: targetUnix, target_temp_c: polestarClimateTemp }),
      },
      { label: "POST /api/polestar/departure (add timer)", timeoutMs: 22000 }
    );
    if (res.data?.status) liveData.polestar = res.data.status;
    if (res.ok) {
      showDashboardToast({ kind: "ok", title: "Polestar Timers", message: `Timer added (${String(polestarTimerAddHour).padStart(2, "0")}:${String(polestarTimerAddMin).padStart(2, "0")})`, autoDismissMs: 3200 });
      await loadPolestarTimers();
    } else {
      showDashboardToast({ kind: res.timedOut ? "warn" : "err", title: "Polestar Timers", message: res.error || "Add timer failed", autoDismissMs: 5000 });
    }
  } finally {
    polestarTimersBusy = false;
    renderPolestarTimersList();
    renderPolestarModal();
  }
}

async function deletePolestarTimer(timerId) {
  if (!timerId || polestarTimersBusy) return;
  polestarTimersBusy = true;
  renderPolestarTimersList();
  try {
    const res = await apiFetchJson(
      "/api/polestar/timers/delete",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timer_id: timerId }),
      },
      { label: "POST /api/polestar/timers/delete", timeoutMs: 18000 }
    );
    if (res.ok) {
      showDashboardToast({ kind: "ok", title: "Polestar Timers", message: `Delete sent · ${res.ms}ms`, autoDismissMs: 2600 });
      await loadPolestarTimers();
    } else {
      showDashboardToast({ kind: res.timedOut ? "warn" : "err", title: "Polestar Timers", message: res.error || "Delete failed", autoDismissMs: 5000 });
    }
  } finally {
    polestarTimersBusy = false;
    renderPolestarTimersList();
  }
}

async function deleteAllPolestarTimers() {
  if (polestarTimersBusy) return;
  polestarTimersBusy = true;
  renderPolestarTimersList();
  try {
    const res = await apiFetchJson(
      "/api/polestar/timers/delete-all",
      { method: "POST" },
      { label: "POST /api/polestar/timers/delete-all", timeoutMs: 90000 }
    );
    if (res.ok) {
      showDashboardToast({ kind: "ok", title: "Polestar Timers", message: res.data?.result?.message || "Delete all sent", autoDismissMs: 3200 });
      await loadPolestarTimers();
      refreshPolestar();
    } else {
      showDashboardToast({ kind: res.timedOut ? "warn" : "err", title: "Polestar Timers", message: res.error || "Delete all failed", autoDismissMs: 5000 });
    }
  } finally {
    polestarTimersBusy = false;
    renderPolestarTimersList();
  }
}

function _activateSceneChip(btn) {
  if (!btn || !btn.parentElement) return;
  btn.parentElement.querySelectorAll(".ps-scene-chip").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
}

function setPolestarSceneSky(btn, minutes, label) {
  _activateSceneChip(btn);
  polestarSceneOverride.minutes = minutes;
  const valEl = document.getElementById("ps-scene-time-val");
  if (valEl) valEl.textContent = label || "Live";
  const slider = getInput("ps-scene-time-slider");
  if (slider) slider.value = String(minutes == null ? 785 : minutes);
  syncPolestar3DEnvironment();
}

function setPolestarSceneSlider(val) {
  const mins = Number(val);
  polestarSceneOverride.minutes = mins;
  const hh = String(Math.floor(mins / 60)).padStart(2, "0");
  const mm = String(mins % 60).padStart(2, "0");
  const valEl = document.getElementById("ps-scene-time-val");
  if (valEl) valEl.textContent = `${hh}:${mm}`;
  const chips = document.getElementById("ps-scene-sky-chips");
  if (chips) chips.querySelectorAll(".ps-scene-chip").forEach((b) => b.classList.remove("active"));
  syncPolestar3DEnvironment();
}

function setPolestarSceneWeather(btn, kind) {
  _activateSceneChip(btn);
  polestarSceneOverride.kind = kind;
  syncPolestar3DEnvironment();
}

function setPolestarSceneLights(btn, mode) {
  _activateSceneChip(btn);
  polestarSceneOverride.lights = mode || "auto";
  syncPolestar3DEnvironment();
}

function togglePolestarScenePart(btn, key) {
  const cur = Boolean(polestarSceneOverride[key]);
  const next = !cur;
  polestarSceneOverride[key] = next ? true : null;
  if (btn) btn.classList.toggle("active", next);
  syncPolestar3DEnvironment();
}

function resetPolestarScene() {
  polestarSceneOverride.minutes = null;
  polestarSceneOverride.kind = null;
  polestarSceneOverride.lights = "auto";
  polestarSceneOverride.doorFL = null;
  polestarSceneOverride.doorFR = null;
  polestarSceneOverride.hoodOpen = null;
  polestarSceneOverride.preheating = null;
  polestarSceneOverride.batteryPrecond = null;
  ["ps-scene-sky-chips", "ps-scene-weather-chips", "ps-scene-light-chips"].forEach((id) => {
    const row = document.getElementById(id);
    if (!row) return;
    row.querySelectorAll(".ps-scene-chip").forEach((b, idx) => b.classList.toggle("active", idx === 0));
  });
  const partRow = document.getElementById("ps-scene-part-chips");
  if (partRow) partRow.querySelectorAll(".ps-scene-chip").forEach((b) => b.classList.remove("active"));
  const valEl = document.getElementById("ps-scene-time-val");
  if (valEl) valEl.textContent = "Live";
  const slider = getInput("ps-scene-time-slider");
  if (slider) slider.value = "785";
  syncPolestar3DEnvironment();
}

function setPolestarIframeMap(frame, lat, lon, zoom = 15) {
  if (!frame) return;
  const key = getTomTomKey();
  if (!key) {
    frame.removeAttribute("srcdoc");
    const dLon = 0.004;
    const dLat = 0.0025;
    frame.src = `https://www.openstreetmap.org/export/embed.html?bbox=${lon - dLon},${lat - dLat},${lon + dLon},${lat + dLat}&layer=mapnik&marker=${lat},${lon}`;
    return;
  }
  const theme = document.documentElement.getAttribute("data-theme") || "";
  const isLight = theme === "daylight" || theme === "paper";
  const mapStyle = isLight ? "2/basic_street-light" : "2/basic_street-dark";
  const ttStyleUrl = `https://api.tomtom.com/style/1/style/22.2.1-9?key=${encodeURIComponent(key)}&map=${mapStyle}`;
  frame.removeAttribute("src");
  frame.srcdoc = `<!DOCTYPE html><html><head>
    <link rel="stylesheet" href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css" />
    <script src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js"></script>
    <style>
      html,body,#m{margin:0;width:100%;height:100%;overflow:hidden;background:#0b101b}
      #m.osm .maplibregl-canvas{${isLight ? "" : "filter:invert(100%) hue-rotate(180deg) brightness(94%) contrast(90%) saturate(75%)"}}
      .pin{width:14px;height:14px;border-radius:50%;background:#38bdf8;border:2.5px solid #fff;box-shadow:0 0 12px rgba(56,189,248,0.9)}
      .ctrls{position:absolute;right:8px;top:8px;display:flex;flex-direction:column;gap:4px;z-index:3}
      .ctrls button{width:26px;height:26px;border-radius:7px;border:1px solid rgba(148,163,184,0.3);background:rgba(15,23,42,0.85);color:#e2e8f0;font-size:14px;cursor:pointer}
    </style></head><body>
    <div id="m"></div>
    <div class="ctrls"><button id="zi">+</button><button id="zo">−</button><button id="rc">⌖</button></div>
    <script>
      const osmFallback={version:8,sources:{osm:{type:"raster",tiles:["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],tileSize:256,attribution:"© OpenStreetMap"}},layers:[{id:"osm",type:"raster",source:"osm"}]};
      let fb=false;
      const map=new maplibregl.Map({container:"m",style:${JSON.stringify(ttStyleUrl)},center:[${Number(lon)},${Number(lat)}],zoom:${zoom},minZoom:10,maxZoom:18,dragRotate:false,pitchWithRotate:false});
      map.on("error",(e)=>{const s=e?.error?.status;if(!fb&&(!map.isStyleLoaded()||s===401||s===403||s===404)){fb=true;document.getElementById("m").classList.add("osm");map.setStyle(osmFallback);}});
      const el=document.createElement("div");el.className="pin";
      new maplibregl.Marker({element:el,anchor:"center"}).setLngLat([${Number(lon)},${Number(lat)}]).addTo(map);
      document.getElementById("zi").onclick=()=>map.zoomTo(map.getZoom()+0.75,{duration:220});
      document.getElementById("zo").onclick=()=>map.zoomTo(map.getZoom()-0.75,{duration:220});
      document.getElementById("rc").onclick=()=>map.flyTo({center:[${Number(lon)},${Number(lat)}],zoom:${zoom},duration:400});
    </script></body></html>`;
}

function openPolestarMapModal() {
  const ps = liveData.polestar;
  if (!ps || ps.latitude == null || ps.longitude == null) return;
  const lat = ps.latitude;
  const lon = ps.longitude;
  const title = document.getElementById("polestar-map-title");
  const coords = document.getElementById("polestar-map-coords");
  const frame = document.getElementById("polestar-map-frame");
  if (title) title.textContent = ps.location_address || ps.model || "Polestar 2";
  if (coords) coords.textContent = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  if (frame) {
    setPolestarIframeMap(frame, lat, lon, 15);
  }
  openModal("modal-polestar-map");
}

async function connectPolestar() {
  const email = (getInput("polestar-email")?.value ?? "").trim();
  const password = (getInput("polestar-password")?.value ?? "");
  const vin = (getInput("polestar-vin")?.value ?? "").trim();
  const msg = document.getElementById("polestar-connect-msg");
  if (!email || !password) {
    if (msg) msg.textContent = "Enter your Polestar ID email and password.";
    return;
  }
  if (msg) msg.textContent = "Signing in to Polestar ID...";
  try {
    const res = await fetch("/api/polestar/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, vin: vin || null }),
    });
    const data = await res.json();
    if (data.ok && data.status) {
      liveData.polestar = data.status;
      lastPolestarSig = "";
      if (msg) msg.textContent = "Connected!";
      renderPolestarModal();
      refreshWidgetsOfType("polestar");
    } else {
      if (msg) msg.textContent = data.error || "Connection failed.";
      await loadPolestarStatus();
    }
  } catch (e) {
    if (msg) msg.textContent = "Request failed.";
  }
}

async function refreshPolestar() {
  try {
    const res = await fetch("/api/polestar/refresh", { method: "POST" });
    liveData.polestar = await res.json();
    lastPolestarSig = "";
    renderPolestarModal();
    refreshWidgetsOfType("polestar");
  } catch (e) {}
}

async function disconnectPolestar() {
  await fetch("/api/polestar/disconnect", { method: "POST" });
  liveData.polestar = { configured: false, connected: false };
  lastPolestarSig = "";
  renderPolestarModal();
  refreshWidgetsOfType("polestar");
}

// --- Spotify Helpers ---
function connectSpotify() {
  const input = getInput("spotify-client-id");
  const cid = input ? input.value.trim() : "";
  if ((!liveData.spotify || !liveData.spotify.configured) && !cid) {
    alert("Enter your Spotify Developer App Client ID (or set MM_SPOTIFY_CLIENT_ID).");
    return;
  }
  window.location.href = cid ? `/api/spotify/login?client_id=${encodeURIComponent(cid)}` : "/api/spotify/login";
}
async function spotifyControl(action) {
  if (action === "next") {
    const firstRow = document.querySelector("#disco-queue-list .sp-track-row:not(.queue-leaving)");
    if (firstRow) {
      firstRow.classList.add("queue-leaving");
      setTimeout(() => firstRow.remove(), 240);
    }
  }
  await fetch(`/api/spotify/control?action=${encodeURIComponent(action)}`, { method: "POST" });
  setTimeout(loadSpotifyStatus, 350);
}

let spotifyScrubbing = false;

function syncSpotifyScrubberUi(posMs, durMs) {
  const pct = durMs > 0 ? Math.min(100, (posMs / durMs) * 100) : 0;
  qsa(".spotify-scrubber, .disco-scrubber:not(.disco-volume-slider)").forEach((el) => {
    const inp = /** @type {HTMLInputElement} */ (el);
    const maxVal = Math.max(1, durMs || 1);
    inp.max = String(maxVal);
    inp.value = String(Math.min(posMs, maxVal));
    el.style.setProperty("--pct", `${pct.toFixed(1)}%`);
  });
  qsa(".spotify-pos-time").forEach((el) => {
    el.textContent = fmtMs(posMs);
  });
  qsa(".spotify-dur-time").forEach((el) => {
    el.textContent = fmtMs(durMs);
  });
  updateActiveKaraokeLine(posMs);
  updateWidgetKaraokeLines(posMs);
}

function onSpotifyScrubInput(input) {
  spotifyScrubbing = true;
  const pos = Number(input.value) || 0;
  const dur = Number(input.max) || 1;
  syncSpotifyScrubberUi(pos, dur);
}

async function onSpotifyScrubCommit(input) {
  const pos = Math.round(Number(input.value) || 0);
  spotifyAnchorMs = pos;
  spotifyAnchorAt = performance.now();
  if (liveData.spotify) liveData.spotify.progress_ms = pos;
  try {
    await fetch(`/api/spotify/seek?position_ms=${pos}`, { method: "POST" });
  } finally {
    spotifyScrubbing = false;
    setTimeout(loadSpotifyStatus, 350);
  }
}

/** @type {any[]} */
let spotifyPlaylistsCache = [];
/** @type {any} */
let selectedSpotifyPlaylist = null;
/** @type {any[]} */
let selectedSpotifyTracks = [];
/** @type {number | null} */
let spTracksNextOffset = null;
let spTracksLoading = false;
let spTracksMode = "playlist"; // "playlist" | "search"

function reconnectSpotify() {
  window.location.href = "/api/spotify/login";
}

function showSpotifyModalError(msg, allowReconnect = false) {
  const errEl = document.getElementById("sp-modal-error");
  const recBtn = document.getElementById("sp-reconnect-btn");
  if (errEl) {
    errEl.textContent = msg;
    errEl.style.display = "block";
  }
  if (recBtn && allowReconnect) {
    recBtn.style.display = "inline-flex";
  }
}

async function openSpotifyPlaylistsModal() {
  openModal("modal-spotify-playlists");
  const devEl = document.getElementById("sp-modal-device");
  const errEl = document.getElementById("sp-modal-error");
  const recBtn = document.getElementById("sp-reconnect-btn");
  const plList = document.getElementById("sp-pl-list");

  const devName = liveData.spotify && liveData.spotify.device_name;
  if (devEl) {
    devEl.style.display = devName ? "inline-flex" : "none";
    devEl.textContent = devName ? `● ${devName}` : "";
  }
  if (errEl) errEl.style.display = "none";
  if (recBtn) recBtn.style.display = "inline-flex";
  if (plList) plList.innerHTML = `<div class="muted" style="padding:12px;font-size:12px">Loading playlists...</div>`;

  try {
    const res = await fetch("/api/spotify/playlists");
    const data = await res.json();
    if (!data.ok) {
      showSpotifyModalError(data.error || "Failed to load playlists.", true);
      if (plList) plList.innerHTML = "";
      return;
    }
    spotifyPlaylistsCache = data.playlists || [];
    renderSpotifyPlaylists();
    if (spotifyPlaylistsCache.length && !selectedSpotifyPlaylist) {
      selectSpotifyPlaylist(spotifyPlaylistsCache[0].id);
    }
  } catch (e) {
    if (errEl) {
      errEl.textContent = "Failed to load playlists.";
      errEl.style.display = "block";
    }
  }
}

function renderSpotifyPlaylists() {
  const plList = document.getElementById("sp-pl-list");
  if (!plList) return;
  const q = (getInput("sp-pl-search")?.value || "").toLowerCase().trim();
  const filtered = spotifyPlaylistsCache.filter((p) => p.name.toLowerCase().includes(q));
  if (!filtered.length) {
    plList.innerHTML = `<div class="muted" style="padding:12px;font-size:12px">No playlists found.</div>`;
    return;
  }
  plList.innerHTML = filtered
    .map((p) => {
      const active = selectedSpotifyPlaylist && selectedSpotifyPlaylist.id === p.id;
      const cover = p.image
        ? `<img class="sp-pl-cover" src="${escapeHtml(p.image)}" alt="" />`
        : `<div class="sp-pl-cover" style="display:flex;align-items:center;justify-content:center;color:#34d399;font-weight:700">♫</div>`;
      return `
        <button class="sp-pl-row ${active ? "active" : ""}" onclick="selectSpotifyPlaylist('${escapeHtml(p.id)}')">
          ${cover}
          <div style="min-width:0;flex:1">
            <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(p.name)}</div>
            <div class="muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${p.tracks_total} tracks · ${escapeHtml(p.owner)}</div>
          </div>
        </button>
      `;
    })
    .join("");
}

async function selectSpotifyPlaylist(id) {
  const pl = spotifyPlaylistsCache.find((p) => p.id === id);
  if (!pl) return;
  selectedSpotifyPlaylist = pl;
  spTracksMode = "playlist";
  selectedSpotifyTracks = [];
  spTracksNextOffset = null;
  spTracksLoading = false;
  renderSpotifyPlaylists();

  const coverEl = getImg("sp-sel-cover");
  const nameEl = document.getElementById("sp-sel-name");
  const metaEl = document.getElementById("sp-sel-meta");
  const playBtn = document.getElementById("sp-play-all-btn");
  const filterWrap = document.getElementById("sp-pl-track-filter-wrap");
  const filterInput = getInput("sp-pl-track-filter");
  const trackList = document.getElementById("sp-track-list");

  if (coverEl) {
    coverEl.src = pl.image || "";
    coverEl.style.display = pl.image ? "block" : "none";
  }
  if (nameEl) nameEl.textContent = pl.name;
  if (metaEl) metaEl.textContent = `${pl.tracks_total} tracks · ${pl.owner}`;
  if (playBtn) playBtn.style.display = "inline-flex";
  if (filterWrap) filterWrap.style.display = "block";
  if (filterInput) filterInput.value = "";
  if (trackList) {
    trackList.scrollTop = 0;
    trackList.innerHTML = `<div class="muted" style="padding:12px;font-size:12px">Loading tracks...</div>`;
    trackList.onscroll = () => {
      if (spTracksMode !== "playlist" || spTracksLoading || spTracksNextOffset === null) return;
      if (trackList.scrollTop + trackList.clientHeight >= trackList.scrollHeight - 120) {
        loadSpotifyPlaylistPage(pl.id, spTracksNextOffset, true);
      }
    };
  }

  await loadSpotifyPlaylistPage(id, 0, false);
}

async function loadSpotifyPlaylistPage(id, offset, append) {
  const trackList = document.getElementById("sp-track-list");
  if (!trackList) return;
  spTracksLoading = true;
  try {
    const res = await fetch(`/api/spotify/playlist?id=${encodeURIComponent(id)}&offset=${offset}`);
    const data = await res.json();
    if (!data.ok) {
      if (!append) {
        showSpotifyModalError(data.error || "Failed to load tracks.", true);
        trackList.innerHTML = `<div class="muted" style="padding:12px;font-size:12px">${escapeHtml(data.error || "Failed to load tracks.")}</div>`;
      }
      return;
    }
    const pageTracks = data.tracks || [];
    selectedSpotifyTracks = append ? selectedSpotifyTracks.concat(pageTracks) : pageTracks;
    spTracksNextOffset = typeof data.next_offset === "number" ? data.next_offset : null;

    renderPlaylistTracks();
  } catch (e) {
    if (!append) {
      trackList.innerHTML = `<div class="muted" style="padding:12px;font-size:12px">Failed to load tracks.</div>`;
    }
  } finally {
    spTracksLoading = false;
  }
}

function renderPlaylistTracks() {
  const trackList = document.getElementById("sp-track-list");
  if (!trackList || spTracksMode !== "playlist") return;
  if (!selectedSpotifyTracks.length) {
    trackList.innerHTML = `<div class="muted" style="padding:12px;font-size:12px">No tracks in this playlist.</div>`;
    return;
  }
  const q = (getInput("sp-pl-track-filter")?.value || "").toLowerCase().trim();
  const matches = selectedSpotifyTracks
    .map((t, idx) => ({ t, idx }))
    .filter(({ t }) => !q || t.name.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q));

  if (!matches.length) {
    trackList.innerHTML = `<div class="muted" style="padding:12px;font-size:12px">No loaded tracks match "${escapeHtml(q)}".</div>`;
    return;
  }

  let html = matches
    .map(
      ({ t, idx }) => `
      <button class="sp-track-row" onclick="playSpotifyTrackAt(${idx})">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1">
          <span class="sp-track-num">${idx + 1}</span>
          <div style="min-width:0;flex:1">
            <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.name)}</div>
            <div class="muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.artist)}</div>
          </div>
        </div>
        <span class="muted" style="font-size:11px;font-variant-numeric:tabular-nums;flex-shrink:0">${fmtMs(t.duration_ms)}</span>
      </button>
    `
    )
    .join("");

  if (spTracksNextOffset !== null) {
    html += `<div class="sp-tracks-more muted" style="padding:10px;text-align:center;font-size:11px">Scroll for more (${selectedSpotifyTracks.length} loaded)...</div>`;
  }
  trackList.innerHTML = html;
}

async function searchSpotifySongs() {
  const q = (getInput("sp-song-query")?.value || "").trim();
  if (!q) return;
  spTracksMode = "search";
  spTracksNextOffset = null;
  const coverEl = document.getElementById("sp-sel-cover");
  const nameEl = document.getElementById("sp-sel-name");
  const metaEl = document.getElementById("sp-sel-meta");
  const playBtn = document.getElementById("sp-play-all-btn");
  const filterWrap = document.getElementById("sp-pl-track-filter-wrap");
  const trackList = document.getElementById("sp-track-list");

  if (coverEl) coverEl.style.display = "none";
  if (nameEl) nameEl.textContent = `Global Search: "${q}"`;
  if (metaEl) metaEl.textContent = "Spotify catalog";
  if (playBtn) playBtn.style.display = "none";
  if (filterWrap) filterWrap.style.display = "none";
  if (trackList) {
    trackList.scrollTop = 0;
    trackList.innerHTML = `<div class="muted" style="padding:12px;font-size:12px">Searching Spotify...</div>`;
  }

  try {
    const res = await fetch(`/api/spotify/search?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    if (!data.ok) {
      showSpotifyModalError(data.error || "Search failed.", false);
      if (trackList) trackList.innerHTML = "";
      return;
    }
    const tracks = data.tracks || [];
    selectedSpotifyTracks = tracks;
    if (metaEl) metaEl.textContent = `${tracks.length} results · Click any song to play`;
    if (!tracks.length) {
      if (trackList) trackList.innerHTML = `<div class="muted" style="padding:12px;font-size:12px">No matching songs found.</div>`;
      return;
    }
    if (trackList) {
      trackList.innerHTML = tracks
      .map(
        (t, idx) => `
        <button class="sp-track-row" onclick="playSingleTrack('${escapeHtml(t.uri)}')">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1">
            <span class="sp-track-num">${idx + 1}</span>
            <div style="min-width:0;flex:1">
              <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.name)}</div>
              <div class="muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.artist)}</div>
            </div>
          </div>
          <span class="muted" style="font-size:11px;font-variant-numeric:tabular-nums;flex-shrink:0">${fmtMs(t.duration_ms)}</span>
        </button>
      `
      )
      .join("");
    }
  } catch (e) {
    if (trackList) trackList.innerHTML = `<div class="muted" style="padding:12px;font-size:12px">Search failed.</div>`;
  }
}

async function playSingleTrack(uri) {
  await sendSpotifyPlay({ uris: [uri] });
}

async function playSelectedPlaylist() {
  if (!selectedSpotifyPlaylist) return;
  if (selectedSpotifyPlaylist.uri === "__liked__") {
    await playSpotifyTrackAt(0);
  } else {
    await sendSpotifyPlay({ context_uri: selectedSpotifyPlaylist.uri });
  }
}

async function playSpotifyTrackAt(idx) {
  const t = selectedSpotifyTracks[idx];
  if (!t || !selectedSpotifyPlaylist) return;
  if (selectedSpotifyPlaylist.uri === "__liked__") {
    const windowUris = selectedSpotifyTracks.slice(idx, idx + 50).map((item) => item.uri);
    await sendSpotifyPlay({ uris: windowUris });
  } else {
    await sendSpotifyPlay({ context_uri: selectedSpotifyPlaylist.uri, offset_uri: t.uri });
  }
}

async function sendSpotifyPlay(payload) {
  const errEl = document.getElementById("sp-modal-error");
  if (errEl) errEl.style.display = "none";
  try {
    const res = await fetch("/api/spotify/play", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok) {
      showDiscoLibError(data.error || "Playback failed — make sure a Spotify device is active.");
      if (errEl) {
        errEl.textContent = data.error || "Playback failed — make sure a Spotify device is active.";
        errEl.style.display = "block";
      }
      return;
    }
    setTimeout(loadSpotifyStatus, 450);
  } catch (e) {
    if (errEl) {
      errEl.textContent = "Playback request failed.";
      errEl.style.display = "block";
    }
  }
}

// --- Disco Mode & Synced Karaoke Lyrics ---
let discoLyricsKey = "";
/** @type {any[]} */
let discoSyncedLines = [];
let discoLastActiveIdx = -1;
let discoLyricsOffsetMs = 0;
let discoLikedTrackId = "";
let discoTrackLiked = false;
let discoVolumeDragging = false;

function getLyricsOffsetMap() {
  try {
    return JSON.parse(localStorage.getItem("mm_disco_lyrics_offsets") || "{}");
  } catch (e) {
    return {};
  }
}

function getLyricsOffsetKey(sp) {
  if (!sp || !sp.track) return "";
  return `${sp.track}|${sp.artist || ""}`;
}

function updateOffsetLabel() {
  const el = document.getElementById("disco-offset-val");
  if (!el) return;
  const sec = (discoLyricsOffsetMs / 1000).toFixed(1);
  el.textContent = discoLyricsOffsetMs > 0 ? `+${sec}s` : `${sec}s`;
}

function nudgeLyricsOffset(deltaMs) {
  discoLyricsOffsetMs += deltaMs;
  updateOffsetLabel();
  const key = getLyricsOffsetKey(liveData.spotify);
  if (key) {
    const map = getLyricsOffsetMap();
    if (discoLyricsOffsetMs === 0) delete map[key];
    else map[key] = discoLyricsOffsetMs;
    try {
      localStorage.setItem("mm_disco_lyrics_offsets", JSON.stringify(map));
    } catch (e) {}
  }
  discoLastActiveIdx = -1;
  updateActiveKaraokeLine(getSpotifyProgressMs());
}

function openDiscoMode() {
  showScreen("disco");
  setDiscoView("lyrics");
  syncDiscoScreen(true);
}

function setDiscoView(mode) {
  ["lyrics", "queue", "library"].forEach((m) => {
    const pane = document.getElementById(`disco-view-${m}`);
    const tab = document.getElementById(`disco-tab-${m}`);
    const portTab = document.getElementById(`disco-port-tab-${m}`);
    const active = m === mode;
    if (pane) pane.style.display = active ? "flex" : "none";
    if (tab) tab.classList.toggle("active", active);
    if (portTab) portTab.classList.toggle("active", active);
  });
  if (mode === "library") {
    if (spotifyPlaylistsCache.length) {
      showDiscoLibError("");
      showDiscoLibSub("playlists");
      renderDiscoLibraryPlaylists();
    } else {
      loadDiscoLibrary();
    }
  }
}

function showDiscoLibSub(sub) {
  ["playlists", "tracks", "search"].forEach((s) => {
    const el = document.getElementById(`disco-lib-${s}`);
    if (el) el.style.display = s === sub ? (s === "playlists" ? "grid" : "flex") : "none";
  });
}

function showDiscoLibError(msg) {
  const box = document.getElementById("disco-lib-error");
  const msgEl = document.getElementById("disco-lib-error-msg");
  if (msgEl) msgEl.textContent = msg;
  if (box) box.style.display = msg ? "flex" : "none";
}

async function loadDiscoLibrary() {
  const grid = document.getElementById("disco-lib-playlists");
  if (!grid) return;
  showDiscoLibError("");
  showDiscoLibSub("playlists");
  grid.innerHTML = `<div class="muted" style="font-size:13px">Loading playlists...</div>`;
  try {
    const res = await fetch("/api/spotify/playlists");
    const data = await res.json();
    if (!data.ok) {
      showDiscoLibError(data.error || "Failed to load playlists.");
      grid.innerHTML = "";
      return;
    }
    spotifyPlaylistsCache = data.playlists || [];
    renderDiscoLibraryPlaylists();
  } catch (e) {
    showDiscoLibError("Failed to load playlists.");
    grid.innerHTML = "";
  }
}

function renderDiscoLibraryPlaylists() {
  const grid = document.getElementById("disco-lib-playlists");
  if (!grid) return;
  if (!spotifyPlaylistsCache.length) {
    grid.innerHTML = `<div class="muted" style="font-size:13px">No playlists found.</div>`;
    return;
  }
  grid.innerHTML = spotifyPlaylistsCache
    .map((p) => {
      const cover = p.image
        ? `<img class="disco-pl-cover" src="${escapeHtml(p.image)}" alt="" />`
        : `<div class="disco-pl-cover" style="color:#34d399">${p.id === "__liked__" ? "♥" : "♫"}</div>`;
      return `
        <button class="disco-pl-card" onclick="openDiscoPlaylist('${escapeHtml(p.id)}')">
          ${cover}
          <div style="min-width:0;flex:1">
            <div style="font-size:13px;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(p.name)}</div>
            <div class="muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${p.tracks_total} tracks</div>
          </div>
        </button>
      `;
    })
    .join("");
}

let discoPlaylistLoadSeq = 0;

async function openDiscoPlaylist(id) {
  const pl = spotifyPlaylistsCache.find((p) => p.id === id);
  if (!pl) return;
  const mySeq = ++discoPlaylistLoadSeq;
  selectedSpotifyPlaylist = pl;
  selectedSpotifyTracks = [];
  spTracksNextOffset = null;
  spTracksLoading = false;
  showDiscoLibError("");
  showDiscoLibSub("tracks");

  const titleEl = document.getElementById("disco-pl-title");
  const metaEl = document.getElementById("disco-pl-meta");
  const filterEl = getInput("disco-pl-filter");
  const listEl = document.getElementById("disco-lib-track-list");

  if (titleEl) titleEl.textContent = pl.name;
  if (metaEl) metaEl.textContent = `${pl.tracks_total} tracks · ${pl.owner}`;
  if (filterEl) filterEl.value = "";
  const jumpMenu = document.getElementById("disco-pl-jump-menu");
  if (jumpMenu) jumpMenu.style.display = "none";
  if (listEl) {
    listEl.scrollTop = 0;
    listEl.innerHTML = `<div class="muted" style="padding:8px;font-size:13px">Loading tracks...</div>`;
    listEl.onscroll = null;
  }
  await loadDiscoPlaylistPage(id, 0, false, mySeq);
  while (spTracksNextOffset !== null && mySeq === discoPlaylistLoadSeq) {
    await loadDiscoPlaylistPage(id, spTracksNextOffset, true, mySeq);
  }
}

async function loadDiscoPlaylistPage(id, offset, append, seq) {
  const listEl = document.getElementById("disco-lib-track-list");
  if (!listEl) return;
  spTracksLoading = true;
  try {
    const res = await fetch(`/api/spotify/playlist?id=${encodeURIComponent(id)}&offset=${offset}`);
    const data = await res.json();
    if (seq !== discoPlaylistLoadSeq) return;
    if (!data.ok) {
      if (!append) {
        showDiscoLibError(data.error || "Failed to load tracks.");
        listEl.innerHTML = "";
      }
      spTracksNextOffset = null;
      return;
    }
    const prevScroll = listEl.scrollTop;
    const pageTracks = data.tracks || [];
    selectedSpotifyTracks = append ? selectedSpotifyTracks.concat(pageTracks) : pageTracks;
    spTracksNextOffset = typeof data.next_offset === "number" ? data.next_offset : null;
    renderDiscoPlaylistTracks();
    listEl.scrollTop = prevScroll;
    if ((getInput("disco-pl-filter")?.value || "").trim()) {
      onDiscoPlaylistJumpInput();
    }
  } catch (e) {
    spTracksNextOffset = null;
    if (!append) listEl.innerHTML = `<div class="muted" style="padding:8px;font-size:13px">Failed to load tracks.</div>`;
  } finally {
    spTracksLoading = false;
  }
}

function renderDiscoPlaylistTracks() {
  const listEl = document.getElementById("disco-lib-track-list");
  if (!listEl) return;
  if (!selectedSpotifyTracks.length) {
    listEl.innerHTML = `<div class="muted" style="padding:8px;font-size:13px">No tracks</div>`;
    return;
  }

  let html = selectedSpotifyTracks
    .map(
      (t, idx) => `
      <div class="sp-track-row" data-track-idx="${idx}" role="button" tabindex="0" onclick="playSpotifyTrackAt(${idx})">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1">
          <span class="sp-track-num">${idx + 1}</span>
          <div style="min-width:0;flex:1">
            <div style="font-size:13px;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.name)}</div>
            <div class="muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.artist)}</div>
          </div>
        </div>
        <button class="sp-queue-btn" title="Add to queue" onclick="event.stopPropagation(); queueSpotifyTrack('${escapeHtml(t.uri)}', this)">+ Queue</button>
        <span class="muted" style="font-size:11px;font-variant-numeric:tabular-nums;flex-shrink:0">${fmtMs(t.duration_ms)}</span>
      </div>
    `
    )
    .join("");
  if (spTracksNextOffset !== null) {
    html += `<div class="muted" style="padding:8px;text-align:center;font-size:11px">Loading more on scroll (${selectedSpotifyTracks.length})...</div>`;
  }
  listEl.innerHTML = html;
}

function getDiscoJumpMatches(q) {
  if (!q) return [];
  return selectedSpotifyTracks
    .map((t, idx) => ({ t, idx }))
    .filter(({ t }) => t.name.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q));
}

function onDiscoPlaylistJumpInput() {
  const q = (getInput("disco-pl-filter")?.value || "").toLowerCase().trim();
  const menu = document.getElementById("disco-pl-jump-menu");
  if (!menu) return;
  if (!q) {
    menu.style.display = "none";
    return;
  }
  const matches = getDiscoJumpMatches(q).slice(0, 25);
  menu.style.display = "flex";
  const loadingNote = spTracksNextOffset !== null
    ? `<div class="muted" style="padding:6px 10px;font-size:11px">Loading full playlist (${selectedSpotifyTracks.length} loaded)...</div>`
    : "";
  if (!matches.length) {
    menu.innerHTML = loadingNote || `<div class="muted" style="padding:8px;font-size:12px">No matching songs</div>`;
    return;
  }
  menu.innerHTML = matches
    .map(
      ({ t, idx }) => `
      <button class="disco-jump-item" onclick="jumpToDiscoPlaylistTrack(${idx})">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1">
          <span class="sp-track-num">${idx + 1}</span>
          <div style="min-width:0;flex:1">
            <div style="font-size:12px;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.name)}</div>
            <div class="muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.artist)}</div>
          </div>
        </div>
        <span class="muted" style="font-size:11px;flex-shrink:0">Jump ↵</span>
      </button>
    `
    )
    .join("") + loadingNote;
}

function onDiscoPlaylistJumpKey(ev) {
  if (ev.key === "Escape") {
    const menu = document.getElementById("disco-pl-jump-menu");
    if (menu) menu.style.display = "none";
    return;
  }
  if (ev.key === "Enter") {
    ev.preventDefault();
    const q = (getInput("disco-pl-filter")?.value || "").toLowerCase().trim();
    const matches = getDiscoJumpMatches(q);
    if (matches.length) jumpToDiscoPlaylistTrack(matches[0].idx);
  }
}

function jumpToDiscoPlaylistTrack(idx) {
  const menu = document.getElementById("disco-pl-jump-menu");
  if (menu) menu.style.display = "none";
  const row = document.querySelector(`#disco-lib-track-list .sp-track-row[data-track-idx="${idx}"]`);
  if (!row) return;
  row.scrollIntoView({ block: "center", behavior: "smooth" });
  row.classList.remove("is-jumped");
  if (row instanceof HTMLElement) void row.offsetWidth;
  row.classList.add("is-jumped");
  setTimeout(() => row.classList.remove("is-jumped"), 1800);
}

async function searchDiscoGlobal() {
  const q = (getInput("disco-global-query")?.value || "").trim();
  if (!q) {
    showDiscoLibSub("playlists");
    return;
  }
  showDiscoLibError("");
  showDiscoLibSub("search");
  const titleEl = document.getElementById("disco-search-title");
  const listEl = document.getElementById("disco-lib-search-list");
  if (titleEl) titleEl.textContent = `"${q}"`;
  if (listEl) listEl.innerHTML = `<div class="muted" style="padding:8px;font-size:13px">Searching...</div>`;

  try {
    const res = await fetch(`/api/spotify/search?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    if (!data.ok) {
      showDiscoLibError(data.error || "Search failed.");
      if (listEl) listEl.innerHTML = "";
      return;
    }
    const tracks = data.tracks || [];
    if (!tracks.length) {
      if (listEl) listEl.innerHTML = `<div class="muted" style="padding:8px;font-size:13px">No results</div>`;
      return;
    }
    if (listEl) listEl.innerHTML = tracks
      .map(
        (t, idx) => `
        <div class="sp-track-row" role="button" tabindex="0" onclick="playSingleTrack('${escapeHtml(t.uri)}')">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1">
            <span class="sp-track-num">${idx + 1}</span>
            <div style="min-width:0;flex:1">
              <div style="font-size:13px;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.name)}</div>
              <div class="muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.artist)}</div>
            </div>
          </div>
          <button class="sp-queue-btn" title="Add to queue" onclick="event.stopPropagation(); queueSpotifyTrack('${escapeHtml(t.uri)}', this)">+ Queue</button>
          <span class="muted" style="font-size:11px;font-variant-numeric:tabular-nums;flex-shrink:0">${fmtMs(t.duration_ms)}</span>
        </div>
      `
      )
      .join("");
  } catch (e) {
    if (listEl) listEl.innerHTML = `<div class="muted" style="padding:8px;font-size:13px">Search failed</div>`;
  }
}

function toggleDiscoPlay() {
  const playing = liveData.spotify && liveData.spotify.playing;
  spotifyControl(playing ? "pause" : "play");
}

function parseLrc(lrcText) {
  const lines = [];
  const re = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)/;
  for (const raw of lrcText.split(/\r?\n/)) {
    const m = raw.match(re);
    if (!m) continue;
    const min = parseInt(m[1], 10);
    const sec = parseInt(m[2], 10);
    const fracStr = (m[3] || "0").padEnd(3, "0").slice(0, 3);
    const ms = min * 60000 + sec * 1000 + parseInt(fracStr, 10);
    const text = m[4].trim();
    if (text) lines.push({ ms, text });
  }
  return lines.sort((a, b) => a.ms - b.ms);
}

let discoArtColorUrl = "";

const coverColorCache = new Map();
let spotifyQuickPlaylistsRequested = false;

async function ensureSpotifyQuickPlaylists() {
  if (spotifyQuickPlaylistsRequested || (spotifyPlaylistsCache && spotifyPlaylistsCache.length)) return;
  spotifyQuickPlaylistsRequested = true;
  try {
    const res = await fetch("/api/spotify/playlists");
    const data = await res.json();
    if (data.ok && Array.isArray(data.playlists)) {
      spotifyPlaylistsCache = data.playlists;
      refreshWidgetsOfType("spotify");
    }
  } catch (e) {}
}

function playQuickPlaylist(uriOrId) {
  if (!uriOrId) return;
  if (uriOrId === "__liked__") {
    openDiscoMode();
    setTimeout(() => openDiscoPlaylist("__liked__"), 60);
    return;
  }
  sendSpotifyPlay({ context_uri: uriOrId });
}

function extractCoverColors(artUrl) {
  if (!artUrl) return Promise.resolve({ c1: "#10b981", c2: "#3b82f6" });
  if (coverColorCache.has(artUrl)) return Promise.resolve(coverColorCache.get(artUrl));
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 16;
        c.height = 16;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 16, 16);
        const data = ctx.getImageData(0, 0, 16, 16).data;

        const candidates = [];
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          if (luma > 30 && luma < 225) {
            candidates.push({ r, g, b, score: sat * 2 + (luma > 60 ? 0.5 : 0) });
          }
        }
        candidates.sort((a, b) => b.score - a.score);
        const c1 = candidates[0] || { r: 16, g: 185, b: 129 };
        const c2 =
          candidates.find(
            (p) => Math.abs(p.r - c1.r) + Math.abs(p.g - c1.g) + Math.abs(p.b - c1.b) > 110
          ) ||
          candidates[Math.min(12, candidates.length - 1)] || { r: 59, g: 130, b: 246 };

        const colors = { c1: `rgb(${c1.r}, ${c1.g}, ${c1.b})`, c2: `rgb(${c2.r}, ${c2.g}, ${c2.b})` };
        coverColorCache.set(artUrl, colors);
        resolve(colors);
      } catch (e) {
        resolve({ c1: "#10b981", c2: "#3b82f6" });
      }
    };
    img.onerror = () => resolve({ c1: "#10b981", c2: "#3b82f6" });
    img.src = artUrl;
  });
}

function applySpotifyTileColors(tile, artUrl) {
  if (!tile) return;
  extractCoverColors(artUrl).then(({ c1, c2 }) => {
    tile.style.setProperty("--sp-c1", c1);
    tile.style.setProperty("--sp-c2", c2);
  });
}

function applyDiscoCoverColors(artUrl) {
  const screen = document.getElementById("screen-disco");
  const bg = document.getElementById("disco-art-bg");
  if (!screen) return;

  if (bg) {
    bg.style.backgroundImage = artUrl ? `url("${artUrl}")` : "none";
    bg.style.opacity = artUrl ? "0.34" : "0";
  }

  if (!artUrl) {
    screen.style.setProperty("--disco-c1", "#c026d3");
    screen.style.setProperty("--disco-c2", "#4f46e5");
    return;
  }
  if (artUrl === discoArtColorUrl) return;
  discoArtColorUrl = artUrl;

  extractCoverColors(artUrl).then(({ c1, c2 }) => {
    screen.style.setProperty("--disco-c1", c1);
    screen.style.setProperty("--disco-c2", c2);
  });
}

function syncDiscoScreen(force = false) {
  const screen = document.getElementById("screen-disco");
  if (!screen || (!screen.classList.contains("active") && !force)) return;

  const sp = liveData.spotify;
  screen.classList.toggle("is-playing", Boolean(sp && sp.playing));
  const artEl = document.getElementById("disco-art");
  const fbEl = document.getElementById("disco-art-fallback");
  const trackEl = document.getElementById("disco-track");
  const artistEl = document.getElementById("disco-artist");
  const albumEl = document.getElementById("disco-album");
  const devEl = document.getElementById("disco-device");
  const playBtn = document.getElementById("disco-play-btn");

  if (!sp || !sp.connected) {
    if (trackEl) trackEl.textContent = "Spotify not connected";
    if (artistEl) artistEl.textContent = "Connect Spotify from the home grid";
    if (albumEl) albumEl.textContent = "";
    return;
  }

  [
    [artEl, fbEl],
    [getImg("disco-port-art"), document.getElementById("disco-port-art-fallback")],
  ].forEach(([imgEl, fallbackEl]) => {
    if (!imgEl || !fallbackEl) return;
    if (sp.album_art) {
      if (imgEl instanceof HTMLImageElement) imgEl.src = sp.album_art;
      imgEl.style.display = "block";
      fallbackEl.style.display = "none";
    } else {
      imgEl.style.display = "none";
      fallbackEl.style.display = "flex";
    }
  });
  applyDiscoCoverColors(sp.album_art || "");
  if (trackEl) trackEl.textContent = sp.track || "Nothing playing";
  if (artistEl) artistEl.textContent = sp.artist || "";
  if (albumEl) albumEl.textContent = sp.album || "";
  const sepEl = document.getElementById("disco-album-sep");
  if (sepEl) sepEl.style.display = sp.artist && sp.album ? "inline" : "none";
  if (devEl) devEl.textContent = sp.device_name ? `● ${sp.device_name} ▾` : "● Devices ▾";
  if (playBtn) playBtn.textContent = sp.playing ? "⏸" : "▶";

  const shufBtn = document.getElementById("disco-shuffle-btn");
  if (shufBtn) shufBtn.classList.toggle("is-on", Boolean(sp.shuffle_state));

  const repBtn = document.getElementById("disco-repeat-btn");
  if (repBtn) {
    const rep = sp.repeat_state || "off";
    repBtn.classList.toggle("is-on", rep !== "off");
    repBtn.textContent = rep === "track" ? "↻¹" : "↻";
    repBtn.title = `Repeat: ${rep}`;
  }

  if (typeof sp.volume_percent === "number" && !discoVolumeDragging) {
    const volEl = getInput("disco-volume");
    const volVal = document.getElementById("disco-volume-val");
    if (volEl) {
      volEl.value = String(sp.volume_percent);
      volEl.style.setProperty("--pct", `${sp.volume_percent}%`);
    }
    if (volVal) volVal.textContent = `${sp.volume_percent}%`;
  }

  syncSpotifyLikedState(sp);

  syncSpotifyScrubberUi(sp.progress_ms || 0, sp.duration_ms || 0);

  const key = `${sp.track}|${sp.artist}|${sp.album}`;
  if (key !== discoLyricsKey || force) {
    discoLyricsKey = key;
    loadDiscoLyrics(sp);
    loadDiscoQueue();
  }
}

async function loadDiscoLyrics(sp) {
  const box = document.getElementById("disco-lyrics-box");
  const nudge = document.getElementById("disco-sync-nudge");
  if (!box) return;

  discoSyncedLines = [];
  discoLastActiveIdx = -1;
  const savedOffset = getLyricsOffsetMap()[getLyricsOffsetKey(sp)];
  discoLyricsOffsetMs = typeof savedOffset === "number" ? savedOffset : 0;
  updateOffsetLabel();
  if (nudge) nudge.style.display = "none";

  if (!sp.track || sp.track === "Nothing playing") {
    box.innerHTML = "";
    return;
  }

  box.innerHTML = `<div class="muted" style="font-size:15px">Loading lyrics...</div>`;

  try {
    const qs = new URLSearchParams({
      track: sp.track || "",
      artist: sp.artist || "",
      album: sp.album || "",
      duration_ms: String(sp.duration_ms || 0),
    });
    const res = await fetch(`/api/spotify/lyrics?${qs.toString()}`);
    const data = await res.json();
    if (!data.ok) {
      box.innerHTML = "";
      return;
    }

    if (data.synced_lyrics) {
      discoSyncedLines = parseLrc(data.synced_lyrics);
      if (discoSyncedLines.length) {
        if (nudge) nudge.style.display = "inline-flex";
        box.innerHTML = discoSyncedLines
          .map(
            (l, idx) =>
              `<button class="disco-lyric-line" data-idx="${idx}" onclick="seekDiscoTo(${l.ms})">${escapeHtml(l.text)}</button>`
          )
          .join("");
        updateActiveKaraokeLine(getSpotifyProgressMs());
        return;
      }
    }

    if (data.plain_lyrics) {
      box.innerHTML = `<div style="white-space:pre-wrap;font-size:17px;line-height:1.7;color:rgba(255,255,255,0.78)">${escapeHtml(data.plain_lyrics)}</div>`;
      return;
    }

    box.innerHTML = `<div class="muted" style="font-size:15px">No lyrics available</div>`;
  } catch (e) {
    box.innerHTML = "";
  }
}

function updateActiveKaraokeLine(posMs) {
  if (!discoSyncedLines.length) return;
  const screen = document.getElementById("screen-disco");
  if (!screen || !screen.classList.contains("active")) return;

  const targetMs = posMs + discoLyricsOffsetMs;
  let activeIdx = 0;
  for (let i = 0; i < discoSyncedLines.length; i++) {
    if (targetMs >= discoSyncedLines[i].ms) activeIdx = i;
    else break;
  }
  if (activeIdx === discoLastActiveIdx) return;
  discoLastActiveIdx = activeIdx;

  const lines = qsa("#disco-lyrics-box .disco-lyric-line");
  lines.forEach((el, idx) => {
    el.classList.toggle("active", idx === activeIdx);
    el.classList.toggle("past", idx < activeIdx);
  });
  const activeEl = lines[activeIdx];
  if (activeEl) {
    activeEl.scrollIntoView({ block: "center", behavior: "smooth" });
  }
}

async function seekDiscoTo(ms) {
  spotifyAnchorMs = ms;
  spotifyAnchorAt = performance.now();
  if (liveData.spotify) liveData.spotify.progress_ms = ms;
  syncSpotifyScrubberUi(ms, liveData.spotify?.duration_ms || 0);
  await fetch(`/api/spotify/seek?position_ms=${ms}`, { method: "POST" });
  setTimeout(loadSpotifyStatus, 350);
}

/** @type {any[]} */
let discoQueueKeys = [];

async function loadDiscoQueue() {
  const list = document.getElementById("disco-queue-list");
  if (!list) return;
  if (!list.querySelector(".sp-track-row")) {
    list.innerHTML = `<div class="muted" style="padding:8px;font-size:12px">Loading queue...</div>`;
  }
  try {
    const res = await fetch("/api/spotify/queue");
    const data = await res.json();
    if (!data.ok) {
      if (!list.querySelector(".sp-track-row")) {
        list.innerHTML = `<div class="muted" style="padding:8px;font-size:12px">${escapeHtml(data.error || "Queue unavailable")}</div>`;
      }
      return;
    }
    const queue = data.queue || [];
    const tabQueue = document.getElementById("disco-tab-queue");
    const portTabQueue = document.getElementById("disco-port-tab-queue");
    const peek = document.getElementById("disco-next-peek");
    const label = queue.length ? `Up Next (${queue.length})` : "Up Next";
    if (tabQueue) tabQueue.textContent = label;
    if (portTabQueue) portTabQueue.textContent = label;
    if (peek) {
      if (queue.length) {
        peek.style.display = "inline-flex";
        peek.innerHTML = `<span style="opacity:0.55">UP NEXT</span> <strong style="color:#fff">${escapeHtml(queue[0].name)}</strong> · ${escapeHtml(queue[0].artist)} →`;
      } else {
        peek.style.display = "none";
      }
    }
    if (!queue.length) {
      discoQueueKeys = [];
      list.innerHTML = `<div class="muted" style="padding:8px;font-size:13px">Queue is empty</div>`;
      return;
    }
    const prevSet = new Set(discoQueueKeys);
    discoQueueKeys = queue.map((t, i) => `${t.uri || t.name}|${i}`);
    list.innerHTML = queue
      .map(
        (t, idx) => `
        <button class="sp-track-row ${prevSet.size && !prevSet.has(`${t.uri || t.name}|${idx + 1}`) && !prevSet.has(`${t.uri || t.name}|${idx}`) ? "queue-entering" : ""}" onclick="playSingleTrack('${escapeHtml(t.uri)}')">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1">
            <span class="sp-track-num">${idx + 1}</span>
            <div style="min-width:0;flex:1">
              <div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.name)}</div>
              <div class="muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.artist)}</div>
            </div>
          </div>
          <span class="muted" style="font-size:11px;font-variant-numeric:tabular-nums;flex-shrink:0">${fmtMs(t.duration_ms)}</span>
        </button>
      `
      )
      .join("");
  } catch (e) {
    if (!list.querySelector(".sp-track-row")) {
      list.innerHTML = `<div class="muted" style="padding:8px;font-size:12px">Failed to load queue.</div>`;
    }
  }
}

async function toggleDiscoShuffle() {
  const next = !(liveData.spotify && liveData.spotify.shuffle_state);
  if (liveData.spotify) liveData.spotify.shuffle_state = next;
  const homeShuf = document.getElementById("home-shuffle-btn");
  if (homeShuf) homeShuf.classList.toggle("is-on", next);
  syncDiscoScreen();
  await fetch(`/api/spotify/shuffle?state=${next}`, { method: "POST" });
  setTimeout(loadSpotifyStatus, 350);
}

async function cycleDiscoRepeat() {
  const cur = (liveData.spotify && liveData.spotify.repeat_state) || "off";
  const next = cur === "off" ? "context" : cur === "context" ? "track" : "off";
  if (liveData.spotify) liveData.spotify.repeat_state = next;
  syncDiscoScreen();
  await fetch(`/api/spotify/repeat?state=${next}`, { method: "POST" });
  setTimeout(loadSpotifyStatus, 350);
}

function syncSpotifyLikedState(sp) {
  if (sp && sp.track_id && sp.track_id !== discoLikedTrackId) {
    discoLikedTrackId = sp.track_id;
    refreshDiscoLikedState(sp.track_id);
  } else if (!sp || !sp.track_id) {
    discoLikedTrackId = "";
    discoTrackLiked = false;
    updateDiscoLikeBtn();
  }
}

function updateDiscoLikeBtn() {
  ["disco-like-btn", "home-like-btn"].forEach((id) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.textContent = discoTrackLiked ? "♥" : "♡";
    btn.classList.toggle("is-liked", discoTrackLiked);
  });
}

async function refreshDiscoLikedState(trackId) {
  try {
    const res = await fetch(`/api/spotify/liked?track_id=${encodeURIComponent(trackId)}`);
    const data = await res.json();
    if (data.ok && trackId === discoLikedTrackId) {
      discoTrackLiked = Boolean(data.saved);
      updateDiscoLikeBtn();
    }
  } catch (e) {}
}

async function toggleDiscoLike() {
  const tid = liveData.spotify && liveData.spotify.track_id;
  if (!tid) return;
  const next = !discoTrackLiked;
  discoTrackLiked = next;
  updateDiscoLikeBtn();
  const res = await fetch("/api/spotify/like", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ track_id: tid, saved: next }),
  });
  const data = await res.json();
  if (!data.ok) {
    discoTrackLiked = !next;
    updateDiscoLikeBtn();
    showDiscoLibError(data.error || "Could not update Liked Songs");
  }
}

let discoLastVolume = 50;

function updateDiscoMuteIcon(pct) {
  const btn = document.getElementById("disco-mute-btn");
  if (!btn) return;
  btn.textContent = pct <= 0 ? "🔇" : pct < 50 ? "🔉" : "🔊";
}

function onDiscoVolumeInput(input) {
  discoVolumeDragging = true;
  const pct = Number(input.value);
  if (pct > 0) discoLastVolume = pct;
  input.style.setProperty("--pct", `${pct}%`);
  updateDiscoMuteIcon(pct);
}

async function onDiscoVolumeCommit(input) {
  const pct = Number(input.value);
  discoVolumeDragging = false;
  if (pct > 0) discoLastVolume = pct;
  if (liveData.spotify) liveData.spotify.volume_percent = pct;
  updateDiscoMuteIcon(pct);
  await fetch(`/api/spotify/volume?percent=${pct}`, { method: "POST" });
}

async function toggleDiscoMute() {
  const slider = getInput("disco-volume");
  const current = slider ? Number(slider.value) : (liveData.spotify?.volume_percent ?? 50);
  if (current > 0) discoLastVolume = current;
  const next = current > 0 ? 0 : Math.max(10, discoLastVolume || 50);
  if (slider) {
    slider.value = String(next);
    slider.style.setProperty("--pct", `${next}%`);
  }
  if (liveData.spotify) liveData.spotify.volume_percent = next;
  updateDiscoMuteIcon(next);
  await fetch(`/api/spotify/volume?percent=${next}`, { method: "POST" });
}

async function toggleDiscoDevices(ev) {
  if (ev) ev.stopPropagation();
  const menu = document.getElementById("disco-device-menu");
  if (!menu) return;
  const open = menu.style.display !== "none";
  if (open) {
    menu.style.display = "none";
    return;
  }
  menu.style.display = "flex";
  menu.innerHTML = `<div class="muted" style="padding:8px;font-size:12px">Loading devices...</div>`;
  try {
    const res = await fetch("/api/spotify/devices");
    const data = await res.json();
    const devices = data.devices || [];
    if (!data.ok || !devices.length) {
      menu.innerHTML = `<div class="muted" style="padding:8px;font-size:12px">${escapeHtml(data.error || "No active devices found")}</div>`;
      return;
    }
    menu.innerHTML = devices
      .map(
        (d) => `
        <button class="disco-device-item ${d.is_active ? "active" : ""}" onclick="transferDiscoDevice('${escapeHtml(d.id)}')">
          <span>${escapeHtml(d.name)}</span>
          <span class="muted" style="font-size:11px">${escapeHtml(d.device_type)}</span>
        </button>
      `
      )
      .join("");
  } catch (e) {
    menu.innerHTML = `<div class="muted" style="padding:8px;font-size:12px">Failed to load devices</div>`;
  }
}

async function transferDiscoDevice(deviceId) {
  const menu = document.getElementById("disco-device-menu");
  if (menu) menu.style.display = "none";
  await fetch("/api/spotify/transfer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ device_id: deviceId }),
  });
  setTimeout(loadSpotifyStatus, 500);
}

async function queueSpotifyTrack(uri, btn) {
  if (btn) {
    btn.disabled = true;
    btn.textContent = "...";
  }
  try {
    const res = await fetch(`/api/spotify/queue/add?uri=${encodeURIComponent(uri)}`, { method: "POST" });
    const data = await res.json();
    if (btn) {
      btn.textContent = data.ok ? "✓ Queued" : "Failed";
      setTimeout(() => {
        btn.disabled = false;
        btn.textContent = "+ Queue";
      }, 1400);
    }
    if (data.ok) setTimeout(loadDiscoQueue, 400);
  } catch (e) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "+ Queue";
    }
  }
}

document.addEventListener("click", (ev) => {
  const menu = document.getElementById("disco-device-menu");
  if (menu && menu.style.display !== "none") menu.style.display = "none";
  const jumpMenu = document.getElementById("disco-pl-jump-menu");
  if (jumpMenu && jumpMenu.style.display !== "none" && (!(ev.target instanceof Element) || !ev.target.closest(".disco-jump-wrap"))) {
    jumpMenu.style.display = "none";
  }
});

// escapeHtml imported from ./js/utils.js

// --- Server-Sent Events (SSE) ---
/** @type {EventSource | null} */
let eventSource = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let offlinePillTimer = null;

function syncConnectionPill(connected) {
  const pill = document.getElementById("hero-offline-pill");
  if (!pill) return;
  if (connected && navigator.onLine !== false) {
    if (offlinePillTimer) { clearTimeout(offlinePillTimer); offlinePillTimer = null; }
    pill.style.display = "none";
    return;
  }
  if (navigator.onLine === false) {
    pill.style.display = "";
    return;
  }
  if (!offlinePillTimer) {
    offlinePillTimer = setTimeout(() => {
      offlinePillTimer = null;
      if (!eventSource || eventSource.readyState !== EventSource.OPEN) {
        pill.style.display = "";
      }
    }, 15000);
  }
}

window.addEventListener("online", () => syncConnectionPill(Boolean(eventSource && eventSource.readyState === EventSource.OPEN)));
window.addEventListener("offline", () => syncConnectionPill(false));
document.addEventListener("contextmenu", (e) => {
  const target = /** @type {HTMLElement | null} */ (e.target);
  if (target && target.closest("input, textarea, select, [contenteditable='true']")) return;
  e.preventDefault();
});

function startEventStream() {
  if (typeof EventSource === "undefined") return;
  if (eventSource) eventSource.close();
  eventSource = new EventSource("/api/events");
  eventSource.onopen = () => syncConnectionPill(true);
  eventSource.onerror = () => syncConnectionPill(false);
  eventSource.addEventListener("bambu", (e) => {
    try { applyBambuStatus(JSON.parse(e.data)); } catch (_) {}
  });
  eventSource.addEventListener("spotify", (e) => {
    try { applySpotifyStatus(JSON.parse(e.data), 0); } catch (_) {}
  });
  eventSource.addEventListener("pihole", (e) => {
    try { applyPiholeStatus(JSON.parse(e.data)); } catch (_) {}
  });
  eventSource.addEventListener("polestar", (e) => {
    try { applyPolestarStatus(JSON.parse(e.data)); } catch (_) {}
  });
  eventSource.addEventListener("network", (e) => {
    try { applyNetworkStatus(JSON.parse(e.data)); } catch (_) {}
  });
  eventSource.addEventListener("kiosk", (e) => {
    try {
      const data = JSON.parse(e.data);
      if (typeof data.dimmed === "boolean") {
        setScreenDimmed(data.dimmed);
      }
    } catch (_) {}
  });
  eventSource.addEventListener("timer", (e) => {
    try {
      const data = JSON.parse(e.data);
      if (Array.isArray(data.timers)) applyTimers(data.timers);
    } catch (_) {}
  });
  eventSource.addEventListener("voice", (e) => {
    try {
      const data = JSON.parse(e.data);
      handleVoiceResponsePayload(data);
    } catch (_) {}
  });
  eventSource.addEventListener("voice_state", (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data.state === "listening") {
        const wasHidden = document.getElementById("voice-dim-overlay")?.style.display === "none";
        setVoiceButtonState("listening");
        showVoiceOverlay("listening", data.text || "", null);
        if (wasHidden) playVoiceCue("listening");
      } else if (data.state === "thinking") {
        setVoiceButtonState("thinking");
        showVoiceOverlay("thinking", data.text || "", null);
        playVoiceCue("thinking");
      } else if (data.state === "idle") {
        if (!voiceCurrentAudio) setVoiceButtonState("idle");
        if (data.error) {
          window.showToast?.(data.error, "error");
          showVoiceReplyPill(data.error, true);
          showVoiceOverlay("error", data.text || "", data.error, true);
          scheduleVoiceOverlayHide(4000);
        } else if (!voiceCurrentAudio) {
          hideVoiceOverlay();
        }
      }
    } catch (_) {}
  });
}

function initAmbientPointerAura() {
  const home = document.getElementById("screen-home");
  const mesh = home ? qs(".ambient-mesh", home) : null;
  if (!home || !mesh) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

  let rafPending = false;
  let clientX = 0;
  let clientY = 0;

  home.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    clientX = e.clientX;
    clientY = e.clientY;
    home.style.setProperty("--aura-opacity", "1");
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      const hr = home.getBoundingClientRect();
      mesh.style.setProperty("--mx", `${clientX - hr.left}px`);
      mesh.style.setProperty("--my", `${clientY - hr.top}px`);
      const tiles = qsa("#widget-grid .widget-tile");
      for (const tile of tiles) {
        const tr = tile.getBoundingClientRect();
        tile.style.setProperty("--wx", `${clientX - tr.left}px`);
        tile.style.setProperty("--wy", `${clientY - tr.top}px`);
      }
      rafPending = false;
    });
  });

  home.addEventListener("pointerleave", () => {
    home.style.setProperty("--aura-opacity", "0");
  });
}

// --- Server Config Sync (~/.mm-dashboard/config.json) ---
async function hydrateConfigFromServer() {
  try {
    const res = await fetch("/api/config");
    if (!res.ok) return;
    const cfg = await res.json();
    if (!cfg || typeof cfg !== "object") return;
    const entries = Object.entries(cfg).filter(([k]) => k.startsWith("mm_"));
    if (!entries.length) {
      // Back up any existing localStorage mm_* keys to server on first run
      const initialPatch = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith("mm_")) initialPatch[k] = localStorage.getItem(k);
      }
      if (Object.keys(initialPatch).length) {
        await fetch("/api/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(initialPatch),
        });
      }
      return;
    }

    setSuppressConfigSync(true);
    try {
      for (const [k, v] of entries) {
        if (v == null) localStorage.removeItem(k);
        else localStorage.setItem(k, String(v));
      }
    } finally {
      setSuppressConfigSync(false);
    }

    // Re-apply hydrated state
    themeIdx = Math.max(0, THEMES.indexOf(localStorage.getItem("mm_theme") || "midnight"));
    applyTheme();
    nightstandStyleIdx = Math.max(0, NIGHTSTAND_STYLES.indexOf(localStorage.getItem("mm_nightstand_style") || "digital"));
    applyNightstandStyle();
    orientationMode = localStorage.getItem("mm_orientation") || "landscape";
    applyOrientation();
    widgetsByMode = { landscape: null, portrait: null };
    spotifyMorphMode = localStorage.getItem("mm_spotify_morph_mode") || "auto";
    if (!["minimized", "maximized", "auto"].includes(spotifyMorphMode)) spotifyMorphMode = "auto";
    polestarMorphMode = localStorage.getItem("mm_polestar_morph_mode") || "auto";
    if (!["minimized", "maximized", "auto"].includes(polestarMorphMode)) polestarMorphMode = "auto";
    polestarLowThreshold = Number(localStorage.getItem("mm_polestar_threshold") || 20);
    if (Number.isNaN(polestarLowThreshold) || polestarLowThreshold < 5 || polestarLowThreshold > 50) {
      polestarLowThreshold = 20;
    }
    liveData.polestarColor = localStorage.getItem("mm_polestar_color") || "Thunder";
    renderGrid();
    loadWeather();
    loadCommute();
    loadCalendar(false);
    loadFlights(false);
  } catch (e) {}
}

// --- Init ---
registerWidgetRefresher(refreshWidgetsOfType);
renderGrid();
initAmbientPointerAura();
hydrateConfigFromServer();

// Expose handlers used by inline HTML / template event attributes in ES module mode
Object.assign(window, {
  cycleTheme, toggleAutoDayNightTheme, cycleNightstandStyle, setScreenDimmed, toggleOrientation, toggleEditMode, resetPreset, clearWidgets,
  openModal, closeModal, showScreen,
  loadWeather, openWeatherModal, openLocationPicker, toggleLocationDrawer,
  onLocationSearchInput, selectLocationFromEl, selectLocation, useBrowserLocation,
  loadCommute, openCommuteModal, setCommuteModalTab, refreshCommuteWidget,
  toggleCommuteQuickPop, openCommuteCustomTimeFromWidget, selectCommuteRouteForDeparture,
  toggleCommuteCustomTime, adjustCommuteDepartureTemp, setCommuteSliderStop,
  onCommuteCustomTimeChange, stepCommuteCustomMinutes, stepCommuteCustomHour, stepCommuteCustomClockMinute, startCommuteSliderDrag,
  scheduleCommuteDeparture, cancelCommuteDeparture,
  onCommuteSearchInput, onCommuteOriginInput, resetCommuteOrigin,
  addCommuteDestinationFromEl, removeCommuteDestination, renameCommuteDestination,
  setCommuteOriginFromEl, setCommuteIdleMode, applyCommuteCurvePreset,
  onTomTomKeyInput, saveTomTomKey, clearTomTomKey, toggleTomTomKeyReveal,
  openCalendarModal, setCalendarModalTab, syncCalendarNow, saveCalendarIcsUrls,
  refreshCalendarAndFlights, shiftCalendarMonth, jumpCalendarToday, selectCalendarDay,
  addTrackedFlight, removeTrackedFlight, renameTrackedFlight,
  openNetworkModal, runNetworkTest, loadNetworkStatus,
  createTimer, timerAction,
  toggleVoiceAsk, cancelVoiceOverlay, saveGeminiVoiceKey, clearGeminiVoiceKey, testGeminiVoiceKey, testGeminiTtsVoice, saveVoiceLanguage, saveVoicePreferences,
  saveWakewordPhrase, toggleWakewordEnabled, updateWakewordThreshold,
  placeSelectedWidget, removeWidget, toggleWidgetActionDock, refreshWidgetWithSpin,
  setPolestarMorphMode, setSpotifyMorphMode, cyclePolestarMorphMode, cycleSpotifyMorphMode,
  openPolestarModal, refreshPolestar, connectPolestar, disconnectPolestar,
  setPolestarColor, resetPolestarView, setPolestarThreshold, openPolestarMapModal,
  togglePolestarScenePane, togglePolestarDeparturesPane, loadPolestarTimers,
  stepPolestarTimerHour, stepPolestarTimerMin, addPolestarTimer, deletePolestarTimer, deleteAllPolestarTimers,
  setPolestarSceneWeather, setPolestarSceneSky,
  setPolestarSceneLights, setPolestarSceneSlider, togglePolestarScenePart, resetPolestarScene,
  togglePolestarPreheat, togglePolestarClimateOnly, togglePolestarBatteryOnly,
  adjustPolestarTemp, togglePolestarBatteryLink,
  onPolestarMapWheel, startPolestarMapPan, polestarMapTileFallback,
  openDiscoMode, connectSpotify, reconnectSpotify, spotifyControl,
  onSpotifyScrubInput, onSpotifyScrubCommit, setDiscoView, showDiscoLibSub,
  toggleDiscoPlay, toggleDiscoShuffle, cycleDiscoRepeat, toggleDiscoLike,
  toggleDiscoMute, toggleDiscoDevices, transferDiscoDevice,
  onDiscoVolumeInput, onDiscoVolumeCommit, seekDiscoTo, nudgeLyricsOffset,
  onDiscoPlaylistJumpInput, onDiscoPlaylistJumpKey,
  renderSpotifyPlaylists, renderPlaylistTracks, playSelectedPlaylist,
  openDiscoPlaylist, selectSpotifyPlaylist, playSingleTrack, playSpotifyTrackAt, jumpToDiscoPlaylistTrack,
  openBambuModal, discoverBambu, connectBambu, toggleBambuLight, toggleBambuPauseResume,
  armBambuStop, cancelBambuStop, confirmBambuStop, confirmBambuPrint,
  openBambuCloudModal, submitBambuCloudLogin, saveBambuCloudToken, logoutBambuCloud,
  setModelSource, setPrintablesGridSize, quickSearch, selectMakerWorldCategory,
});
loadWeather();
loadPihole();
loadWifiQr();
loadBambuStatus();
loadSpotifyStatus();
loadPolestarStatus();
loadCommute();
loadCalendar();
loadFlights();
loadNetworkStatus();
startEventStream();

// Fallback polling only when SSE is not connected
setInterval(() => {
  if (eventSource && eventSource.readyState === EventSource.OPEN) return;
  loadBambuStatus();
  loadSpotifyStatus();
}, 5000);
setInterval(() => {
  if (eventSource && eventSource.readyState === EventSource.OPEN) return;
  loadPolestarStatus();
}, 30000);
setInterval(() => {
  loadCalendar(false);
}, 600000);

let kioskMotionPollTimer = null;
let kioskBrightnessPreviewTimer = null;

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function updateKioskMotionLabels() {
  const thresh = Number(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-sl-thresh"))?.value ?? 6);
  const idle = Number(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-sl-idle"))?.value ?? 60);
  const active = Number(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-sl-active"))?.value ?? 80);
  const dim = Number(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-sl-dim"))?.value ?? 5);
  const night = Number(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-sl-night"))?.value ?? 25);
  setText("kiosk-lbl-thresh", String(thresh));
  setText("kiosk-thresh-readout", String(thresh));
  setText("kiosk-lbl-idle", `${idle}s`);
  setText("kiosk-lbl-active", `${active}%`);
  setText("kiosk-lbl-dim", `${dim}%`);
  setText("kiosk-lbl-night", `${night}%`);
  const marker = document.getElementById("kiosk-thresh-marker");
  if (marker) marker.style.left = `${Math.min(100, (thresh / 50) * 100)}%`;
}

function previewKioskBrightness(val) {
  const pct = Number(val);
  clearTimeout(kioskBrightnessPreviewTimer);
  kioskBrightnessPreviewTimer = setTimeout(() => {
    fetch("/api/kiosk/motion", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preview_pct: pct }),
    }).catch(() => {});
  }, 80);
}

function drawKioskMotionFrame(frameB64) {
  const canvas = /** @type {HTMLCanvasElement|null} */ (document.getElementById("kiosk-motion-canvas"));
  if (!canvas || !frameB64) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const raw = atob(frameB64);
  const w = 160;
  const h = 120;
  if (raw.length < w * h) return;
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = raw.charCodeAt(i);
    const p = i * 4;
    img.data[p] = v;
    img.data[p + 1] = v;
    img.data[p + 2] = v;
    img.data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

async function pollKioskMotion() {
  try {
    const res = await fetch("/api/kiosk/motion?frame=1", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    const sub = document.getElementById("kiosk-motion-sub");
    if (sub) {
      sub.textContent = data.available
        ? "Live 160×120 camera feed from /dev/video0 (2 fps)"
        : "Camera dimmer only active on Linux kiosk build (--features linux-kiosk)";
    }
    if (data.frame_b64) drawKioskMotionFrame(data.frame_b64);

    const delta = Number(data.delta || 0);
    const thresh = Number(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-sl-thresh"))?.value ?? data.threshold ?? 6);
    const triggered = Boolean(data.available) && delta >= thresh;

    const deltaEl = document.getElementById("kiosk-delta-val");
    if (deltaEl) deltaEl.textContent = String(delta);
    const lumaEl = document.getElementById("kiosk-luma-val");
    if (lumaEl && data.luma != null) {
      const luma = Number(data.luma);
      const label = luma < 35 ? "Dark" : luma < 100 ? "Medium" : "Bright";
      lumaEl.textContent = `Ambient: ${label} (${luma})`;
    }
    const fillEl = document.getElementById("kiosk-meter-fill");
    if (fillEl) {
      fillEl.style.width = `${Math.min(100, (delta / 50) * 100)}%`;
      fillEl.classList.toggle("triggered", triggered);
    }
    document.getElementById("kiosk-preview-box")?.classList.toggle("triggered", triggered);
    const pill = document.getElementById("kiosk-motion-pill");
    if (pill) {
      pill.textContent = !data.available ? "Unavailable" : triggered ? "Triggered · Awake" : (data.dimmed ? "Dimmed" : "Below Threshold");
      pill.classList.toggle("triggered", triggered);
    }
    const badge = document.getElementById("kiosk-cam-badge");
    if (badge) badge.textContent = !data.available ? "Offline" : triggered ? "⚡ Triggered" : "Idle";
  } catch {
    // Ignore transient poll errors
  }
}

// --- Front-Page Layout (Header vs Sidebar, Compact Portrait, Ambient vs Card) ---
let heroLandscape = localStorage.getItem("mm_hero_landscape") || "header";
let heroPortrait = localStorage.getItem("mm_hero_portrait") || "header";
let heroStyle = localStorage.getItem("mm_hero_style") || "ambient";

function applyHeroLayoutPrefs() {
  const root = document.documentElement;
  root.setAttribute("data-hero-landscape", heroLandscape);
  root.setAttribute("data-hero-portrait", heroPortrait);
  root.setAttribute("data-hero-style", heroStyle);
}
function setHeroLandscape(mode) {
  heroLandscape = mode === "sidebar" ? "sidebar" : "header";
  localStorage.setItem("mm_hero_landscape", heroLandscape);
  applyHeroLayoutPrefs();
  syncSettingsUi();
}
function setHeroPortrait(mode) {
  heroPortrait = mode === "compact" ? "compact" : "header";
  localStorage.setItem("mm_hero_portrait", heroPortrait);
  applyHeroLayoutPrefs();
  syncSettingsUi();
}
function toggleHeroStyle() {
  heroStyle = heroStyle === "card" ? "ambient" : "card";
  localStorage.setItem("mm_hero_style", heroStyle);
  applyHeroLayoutPrefs();
  syncSettingsUi();
}
applyHeroLayoutPrefs();

// --- Unified Settings Modal ---
const THEME_SWATCHES = {
  midnight: "#3b82f6",
  nordic: "#38bdf8",
  polestar: "#f97316",
  daylight: "#2563eb",
  forest: "#10b981",
  crimson: "#f43f5e",
  synthwave: "#e879f9",
  mocha: "#f59e0b",
  tokyo: "#818cf8",
  paper: "#0d9488",
};
let activeSettingsTab = "display";

function syncSettingsUi() {
  qsa("[data-hero-landscape]").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-hero-landscape") === heroLandscape);
  });
  qsa("[data-hero-portrait]").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-hero-portrait") === heroPortrait);
  });
  const styleBtn = document.getElementById("settings-hero-style-btn");
  if (styleBtn) styleBtn.textContent = heroStyle === "card" ? "Frosted Card" : "Ambient (Open)";
  const orientBtn = document.getElementById("settings-orient-btn");
  if (orientBtn) orientBtn.textContent = orientationMode === "portrait" ? "Portrait (9:16)" : "Landscape (16:9)";
  const perfBtn = document.getElementById("settings-perf-btn");
  if (perfBtn) perfBtn.textContent = document.documentElement.classList.contains("low-power") ? "⚡ On" : "Off";
  const sleepBtn = document.getElementById("settings-sleep-btn");
  if (sleepBtn) sleepBtn.textContent = NIGHTSTAND_STYLE_NAMES[NIGHTSTAND_STYLES[nightstandStyleIdx]] || "Minimal Digital";
  const autoThemeBtn = document.getElementById("settings-auto-theme-btn");
  if (autoThemeBtn) autoThemeBtn.textContent = isAutoDayNightThemeEnabled() ? "On (Sunrise / Sunset)" : "Off";
  const cityEl = document.getElementById("settings-city-label");
  if (cityEl) cityEl.textContent = currentCityName();
  const verEl = document.getElementById("settings-build-version");
  const editVer = document.getElementById("edit-build-version");
  if (verEl && editVer && editVer.textContent) verEl.textContent = editVer.textContent;

  const themeList = document.getElementById("settings-theme-list");
  if (themeList) {
    const cur = THEMES[themeIdx];
    themeList.innerHTML = THEMES.map((t) => `
      <button type="button" class="settings-theme-chip ${t === cur ? "active" : ""}" onclick="selectThemeByKey('${t}')">
        <span class="settings-theme-dot" style="background:${THEME_SWATCHES[t] || "#3b82f6"}"></span>
        <span>${escapeHtml(THEME_NAMES[t] || t)}</span>
      </button>
    `).join("");
  }
}

function selectThemeByKey(t) {
  const idx = THEMES.indexOf(t);
  if (idx < 0) return;
  themeIdx = idx;
  applyTheme();
  syncSettingsUi();
}

function stopKioskMotionPolling() {
  clearInterval(kioskMotionPollTimer);
  kioskMotionPollTimer = null;
  clearTimeout(kioskBrightnessPreviewTimer);
}

async function startKioskMotionPolling() {
  try {
    const res = await fetch("/api/kiosk/motion?frame=1", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      const setVal = (id, v) => {
        const el = /** @type {HTMLInputElement|null} */ (document.getElementById(id));
        if (el && v != null) el.value = String(v);
      };
      setVal("kiosk-sl-thresh", data.threshold);
      setVal("kiosk-sl-idle", data.idle_secs);
      setVal("kiosk-sl-active", data.active_pct);
      setVal("kiosk-sl-dim", data.dim_pct);
      setVal("kiosk-sl-night", data.night_active_pct);
      const chk = /** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-chk-ambient"));
      if (chk && typeof data.auto_ambient === "boolean") chk.checked = data.auto_ambient;
      updateKioskMotionLabels();
    }
  } catch {}
  await pollKioskMotion();
  clearInterval(kioskMotionPollTimer);
  kioskMotionPollTimer = setInterval(pollKioskMotion, 500);
}

function setSettingsTab(tab) {
  activeSettingsTab = tab || "display";
  qsa("[data-settings-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-settings-tab") === activeSettingsTab);
  });
  qsa(".settings-pane").forEach((pane) => {
    pane.classList.toggle("active", pane.id === `settings-tab-${activeSettingsTab}`);
  });
  if (activeSettingsTab === "motion") {
    startKioskMotionPolling();
  } else {
    stopKioskMotionPolling();
  }
  if (activeSettingsTab === "voice") {
    loadVoiceSettingsUi();
  }
}

function openSettingsModal(tab = "display") {
  syncSettingsUi();
  openModal("modal-settings");
  setSettingsTab(tab);
}

function closeSettingsModal() {
  stopKioskMotionPolling();
  closeModal("modal-settings");
}

function openKioskMotionModal() {
  openSettingsModal("motion");
}

function closeKioskMotionModal() {
  closeSettingsModal();
}

async function saveKioskMotionSettings() {
  const threshold = Number(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-sl-thresh"))?.value ?? 6);
  const idle_secs = Number(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-sl-idle"))?.value ?? 60);
  const active_pct = Number(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-sl-active"))?.value ?? 80);
  const dim_pct = Number(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-sl-dim"))?.value ?? 5);
  const night_active_pct = Number(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-sl-night"))?.value ?? 25);
  const auto_ambient = Boolean(/** @type {HTMLInputElement|null} */ (document.getElementById("kiosk-chk-ambient"))?.checked ?? true);
  await fetch("/api/kiosk/motion", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ threshold, idle_secs, active_pct, dim_pct, auto_ambient, night_active_pct }),
  });
  closeSettingsModal();
}

// --- Per-Widget Morphed Size Popover ---
function defaultMorphSizeConfig(widgetType) {
  return {
    landscape: { mode: "auto", cols: 4, rows: 4 },
    portrait: { mode: "auto", cols: 4, rows: widgetType === "spotify" ? 3 : 4 },
  };
}

function loadMorphSizeConfig(widgetType) {
  const def = defaultMorphSizeConfig(widgetType);
  try {
    const raw = localStorage.getItem(`mm_morph_size_${widgetType}`);
    if (!raw) return def;
    const parsed = JSON.parse(raw);
    return {
      landscape: { ...def.landscape, ...(parsed.landscape || {}) },
      portrait: { ...def.portrait, ...(parsed.portrait || {}) },
    };
  } catch {
    return def;
  }
}

function saveMorphSizeConfig(widgetType, cfg) {
  localStorage.setItem(`mm_morph_size_${widgetType}`, JSON.stringify(cfg));
}

function getEffectiveMorphSpan(widgetType, isPort) {
  const cfg = loadMorphSizeConfig(widgetType);
  const orientKey = isPort ? "portrait" : "landscape";
  const maxCols = isPort ? 4 : 6;
  const maxRows = isPort ? 6 : 4;
  const entry = cfg[orientKey];
  if (entry && entry.mode === "manual") {
    return {
      cs: Math.max(2, Math.min(maxCols, Number(entry.cols) || 4)),
      rs: Math.max(2, Math.min(maxRows, Number(entry.rows) || 4)),
    };
  }
  return {
    cs: 4,
    rs: widgetType === "spotify" && isPort ? 3 : 4,
  };
}

const morphSizePopoverState = {
  open: false,
  widgetType: "spotify",
  orient: "landscape",
  anchorRect: null,
  hoverActive: false,
  hoverCols: 0,
  hoverRows: 0,
  dragging: false,
};

function ensureMorphSizePopoverEl() {
  let el = document.getElementById("morph-size-popover");
  if (el) return el;
  el = document.createElement("div");
  el.id = "morph-size-popover";
  el.className = "morph-size-popover";
  el.style.display = "none";
  el.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    const cell = /** @type {HTMLElement|null} */ (e.target)?.closest?.(".morph-grid-cell");
    if (!cell) return;
    morphSizePopoverState.dragging = true;
    applyMorphGridCellPick(cell, true);
  });
  el.addEventListener("pointermove", (e) => {
    const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".morph-grid-cell");
    if (!cell) return;
    if (morphSizePopoverState.dragging) applyMorphGridCellPick(cell, true);
    else applyMorphGridCellPick(cell, false);
  });
  el.addEventListener("mouseleave", () => {
    if (morphSizePopoverState.hoverActive) {
      morphSizePopoverState.hoverActive = false;
      renderMorphSizePopover();
    }
  });
  document.body.appendChild(el);
  window.addEventListener("pointerup", () => { morphSizePopoverState.dragging = false; });
  window.addEventListener("pointerdown", (e) => {
    if (!morphSizePopoverState.open) return;
    const pop = document.getElementById("morph-size-popover");
    if (pop && !pop.contains(/** @type {Node} */ (e.target))) {
      closeMorphSizePopover();
    }
  });
  return el;
}

function applyMorphGridCellPick(cell, commit) {
  const col = Math.max(2, Number(cell.getAttribute("data-col") || 2));
  const row = Math.max(2, Number(cell.getAttribute("data-row") || 2));
  if (commit) {
    const cfg = loadMorphSizeConfig(morphSizePopoverState.widgetType);
    cfg[morphSizePopoverState.orient] = { mode: "manual", cols: col, rows: row };
    saveMorphSizeConfig(morphSizePopoverState.widgetType, cfg);
    morphSizePopoverState.hoverActive = false;
    renderMorphSizePopover();
    morphGridWithFlip();
  } else {
    morphSizePopoverState.hoverActive = true;
    morphSizePopoverState.hoverCols = col;
    morphSizePopoverState.hoverRows = row;
    renderMorphSizePopover();
  }
}

function renderMorphSizePopover() {
  const el = ensureMorphSizePopoverEl();
  if (!morphSizePopoverState.open) {
    el.style.display = "none";
    return;
  }
  const { widgetType, orient, anchorRect, hoverActive, hoverCols, hoverRows } = morphSizePopoverState;
  const cfg = loadMorphSizeConfig(widgetType);
  const entry = cfg[orient];
  const maxCols = orient === "landscape" ? 6 : 4;
  const maxRows = orient === "landscape" ? 4 : 6;
  const autoCols = 4;
  const autoRows = widgetType === "spotify" && orient === "portrait" ? 3 : 4;
  const activeCols = entry.mode === "auto" ? autoCols : entry.cols;
  const activeRows = entry.mode === "auto" ? autoRows : entry.rows;

  let cells = "";
  for (let r = 1; r <= maxRows; r++) {
    for (let col = 1; col <= maxCols; col++) {
      const isAct = col <= activeCols && r <= activeRows;
      const isPrev = hoverActive && col <= hoverCols && r <= hoverRows;
      cells += `<div class="morph-grid-cell ${isPrev ? "preview" : (isAct ? "active" : "")}" data-col="${col}" data-row="${r}"></div>`;
    }
  }

  const readout = hoverActive
    ? `Preview: ${hoverCols}×${hoverRows}`
    : (entry.mode === "auto" ? `Auto (${autoCols}×${autoRows})` : `Manual: ${entry.cols}×${entry.rows}`);

  el.innerHTML = `
    <div class="morph-pop-head">
      <span>Morphed Size</span>
      <span class="morph-pop-readout">${escapeHtml(readout)}</span>
    </div>
    <div class="morph-pop-controls">
      <div class="morph-pop-group">
        <button type="button" class="morph-pop-btn ${orient === "landscape" ? "active" : ""}" onclick="setMorphPopoverOrient('landscape')">16:9</button>
        <button type="button" class="morph-pop-btn ${orient === "portrait" ? "active" : ""}" onclick="setMorphPopoverOrient('portrait')">9:16</button>
      </div>
      <div class="morph-pop-group">
        <button type="button" class="morph-pop-btn ${entry.mode === "auto" ? "active" : ""}" onclick="setMorphPopoverMode('auto')">Auto</button>
        <button type="button" class="morph-pop-btn ${entry.mode === "manual" ? "active" : ""}" onclick="setMorphPopoverMode('manual')">Manual</button>
      </div>
    </div>
    <div class="morph-grid-picker" style="grid-template-columns:repeat(${maxCols},1fr)">
      ${cells}
    </div>
  `;

  el.style.display = "flex";
  if (anchorRect) {
    const left = Math.max(12, Math.min(window.innerWidth - 268, anchorRect.right - 252));
    const top = Math.min(window.innerHeight - 230, anchorRect.bottom + 8);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }
}

function openMorphSizePopover(widgetType, btnEl) {
  if (morphSizePopoverState.open && morphSizePopoverState.widgetType === widgetType) {
    closeMorphSizePopover();
    return;
  }
  morphSizePopoverState.open = true;
  morphSizePopoverState.widgetType = widgetType;
  morphSizePopoverState.orient = orientationMode === "portrait" ? "portrait" : "landscape";
  morphSizePopoverState.anchorRect = btnEl ? btnEl.getBoundingClientRect() : null;
  morphSizePopoverState.hoverActive = false;
  renderMorphSizePopover();
}

function closeMorphSizePopover() {
  morphSizePopoverState.open = false;
  morphSizePopoverState.hoverActive = false;
  renderMorphSizePopover();
}

function setMorphPopoverOrient(orient) {
  morphSizePopoverState.orient = orient === "portrait" ? "portrait" : "landscape";
  renderMorphSizePopover();
}

function setMorphPopoverMode(mode) {
  const cfg = loadMorphSizeConfig(morphSizePopoverState.widgetType);
  cfg[morphSizePopoverState.orient].mode = mode === "manual" ? "manual" : "auto";
  saveMorphSizeConfig(morphSizePopoverState.widgetType, cfg);
  renderMorphSizePopover();
  morphGridWithFlip();
}

window.openMorphSizePopover = openMorphSizePopover;
window.closeMorphSizePopover = closeMorphSizePopover;
window.setMorphPopoverOrient = setMorphPopoverOrient;
window.setMorphPopoverMode = setMorphPopoverMode;

window.openSettingsModal = openSettingsModal;
window.clearApiCallLog = clearApiCallLog;
window.closeSettingsModal = closeSettingsModal;
window.setSettingsTab = setSettingsTab;
window.syncSettingsUi = syncSettingsUi;
window.selectThemeByKey = selectThemeByKey;
window.setHeroLandscape = setHeroLandscape;
window.setHeroPortrait = setHeroPortrait;
window.toggleHeroStyle = toggleHeroStyle;
window.openKioskMotionModal = openKioskMotionModal;
window.closeKioskMotionModal = closeKioskMotionModal;
window.saveKioskMotionSettings = saveKioskMotionSettings;
window.previewKioskBrightness = previewKioskBrightness;
window.updateKioskMotionLabels = updateKioskMotionLabels;

// Performance / Low-Power mode (persisted in localStorage, or ?lowpower=1)
function applyLowPowerMode(enabled) {
  document.documentElement.classList.toggle("low-power", enabled);
  const btn = document.getElementById("btn-low-power");
  if (btn) btn.textContent = enabled ? "⚡ Perf: On" : "⚡ Perf: Off";
}
function toggleLowPowerMode() {
  const next = !document.documentElement.classList.contains("low-power");
  localStorage.setItem("mm_low_power", next ? "1" : "0");
  applyLowPowerMode(next);
}
window.toggleLowPowerMode = toggleLowPowerMode;
const urlLowPower = new URLSearchParams(window.location.search).get("lowpower");
applyLowPowerMode(urlLowPower === "1" || (urlLowPower !== "0" && localStorage.getItem("mm_low_power") === "1"));

// Auto-reload when the backend restarts with a new build
// --- Nightstand / Sleep Mode & Server Boot Reload ---
function initNightstandDial() {
  const dial = document.getElementById("ns-analog-dial");
  if (!dial || dial.dataset.ticksReady) return;
  dial.dataset.ticksReady = "1";
  for (let i = 0; i < 12; i++) {
    const tick = document.createElement("div");
    tick.className = "analog-tick" + (i % 3 === 0 ? " major" : "");
    tick.style.transform = `rotate(${i * 30}deg)`;
    dial.prepend(tick);
  }
}

function updateNightstandClockHands(now = new Date()) {
  const sec = now.getSeconds();
  const min = now.getMinutes();
  const hr = now.getHours() % 12;
  const hEl = document.getElementById("ns-hand-hour");
  const mEl = document.getElementById("ns-hand-min");
  const sEl = document.getElementById("ns-hand-sec");
  if (hEl) hEl.style.transform = `rotate(${hr * 30 + min * 0.5}deg)`;
  if (mEl) mEl.style.transform = `rotate(${min * 6 + sec * 0.1}deg)`;
  if (sEl) sEl.style.transform = `rotate(${sec * 6}deg)`;
}

function getNextUpcomingCalendarEvent() {
  const todayEvents = getCalendarEventsForDay(0);
  if (!todayEvents.length) return null;
  const now = new Date();
  const nowHm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return todayEvents.find((ev) => ev.allDay || ev.time >= nowHm) || null;
}

function updateNightstandDisplay() {
  const now = new Date();
  updateNightstandClockHands(now);

  const w = liveData.weather || {};
  const tempStr = w.temp_c || "";
  const descStr = w.description || "";
  const weatherShort = [tempStr, descStr].filter(Boolean).join(" ");
  const dateShort = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const dateUpper = now.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }).toUpperCase();

  const metaLine = weatherShort ? `${dateShort} · ${weatherShort}` : dateShort;
  const metaUpper = weatherShort ? `${dateUpper} · ${weatherShort.toUpperCase()}` : dateUpper;
  const horizonMeta = weatherShort ? `${dateUpper}\n${weatherShort.toUpperCase()}` : dateUpper;

  qsa("[data-bind='ns-meta']").forEach((el) => (el.textContent = metaLine));
  qsa("[data-bind='ns-meta-upper']").forEach((el) => (el.textContent = metaUpper));
  qsa("[data-bind='ns-weather']").forEach((el) => (el.textContent = weatherShort || "—"));
  qsa("[data-bind='ns-horizon-meta']").forEach((el) => (el.textContent = horizonMeta));

  /** @type {Array<{ icon: string, text: string }>} */
  const items = [];

  const ps = liveData.polestar;
  if (ps && ps.connected && ps.battery_pct != null) {
    const label = ps.charging_status === "Charging" ? "Charging" : "Polestar 2";
    items.push({ icon: "⚡", text: `${label} · ${ps.battery_pct}%` });
  }

  const sp = liveData.spotify;
  const spPlaying = Boolean(sp && sp.connected && sp.playing && sp.track);
  if (spPlaying) {
    const trackText = sp.artist ? `${sp.track} — ${sp.artist}` : sp.track;
    items.push({ icon: "♫", text: trackText });
  }

  const musicCard = document.getElementById("ns-music-card");
  const musicAura = document.getElementById("ns-music-aura");
  if (musicCard) {
    musicCard.style.display = spPlaying ? "inline-flex" : "none";
    if (spPlaying) {
      const trackEl = document.getElementById("ns-music-track");
      const artistEl = document.getElementById("ns-music-artist");
      const artEl = document.getElementById("ns-music-art");
      if (trackEl) trackEl.textContent = sp.track || "";
      if (artistEl) artistEl.textContent = sp.artist || "";
      if (artEl) {
        artEl.style.backgroundImage = sp.album_art ? `url("${sp.album_art}")` : "";
        artEl.textContent = sp.album_art ? "" : "♫";
      }
    }
  }
  if (musicAura) musicAura.style.opacity = spPlaying ? "1" : "0.18";

  const bm = liveData.bambu;
  if (bm && bm.online && (bm.gcode_state === "RUNNING" || bm.gcode_state === "PAUSE")) {
    const rem = bm.remaining_mins != null ? ` · ${bm.remaining_mins}m left` : "";
    items.push({ icon: "🖨", text: `Bambu A1 · ${bm.progress_pct ?? 0}%${rem}` });
  }

  const nextEv = getNextUpcomingCalendarEvent();
  if (nextEv) {
    const timePart = nextEv.allDay ? "All day" : nextEv.time;
    items.push({ icon: "📅", text: `${timePart} ${nextEv.title}` });
  }

  const pillsHtml = items
    .map((it) => `<span class="ns-pill">${escapeHtml(it.icon)} ${escapeHtml(it.text)}</span>`)
    .join("");
  qsa("[data-ns-pills]").forEach((el) => {
    el.innerHTML = pillsHtml;
    el.style.display = items.length ? "flex" : "none";
  });

  const edLines = document.getElementById("ns-ed-lines");
  if (edLines) {
    edLines.innerHTML = items
      .map((it) => `<div class="ed-line"><span class="ed-dot"></span><span>${escapeHtml(it.text)}</span></div>`)
      .join("");
  }
}

function setScreenDimmed(dimmed) {
  const next = Boolean(dimmed);
  window.__mmScreenDimmed = next;
  document.documentElement.classList.toggle("is-dimmed", next);
  if (!next) {
    document.documentElement.classList.remove("is-nightstand-preview");
    const overlay = document.getElementById("nightstand-overlay");
    if (overlay) {
      overlay.style.setProperty("--ns-shift-x", "0px");
      overlay.style.setProperty("--ns-shift-y", "0px");
    }
  }
  const overlay = document.getElementById("nightstand-overlay");
  if (overlay) overlay.setAttribute("aria-hidden", next ? "false" : "true");
  const sleepBtn = document.getElementById("corner-sleep-btn");
  if (sleepBtn) sleepBtn.classList.toggle("is-active", next);
  if (next) {
    initNightstandDial();
    updateNightstandDisplay();
  }
}

let lastKioskInteractionAt = Date.now();
const kioskPageLoadedAt = Date.now();
["pointerdown", "keydown"].forEach((evt) => {
  window.addEventListener(evt, () => { lastKioskInteractionAt = Date.now(); }, { passive: true });
});

setInterval(() => {
  // 1. Auto-return to Home after 90s idle
  if (Date.now() - lastKioskInteractionAt >= 90_000) {
    if (document.getElementById("modal-settings")?.classList.contains("open")) {
      closeSettingsModal();
    }
    qsa(".modal.open").forEach((m) => closeModal(m.id));
    if (editMode) toggleEditMode(false);
    const home = document.getElementById("screen-home");
    if (home && !home.classList.contains("active")) {
      showScreen("home");
    }
  }
  // 2. Refresh hero next-event pill
  updateHeroNextEvent();
  // 3. Scheduled quiet reload at 04:00 AM when dimmed and up > 6h
  const now = new Date();
  if (
    window.__mmScreenDimmed &&
    now.getHours() === 4 &&
    now.getMinutes() < 15 &&
    Date.now() - kioskPageLoadedAt > 6 * 3600 * 1000
  ) {
    window.location.reload();
  }
}, 15_000);

// Subtle pixel-shift every 3 minutes in Nightstand Mode to prevent burn-in
const NS_SHIFT_OFFSETS = [
  [0, 0], [6, 4], [-5, 7], [8, -4], [-7, -5], [4, 8], [-8, 3], [5, -7],
];
let nsShiftIdx = 0;
setInterval(() => {
  if (!window.__mmScreenDimmed) return;
  nsShiftIdx = (nsShiftIdx + 1) % NS_SHIFT_OFFSETS.length;
  const [dx, dy] = NS_SHIFT_OFFSETS[nsShiftIdx];
  const overlay = document.getElementById("nightstand-overlay");
  if (overlay) {
    overlay.style.setProperty("--ns-shift-x", `${dx}px`);
    overlay.style.setProperty("--ns-shift-y", `${dy}px`);
  }
}, 180_000);

let knownServerBootId = null;
window.__mmScreenDimmed = false;
let lastKioskActivitySentAt = 0;
function reportKioskActivity(force = false) {
  const now = Date.now();
  if (!force && now - lastKioskActivitySentAt < 3000) return;
  lastKioskActivitySentAt = now;
  fetch("/api/kiosk/motion", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ activity: true }),
  }).catch(() => {});
}
["pointermove", "touchstart", "keydown", "wheel"].forEach((evName) => {
  window.addEventListener(evName, () => reportKioskActivity(false), { passive: true });
});
window.addEventListener("pointerdown", (e) => {
  const target = /** @type {HTMLElement | null} */ (e.target);
  if (target && (target.closest("#corner-sleep-btn") || target.closest("#btn-nightstand-style"))) return;
  reportKioskActivity(window.__mmScreenDimmed);
  if (window.__mmScreenDimmed) {
    setScreenDimmed(false);
  }
}, { passive: true });
async function checkServerVersion() {
  try {
    const res = await fetch("/api/version", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (!data || !data.boot_id) return;
    if (typeof data.dimmed === "boolean" && data.dimmed !== window.__mmScreenDimmed) {
      setScreenDimmed(data.dimmed);
    }
    if (data.version) {
      const verEl = document.getElementById("edit-build-version");
      if (verEl) verEl.textContent = String(data.version);
      const sysVerEl = document.getElementById("settings-build-version");
      if (sysVerEl) sysVerEl.textContent = String(data.version);
    }
    if (knownServerBootId && knownServerBootId !== data.boot_id) {
      window.location.reload();
      return;
    }
    knownServerBootId = data.boot_id;
  } catch {
    // Ignore transient errors while backend restarts
  }
}
checkServerVersion();
setInterval(checkServerVersion, 15000);

// --- Timers ---
liveData.timers = [];
const chimePlayedTimerIds = new Set();

function getTimerRemainingSecs(t) {
  if (!t) return 0;
  if (t.finished) return 0;
  if (t.paused || !t.ends_at_ms) return Math.max(0, Number(t.remaining_secs || 0));
  return Math.max(0, Math.ceil((t.ends_at_ms - Date.now()) / 1000));
}

function formatTimerClock(secs) {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function playTimerChime() {
  try {
    const Ctx = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [880, 1174.66].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.16;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.6);
    });
  } catch (_) {}
}

function applyTimers(timers) {
  liveData.timers = Array.isArray(timers) ? timers : [];
  for (const t of liveData.timers) {
    if ((t.finished || getTimerRemainingSecs(t) === 0) && !chimePlayedTimerIds.has(t.id)) {
      chimePlayedTimerIds.add(t.id);
      playTimerChime();
      window.showToast?.(`⏰ ${t.label || "Timer"} finished!`, "info");
    }
  }
  refreshWidgetsOfType("timer");
}

async function loadTimers() {
  try {
    const res = await fetch("/api/timers");
    if (!res.ok) return;
    const data = await res.json();
    if (data?.ok) applyTimers(data.timers);
  } catch (_) {}
}

async function createTimer(seconds, label = "Timer") {
  try {
    const res = await fetch("/api/timers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seconds, label }),
    });
    const data = await res.json();
    if (data?.ok) applyTimers(data.timers);
  } catch (_) {}
}

async function timerAction(id, action, seconds) {
  try {
    const res = await fetch("/api/timers/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action, seconds }),
    });
    const data = await res.json();
    if (data?.ok) applyTimers(data.timers);
  } catch (_) {}
}

setInterval(() => {
  if (!liveData.timers || !liveData.timers.length) return;
  let needsRefresh = false;
  for (const t of liveData.timers) {
    if (!t.paused && !t.finished) {
      needsRefresh = true;
      if (getTimerRemainingSecs(t) === 0 && !chimePlayedTimerIds.has(t.id)) {
        chimePlayedTimerIds.add(t.id);
        t.finished = true;
        playTimerChime();
        window.showToast?.(`⏰ ${t.label || "Timer"} finished!`, "info");
      }
    }
  }
  if (needsRefresh) refreshWidgetsOfType("timer");
}, 1000);

loadTimers();

function requestMicPermissionOnLoad() {
  if (!navigator.mediaDevices?.getUserMedia) return;
  navigator.mediaDevices
    .getUserMedia({ audio: true })
    .then((stream) => {
      stream.getTracks().forEach((t) => t.stop());
    })
    .catch(() => {});
}
requestMicPermissionOnLoad();

// --- Gemini Voice Assistant ---
let voiceRecorder = null;
let voiceRecordChunks = [];
let voiceRecordStream = null;
let voiceReplyTimer = null;
let voiceAudioCtx = null;
let voiceVadRaf = null;
let voiceMaxTimer = null;
let voiceCurrentAudio = null;
let voiceStatusPollTimer = null;

function getVoiceAudioCtx() {
  const Ctx = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
  if (!Ctx) return null;
  if (!voiceAudioCtx || voiceAudioCtx.state === "closed") {
    voiceAudioCtx = new Ctx();
  }
  if (voiceAudioCtx.state === "suspended") {
    voiceAudioCtx.resume().catch(() => {});
  }
  return voiceAudioCtx;
}

function playVoiceCue(kind) {
  try {
    const ctx = getVoiceAudioCtx();
    if (!ctx) return;
    const tones = kind === "listening" ? [523.25, 783.99] : [659.25, 523.25];
    tones.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.08;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.18);
    });
  } catch (_) {}
}

function setVoiceButtonState(mode) {
  const btn = document.getElementById("hero-voice-btn");
  const icon = document.getElementById("hero-voice-icon");
  const lbl = document.getElementById("hero-voice-label");
  if (!btn || !lbl) return;
  btn.classList.remove("is-starting", "is-listening", "is-thinking", "is-speaking");
  btn.style.removeProperty("--voice-level");
  if (mode === "starting") {
    btn.classList.add("is-starting");
    if (icon) icon.textContent = "🎙";
    lbl.textContent = "Starting…";
  } else if (mode === "listening") {
    btn.classList.add("is-listening");
    if (icon) icon.textContent = "●";
    lbl.textContent = "Listening…";
  } else if (mode === "thinking") {
    btn.classList.add("is-thinking");
    if (icon) icon.textContent = "✦";
    lbl.textContent = "Thinking…";
  } else if (mode === "speaking") {
    btn.classList.add("is-speaking");
    if (icon) icon.textContent = "🔊";
    lbl.textContent = "Speaking…";
  } else {
    if (icon) icon.textContent = "🎙";
    lbl.textContent = "Ask";
  }
}

function showVoiceReplyPill(text, isError = false) {
  const el = document.getElementById("hero-voice-reply");
  if (!el || !text) return;
  el.classList.toggle("is-error", Boolean(isError));
  el.textContent = isError ? `⚠ ${text}` : `🔊 ${text}`;
  el.style.display = "";
  if (voiceReplyTimer) clearTimeout(voiceReplyTimer);
  voiceReplyTimer = setTimeout(() => { el.style.display = "none"; }, isError ? 9000 : 14000);
}

function speakBrowserFallback(text) {
  try {
    if (!text || !("speechSynthesis" in window)) return false;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.onstart = () => setVoiceButtonState("speaking");
    u.onend = () => setVoiceButtonState("idle");
    u.onerror = () => setVoiceButtonState("idle");
    window.speechSynthesis.speak(u);
    return true;
  } catch (_) {
    return false;
  }
}

let voiceWs = null;
let voiceProcNode = null;
let voiceMediaSource = null;
let voiceOverlayHideTimer = null;
let voiceLastTranscript = "";

function showVoiceOverlay(mode, transcript, reply, isError = false) {
  const overlay = document.getElementById("voice-dim-overlay");
  const ring = document.getElementById("voice-overlay-ring");
  const status = document.getElementById("voice-overlay-status");
  const txEl = document.getElementById("voice-overlay-transcript");
  const replyEl = document.getElementById("voice-overlay-reply");
  if (!overlay) return;
  if (voiceOverlayHideTimer) {
    clearTimeout(voiceOverlayHideTimer);
    voiceOverlayHideTimer = null;
  }
  overlay.style.display = "flex";
  if (ring) {
    ring.className = "voice-rec-ring" + (mode === "thinking" ? " thinking" : mode === "speaking" ? " speaking" : "");
  }
  if (status) {
    status.textContent =
      mode === "starting" ? "Starting mic…" :
      mode === "listening" ? "Listening…" :
      mode === "thinking" ? "Thinking…" :
      mode === "speaking" ? "Speaking…" :
      mode === "error" ? "Error" : "Ready";
  }
  const cancelBtn = overlay.querySelector(".voice-overlay-cancel");
  if (cancelBtn) {
    cancelBtn.textContent = mode === "speaking" ? "Tap anywhere to dismiss" : "Tap anywhere to cancel";
  }
  if (txEl) {
    if (transcript) {
      voiceLastTranscript = transcript;
      txEl.textContent = `“${transcript}”`;
      txEl.classList.toggle("is-interim", mode === "listening");
    } else if (mode === "listening" || mode === "starting") {
      voiceLastTranscript = "";
      txEl.textContent = "Speak now…";
      txEl.classList.add("is-interim");
    }
  }
  if (replyEl) {
    if (reply) {
      replyEl.textContent = reply;
      replyEl.classList.toggle("is-error", Boolean(isError));
      replyEl.style.display = "";
    } else {
      replyEl.style.display = "none";
    }
  }
}

function hideVoiceOverlay() {
  if (voiceOverlayHideTimer) {
    clearTimeout(voiceOverlayHideTimer);
    voiceOverlayHideTimer = null;
  }
  const overlay = document.getElementById("voice-dim-overlay");
  if (overlay) overlay.style.display = "none";
  voiceLastTranscript = "";
}

function scheduleVoiceOverlayHide(ms = 3500) {
  if (voiceOverlayHideTimer) clearTimeout(voiceOverlayHideTimer);
  voiceOverlayHideTimer = setTimeout(() => hideVoiceOverlay(), ms);
}

function cleanupVoiceStreamCapture() {
  stopVoiceVad();
  try { voiceProcNode?.disconnect(); } catch (_) {}
  try { voiceMediaSource?.disconnect(); } catch (_) {}
  voiceProcNode = null;
  voiceMediaSource = null;
  if (voiceRecordStream) {
    voiceRecordStream.getTracks().forEach((t) => t.stop());
    voiceRecordStream = null;
  }
}

function cancelVoiceOverlay(ev) {
  if (ev && ev.target !== ev.currentTarget && !ev.currentTarget.classList?.contains("voice-overlay-cancel")) return;
  // If the assistant is currently speaking, dismiss the overlay without cutting off the voice
  const isSpeaking = Boolean(voiceCurrentAudio) || Boolean(window.speechSynthesis?.speaking);
  if (isSpeaking) {
    hideVoiceOverlay();
    return;
  }
  if (voiceWs) {
    try { voiceWs.close(); } catch (_) {}
    voiceWs = null;
  }
  if (voiceRecorder && voiceRecorder.state === "recording") {
    try { voiceRecorder.onstop = null; voiceRecorder.stop(); } catch (_) {}
    voiceRecorder = null;
  }
  cleanupVoiceStreamCapture();
  notifyVoiceBusy(false);
  setVoiceButtonState("idle");
  hideVoiceOverlay();
}

function downsampleTo16kI16(floatSamples, srcRate) {
  if (!srcRate || srcRate === 16000) {
    const out = new Int16Array(floatSamples.length);
    for (let i = 0; i < floatSamples.length; i++) {
      const s = Math.max(-1, Math.min(1, floatSamples[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = srcRate / 16000;
  const outLen = Math.floor(floatSamples.length / ratio);
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = floatSamples[idx] || 0;
    const b = floatSamples[idx + 1] ?? a;
    const s = Math.max(-1, Math.min(1, a + (b - a) * frac));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

let voiceLastPlayedKey = "";
let voiceLastPlayedAt = 0;

function handleVoiceResponsePayload(data) {
  if (!data) return;
  const dedupeKey = `${data.reply || ""}:${(data.audio_wav_base64 || "").slice(0, 32)}`;
  const now = Date.now();
  if (dedupeKey && dedupeKey === voiceLastPlayedKey && now - voiceLastPlayedAt < 2000) {
    return;
  }
  voiceLastPlayedKey = dedupeKey;
  voiceLastPlayedAt = now;

  if (data.reply) {
    showVoiceReplyPill(data.reply, false);
    showVoiceOverlay("speaking", voiceLastTranscript, data.reply, false);
  }
  const ttsEnabled = localStorage.getItem("mm_voice_tts_enabled") !== "off";
  if (data.audio_wav_base64) {
    try {
      try { window.speechSynthesis?.cancel(); } catch (_) {}
      if (voiceCurrentAudio) {
        voiceCurrentAudio.pause();
        voiceCurrentAudio.src = "";
        voiceCurrentAudio = null;
      }
      const audio = new Audio(`data:audio/wav;base64,${data.audio_wav_base64}`);
      voiceCurrentAudio = audio;
      setVoiceButtonState("speaking");
      audio.onended = () => {
        if (voiceCurrentAudio === audio) voiceCurrentAudio = null;
        setVoiceButtonState("idle");
        scheduleVoiceOverlayHide(1800);
      };
      audio.onerror = () => {
        if (voiceCurrentAudio === audio) voiceCurrentAudio = null;
        setVoiceButtonState("idle");
        scheduleVoiceOverlayHide(2500);
      };
      audio.play().catch((err) => {
        setVoiceButtonState("idle");
        if (!speakBrowserFallback(data.reply)) {
          window.showToast?.(`Audio playback blocked: ${err?.message || "check speaker/autoplay"}`, "error");
          scheduleVoiceOverlayHide(3500);
        }
      });
      return;
    } catch (_) {
      setVoiceButtonState("idle");
    }
  } else if (ttsEnabled && data.reply) {
    if (data.tts_error) {
      console.warn("[voice] Gemini TTS failed, using browser speech fallback:", data.tts_error);
    }
    if (speakBrowserFallback(data.reply)) return;
  }
  setVoiceButtonState("idle");
  scheduleVoiceOverlayHide(3500);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const s = String(reader.result || "");
      const idx = s.indexOf(",");
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function notifyVoiceBusy(busy) {
  fetch("/api/voice/busy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ busy: Boolean(busy) }),
  }).catch(() => {});
}

async function sendVoiceAskPayload(payload) {
  setVoiceButtonState("thinking");
  showVoiceOverlay("thinking", payload.text || voiceLastTranscript, null);
  playVoiceCue("thinking");
  notifyVoiceBusy(true);
  try {
    const ttsEnabled = localStorage.getItem("mm_voice_tts_enabled") !== "off";
    const voice = localStorage.getItem("mm_voice_tts_voice") || "Kore";
    const rawTools = localStorage.getItem("mm_voice_tools");
    const enabled_tools = rawTools ? JSON.parse(rawTools) : undefined;
    const res = await fetch("/api/voice/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, tts: ttsEnabled, voice, enabled_tools }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      const msg = data.error || "Voice request failed";
      window.showToast?.(msg, "error");
      showVoiceReplyPill(msg, true);
      showVoiceOverlay("error", payload.text || voiceLastTranscript, msg, true);
      setVoiceButtonState("idle");
      scheduleVoiceOverlayHide(4500);
    } else {
      handleVoiceResponsePayload(data);
    }
  } catch (e) {
    const msg = `Voice error: ${e instanceof Error ? e.message : "network error"}`;
    window.showToast?.(msg, "error");
    showVoiceReplyPill(msg, true);
    showVoiceOverlay("error", payload.text || voiceLastTranscript, msg, true);
    setVoiceButtonState("idle");
    scheduleVoiceOverlayHide(4500);
  } finally {
    notifyVoiceBusy(false);
  }
}

async function sendVoiceAudioBlob(blob, mimeType) {
  const audio_base64 = await blobToBase64(blob);
  await sendVoiceAskPayload({ audio_base64, mime_type: mimeType });
}

function stopVoiceVad() {
  if (voiceVadRaf) {
    cancelAnimationFrame(voiceVadRaf);
    voiceVadRaf = null;
  }
  if (voiceMaxTimer) {
    clearTimeout(voiceMaxTimer);
    voiceMaxTimer = null;
  }
}

async function toggleVoiceAsk() {
  if (voiceCurrentAudio) {
    voiceCurrentAudio.pause();
    voiceCurrentAudio = null;
    setVoiceButtonState("idle");
    hideVoiceOverlay();
    return;
  }
  if (voiceWs && voiceWs.readyState === WebSocket.OPEN) {
    try { voiceWs.send(JSON.stringify({ type: "stop" })); } catch (_) {}
    cleanupVoiceStreamCapture();
    return;
  }
  if (voiceRecorder && voiceRecorder.state === "recording") {
    stopVoiceVad();
    voiceRecorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    window.showToast?.("Microphone not available in this browser context", "error");
    showVoiceReplyPill("Microphone not available", true);
    return;
  }

  setVoiceButtonState("starting");
  showVoiceOverlay("starting", "", null);
  const ctx = getVoiceAudioCtx();
  try {
    voiceRecordStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const lang = localStorage.getItem("mm_voice_language") || "en";
    const wsProto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${wsProto}//${location.host}/api/voice/stream?lang=${encodeURIComponent(lang)}`);
    ws.binaryType = "arraybuffer";
    voiceWs = ws;

    let wsReady = false;
    let finishing = false;

    const finishWs = () => {
      if (finishing) return;
      finishing = true;
      cleanupVoiceStreamCapture();
      if (ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ type: "stop" })); } catch (_) {}
      }
    };

    ws.onopen = () => {
      wsReady = true;
      setVoiceButtonState("listening");
      showVoiceOverlay("listening", "", null);
      playVoiceCue("listening");
      notifyVoiceBusy(true);

      const audioCtx = ctx || getVoiceAudioCtx();
      if (!audioCtx) {
        finishWs();
        return;
      }
      voiceMediaSource = audioCtx.createMediaStreamSource(voiceRecordStream);
      voiceProcNode = audioCtx.createScriptProcessor(4096, 1, 1);
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      const startedAt = performance.now();
      let heardSpeech = false;
      let silenceSince = 0;
      const btn = document.getElementById("hero-voice-btn");

      voiceProcNode.onaudioprocess = (ev) => {
        if (ev.outputBuffer) ev.outputBuffer.getChannelData(0).fill(0);
        if (finishing || ws.readyState !== WebSocket.OPEN) return;
        const input = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
        const rms = Math.sqrt(sumSq / input.length);
        if (btn) btn.style.setProperty("--voice-level", Math.min(1, rms * 10).toFixed(2));

        const pcm = downsampleTo16kI16(input, audioCtx.sampleRate);
        ws.send(pcm.buffer);

        const elapsed = performance.now() - startedAt;
        if (rms > 0.015) {
          heardSpeech = true;
          silenceSince = 0;
        } else if (heardSpeech && elapsed > 1500) {
          if (!silenceSince) silenceSince = performance.now();
          else if (performance.now() - silenceSince > 2200) {
            finishWs();
          }
        }
      };
      voiceMediaSource.connect(voiceProcNode);
      voiceProcNode.connect(silentGain);
      silentGain.connect(audioCtx.destination);
      voiceMaxTimer = setTimeout(() => finishWs(), 15000);
    };

    ws.onmessage = async (ev) => {
      try {
        const msg = JSON.parse(String(ev.data || "{}"));
        if (msg.type === "partial" && msg.text) {
          showVoiceOverlay("listening", msg.text, null);
        } else if (msg.type === "done") {
          voiceWs = null;
          try { ws.close(); } catch (_) {}
          const text = (msg.text || "").trim();
          if (text) {
            await sendVoiceAskPayload({ text });
          } else {
            setVoiceButtonState("idle");
            notifyVoiceBusy(false);
            hideVoiceOverlay();
          }
        } else if (msg.type === "error") {
          voiceWs = null;
          try { ws.close(); } catch (_) {}
          cleanupVoiceStreamCapture();
          window.showToast?.(msg.error || "Speech recognition error", "error");
          setVoiceButtonState("idle");
          notifyVoiceBusy(false);
          hideVoiceOverlay();
        }
      } catch (_) {}
    };

    ws.onerror = () => {
      if (!wsReady) {
        voiceWs = null;
        cleanupVoiceStreamCapture();
        setVoiceButtonState("idle");
        hideVoiceOverlay();
      }
    };
  } catch (e) {
    cleanupVoiceStreamCapture();
    setVoiceButtonState("idle");
    hideVoiceOverlay();
    window.showToast?.("Microphone permission denied", "error");
    showVoiceReplyPill("Microphone permission denied", true);
  }
}

async function loadVoiceSettingsUi() {
  const keyInput = getInput("voice-gemini-key");
  if (keyInput) keyInput.value = localStorage.getItem("mm_gemini_api_key") || "";
  const langSel = /** @type {HTMLSelectElement | null} */ (document.getElementById("voice-lang-select"));
  if (langSel) langSel.value = localStorage.getItem("mm_voice_language") || "en";
  const ttsSel = /** @type {HTMLSelectElement | null} */ (document.getElementById("voice-tts-select"));
  if (ttsSel) ttsSel.value = localStorage.getItem("mm_voice_tts_voice") || "Kore";
  const ttsChk = /** @type {HTMLInputElement | null} */ (document.getElementById("voice-tts-enabled"));
  if (ttsChk) ttsChk.checked = localStorage.getItem("mm_voice_tts_enabled") !== "off";
  const rawTools = localStorage.getItem("mm_voice_tools");
  const enabled = rawTools ? JSON.parse(rawTools) : null;
  qsa(".voice-tool-chk").forEach((el) => {
    const chk = /** @type {HTMLInputElement} */ (el);
    chk.checked = !enabled || enabled.includes(chk.value);
  });
  const wwPhrase = getInput("voice-wakeword-phrase");
  if (wwPhrase) wwPhrase.value = localStorage.getItem("mm_voice_wakeword_phrase") || "";
  const wwChk = /** @type {HTMLInputElement | null} */ (document.getElementById("voice-wakeword-enabled"));
  if (wwChk) wwChk.checked = localStorage.getItem("mm_voice_wakeword_enabled") === "on";
  const wwThresh = /** @type {HTMLInputElement | null} */ (document.getElementById("voice-wakeword-thresh"));
  const savedThresh = localStorage.getItem("mm_voice_wakeword_threshold") || "0.40";
  if (wwThresh) wwThresh.value = savedThresh;
  setText("voice-wakeword-thresh-lbl", Number(savedThresh).toFixed(2));
  await refreshVoiceStatusUi();
  if (voiceStatusPollTimer) clearInterval(voiceStatusPollTimer);
  voiceStatusPollTimer = setInterval(() => {
    const tab = document.getElementById("settings-tab-voice");
    if (!tab || !tab.classList.contains("active")) {
      clearInterval(voiceStatusPollTimer);
      voiceStatusPollTimer = null;
      return;
    }
    refreshVoiceStatusUi();
  }, 600);
}

async function refreshVoiceStatusUi() {
  try {
    const res = await fetch("/api/voice/status");
    const st = await res.json();
    const ww = st.wakeword || {};
    const progWrap = document.getElementById("voice-model-progress-wrap");
    const progLbl = document.getElementById("voice-model-progress-label");
    const progPct = document.getElementById("voice-model-progress-pct");
    const progBar = document.getElementById("voice-model-progress-bar");
    if (progWrap) {
      if (ww.downloading) {
        const pct = Math.max(0, Math.min(100, Number(ww.download_progress || 0)));
        progWrap.style.display = "flex";
        if (progLbl) progLbl.textContent = ww.download_stage || "Downloading speech model…";
        if (progPct) progPct.textContent = `${pct}%`;
        if (progBar) progBar.style.width = `${pct}%`;
      } else {
        progWrap.style.display = "none";
      }
    }
    const pill = document.getElementById("voice-wakeword-pill");
    if (pill) {
      pill.textContent = ww.downloading
        ? `Downloading (${ww.download_progress || 0}%)`
        : (ww.running ? "Wake Word: Listening" : (ww.last_error ? "Wake Word: Error" : "Wake Word: Off"));
      pill.style.color = ww.downloading ? "#38bdf8" : (ww.running ? "#34d399" : (ww.last_error ? "#f87171" : ""));
    }
    const wwStatus = document.getElementById("voice-wakeword-status");
    if (wwStatus) {
      if (ww.downloading) wwStatus.textContent = ww.download_stage || "Downloading speech model…";
      else if (ww.last_error) wwStatus.textContent = `✕ ${ww.last_error}`;
      else if (ww.running) {
        const micPart = typeof ww.mic_rms === "number" ? ` · mic ${(ww.mic_rms * 100).toFixed(1)}%` : "";
        wwStatus.textContent = `Listening for "${ww.phrase || "wake word"}" via Vosk${micPart}`;
      } else if (ww.model_ready) wwStatus.textContent = "Vosk model ready — enter a phrase and toggle on.";
      else wwStatus.textContent = "Speech model will download automatically when selected.";
    }
    const statusEl = document.getElementById("voice-key-status");
    if (statusEl && !statusEl.textContent) {
      statusEl.textContent = st.configured ? "API key configured on server." : "No Gemini API key configured yet.";
    }
  } catch (_) {}
}

async function saveWakewordPhrase() {
  const phrase = (getInput("voice-wakeword-phrase")?.value || "").trim();
  if (!phrase) {
    window.showToast?.("Enter a wake word phrase first", "error");
    return;
  }
  setText("voice-wakeword-status", "Loading Vosk & saving phrase…");
  localStorage.setItem("mm_voice_wakeword_phrase", phrase);
  try {
    const enabled = /** @type {HTMLInputElement | null} */ (document.getElementById("voice-wakeword-enabled"))?.checked ?? false;
    const res = await fetch("/api/voice/wakeword", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phrase, enabled }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setText("voice-wakeword-status", `✕ ${data.error || "Failed to generate wake word"}`);
      return;
    }
    window.showToast?.(`Wake word "${phrase}" ready`, "success");
    loadVoiceSettingsUi();
  } catch (_) {
    setText("voice-wakeword-status", "✕ Network error");
  }
}

async function toggleWakewordEnabled() {
  const enabled = /** @type {HTMLInputElement | null} */ (document.getElementById("voice-wakeword-enabled"))?.checked ?? false;
  localStorage.setItem("mm_voice_wakeword_enabled", enabled ? "on" : "off");
  try {
    const res = await fetch("/api/voice/wakeword", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      window.showToast?.(data.error || "Failed to toggle wake word", "error");
    }
    loadVoiceSettingsUi();
  } catch (_) {}
}

async function updateWakewordThreshold(val) {
  const num = Number(val);
  setText("voice-wakeword-thresh-lbl", num.toFixed(2));
  localStorage.setItem("mm_voice_wakeword_threshold", num.toFixed(2));
  try {
    await fetch("/api/voice/wakeword", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ threshold: num }),
    });
  } catch (_) {}
}

function saveGeminiVoiceKey() {
  const keyInput = getInput("voice-gemini-key");
  const val = (keyInput?.value || "").trim();
  if (!val) {
    clearGeminiVoiceKey();
    return;
  }
  localStorage.setItem("mm_gemini_api_key", val);
  setText("voice-key-status", "Saved to ~/.mm-dashboard/config.json");
  window.showToast?.("Gemini API key saved", "success");
}

function clearGeminiVoiceKey() {
  localStorage.removeItem("mm_gemini_api_key");
  const keyInput = getInput("voice-gemini-key");
  if (keyInput) keyInput.value = "";
  setText("voice-key-status", "API key cleared.");
}

async function testGeminiVoiceKey() {
  const keyInput = getInput("voice-gemini-key");
  const val = (keyInput?.value || "").trim();
  setText("voice-key-status", "Testing Gemini API key…");
  try {
    const res = await fetch("/api/voice/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: val || undefined }),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      setText("voice-key-status", `✓ Connected (${data.message})`);
      if (val) localStorage.setItem("mm_gemini_api_key", val);
    } else {
      setText("voice-key-status", `✕ ${data.error || "Test failed"}`);
    }
  } catch (e) {
    setText("voice-key-status", "✕ Network error");
  }
}

async function testGeminiTtsVoice() {
  const voice = /** @type {HTMLSelectElement | null} */ (document.getElementById("voice-tts-select"))?.value || "Kore";
  const api_key = (getInput("voice-gemini-key")?.value || "").trim() || undefined;
  window.showToast?.(`Testing ${voice} voice…`, "info");
  try {
    const res = await fetch("/api/voice/tts_test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voice, api_key }),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      handleVoiceResponsePayload(data);
    } else {
      window.showToast?.(data.error || "TTS test failed", "error");
    }
  } catch (e) {
    window.showToast?.(`TTS network error: ${e instanceof Error ? e.message : "unknown"}`, "error");
  }
}

async function saveVoiceLanguage() {
  const langSel = /** @type {HTMLSelectElement | null} */ (document.getElementById("voice-lang-select"));
  const language = langSel?.value || "en";
  localStorage.setItem("mm_voice_language", language);
  try {
    const res = await fetch("/api/voice/wakeword", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      window.showToast?.(data.error || "Failed to switch speech language", "error");
    } else {
      const ww = data.wakeword || {};
      if (ww.downloading) {
        window.showToast?.(`Downloading ${language === "nl" ? "Dutch" : "English"} speech model…`, "info");
      } else {
        window.showToast?.(`Speech language: ${language === "nl" ? "Nederlands" : "English"}`, "success");
      }
      refreshVoiceStatusUi();
    }
  } catch (_) {}
}

function saveVoicePreferences() {
  const langSel = /** @type {HTMLSelectElement | null} */ (document.getElementById("voice-lang-select"));
  if (langSel) langSel.value = localStorage.getItem("mm_voice_language") || "en";
  const ttsSel = /** @type {HTMLSelectElement | null} */ (document.getElementById("voice-tts-select"));
  if (ttsSel) localStorage.setItem("mm_voice_tts_voice", ttsSel.value);
  const ttsChk = /** @type {HTMLInputElement | null} */ (document.getElementById("voice-tts-enabled"));
  if (ttsChk) localStorage.setItem("mm_voice_tts_enabled", ttsChk.checked ? "on" : "off");
  const tools = qsa(".voice-tool-chk")
    .filter((el) => /** @type {HTMLInputElement} */ (el).checked)
    .map((el) => /** @type {HTMLInputElement} */ (el).value);
  localStorage.setItem("mm_voice_tools", JSON.stringify(tools));
}
