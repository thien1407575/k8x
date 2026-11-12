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
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { ResourceEvents } from "../../lib/api";
import { displayText } from "../../lib/inspect/inspect";
import {
  eventAgeText,
  eventMessageText,
  eventSourceText,
  eventTypeText,
  eventsHeading,
  isWarningEvent,
} from "../../lib/inspect/events";
import { errorText } from "./InspectorView";

export type LoadEvents = (clusterId: string, namespace: string, pod: string) => Promise<ResourceEvents>;

export type InspectorEventsProps = {
  clusterId: string;
  namespace: string;
  pod: string;
  loadEvents: LoadEvents;
  /** Bumped by InspectorView Refresh → reload (0 on mount). */
  reloadToken: number;
};

export default function InspectorEvents({ clusterId, namespace, pod, loadEvents, reloadToken }: InspectorEventsProps) {
  const [data, setData] = useState<ResourceEvents | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Per-run request id: a superseded load or an unmounted section drops its
  // result (no state update after unmount / after a newer load).
  const reqRef = useRef(0);

  const load = useCallback(() => {
    const req = ++reqRef.current;
    setError(null);
    loadEvents(clusterId, namespace, pod).then(
      (r) => {
        if (reqRef.current === req) setData(r);
      },
      (err: unknown) => {
        if (reqRef.current === req) setError(err);
      },
    );
  }, [clusterId, namespace, pod, loadEvents]);

  // Mount → ONE load; every reloadToken change (Refresh) → load again. On a
  // reload the previous list stays visible (only the FIRST load shows the
  // loading line).
  useEffect(() => {
    load();
    return () => {
      reqRef.current++;
    };
  }, [load, reloadToken]);

  const heading = data === null ? "Events" : eventsHeading(data);

  let body: ReactNode;
  if (error !== null) {
    body = (
      <div
        data-testid="inspector-events-error"
        role="alert"
        className="mt-1 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs"
      >
        <p className="font-medium text-err">⚠ {displayText(errorText(error))}</p>
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            data-testid="inspector-events-retry"
            onClick={load}
            className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
          >
            Retry
          </button>
        </div>
      </div>
    );
  } else if (data === null) {
    body = (
      <p data-testid="inspector-events-loading" role="status" className="mt-1 text-muted">
        Loading events…
      </p>
    );
  } else if (data.events.length === 0) {
    body = (
      <p data-testid="inspector-events-empty" className="mt-1 text-muted">
        No events found — Kubernetes keeps events for about 1 hour by default.
      </p>
    );
  } else {
    body = (
      <>
        <ul data-testid="inspector-events-list" className="mt-1 flex flex-col gap-1.5">
          {data.events.map((e, i) => {
            const warning = isWarningEvent(e);
            return (
              <li
                key={`${e.type}-${e.reason ?? ""}-${e.lastSeen ?? ""}-${i}`}
                data-testid={`inspector-event-${i}`}
                className="rounded border border-border bg-panel/50 px-2.5 py-1.5"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {/* Warning = icon + text + warn tone, never colour alone (D3). */}
                  <span className={`font-medium ${warning ? "text-warn" : "text-muted"}`}>
                    {warning && <span aria-hidden="true">⚠ </span>}
                    {eventTypeText(e)}
                  </span>
                  <span className="font-medium">{displayText(e.reason)}</span>
                  <span className="text-muted">{eventAgeText(e)}</span>
                  <span className="text-muted">from {eventSourceText(e)}</span>
                </div>
                <div className="mt-0.5 break-all">{eventMessageText(e)}</div>
              </li>
            );
          })}
        </ul>
        {data.truncated && (
          <p data-testid="inspector-events-truncated" role="status" className="mt-1.5 text-warn">
            Showing {data.events.length} events — more exist; the list may be incomplete.
          </p>
        )}
      </>
    );
  }

  return (
    <section data-testid="inspector-events" aria-label="Events">
      <h3 className="font-medium text-muted">{heading}</h3>
      {body}
    </section>
  );
}
