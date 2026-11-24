// --- Theme & Orientation ---
const THEMES = [
  "midnight",
  "nordic",
  "polestar",
  "forest",
  "crimson",
  "synthwave",
  "mocha",
  "tokyo",
  "daylight",
  "paper",
];
const THEME_NAMES = {
  midnight: "Midnight",
  nordic: "Nordic",
  polestar: "Polestar",
  forest: "Forest",
  crimson: "Crimson",
  synthwave: "Synthwave",
  mocha: "Mocha",
  tokyo: "Tokyo Night",
  daylight: "Daylight",
  paper: "Warm Paper",
};

let themeIdx = Math.max(0, THEMES.indexOf(localStorage.getItem("mm_theme") || "midnight"));
function applyTheme() {
  const t = THEMES[themeIdx];
  document.documentElement.setAttribute("data-theme", t);
  const el = document.getElementById("theme-label");
  if (el) el.textContent = "Theme: " + THEME_NAMES[t];
  localStorage.setItem("mm_theme", t);
}
function cycleTheme() {
  themeIdx = (themeIdx + 1) % THEMES.length;
  applyTheme();
}
applyTheme();

let orientationMode = localStorage.getItem("mm_orientation") || "landscape";
function gridDims() {
  return orientationMode === "portrait" ? { cols: 4, rows: 4 } : { cols: 6, rows: 2 };
}
function applyOrientation() {
  document.documentElement.setAttribute("data-orientation", orientationMode);
  const btn = document.getElementById("btn-rotate");
  if (btn) btn.textContent = orientationMode === "portrait" ? "⟳ Vertical" : "⟳ Landscape";
  localStorage.setItem("mm_orientation", orientationMode);
}
function toggleOrientation() {
  orientationMode = orientationMode === "portrait" ? "landscape" : "portrait";
  applyOrientation();
  selection = null;
  renderGrid();
}
applyOrientation();

// --- Live Data State ---
let liveData = {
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
  printQueueMsg: "Idle",
};

function updateClockData() {
  const now = new Date();
  liveData.hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  liveData.sec = String(now.getSeconds()).padStart(2, "0");
  liveData.date = now.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  document.querySelectorAll("[data-bind='hm']").forEach((el) => (el.textContent = liveData.hm));
  document.querySelectorAll("[data-bind='sec']").forEach((el) => (el.textContent = liveData.sec));
  document.querySelectorAll("[data-bind='date']").forEach((el) => (el.textContent = liveData.date));
}
updateClockData();
setInterval(updateClockData, 1000);

async function loadWeather() {
  try {
    const res = await fetch("/api/weather");
    liveData.weather = await res.json();
    document.getElementById("weather-backdrop").setAttribute("data-kind", liveData.weather.kind);
    const ht = document.getElementById("hero-weather-temp");
    const hd = document.getElementById("hero-weather-desc");
    const hw = document.getElementById("hero-weather-wind");
    if (ht) ht.textContent = liveData.weather.temp_c;
    if (hd) hd.textContent = `${liveData.weather.description} · Stockholm`;
    if (hw) hw.textContent = `Wind ${liveData.weather.wind_kmh}`;
    refreshWidgetsOfType("weather");
  } catch (e) {}
}

async function loadPihole() {
  try {
    const res = await fetch("/api/pihole");
    liveData.pihole = await res.json();
    refreshWidgetsOfType("pihole");
  } catch (e) {}
}

async function loadWifiQr() {
  try {
    const res = await fetch("/api/wifi-qr");
    liveData.wifi = await res.json();
    document.getElementById("wifi-ssid").textContent = liveData.wifi.ssid;
    document.getElementById("wifi-qr-box").innerHTML = liveData.wifi.svg;
    refreshWidgetsOfType("wifi");
  } catch (e) {}
}

async function loadBambuStatus() {
  try {
    const res = await fetch("/api/bambu/status");
    liveData.bambu = await res.json();
    const bText = liveData.bambu.online
      ? (liveData.bambu.gcode_state === "RUNNING" ? `Printing ${liveData.bambu.progress_pct}%` : `Online (${liveData.bambu.gcode_state})`)
      : "Offline";
    const bPill = document.getElementById("bambu-status");
    if (bPill) bPill.textContent = bText;
    renderBambuModal();
    refreshWidgetsOfType("bambu");
  } catch (e) {}
}

async function loadSpotifyStatus() {
  try {
    const res = await fetch("/api/spotify/status");
    liveData.spotify = await res.json();
    refreshWidgetsOfType("spotify");
  } catch (e) {}
}

let lastPolestarSig = "";
async function loadPolestarStatus() {
  try {
    const res = await fetch("/api/polestar/status");
    const next = await res.json();
    liveData.polestar = next;
    renderPolestarModal();
    const sig = JSON.stringify([
      next.connected,
      next.model,
      next.battery_pct,
      next.range_km,
      next.charging_status,
      next.charging_power_kw,
      next.time_to_full_min,
      next.odometer_km,
      next.latitude,
      next.longitude,
      next.location_address,
    ]);
    if (sig !== lastPolestarSig) {
      lastPolestarSig = sig;
      refreshWidgetsOfType("polestar");
    }
  } catch (e) {}
}

// --- Customizable Widget Grid Engine ---
const DEFAULT_LANDSCAPE = [
  { id: 1, type: "spotify",    c: 1, r: 1, cs: 4, rs: 1 },
  { id: 2, type: "polestar",   c: 5, r: 1, cs: 2, rs: 2 },
  { id: 3, type: "printables", c: 1, r: 2, cs: 2, rs: 1 },
  { id: 4, type: "bambu",      c: 3, r: 2, cs: 1, rs: 1 },
  { id: 5, type: "pihole",     c: 4, r: 2, cs: 1, rs: 1 },
];

const DEFAULT_PORTRAIT = [
  { id: 1, type: "polestar",   c: 1, r: 1, cs: 4, rs: 2 },
  { id: 2, type: "spotify",    c: 1, r: 3, cs: 4, rs: 1 },
  { id: 3, type: "printables", c: 1, r: 4, cs: 2, rs: 1 },
  { id: 4, type: "bambu",      c: 3, r: 4, cs: 1, rs: 1 },
  { id: 5, type: "wifi",       c: 4, r: 4, cs: 1, rs: 1 },
];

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
let dragStart = null;
let selection = null;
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

function toggleEditMode(on) {
  editMode = on;
  selection = null;
  document.getElementById("edit-toolbar").classList.toggle("open", editMode);
  document.getElementById("corner-edit-btn").classList.toggle("hidden-mode", editMode);
  if (!editMode) {
    document.getElementById("picker-bar").classList.remove("open");
  }
  renderGrid();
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

function isCellOccupied(c, r) {
  return currentWidgets().some((w) => c >= w.c && c < w.c + w.cs && r >= w.r && r < w.r + w.rs);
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
        slot.onmousedown = () => {
          dragging = true;
          dragStart = { c, r };
          selection = { c1: c, r1: r, c2: c, r2: r };
          renderGrid();
        };
        slot.onmouseenter = () => {
          if (!dragging) return;
          selection = { c1: dragStart.c, r1: dragStart.r, c2: c, r2: r };
          renderGrid();
        };
        grid.appendChild(slot);
      }
    }
  }

  for (const w of currentWidgets()) {
    const tile = document.createElement("div");
    tile.className = "widget-tile";
    tile.dataset.widgetId = w.id;
    tile.dataset.widgetType = w.type;
    tile.style.gridColumn = `${w.c} / span ${w.cs}`;
    tile.style.gridRow = `${w.r} / span ${w.rs}`;
    populateWidgetContent(tile, w);
    grid.appendChild(tile);
  }

  const picker = document.getElementById("picker-bar");
  if (editMode && selection) {
    const cs = Math.abs(selection.c2 - selection.c1) + 1;
    const rs = Math.abs(selection.r2 - selection.r1) + 1;
    document.getElementById("sel-info").textContent = `Selected ${cs}×${rs}`;
    picker.classList.add("open");
  } else {
    picker.classList.remove("open");
  }
}

function refreshWidgetsOfType(type) {
  document.querySelectorAll(`.widget-tile[data-widget-type="${type}"]`).forEach((tile) => {
    const id = Number(tile.dataset.widgetId);
    const w = currentWidgets().find((item) => item.id === id);
    if (w) populateWidgetContent(tile, w);
  });
}

function populateWidgetContent(tile, w) {
  const removeBtn = editMode
    ? `<button class="widget-remove" onclick="event.stopPropagation(); removeWidget(${w.id})">×</button>`
    : "";

  const header = (label, extra = "") => `
    <div class="widget-head">
      <span class="label">${label}</span>
      <div style="display:flex;align-items:center;gap:6px">${extra}${removeBtn}</div>
    </div>
  `;

  if (w.type === "clock") {
    tile.innerHTML = `
      ${header("LOCAL TIME")}
      <div style="margin:auto 0">
        <div><span class="w-clock-time" data-bind="hm">${liveData.hm}</span><span class="w-clock-sec" data-bind="sec">${liveData.sec}</span></div>
        <div class="w-clock-date" data-bind="date">${liveData.date}</div>
      </div>
      <div></div>
    `;
  } else if (w.type === "weather") {
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) loadWeather(); };
    tile.innerHTML = `
      ${header("WEATHER")}
      <div style="margin:auto 0">
        <div class="w-weather-temp">${escapeHtml(liveData.weather.temp_c)}</div>
        <div class="muted" style="font-size:13px;margin-top:4px">${escapeHtml(liveData.weather.description)}</div>
        <div class="muted" style="font-size:12px">Wind ${escapeHtml(liveData.weather.wind_kmh)}</div>
      </div>
      <div class="muted" style="font-size:11px">Stockholm · Tap to refresh</div>
    `;
  } else if (w.type === "polestar") {
    const ps = liveData.polestar;
    const connected = ps && ps.connected;
    const title = connected && ps.model ? ps.model.toUpperCase() : "POLESTAR 2";
    const socText = connected && ps.battery_pct != null ? `${ps.battery_pct}% SoC` : "78% SoC";
    const rangeStr = connected && ps.range_km != null ? `${ps.range_km} km` : "342 km";
    const hasCoords = connected && ps.latitude != null && ps.longitude != null;
    let locHtml = "";
    if (connected) {
      if (hasCoords) {
        const locLabel = ps.location_address || `${ps.latitude.toFixed(4)}, ${ps.longitude.toFixed(4)}`;
        locHtml = ` · <button class="link-accent" style="background:none;border:none;padding:0;font:inherit;cursor:pointer;text-decoration:underline" onclick="event.stopPropagation(); openPolestarMapModal()">${escapeHtml(locLabel)}</button>`;
      } else if (ps.odometer_km != null) {
        locHtml = ` · ${escapeHtml(ps.odometer_km.toLocaleString())} km`;
      }
    } else {
      locHtml = " · Demo";
    }

    let badgeText = "Demo · Connect";
    if (connected) {
      if (ps.charging_status === "Charging" && ps.charging_power_kw) {
        badgeText = `Charging · ${ps.charging_power_kw} kW`;
      } else if (ps.charging_status === "Charging" && ps.time_to_full_min) {
        badgeText = `Charging · ${ps.time_to_full_min}m`;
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
    tile.innerHTML = `
      ${header(title, `<button class="charge-badge" style="border:none;cursor:pointer" onclick="event.stopPropagation(); openPolestarModal()">${escapeHtml(badgeText)}</button><button class="widget-remove" title="Reset 3D view" onclick="event.stopPropagation(); resetPolestarView(this)">↺</button>`)}
      <div class="w-polestar-img"><canvas class="polestar-3d-canvas" style="width:100%;height:100%;display:block"></canvas></div>
      <div class="polestar-colors" style="margin-top:8px">
        <span class="muted">${escapeHtml(liveData.polestarColor)}</span>
        <div class="swatches">${swatches}</div>
      </div>
      <div class="polestar-foot" style="margin-top:4px">
        <strong>${escapeHtml(socText)}</strong>
        <span class="muted">${escapeHtml(rangeStr)}${locHtml}</span>
      </div>
    `;
    const canvas = tile.querySelector(".polestar-3d-canvas");
    if (canvas && window.Polestar3DViewer) {
      if (tile._polestar3d) tile._polestar3d.destroy();
      tile._polestar3d = new window.Polestar3DViewer(canvas, liveData.polestarColor);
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
      const pct = sp.duration_ms > 0 ? Math.min(100, (sp.progress_ms / sp.duration_ms) * 100) : 0;
      tile.innerHTML = `
        ${header("SPOTIFY", `<span class="muted" style="font-size:11px">${escapeHtml(sp.device_name || "")}</span>`)}
        <div class="spotify-player">
          <div class="spotify-left">
            ${sp.album_art ? `<img class="spotify-art" src="${sp.album_art}" alt="" />` : ""}
            <div class="spotify-meta">
              <div class="spotify-title-row">
                <span class="dot-online" style="background:${sp.playing ? "#34d399" : "#64748b"}"></span>
                <span class="spotify-track">${escapeHtml(sp.track || "Nothing playing")}</span>
                <span class="muted spotify-artist">${sp.artist ? "· " + escapeHtml(sp.artist) : ""}</span>
              </div>
              <div class="spotify-progress-track"><div class="spotify-progress-fill" style="width:${pct}%"></div></div>
              <div class="spotify-time-row"><span>${fmtMs(sp.progress_ms)} / ${fmtMs(sp.duration_ms)}</span></div>
            </div>
          </div>
          <div class="spotify-controls">
            <button class="ctrl-btn" onclick="event.stopPropagation(); spotifyControl('prev')">⏮</button>
            <button class="ctrl-btn primary" onclick="event.stopPropagation(); spotifyControl('${sp.playing ? "pause" : "play"}')">${sp.playing ? "⏸" : "▶"}</button>
            <button class="ctrl-btn" onclick="event.stopPropagation(); spotifyControl('next')">⏭</button>
          </div>
        </div>
      `;
    }
  } else if (w.type === "bambu") {
    const b = liveData.bambu;
    const online = b && b.online;
    const statusText = online
      ? (b.gcode_state === "RUNNING" ? `Printing ${b.progress_pct}%` : b.gcode_state)
      : "Offline";
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) openBambuModal(); };
    tile.innerHTML = `
      ${header("BAMBU LAB A1", `<span class="fit-badge ${online ? "ok" : "warn"}">${online ? "● Online" : "● Offline"}</span>`)}
      <div style="font-size:15px;font-weight:600">${escapeHtml(statusText)}</div>
      <div class="muted" style="font-size:12px">${online ? `Nozzle ${b.nozzle_temp.toFixed(0)}°C · Bed ${b.bed_temp.toFixed(0)}°C` : "Tap to scan LAN & connect"}</div>
    `;
  } else if (w.type === "pihole") {
    tile.innerHTML = `
      ${header("PI-HOLE DNS", `<span class="dot-online"></span>`)}
      <div style="font-size:24px;font-weight:700;color:#34d399">${escapeHtml(liveData.pihole.blocked_pct)}</div>
      <div class="muted" style="font-size:12px">${escapeHtml(liveData.pihole.total_queries)} DNS queries today</div>
    `;
  } else if (w.type === "calendar") {
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) openModal("modal-calendar"); };
    tile.innerHTML = `
      ${header("CALENDAR")}
      <div style="font-size:14px;font-weight:600">09:30 Standup &amp; Sprint Sync</div>
      <div class="muted" style="font-size:12px">3 events today · Tap for all</div>
    `;
  } else if (w.type === "wifi") {
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) openModal("modal-wifi"); };
    tile.innerHTML = `
      ${header("WI-FI QR")}
      <div style="display:flex;align-items:center;gap:10px;min-height:0;flex:1">
        <div class="w-qr-mini" style="background:#fff;padding:4px;border-radius:8px;height:100%;aspect-ratio:1/1">${liveData.wifi.svg}</div>
        <div class="muted" style="font-size:12px;overflow:hidden;text-overflow:ellipsis">${escapeHtml(liveData.wifi.ssid)}</div>
      </div>
    `;
  } else if (w.type === "printables") {
    tile.classList.add("clickable");
    tile.onclick = () => { if (!editMode) showScreen("printables"); };
    tile.innerHTML = `
      ${header("PRINTABLES")}
      <div style="display:flex;align-items:center;gap:12px">
        <div class="dock-badge accent">3D</div>
        <div>
          <div style="font-size:15px;font-weight:600">Browse 3D Models</div>
          <div class="muted" style="font-size:12px">Search, 3D plate check &amp; print</div>
        </div>
      </div>
      <div></div>
    `;
  }
}

window.addEventListener("mouseup", () => { dragging = false; });

function resetPolestarView(btn) {
  const tile = btn.closest(".widget-tile");
  if (tile && tile._polestar3d) tile._polestar3d.resetView();
}

function setPolestarColor(color) {
  liveData.polestarColor = color;
  localStorage.setItem("mm_polestar_color", color);
  document.querySelectorAll(`.widget-tile[data-widget-type="polestar"]`).forEach((tile) => {
    if (tile._polestar3d) tile._polestar3d.setColor(color);
    const label = tile.querySelector(".polestar-colors .muted");
    if (label) label.textContent = color;
    tile.querySelectorAll(".swatch").forEach((b) => {
      b.classList.toggle("active", b.title === color);
    });
  });
}

// --- Auto-Hiding Corner Edit Button ---
let hideCornerTimer = null;
function wakeCornerButton() {
  const btn = document.getElementById("corner-edit-btn");
  if (!btn || editMode) return;
  btn.classList.add("visible");
  clearTimeout(hideCornerTimer);
  hideCornerTimer = setTimeout(() => {
    btn.classList.remove("visible");
  }, 2600);
}
window.addEventListener("mousemove", wakeCornerButton);
window.addEventListener("touchstart", wakeCornerButton);

// --- Navigation & Modals ---
let printablesLoaded = false;
function showScreen(name) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  document.getElementById(`screen-${name}`).classList.add("active");
  if (name === "printables" && !printablesLoaded) {
    printablesLoaded = true;
    searchPrintables();
  }
}
function openModal(id) {
  document.getElementById(id).classList.add("open");
}
function closeModal(id) {
  document.getElementById(id).classList.remove("open");
}

// --- Printables Grid & Detail ---
let printablesQuery = "";
let printablesOffset = 0;
let printablesCursor = null;
let printablesHasMore = false;
let printablesTotalCount = null;
let printablesLoadedCount = 0;
let printablesLoading = false;
let printablesRequestId = 0;
let printablesObserver = null;
let printablesCols = [];
let printablesCards = [];
let printablesLastColCount = 0;
let printablesGridPref = localStorage.getItem("mm_printables_cols") || "auto";

function getMasonryColumnCount() {
  if (printablesGridPref !== "auto") {
    const parsed = parseInt(printablesGridPref, 10);
    if (parsed >= 1 && parsed <= 6) return parsed;
  }
  if (window.innerWidth <= 640) return 1;
  if (window.innerWidth <= 1000) return 2;
  return 3;
}

function updateGridSizeButtons() {
  document.querySelectorAll(".grid-size-btn").forEach((btn) => {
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
  document.getElementById("search-input").value = q;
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

  if (printablesTotalCount !== null) {
    statusEl.textContent = `Showing ${printablesLoadedCount.toLocaleString()} of ${printablesTotalCount.toLocaleString()} results`;
  } else {
    statusEl.textContent = `Live Printables (${printablesLoadedCount.toLocaleString()} shown)`;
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
  card.innerHTML = `
    <div class="model-thumb">
      <img src="${item.cover_url}" alt="" decoding="async" referrerpolicy="no-referrer" />
    </div>
    <div class="model-body">
      <div class="model-title">${escapeHtml(item.title)}</div>
      <div class="muted" style="font-size:12px">by ${escapeHtml(item.author)}</div>
      <div class="model-foot">
        <span class="muted">${escapeHtml(item.stats)}</span>
        <span class="link-accent">View Details →</span>
      </div>
    </div>
  `;
  return card;
}

async function searchPrintables() {
  const q = document.getElementById("search-input").value.trim();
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
  if (grid.parentElement) grid.parentElement.scrollTop = 0;
  if (sentinel) sentinel.style.display = "none";
  document.getElementById("search-status").textContent = "Searching Printables...";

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

  let url = `/api/printables/search?q=${encodeURIComponent(printablesQuery)}&offset=${printablesOffset}`;
  if (!printablesQuery && printablesCursor) {
    url += `&cursor=${encodeURIComponent(printablesCursor)}`;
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
    printablesCursor = data.next_cursor || null;
    printablesHasMore = Boolean(data.has_more);
    if (typeof data.total_count === "number") {
      printablesTotalCount = data.total_count;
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
    document.getElementById("search-status").textContent =
      printablesLoadedCount > 0 ? "Failed to load more" : "Search failed";
    if (sentinel && printablesLoadedCount > 0) {
      sentinel.textContent = "Failed to load more";
    }
  }
}

async function openProjectDetail(id) {
  showScreen("detail");
  document.getElementById("detail-title").textContent = "Loading project...";
  document.getElementById("detail-author").textContent = "";
  document.getElementById("detail-stats").textContent = "";
  document.getElementById("detail-description").textContent = "Fetching details from Printables...";
  document.getElementById("detail-stls").innerHTML = "";
  document.getElementById("detail-thumbs").innerHTML = "";
  document.getElementById("detail-main-img").src = "";

  try {
    const res = await fetch(`/api/printables/detail?id=${encodeURIComponent(id)}`);
    const d = await res.json();
    document.getElementById("detail-title").textContent = d.title;
    document.getElementById("detail-author").textContent = `by ${d.author} · Model #${d.id}`;
    document.getElementById("detail-stats").textContent = d.stats;
    document.getElementById("detail-description").textContent = d.description || "No description.";

    const mainImg = document.getElementById("detail-main-img");
    const thumbs = document.getElementById("detail-thumbs");
    if (d.image_urls.length > 0) {
      mainImg.src = d.image_urls[0];
      d.image_urls.forEach((url, idx) => {
        const div = document.createElement("div");
        div.className = "thumb-item" + (idx === 0 ? " active" : "");
        div.innerHTML = `<img src="${url}" alt="" referrerpolicy="no-referrer" />`;
        div.onclick = () => {
          mainImg.src = url;
          thumbs.querySelectorAll(".thumb-item").forEach((el) => el.classList.remove("active"));
          div.classList.add("active");
        };
        thumbs.appendChild(div);
      });
    }

    const stlsEl = document.getElementById("detail-stls");
    for (const s of d.stls) {
      const row = document.createElement("div");
      row.className = "stl-row";
      row.innerHTML = `
        <div class="stl-info">
          <span class="stl-name">• ${escapeHtml(s.name)}</span>
          <span class="muted">${escapeHtml(s.size_label)}</span>
        </div>
        <button class="btn-view-3d">View 3D</button>
      `;
      row.querySelector(".btn-view-3d").onclick = () => loadStlPreview(d.id, s.id, s.name);
      stlsEl.appendChild(row);
    }

    document.getElementById("btn-queue-print").onclick = () => openPrintModal(d.id, d.title);
  } catch (e) {
    document.getElementById("detail-title").textContent = "Failed to load project";
  }
}

let stlViewer = null;
async function loadStlPreview(printId, stlId, name) {
  openModal("modal-stl");
  document.getElementById("stl-modal-title").textContent = name;
  const badge = document.getElementById("stl-fit-badge");
  badge.className = "fit-badge";
  badge.textContent = "Loading STL...";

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
      badge.className = "fit-badge warn";
      badge.textContent = "Could not parse STL mesh";
      return;
    }
    const dims = `${info.sizeX.toFixed(1)} × ${info.sizeY.toFixed(1)} × ${info.sizeZ.toFixed(1)} mm`;
    if (info.fits) {
      badge.className = "fit-badge ok";
      badge.textContent = `Fits Bambu A1 · ${dims}`;
    } else {
      badge.className = "fit-badge warn";
      badge.textContent = `Exceeds 256 mm plate · ${dims}`;
    }
  } catch (e) {
    badge.className = "fit-badge warn";
    badge.textContent = "Failed to load STL";
  }
}

// --- Bambu Modals ---
let selectedTrayId = 0;
let pendingPrint = { id: "", title: "" };

function renderBambuModal() {
  const b = liveData.bambu;
  if (!b) return;
  document.getElementById("bambu-modal-model").textContent = b.model || "Bambu Lab A1";
  document.getElementById("bambu-modal-addr").textContent = b.ip ? `${b.ip} · SN ${b.serial || "—"}` : "Not configured";
  const badge = document.getElementById("bambu-online-badge");
  const printBadge = document.getElementById("print-online-badge");
  const label = b.online ? `● Online · ${b.gcode_state}` : "● Offline";
  badge.className = `fit-badge ${b.online ? "ok" : "warn"}`;
  badge.textContent = label;
  if (printBadge) {
    printBadge.className = badge.className;
    printBadge.textContent = label;
  }
  document.getElementById("bambu-nozzle").textContent = b.online ? `${b.nozzle_temp.toFixed(0)}°C` : "--°C";
  document.getElementById("bambu-bed").textContent = b.online ? `${b.bed_temp.toFixed(0)}°C` : "--°C";
  document.getElementById("bambu-progress").textContent = b.online
    ? (b.gcode_state === "RUNNING" ? `${b.progress_pct}% (${b.remaining_mins}m)` : b.gcode_state)
    : "Offline";

  const traysEl = document.getElementById("bambu-trays");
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
}

function openBambuModal() {
  if (liveData.bambu) {
    if (liveData.bambu.ip) document.getElementById("bambu-ip").value = liveData.bambu.ip;
    if (liveData.bambu.serial) document.getElementById("bambu-serial").value = liveData.bambu.serial;
  }
  renderBambuModal();
  openModal("modal-bambu");
}

async function discoverBambu() {
  const msg = document.getElementById("bambu-scan-msg");
  msg.textContent = "Scanning LAN via SSDP / Port 8883...";
  const res = await fetch("/api/bambu/discover", { method: "POST" });
  const d = await res.json();
  if (d.found) {
    document.getElementById("bambu-ip").value = d.ip;
    document.getElementById("bambu-serial").value = d.serial;
    msg.textContent = `Found ${d.model} at ${d.ip}`;
  } else {
    msg.textContent = "No printer detected — enter IP & Serial manually.";
  }
}

async function connectBambu() {
  const ip = document.getElementById("bambu-ip").value.trim();
  const serial = document.getElementById("bambu-serial").value.trim();
  const access_code = document.getElementById("bambu-code").value.trim();
  if (!ip || !serial || !access_code) {
    document.getElementById("bambu-scan-msg").textContent = "Enter IP, Serial, and 8-digit Access Code.";
    return;
  }
  await fetch("/api/bambu/connect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ip, serial, access_code }),
  });
  setTimeout(loadBambuStatus, 1000);
}

function openPrintModal(printId, title) {
  pendingPrint = { id: printId, title };
  document.getElementById("print-modal-title").textContent = title;
  const list = document.getElementById("print-slot-list");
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
        el.lastElementChild.textContent = "Select";
      });
      btn.classList.add("active");
      btn.lastElementChild.textContent = "Selected";
    };
    list.appendChild(btn);
  });
  renderBambuModal();
  openModal("modal-print");
}

async function confirmBambuPrint() {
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

// --- Polestar Helpers ---
function renderPolestarModal() {
  const ps = liveData.polestar;
  const badge = document.getElementById("polestar-online-badge");
  const title = document.getElementById("polestar-modal-title");
  const details = document.getElementById("polestar-modal-details");
  const cachedBox = document.getElementById("polestar-cached-box");
  const cachedMsg = document.getElementById("polestar-cached-msg");
  const form = document.getElementById("polestar-connect-form");
  const actions = document.getElementById("polestar-connected-actions");
  if (!badge || !form || !actions) return;

  if (ps && ps.connected) {
    badge.className = "fit-badge ok";
    badge.textContent = "● Connected";
    if (title) title.textContent = ps.model || "Polestar 2";
    const parts = [];
    if (ps.vin) parts.push(`VIN: ${ps.vin}`);
    if (ps.battery_pct != null) parts.push(`Battery: ${ps.battery_pct}%`);
    if (ps.range_km != null) parts.push(`Range: ${ps.range_km} km`);
    if (ps.odometer_km != null) parts.push(`Odometer: ${ps.odometer_km.toLocaleString()} km`);
    if (ps.charging_status) parts.push(`Status: ${ps.charging_status}`);
    if (ps.location_address) {
      parts.push(`Location: ${ps.location_address}`);
    } else if (ps.latitude != null && ps.longitude != null) {
      parts.push(`Location: ${ps.latitude.toFixed(5)}, ${ps.longitude.toFixed(5)}`);
    }
    if (details) details.textContent = parts.join(" · ");
    if (cachedBox) cachedBox.style.display = "none";
    form.style.display = "none";
    actions.style.display = "flex";
  } else {
    badge.className = "fit-badge warn";
    badge.textContent = ps && ps.configured ? "● Token Cached" : "● Demo";
    if (title) title.textContent = "Polestar 2";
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
  renderPolestarModal();
  openModal("modal-polestar");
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
    const dLon = 0.004;
    const dLat = 0.0025;
    frame.src = `https://www.openstreetmap.org/export/embed.html?bbox=${lon - dLon},${lat - dLat},${lon + dLon},${lat + dLat}&layer=mapnik&marker=${lat},${lon}`;
  }
  openModal("modal-polestar-map");
}

async function connectPolestar() {
  const email = document.getElementById("polestar-email").value.trim();
  const password = document.getElementById("polestar-password").value;
  const vin = document.getElementById("polestar-vin").value.trim();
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
function fmtMs(ms) {
  const totalSec = Math.floor((ms || 0) / 1000);
  return `${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, "0")}`;
}
function connectSpotify() {
  const input = document.getElementById("spotify-client-id");
  const cid = input ? input.value.trim() : "";
  if ((!liveData.spotify || !liveData.spotify.configured) && !cid) {
    alert("Enter your Spotify Developer App Client ID (or set MM_SPOTIFY_CLIENT_ID).");
    return;
  }
  window.location.href = cid ? `/api/spotify/login?client_id=${encodeURIComponent(cid)}` : "/api/spotify/login";
}
async function spotifyControl(action) {
  await fetch(`/api/spotify/control?action=${encodeURIComponent(action)}`, { method: "POST" });
  setTimeout(loadSpotifyStatus, 350);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// --- Init ---
renderGrid();
loadWeather();
loadPihole();
loadWifiQr();
loadBambuStatus();
loadSpotifyStatus();
loadPolestarStatus();
setInterval(loadBambuStatus, 3000);
setInterval(loadSpotifyStatus, 3000);
setInterval(loadPolestarStatus, 30000);
