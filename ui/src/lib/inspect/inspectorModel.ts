/**
 * CS-46 — per-kind Inspector model (FROZEN interface, openspec/changes/
 * cs-46-inspector-frame/design.md §2). STUB: slice 46-1 replaces the body and
 * keeps every exported name and signature.
 *
 * Pure data, no callbacks, no React: the host binds `ModelAction.id` to its
 * handlers. Name and namespace come from the activity target, never from
 * cluster text.
 */
import type { IconName } from "../../components/icons/Icon";

export type InspectorTabId = "overview" | "topology" | "yaml" | "events" | "related";

export type BadgeTone = "ok" | "warn" | "err" | "info" | "muted";

export type ModelBadge = { tone: BadgeTone; text: string };

/** One icon-only action (DECISIONS #57). `id` is the binding key for the host. */
export type ModelAction = {
  id: string;
  icon: IconName;
  label: string;
};

/** Overflow-menu entry. Destructive entries live here and nowhere else. */
export type ModelMenuItem = { id: string; label: string; destructive?: boolean };

/** What the host can actually do for this object right now (capability, not kind alone). */
export type InspectorCaps = {
  topology: boolean;
  logs: boolean;
  shell: boolean;
  portForward: boolean;
  scale: boolean;
  restart: boolean;
};

export type InspectorModelInput = {
  /** `<group>/<version>/<resource>` or `<version>/<resource>`, e.g. `apps/v1/deployments`. */
  gvr: string;
  namespace: string | null;
  name: string;
  caps: InspectorCaps;
  /** Health badge computed by the caller (Pod now; CS-47/CS-48 for the rest). */
  badge?: ModelBadge | null;
};

export type InspectorModel = {
  /** Singular display kind, e.g. `Deployment`. Derived from the gvr. */
  kind: string;
  /** Eyebrow text: `<kind>` or `<kind> · <namespace>`. */
  eyebrow: string;
  name: string;
  badge: ModelBadge | null;
  /** Icon row, in display order. Contains `refresh` and `copy-name` once each. */
  actions: readonly ModelAction[];
  /** Overflow menu; the only home of destructive items. */
  menu: readonly ModelMenuItem[];
  /** The ONE navigation level, in display order. Always starts with `overview`. */
  tabs: readonly InspectorTabId[];
};

export function inspectorModelOf(input: InspectorModelInput): InspectorModel {
  throw new Error(`not implemented: CS-46 slice 46-1 (${input.gvr})`);
}
