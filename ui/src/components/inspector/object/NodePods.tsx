/**
 * CS-48 48-3 — "Pods on this node" (design.md §6): ONE read-only `listResourceTable` call on pods with
 * `fieldSelector=spec.nodeName=<node>`, limit 200, per (cluster, node) identity. No cluster/context
 * argument beyond the window's own cluster (#34). A failing call is local to this block.
 */
import { useEffect, useState, type ReactElement } from "react";
import { listResourceTable } from "../../../lib/api";
import { displayText } from "../../../lib/inspect/inspect";
import { EMPTY_GLYPH } from "../../../lib/table/emptyGlyph";

export type NodePodsProps = {
  clusterId: string;
  node: string;
  onShowResource?: (args: { gvr: string; namespace: string; select: string }) => void;
};

type PodRow = { name: string; namespace: string; status: string };
type State =
  | { status: "loading" }
  | { status: "ready"; rows: PodRow[] }
  | { status: "error"; code: string };

const LIMIT = 200;
const LINK_CLASS =
  "mono min-h-6 min-w-0 text-left [overflow-wrap:anywhere] text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

function codeOf(e: unknown): string {
  if (typeof e === "object" && e !== null && "kind" in e && typeof (e as { kind: unknown }).kind === "string") {
    return (e as { kind: string }).kind;
  }
  return "error";
}

export default function NodePods({ clusterId, node, onShowResource }: NodePodsProps): ReactElement {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let alive = true;
    setState({ status: "loading" });
    listResourceTable({
      clusterId,
      group: "",
      version: "v1",
      resource: "pods",
      namespace: null,
      allNamespaces: true,
      labelSelector: null,
      fieldSelector: `spec.nodeName=${node}`,
      limit: LIMIT,
      continueToken: null,
    }).then(
      (page) => {
        if (!alive) return;
        const statusAt = page.columns.findIndex((c) => c.name.toLowerCase() === "status");
        setState({
          status: "ready",
          rows: page.rows.map((r) => ({
            name: r.name,
            namespace: r.namespace ?? "",
            status: statusAt >= 0 ? (r.cells[statusAt] ?? EMPTY_GLYPH) : EMPTY_GLYPH,
          })),
        });
      },
      (e: unknown) => {
        if (alive) setState({ status: "error", code: codeOf(e) });
      },
    );
    return () => {
      alive = false;
    };
  }, [clusterId, node]);

  let content: ReactElement;
  if (state.status === "loading") {
    content = (
      <p data-testid="node-pods-loading" aria-busy="true" className="text-muted">
        Loading…
      </p>
    );
  } else if (state.status === "error") {
    content = (
      <p data-testid="node-pods-error" role="status" className="text-muted">
        {state.code === "forbidden" ? "Not allowed to list pods on this node." : "Could not load pods."}
      </p>
    );
  } else if (state.rows.length === 0) {
    content = (
      <p data-testid="node-pods-empty" className="text-muted">
        No pods on this node.
      </p>
    );
  } else {
    content = (
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr>
              {["Namespace", "Name", "Status"].map((c) => (
                <th key={c} scope="col" className="border-b border-border px-1 py-1 font-medium text-muted">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {state.rows.map((r) => (
              <tr key={`${r.namespace}/${r.name}`} data-testid="node-pod-row" className="min-h-6 border-b border-border align-top last:border-b-0">
                <td className="mono px-1 py-1 [overflow-wrap:anywhere]">{displayText(r.namespace)}</td>
                <td className="px-1 py-1">
                  {onShowResource === undefined ? (
                    <span className="mono [overflow-wrap:anywhere]">{displayText(r.name)}</span>
                  ) : (
                    <button
                      type="button"
                      data-testid="node-pod-link"
                      className={LINK_CLASS}
                      onClick={() => onShowResource({ gvr: "v1/pods", namespace: r.namespace, select: r.name })}
                    >
                      {displayText(r.name)}
                    </button>
                  )}
                </td>
                <td className="px-1 py-1 [overflow-wrap:anywhere]">{displayText(r.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const hint = state.status === "ready" ? `${state.rows.length}${state.rows.length >= LIMIT ? "+" : ""}` : null;
  return (
    <section data-testid="node-pods" aria-labelledby="node-pods-h" className="border-b border-border px-3 py-2 text-xs">
      <h3 id="node-pods-h" className="flex items-baseline gap-2 pb-1 text-xs font-medium uppercase tracking-wide text-faint">
        Pods on this node
        {hint !== null && <span className="font-normal normal-case tracking-normal text-muted">{hint}</span>}
      </h3>
      {content}
    </section>
  );
}
