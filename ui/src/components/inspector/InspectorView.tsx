/**
 * InspectorView (CS-08a) — body of an `inspector` activity for one pod
 * (`target = "pod/<name>"`): a read-only describe snapshot (ui-shell §5.2
 * "Inspector", UXR-30 #6 / DECISIONS #30: requests/limits/QoS/OOMKilled from
 * the kube API, labelled with source + time). Events = CS-08b.
 *
 * Contract (openspec/changes/cs-08a-row-keys-describe/design.md
 * §InspectorView — frozen testids/labels, test `InspectorView.test.tsx`):
 * - root: `data-testid="inspector-view"`, `role="region"`,
 *   `aria-label="Inspector · pod/<name>"`, `tabIndex={-1}` (App focuses it
 *   for `d`) — rendered from mount in EVERY state: skeleton, error and
 *   content all live inside it (so `d` can focus it before the load ends);
 * - mount → `loadDescribe(activity.clusterId, activity.namespace, pod)`
 *   once; target not `pod/<name>` → `inspector-error` "Unsupported inspector
 *   target", no call;
 * - `inspector-skeleton` while the FIRST load is pending;
 * - error → `inspector-error` (k8s: `reason` + `hint`; other kinds:
 *   `message`) + `inspector-retry` ("Retry") → loads again;
 * - `inspector-refresh` button ("Refresh", disabled while loading) → loads
 *   again, previous data stays visible meanwhile;
 * - `inspector-fetched`: `Fetched <HH:MM:SS> · source: kube API`
 *   (local time of the last successful load — DECISIONS #30 labels);
 * - summary: `inspector-status`, `inspector-qos` (`qosText`),
 *   `inspector-node`, `inspector-pod-ip`, `inspector-controlled-by`
 *   (`<Kind>/<name>` or `—`), `inspector-service-account`;
 * - per container (`inspector-container-<name>`): header name + kind
 *   (`(init)`/`(ephemeral)` suffix), image, `stateText(state)`,
 *   `Restarts <n>`, last state when present (`Last: <stateText>`),
 *   `inspector-oom-<name>` badge text `OOMKilled` ONLY when `oomKilled`
 *   (text + icon, never colour alone — D3), resources cells
 *   `inspector-req-<name>-cpu|memory` / `inspector-lim-<name>-cpu|memory`
 *   = `quantityOf(...)` (`—` when absent, never `0`), env list
 *   `inspector-env-<name>` with one `<li>` per var: `NAME` + `envSourceText`;
 *   envFrom entries rendered as `all keys of secret <name>` /
 *   `all keys of configmap <name>` (+ ` (prefix <p>)`);
 * - `inspector-conditions` (type · status · reason), `inspector-labels`,
 *   `inspector-annotations` (`key=value`), `inspector-last-applied`
 *   `last-applied-configuration omitted (<n> bytes)` only when
 *   `lastAppliedBytes !== null`; `inspector-truncated` only when
 *   `truncated`;
 * - every cluster string through `displayText`/`envSourceText`/`stateText`
 *   (sanitized) and rendered as React text nodes — never raw HTML (ESLint-enforced);
 * - unmount while loading → no state update.
 */
import type { Activity } from "../../lib/shell/activity";
import type { PodDescribe } from "../../lib/api";

export type LoadDescribe = (clusterId: string, namespace: string, pod: string) => Promise<PodDescribe>;

type InspectorViewProps = {
  activity: Activity;
  loadDescribe: LoadDescribe;
};

export default function InspectorView({ activity, loadDescribe }: InspectorViewProps) {
  // STUB (CS-08a [red]) — implementer: see file header.
  void loadDescribe;
  return (
    <div data-testid="inspector-view-stub" className="p-3 text-xs text-muted">
      Inspector · {activity.target}
    </div>
  );
}
