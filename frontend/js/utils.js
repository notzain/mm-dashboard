// Shared formatting & DOM utilities

/** @param {unknown} str */
export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** @param {number} durationMin */
export function formatEtaTime(durationMin) {
  if (!durationMin || durationMin <= 0) return "";
  const eta = new Date(Date.now() + Number(durationMin) * 60000);
  const hh = String(eta.getHours()).padStart(2, "0");
  const mm = String(eta.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** @param {number | null | undefined} unixSec */
export function formatRelativeUnix(unixSec) {
  if (!unixSec) return "Not tested yet";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - Number(unixSec));
  if (diff < 60) return "Just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}

/** @param {number | undefined} ms */
export function fmtMs(ms) {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

/** @param {string} id @returns {HTMLInputElement | null} */
export function getInput(id) {
  return /** @type {HTMLInputElement | null} */ (document.getElementById(id));
}

/**
 * @param {string} id
 * @param {string} val
 */
export function setInput(id, val) {
  const el = getInput(id);
  if (el) el.value = val;
}

/** @param {string} id @returns {HTMLButtonElement | null} */
export function getBtn(id) {
  return /** @type {HTMLButtonElement | null} */ (document.getElementById(id));
}

/** @param {string} id @returns {HTMLImageElement | null} */
export function getImg(id) {
  return /** @type {HTMLImageElement | null} */ (document.getElementById(id));
}

/**
 * @param {string} sel
 * @param {ParentNode} [root]
 * @returns {HTMLElement | null}
 */
export function qs(sel, root = document) {
  return /** @type {HTMLElement | null} */ (root.querySelector(sel));
}

/**
 * @param {string} sel
 * @param {ParentNode} [root]
 * @returns {HTMLElement[]}
 */
export function qsa(sel, root = document) {
  return /** @type {HTMLElement[]} */ (Array.from(root.querySelectorAll(sel)));
}

/** @param {string} id */
export function openModal(id) {
  document.getElementById(id)?.classList.add("open");
}

/** @param {string} id */
export function closeModal(id) {
  document.getElementById(id)?.classList.remove("open");
}

/** @param {Date} d */
export function getIsoWeek(d) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}
