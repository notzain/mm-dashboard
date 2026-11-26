// Network Speed & Latency feature module

import { liveData, notifyWidgetUpdate } from "../state.js";
import { escapeHtml, formatRelativeUnix, openModal } from "../utils.js";

/** @param {import("../types.d.ts").NetworkStatus & { history?: Array<{ download_mbps: number; ping_ms: number; tested_unix: number }> }} next */
export function applyNetworkStatus(next) {
  liveData.network = next;
  notifyWidgetUpdate("network");
  const modal = document.getElementById("modal-network");
  if (modal && modal.classList.contains("open")) {
    renderNetworkModal();
  }
}

export async function loadNetworkStatus() {
  try {
    const res = await fetch("/api/network");
    applyNetworkStatus(await res.json());
  } catch (e) {}
}

export async function runNetworkTest() {
  try {
    if (liveData.network) {
      applyNetworkStatus({ ...liveData.network, testing: true, status: "Testing..." });
    }
    const res = await fetch("/api/network/test", { method: "POST" });
    applyNetworkStatus(await res.json());
  } catch (e) {}
}

export function openNetworkModal() {
  renderNetworkModal();
  openModal("modal-network");
}

export function renderNetworkModal() {
  const n = /** @type {any} */ (liveData.network || {});
  const titleEl = document.getElementById("network-modal-title");
  const subEl = document.getElementById("network-modal-sub");
  const metricsEl = document.getElementById("network-modal-metrics");
  const histEl = document.getElementById("network-modal-history");
  const btnEl = /** @type {HTMLButtonElement | null} */ (document.getElementById("network-test-btn"));

  if (btnEl) {
    btnEl.disabled = Boolean(n.testing);
    btnEl.textContent = n.testing ? "Testing..." : "↻ Run Test";
  }
  if (titleEl) {
    titleEl.textContent = n.download_mbps != null ? `${n.download_mbps} Mbps` : "-- Mbps";
  }
  if (subEl) {
    subEl.textContent = n.testing
      ? "Measuring latency and download speed..."
      : `${n.status || "Idle"} · ${formatRelativeUnix(n.tested_unix)}`;
  }
  if (metricsEl) {
    metricsEl.innerHTML = `
      <div class="net-metric-box"><div class="net-metric-label">Ping</div><div class="net-metric-val">${n.ping_ms != null ? `${n.ping_ms} ms` : "--"}</div></div>
      <div class="net-metric-box"><div class="net-metric-label">Jitter</div><div class="net-metric-val">${n.jitter_ms != null ? `${n.jitter_ms} ms` : "--"}</div></div>
      <div class="net-metric-box"><div class="net-metric-label">Loss</div><div class="net-metric-val">${n.loss_pct != null ? `${n.loss_pct}%` : "--"}</div></div>
    `;
  }
  if (histEl) {
    /** @type {Array<{ download_mbps: number; ping_ms: number; tested_unix: number }>} */
    const hist = Array.isArray(n.history) ? n.history : [];
    histEl.innerHTML = hist.length
      ? hist
          .map(
            (s) => `
            <div class="commute-route-row">
              <span><strong>${s.download_mbps} Mbps</strong> · ${s.ping_ms} ms ping</span>
              <span class="muted" style="font-size:11px">${escapeHtml(formatRelativeUnix(s.tested_unix))}</span>
            </div>
          `
          )
          .join("")
      : `<div class="muted" style="font-size:12px">No test history yet.</div>`;
  }
}
