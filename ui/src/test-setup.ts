import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// jsdom 31 added window.matchMedia (reporting light); tests written for jsdom 26
// assume it is absent so `auto` falls back to dark, and stub it explicitly where
// a media query is needed. Keep the previous environment behaviour.
Object.defineProperty(globalThis, "matchMedia", {
  value: undefined,
  writable: true,
  configurable: true,
});

// Vitest runs without `globals`, so React Testing Library cannot register
// its automatic cleanup — do it explicitly to avoid DOM leaking across tests.
// CS-07 (openspec/changes/cs-07-settings/design.md §4.1): the settings
// adapter's mock-mode store is module state shared by every test of a file —
// reset it after each test (after unmount) so a test that changes a setting
// (e.g. the density toggle) cannot leak into the next one. Imported lazily so
// each file's own `vi.mock` factories are already registered.
afterEach(async () => {
  cleanup();
  const { resetMockSettings } = await import("./lib/settings/settings");
  resetMockSettings();
});
