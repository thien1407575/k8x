/**
 * CS-34-5b Service Endpoints section body (design.md §34-5a/§34-5b). Mounted by
 * `ObjectBody` inside the `endpoints` `InspectorSection`, so it exists only while
 * the section is open: mount = one fetch, `reloadToken` change (header Refresh) =
 * another, Retry = another. Rows keep the order received (the backend sorts).
 *
 * Every cluster string (address, pod, node) is untrusted: `displayText` + React
 * text nodes only. A refused list says "No permission" — never the empty copy.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { resourceServiceEndpoints } from "../../../lib/api";
import type { EndpointRow_Serialize, ServiceEndpoints_Serialize } from "../../../lib/bindings";
import { displayText } from "../../../lib/inspect/inspect";
import Icon from "../../icons/Icon";
import { EMPTY_GLYPH } from "../../../lib/table/emptyGlyph";

export type LoadServiceEndpoints = (clusterId: string, namespace: string, service: string) => Promise<ServiceEndpoints_Serialize>;

export type ServiceEndpointsSectionProps = {
  clusterId: string;
  namespace: string;
  service: string;
  /** Change = re-fetch (header Refresh while the section is open). */
  reloadToken?: number;
  /** Pod name click => Pod inspector; absent => plain text. */
  onShowResource?: (args: { gvr: string; namespace: string; select: string }) => void;
  load?: LoadServiceEndpoints;
};

type State =
  | { key: string; phase: "loading" }
  | { key: string; phase: "error" }
  | { key: string; phase: "forbidden" }
  | { key: string; phase: "ok"; endpoints: EndpointRow_Serialize[]; truncated: boolean };

export default function ServiceEndpointsSection({
  clusterId,
  namespace,
  service,
  reloadToken,
  onShowResource,
  load = resourceServiceEndpoints,
}: ServiceEndpointsSectionProps) {
  const key = JSON.stringify([clusterId, namespace, service]);
  const [state, setState] = useState<State>({ key, phase: "loading" });
  const [retryTick, setRetryTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const runRef = useRef(0);

  useEffect(() => {
    const run = ++runRef.current;
    setState({ key, phase: "loading" });
    loadRef.current(clusterId, namespace, service).then(
      (r) => {
        if (runRef.current !== run) return;
        setState(
          r.type === "forbidden"
            ? { key, phase: "forbidden" }
            : { key, phase: "ok", endpoints: r.endpoints, truncated: r.truncated },
        );
      },
      () => {
        if (runRef.current !== run) return;
        setState({ key, phase: "error" });
      },
    );
    return () => {
      runRef.current += 1;
    };
  }, [clusterId, namespace, service, key, retryTick, reloadToken]);

  const current: State = state.key === key ? state : { key, phase: "loading" };

  let body: ReactNode;
  if (current.phase === "loading") {
    body = (
      <p data-testid="service-endpoints-loading" role="status" aria-busy="true" className="text-xs text-muted">
        Loading endpoints…
      </p>
    );
  } else if (current.phase === "forbidden") {
    body = (
      <p data-testid="service-endpoints-forbidden" className="text-xs text-muted">
        No permission to list endpoints.
      </p>
    );
  } else if (current.phase === "error") {
    body = (
      <div data-testid="service-endpoints-error" role="alert" className="rounded border border-err/40 bg-err/10 px-3 py-3 text-xs">
        <p className="flex items-center gap-1 font-medium text-err">
          <Icon name="warning" className="shrink-0" />
          Could not load endpoints. Check the cluster connection, then retry.
        </p>
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            data-testid="service-endpoints-retry"
            onClick={() => setRetryTick((t) => t + 1)}
            className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
          >
            Retry
          </button>
        </div>
      </div>
    );
  } else if (current.endpoints.length === 0) {
    body = (
      <p data-testid="service-endpoints-empty" className="text-xs text-muted">
        No endpoints. Check that the selector matches running pods.
      </p>
    );
  } else {
    body = (
      <>
        <ul data-testid="service-endpoints-list" className="flex flex-col gap-1">
          {current.endpoints.map((e, i) => (
            <li key={`${e.address}-${i}`} data-testid="service-endpoint-row" className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <span className="mono">{displayText(e.address)}</span>
              <span data-testid="service-endpoint-status" className={e.ready ? "text-ok" : "text-warn"}>
                {e.ready ? "Ready" : "Not ready"}
              </span>
              {e.pod === null ? (
                <span className="text-muted">—</span>
              ) : onShowResource !== undefined ? (
                <button
                  type="button"
                  aria-label={`Open Pod ${displayText(e.pod)}`}
                  onClick={() => onShowResource({ gvr: "v1/pods", namespace, select: e.pod ?? "" })}
                  className="mono text-accent hover:underline"
                >
                  {displayText(e.pod)}
                </button>
              ) : (
                <span className="mono">{displayText(e.pod)}</span>
              )}
              <span className="mono text-muted">{e.node === null ? EMPTY_GLYPH : displayText(e.node)}</span>
            </li>
          ))}
        </ul>
        {current.truncated && (
          <p data-testid="service-endpoints-truncated" className="pt-1 text-muted">
            Showing the first endpoints only.
          </p>
        )}
      </>
    );
  }

  return <div data-testid="service-endpoints">{body}</div>;
}
