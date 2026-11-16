/**
 * Generic object Inspector (CS-21-2a; design.md section 21-2a "ObjectInspector
 * DOM contract"). STUB - renders nothing; props + test ids frozen by
 * `ObjectInspector.test.tsx`.
 *
 * - root `<section data-testid="object-inspector" aria-label="Inspector">`;
 *   header: `object-inspector-kind` (text = `snapshot.kindLabel` or the gvr
 *   resource segment), `object-inspector-name` (text = name), a toolbar
 *   `<div role="toolbar" aria-label="Object actions">` holding `actions` and a
 *   Close button `object-inspector-close` (aria-label "Close inspector").
 *   `Escape` inside the section calls `onClose`.
 * - Overview section `object-inspector-overview`: one labelled row per
 *   `overviewRows(snapshot.columns, snapshot.row)`; absent snapshot: the
 *   section is omitted.
 * - Manifest section `object-inspector-manifest`: on mount calls
 *   `loadManifest(clusterId, ref)` once; states `object-inspector-loading`,
 *   `object-inspector-error` (role alert, message text + Retry button
 *   `object-inspector-retry` that re-calls), loaded: `<pre>` text (text node
 *   only, never HTML). `view.masked` shows `object-inspector-masked`
 *   ("Secret values are hidden"). A cluster-scoped ref works (namespace null).
 * - invalid target: `object-inspector-invalid` (role alert), no load.
 */
import type { ReactNode } from "react";
import type { Activity } from "../../lib/shell/activity";
import type { ManifestView, ResourceRef } from "../../lib/bindings";
import type { TableColumn, TableRow } from "../../lib/api";

export type ObjectSnapshot = { kindLabel: string; columns: readonly TableColumn[]; row: TableRow };

export type ObjectInspectorProps = {
  activity: Activity;
  snapshot?: ObjectSnapshot | null;
  loadManifest: (clusterId: string, target: ResourceRef) => Promise<ManifestView>;
  actions?: ReactNode;
  onClose: () => void;
};

export default function ObjectInspector(_props: ObjectInspectorProps) {
  void [_props];
  return null;
}
