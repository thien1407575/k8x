/**
 * CS-21-2c Events section of the generic object panel (openspec/changes/
 * cs-21-nav-inspector, tasks.md "21-2c kickoff"; ui-ux.md §5.2 "Events").
 * DOM contract frozen by `ObjectEvents.test.tsx`:
 *
 * - root `<section data-testid="object-events" aria-label="Events">`;
 * - ONE load per (clusterId, target VALUE) — an inline loader (new identity
 *   every render) never reloads; a target change (even back to a previous
 *   value) reloads and IMMEDIATELY shows loading (never the old object's
 *   events under the new target);
 * - out-of-order guard (review A1): only the LAST request's result is shown;
 *   results after unmount are dropped;
 * - `object-events-loading` while pending; `object-events-empty`
 *   "No events found."; `object-events-list` (`<ul>`) with
 *   `object-event-<i>` in wire order (newest first); Warning items carry the
 *   text prefix "Warning:" (+ warn tone — never colour alone, D3);
 * - list capped at `OBJECT_EVENTS_MAX` (200); `object-events-truncated`
 *   "Showing latest 200 events." when the server said truncated OR more
 *   than 200 arrived;
 * - `object-events-error` (role alert, STATIC message — the server text is
 *   never echoed) + `object-events-retry` re-calling the loader.
 *
 * Every event string is untrusted cluster data: `displayText` sanitizes and
 * React renders text nodes only (no raw HTML, no auto-link).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { KubeEvent, ResourceEvents } from "../../../lib/api";
import type { ResourceRef } from "../../../lib/bindings";
import { displayText } from "../../../lib/inspect/inspect";
import { ageText, isWarningEvent } from "../../../lib/inspect/events";
import { sanitizeStripped } from "../../../lib/inspect/objectSections";
import { capObjectEvents } from "../../../lib/inspect/objectView";
import Icon from "../../icons/Icon";

export type LoadObjectEvents = (clusterId: string, target: ResourceRef) => Promise<ResourceEvents>;

export type ObjectEventsProps = {
  clusterId: string;
  target: ResourceRef;
  loadEvents: LoadObjectEvents;
  /** CS-34-1c (additive): inside an `InspectorSection` the section owns the
   *  heading, so the inner "Events" h3 is not rendered. */
  embedded?: boolean;
  /** CS-34-1c (additive): a change re-loads the events (header Refresh). */
  reloadToken?: number;
};

/** Load state tagged with the target key it belongs to: a result (or a whole
 *  state) of a previous target never renders under a new one. */
type EventsState =
  | { key: string; phase: "loading" }
  | { key: string; phase: "ok"; events: KubeEvent[]; truncated: boolean }
  | { key: string; phase: "error" };

export default function ObjectEvents({ clusterId, target, loadEvents, embedded, reloadToken }: ObjectEventsProps) {
  const { group, version, resource, namespace, name } = target;
  // Value identity (JSON array — no separator collisions): a new object with
  // the same fields is the SAME target; any field change is a new one.
  const key = JSON.stringify([clusterId, group, version, resource, namespace, name]);
  const [state, setState] = useState<EventsState>({ key, phase: "loading" });
  // Bumped by Retry to re-run the load effect for the same target.
  const [retryTick, setRetryTick] = useState(0);
  // Latest loader without making it an effect dependency: callers often pass
  // an inline closure (a new identity each render) — the load must fire once
  // per target, not once per render.
  const loadRef = useRef(loadEvents);
  loadRef.current = loadEvents;
  // Per-run request id: a superseded load (retarget A→B→A) or an unmounted
  // section drops its result. The cleanup bump also makes React StrictMode's
  // dev double-mount start a fresh load instead of keeping the discarded one.
  const runRef = useRef(0);

  useEffect(() => {
    const run = ++runRef.current;
    const ref: ResourceRef = { group, version, resource, namespace, name };
    setState({ key, phase: "loading" });
    loadRef.current(clusterId, ref).then(
      (r) => {
        if (runRef.current !== run) return;
        const capped = capObjectEvents(r);
        setState({ key, phase: "ok", events: capped.events, truncated: capped.truncated });
      },
      () => {
        if (runRef.current !== run) return;
        setState({ key, phase: "error" });
      },
    );
    return () => {
      runRef.current += 1;
    };
  }, [clusterId, group, version, resource, namespace, name, key, retryTick, reloadToken]);

  // A retarget renders loading IMMEDIATELY (the effect runs after paint):
  // the previous object's events are never shown under the new target.
  const current: EventsState = state.key === key ? state : { key, phase: "loading" };

  let body: ReactNode;
  if (current.phase === "loading") {
    body = (
      <p data-testid="object-events-loading" role="status" aria-busy="true" className="text-xs text-muted">
        Loading events…
      </p>
    );
  } else if (current.phase === "error") {
    body = (
      <div
        data-testid="object-events-error"
        role="alert"
        className="rounded border border-err/40 bg-err/10 px-3 py-3 text-xs"
      >
        <p className="flex items-center gap-1 font-medium text-err">
          <Icon name="warning" className="shrink-0" />
          Could not load events. Check the cluster connection, then retry.
        </p>
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            data-testid="object-events-retry"
            onClick={() => setRetryTick((t) => t + 1)}
            className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
          >
            Retry
          </button>
        </div>
      </div>
    );
  } else if (current.events.length === 0) {
    body = (
      <p data-testid="object-events-empty" className="text-xs text-muted">
        No events found.
      </p>
    );
  } else {
    body = (
      <>
        <ul data-testid="object-events-list" className="flex flex-col gap-1.5">
          {current.events.map((e, i) => {
            const warning = isWarningEvent(e);
            return (
              <li
                key={i}
                data-testid={`object-event-${i}`}
                className="rounded border border-border bg-panel/50 px-2.5 py-1.5 text-xs"
              >
                {/* Warning = text prefix + warn tone, never colour alone (D3). */}
                <div className={`min-w-0 break-words ${warning ? "font-medium text-warn" : "text-fg"}`}>
                  {warning ? "Warning: " : ""}
                  {displayText(e.message)}
                </div>
                <div className="mt-0.5 min-w-0 break-words text-muted">
                  {/* CS-21-2d NIT: `type` is cluster text too — strip
                      control/bidi so it cannot visually reorder the line. */}
                  {sanitizeStripped(e.type)} · {displayText(e.reason)} · x{e.count} · {ageText(e.ageSecs)}
                  {e.source !== null ? ` · from ${displayText(e.source)}` : ""}
                </div>
              </li>
            );
          })}
        </ul>
        {current.truncated && (
          <p data-testid="object-events-truncated" role="status" className="mt-1.5 text-xs text-warn">
            Showing latest 200 events.
          </p>
        )}
      </>
    );
  }

  return (
    <section
      data-testid="object-events"
      aria-label="Events"
      className={`flex flex-col gap-1.5 ${embedded === true ? "" : "px-3 py-2"}`}
    >
      {embedded !== true && <h3 className="text-xs font-medium uppercase tracking-wide text-faint">Events</h3>}
      {body}
    </section>
  );
}
