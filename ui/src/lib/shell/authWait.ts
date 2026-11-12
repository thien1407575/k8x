/**
 * Connecting sub-state `auth-wait` helpers (CS-18b, ui-shell §4.2, UXR-20 —
 * frozen in openspec/changes/cs-18b-auth-wait/design.md §TypeScript).
 *
 * Pure module: no React, no IPC.
 */

/**
 * Grace period between the `awaitingCredentials` progress event and showing
 * the auth-wait banner — a cached token returns well before this, so the
 * banner never flashes for non-interactive plugins.
 */
export const AUTH_WAIT_GRACE_MS = 800;

/**
 * Countdown label `m:ss` for the remaining time until the Rust timeout.
 * Seconds round UP (119.2 s → `2:00`); negative / zero / NaN → `0:00`.
 */
export function formatCountdown(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return "0:00";
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
