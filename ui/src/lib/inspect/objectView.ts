/**
 * CS-21-2c pure model of `ObjectView` (openspec/changes/cs-21-nav-inspector,
 * tasks.md "21-2c kickoff"). STUB — frozen signatures; the implementer fills
 * the bodies. Frozen by `objectView.test.ts`.
 *
 * Every cluster string returned here is already sanitized (`sanitizeLogText`)
 * and length-capped; components render them as React text nodes only.
 */
import type { KubeEvent, ObjectView, ResourceEvents } from "../api";

/** Max chars of one label/annotation key or value chip (ui-ux §5.2: chip 128). */
export const CHIP_MAX = 128;
/** Max events shown (feature.md 21-2c, matches backend `MAX_OBJECT_EVENTS`). */
export const OBJECT_EVENTS_MAX = 200;

export type ObjectMeta = {
  name: string;
  /** `null` for a cluster-scoped object (no `metadata.namespace`). */
  namespace: string | null;
  /** `metadata.creationTimestamp` as given, `null` when absent. */
  createdAt: string | null;
  /** `metadata.deletionTimestamp`, `null` unless terminating. */
  deletedAt: string | null;
  labels: ReadonlyArray<{ key: string; value: string }>;
  annotations: ReadonlyArray<{ key: string; value: string }>;
  finalizers: readonly string[];
};

export type ParsedObjectView =
  | { state: "ok"; kind: string; apiVersion: string; masked: boolean; meta: ObjectMeta; jsonText: string }
  /** `truncated === true`: `json` is empty by contract; the UI says "too large". */
  | { state: "tooLarge"; kind: string; apiVersion: string }
  /** Not truncated but `json` is not a JSON object. */
  | { state: "invalid" };

export function parseObjectView(view: ObjectView): ParsedObjectView {
  void view;
  return { state: "invalid" };
}

/** At most `OBJECT_EVENTS_MAX` events, wire order kept (newest first). */
export function capObjectEvents(r: ResourceEvents): { events: KubeEvent[]; truncated: boolean } {
  void r;
  return { events: [], truncated: false };
}
