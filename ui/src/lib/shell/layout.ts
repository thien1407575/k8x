/**
 * UI-side layout snapshot (CS-18a, ui-shell §2.2/§3 "Pin (D8)").
 *
 * `snapshotLayout` produces the serializable shape CS-07 will persist into
 * `layout.json` (keyed by cluster context/profile — ADR-010; the file I/O is
 * Zone A in `k8x-config`, NOT part of CS-18a). `restoreLayout` treats its
 * input as UNTRUSTED file content: it never throws, validates every field,
 * bounds every string and count, and falls back to the initial state.
 * Frozen contract: openspec/changes/cs-18a-shell-foundation/design.md.
 */
import type { ActivityKind, ZoneId } from "./activity";
import type { ShellState } from "./shellStore";
import { initialShellState } from "./shellStore";

export const LAYOUT_VERSION = 1;
/** Max chars of a restored `clusterId` / `namespace` (DNS-1123 ceiling). */
export const MAX_LAYOUT_NAME_LEN = 253;
/** Max chars of a restored `target`. */
export const MAX_LAYOUT_TARGET_LEN = 512;

export type LayoutTab = {
  kind: ActivityKind;
  clusterId: string;
  namespace: string;
  target: string;
  zone: ZoneId;
};

export type LayoutSnapshot = {
  version: typeof LAYOUT_VERSION;
  zones: Record<ZoneId, { visible: boolean }>;
  /** Pinned tabs only, zone order main → bottom → right, then tab order. */
  pinned: LayoutTab[];
};

export function snapshotLayout(state: ShellState): LayoutSnapshot {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void state;
  return {
    version: LAYOUT_VERSION,
    zones: { main: { visible: true }, bottom: { visible: true }, right: { visible: true } },
    pinned: [],
  };
}

export function restoreLayout(raw: unknown): ShellState {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void raw;
  return initialShellState();
}
