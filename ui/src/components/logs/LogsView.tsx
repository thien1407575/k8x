/**
 * LogsView (CS-15) — body of a `logs` activity (ui-shell §5.2 "Logs",
 * UXR-6). Contract frozen in openspec/changes/cs-15-logs-viewer/design.md
 * §"LogsView contract"; layout/copy beyond the pinned testids/labels comes
 * from the approved ui-ux.md.
 *
 * Renders a {@link LogSessionSnapshot} from the shared {@link LogSessions}
 * store (keyed by `activity.id`) via `useSyncExternalStore`; on first mount
 * without a session it loads the pod's containers and starts one with the
 * default container, `previous: false`, `tailLines: DEFAULT_TAIL_LINES`,
 * `sinceSeconds: null`. Unmount NEVER stops the session (the tab may only
 * be hidden or moved — App disposes it when the tab closes).
 *
 * Log text is untrusted: rendered as React text children only (sanitized by
 * the ring), search hits as `<mark>` segments — never `innerHTML`.
 */
import type { PodContainers } from "../../lib/api";
import type { LogSessions } from "../../lib/logs/sessions";
import type { Activity } from "../../lib/shell/activity";

/** Default `tailLines` of a new logs tab. */
export const DEFAULT_TAIL_LINES = 500;
/** Tail choices of the `Tail lines` select (`null` = "All"). */
export const TAIL_CHOICES: readonly (number | null)[] = [100, 500, 1000, 5000, null];
/** Since choices of the `Since` select, seconds (`null` = "All time"). */
export const SINCE_CHOICES: readonly (number | null)[] = [null, 300, 900, 3600, 21_600, 86_400];
/** Default virtualizer viewport (jsdom seam, like PodsTable). */
export const LOGS_VIEWPORT_HEIGHT = 400;

export type LogsViewProps = {
  /** A `logs` activity; `target` = `pod/<name>`. */
  activity: Activity;
  sessions: LogSessions;
  /** Injected for tests; defaults to `api.podContainers`. */
  loadContainers?: (clusterId: string, namespace: string, pod: string) => Promise<PodContainers>;
  /** Scroll viewport height (px) — also the virtualizer `initialRect`. */
  viewportHeight?: number;
};

export default function LogsView({ activity }: LogsViewProps) {
  // STUB (cs-15 [red]): implementer builds the view per design.md + ui-ux.md.
  return <div data-testid="logs-view-stub">{activity.target}</div>;
}
