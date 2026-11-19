/**
 * CS-26-6 - panel pin / auto-hide model (design.md R-26-9, feature.md F4).
 * Frozen signatures + delay constants (planner); bodies implemented by 26-6.
 * Pure: no React, no timers, no DOM — the 150/400 ms timers live in App.
 *
 * Mapping to settings (26-0b): left = `workbench.sideBar.pinned`,
 * bottom = `workbench.panel.pinned`, right = `workbench.auxBar.pinned`.
 */
export type DockId = "left" | "bottom" | "right";
/**
 * `docked` = pinned and shown; `hidden` = pinned but collapsed to a rail
 * (session state, not persisted); `auto` = unpinned: rail + hover overlay.
 */
export type DockMode = "docked" | "hidden" | "auto";

/** Hover on the rail this long (ms) before the overlay slides in. */
export const DOCK_PEEK_DELAY_MS = 150;
/** Mouse-leave this long (ms) before the overlay hides again. */
export const DOCK_LEAVE_DELAY_MS = 400;

/** `pinned && !hidden` -> docked, `pinned && hidden` -> hidden, `!pinned` -> auto (hidden is ignored). */
export function dockMode(pinned: boolean, hidden: boolean): DockMode {
  if (!pinned) return "auto";
  return hidden ? "hidden" : "docked";
}

/** `false` while focus is inside the panel (typing in a terminal never hides it). */
export function shouldAutoHide(focusInsidePanel: boolean): boolean {
  return !focusInsidePanel;
}
