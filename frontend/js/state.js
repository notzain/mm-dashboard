// Shared live dashboard state & widget refresh hook

/** @type {import("./types.d.ts").LiveData} */
export const liveData = {
  hm: "08:42",
  sec: "00",
  date: "Tuesday, November 24, 2026",
  weather: { temp_c: "--°C", description: "Loading...", wind_kmh: "-- km/h", kind: "cloudy" },
  pihole: { blocked_pct: "24.8%", total_queries: "18,420", status: "Demo" },
  wifi: { ssid: "HomeNet_5G", svg: "" },
  polestarColor: localStorage.getItem("mm_polestar_color") || "Thunder",
  polestar: null,
  bambu: null,
  spotify: null,
  commute: [],
  calendar: { configured: false, ok: false, events: [], error: "" },
  flights: [],
  network: null,
  printQueueMsg: "Idle",
};

/** @type {((type: string) => void) | null} */
let widgetRefresher = null;

/** @param {(type: string) => void} fn */
export function registerWidgetRefresher(fn) {
  widgetRefresher = fn;
}

/** @param {string} type */
export function notifyWidgetUpdate(type) {
  if (widgetRefresher) widgetRefresher(type);
}

export function getSavedLocation() {
  try {
    const raw = localStorage.getItem("mm_location");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.lat === "number" && typeof parsed.lon === "number") {
      return parsed;
    }
  } catch (e) {}
  return null;
}

export function currentCityName() {
  const saved = getSavedLocation();
  if (saved && saved.name) return saved.name;
  if (liveData.weather && liveData.weather.location) return liveData.weather.location;
  return "Local";
}

export function syncLocationLabels() {
  const city = currentCityName();
  const toolbarCity = document.getElementById("toolbar-city");
  if (toolbarCity) toolbarCity.textContent = city;
  const greetEl = document.getElementById("hero-greeting");
  if (greetEl) {
    const h = new Date().getHours();
    const part = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
    greetEl.textContent = part;
  }
}
