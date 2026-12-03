/**
 * Shared JSDoc / TypeScript definitions for mm-dashboard frontend.
 */

export interface WeatherData {
  location?: string;
  temp_c?: string;
  description?: string;
  wind_kmh?: string;
  kind?: string;
  is_day?: boolean;
  rain_soon?: boolean;
  rain_soon_time?: string;
  frost_risk?: boolean;
  hourly?: Array<{
    time: string;
    temp_c: string | number;
    desc?: string;
    description?: string;
    precip_mm?: number;
    precip_prob?: number;
    kind?: string;
    is_day?: boolean;
  }>;
  daily?: Array<{
    date: string;
    temp_max: string | number;
    temp_min: string | number;
    temp_max_c?: string | number;
    temp_min_c?: string | number;
    kind?: string;
    precip_prob?: number;
    description?: string;
  }>;
  [key: string]: any;
}

export interface PolestarDepartureState {
  target_unix: number;
  mode: string;
  target_temp_c: number;
  battery_conditioning: boolean;
  destination?: string | null;
  created_at: number;
}

export interface PolestarStatus {
  configured?: boolean;
  connected?: boolean;
  email?: string | null;
  vin?: string | null;
  model?: string | null;
  battery_pct?: number | null;
  range_km?: number | null;
  charging_status?: string | null;
  charger_connected?: boolean | null;
  charging_power_kw?: number | null;
  time_to_full_min?: number | null;
  charging_mins?: number | null;
  odometer_km?: number | null;
  avg_consumption_kwh_per_100km?: number | null;
  days_to_service?: number | null;
  distance_to_service_km?: number | null;
  service_warning?: string | null;
  exterior_color?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  location_address?: string | null;
  exterior?: any;
  climate?: any;
  battery_preconditioning?: boolean;
  departure?: PolestarDepartureState | null;
  error?: string | null;
  updated_at?: number | null;
}

export interface SpotifyStatus {
  configured?: boolean;
  connected?: boolean;
  playing?: boolean;
  track_id?: string;
  track?: string;
  artist?: string;
  album?: string;
  album_art?: string;
  progress_ms?: number;
  duration_ms?: number;
  device_name?: string;
  volume_percent?: number | null;
  shuffle_state?: boolean;
  repeat_state?: string;
  next_track?: string;
  next_artist?: string;
}

export interface BambuStatus {
  configured?: boolean;
  connected?: boolean;
  online?: boolean;
  model?: string;
  state?: string;
  progress_pct?: number;
  remaining_min?: number;
  nozzle_temp?: number;
  bed_temp?: number;
  [key: string]: any;
}

export interface NetworkStatus {
  status?: string;
  download_mbps?: number | null;
  upload_mbps?: number | null;
  ping_ms?: number | null;
  jitter_ms?: number | null;
  loss_pct?: number | null;
  testing?: boolean;
  tested_unix?: number | null;
}

export interface WidgetConfig {
  id: number;
  type: string;
  c: number;
  r: number;
  cs: number;
  rs: number;
}

export interface LiveData {
  hm: string;
  sec: string;
  date: string;
  weather: WeatherData | null;
  pihole: any;
  wifi: { ssid: string; svg: string };
  bambu: BambuStatus | null;
  polestar: PolestarStatus | null;
  polestarColor: string;
  spotify: SpotifyStatus | null;
  commute: any[];
  calendar: { configured: boolean; ok: boolean; events: any[]; error: string };
  flights: any[];
  network: NetworkStatus | null;
  printQueueMsg?: string;
}

declare global {
  interface Element {
    _polestar3d?: any;
  }
  interface Window {
    Polestar3DViewer?: any;
    STLViewer?: any;
    StlBuildPlateViewer?: any;
    L?: any;
    maplibregl?: any;
    showToast?: (msg: string, kind?: string) => void;
  }
}

