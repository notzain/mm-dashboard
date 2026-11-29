// Theme, orientation, and ~/.mm-dashboard/config.json sync

export const THEMES = [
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

/** @type {Record<string, string>} */
export const THEME_NAMES = {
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

export const NIGHTSTAND_STYLES = [
  "digital",
  "analog",
  "editorial",
  "horizon",
  "flip",
  "sky",
  "music",
];

/** @type {Record<string, string>} */
export const NIGHTSTAND_STYLE_NAMES = {
  digital: "Minimal Digital",
  analog: "Analog Watch",
  editorial: "Editorial Split",
  horizon: "OLED Horizon",
  flip: "Flip Clock",
  sky: "Night Sky",
  music: "Now-Playing Glow",
};

let suppressConfigSync = false;
/** @type {Record<string, string | null>} */
let pendingConfigPatch = {};
/** @type {ReturnType<typeof setTimeout> | null} */
let configSyncTimer = null;

/**
 * @param {string | null} key
 * @param {string | null} value
 */
export function scheduleConfigPatch(key, value) {
  if (suppressConfigSync || !key || !key.startsWith("mm_")) return;
  pendingConfigPatch[key] = value;
  if (configSyncTimer) clearTimeout(configSyncTimer);
  configSyncTimer = setTimeout(flushConfigPatch, 300);
}

export async function flushConfigPatch() {
  const patch = pendingConfigPatch;
  pendingConfigPatch = {};
  if (!Object.keys(patch).length) return;
  try {
    await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
  } catch (e) {}
}

export function initLocalStorageSyncHook() {
  const origSet = Storage.prototype.setItem;
  const origRemove = Storage.prototype.removeItem;
  Storage.prototype.setItem = function (key, value) {
    origSet.call(this, key, value);
    if (this === window.localStorage) scheduleConfigPatch(key, String(value));
  };
  Storage.prototype.removeItem = function (key) {
    origRemove.call(this, key);
    if (this === window.localStorage) scheduleConfigPatch(key, null);
  };
}

/** @param {boolean} flag */
export function setSuppressConfigSync(flag) {
  suppressConfigSync = flag;
}
