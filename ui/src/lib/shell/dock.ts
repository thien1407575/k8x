/**
 * CS-26-6 - panel pin / auto-hide model (design.md R-26-9, feature.md F4).
 * FROZEN STUB (planner): signatures and the two delay constants are final; the
 * function bodies are placeholders the 26-6 implementer replaces. Pure: no
 * React, no timers, no DOM.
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
  void pinned;
  void hidden;
  return "docked";
}

/** `false` while focus is inside the panel (typing in a terminal never hides it). */
export function shouldAutoHide(focusInsidePanel: boolean): boolean {
  void focusInsidePanel;
  return true;
}
