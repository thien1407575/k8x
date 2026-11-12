/**
 * InspectorEvents (CS-08b-1) — the Events section of the pod Inspector
 * (ui-shell §5.2 "Inspector (Describe + Events)"; kubectl describe "Events").
 *
 * Contract (openspec/changes/cs-08b-inspector-events/design.md
 * §InspectorEvents — frozen testids/copy, test `InspectorView.events.test.tsx`):
 * - rendered by `InspectorView` inside the describe content (so it mounts
 *   only once the first describe snapshot is shown — no events call while the
 *   describe is pending/failed or for an unsupported target);
 * - root `<section data-testid="inspector-events" aria-label="Events">` with a
 *   heading = `eventsHeading(data)` (`"Events"` until loaded);
 * - mount → `loadEvents(clusterId, namespace, pod)` once; every change of
 *   `reloadToken` (InspectorView Refresh) → load again; results of a
 *   superseded load or after unmount are dropped;
 * - `inspector-events-loading` ("Loading events…") only while the FIRST load
 *   is pending; on reload the previous list stays visible;
 * - error → `inspector-events-error` (k8s: `reason — hint`; other kinds:
 *   `message`; else "Unexpected error") + `inspector-events-retry` ("Retry")
 *   → loads events again (NOT the describe). An events error never hides or
 *   replaces the describe content;
 * - empty → `inspector-events-empty`:
 *   "No events found — Kubernetes keeps events for about 1 hour by default."
 * - list `<ul data-testid="inspector-events-list">`, one
 *   `<li data-testid="inspector-event-<index>">` per event in wire order
 *   (newest first): `eventTypeText` (Warning: icon `⚠` aria-hidden + text +
 *   warn tone — never colour alone, D3), reason (`displayText`),
 *   `eventAgeText`, `from <eventSourceText>`, `eventMessageText`;
 * - `inspector-events-truncated` only when `truncated`:
 *   "Showing <n> events — more exist; the list may be incomplete."
 *   (`n` = events.length; server pagination means the kept items are not
 *   guaranteed to be the newest);
 * - text nodes only (no raw HTML).
 */
import type { ResourceEvents } from "../../lib/api";

export type LoadEvents = (clusterId: string, namespace: string, pod: string) => Promise<ResourceEvents>;

export type InspectorEventsProps = {
  clusterId: string;
  namespace: string;
  pod: string;
  loadEvents: LoadEvents;
  /** Bumped by InspectorView Refresh → reload (0 on mount). */
  reloadToken: number;
};

export default function InspectorEvents(props: InspectorEventsProps) {
  // CS-08b-1 STUB — implementer: module contract.
  void props;
  return null;
}
