/**
 * PodsTable (CS-05) — static kubectl-style pods table (virtualization lands
 * with TanStack in CS-06). Frozen columns (B19, ui-shell §5.3):
 * `Status · Name · Ready · Restarts · Node · IP · Age` — no CPU/MEM, no
 * checkbox/Actions, no Namespace column; rows in server order (no sort).
 *
 * D3: status chip = colour + icon + text (never colour alone).
 * C1: colours only via design tokens (`@theme` in index.css); the err-row
 * tint is the token-based `tr.err > td` rule in index.css (B21).
 * Untrusted cluster strings render as text only, truncated with `title`
 * (ui-ux §7 — raw-HTML injection is banned, ESLint-enforced).
 */
import type { PodRow } from "../lib/api";

export type StatusTone = "ok" | "warn" | "err" | "info" | "muted";

/** Full class strings (Tailwind scans source — no dynamic `text-${tone}`). */
const TONE_CLASS: Record<StatusTone, string> = {
  ok: "text-ok",
  warn: "text-warn",
  err: "text-err",
  info: "text-info",
  muted: "text-muted",
};

/**
 * Status → tone (ui-ux §2.1, exact sets): ok=Running · warn=Pending ·
 * info=ContainerCreating · err={CrashLoopBackOff, BackOff, Evicted, Failed}
 * (same set as the `err` row class, B21) · everything else (Terminating,
 * Completed, Unknown, unrecognised) → muted.
 */
export function statusTone(status: string): StatusTone {
  switch (status) {
    case "Running":
      return "ok";
    case "Pending":
      return "warn";
    case "ContainerCreating":
      return "info";
    case "CrashLoopBackOff":
    case "BackOff":
    case "Evicted":
    case "Failed":
      return "err";
    default:
      return "muted";
  }
}

/** kubectl-style age: 42s · 14m · 4h · 3d (`null` → "—", ui-ux §4 S6). */
export function formatAge(ageSecs: number | null | undefined): string {
  if (ageSecs == null) return "—";
  if (ageSecs < 60) return `${ageSecs}s`;
  if (ageSecs < 3_600) return `${Math.floor(ageSecs / 60)}m`;
  if (ageSecs < 86_400) return `${Math.floor(ageSecs / 3_600)}h`;
  return `${Math.floor(ageSecs / 86_400)}d`;
}

const COLUMNS = ["Status", "Name", "Ready", "Restarts", "Node", "IP", "Age"] as const;

type PodsTableProps = {
  pods: PodRow[];
  /** Pinned namespace — used for the empty-state body text (B22). */
  namespace?: string;
  /** CS-06: `-A` view → extra `Namespace` column after `Name` (ui-shell §5.1). */
  showNamespace?: boolean;
  /** CS-06: row density (D1, DECISIONS #9) — compact default; not persisted. */
  density?: "compact" | "comfortable";
  /**
   * CS-06: scroll viewport height (px) for the virtualizer — also passed as
   * its `initialRect` so jsdom (no layout) still renders the first window.
   */
  viewportHeight?: number;
};

/** CS-06 virtualization default viewport (design.md §PodsTable). */
export const DEFAULT_VIEWPORT_HEIGHT = 600;

export default function PodsTable({
  pods,
  namespace,
  showNamespace = false,
  density = "compact",
  viewportHeight = DEFAULT_VIEWPORT_HEIGHT,
}: PodsTableProps) {
  // STUB (CS-06 red commit): virtualization / density / namespace column not implemented yet.
  void showNamespace;
  void density;
  void viewportHeight;
  if (pods.length === 0) {
    // empty:no-object (ui-ux §3/§4 S7) — replaces the table, not a row.
    return (
      <div data-testid="pods-empty" className="flex flex-col items-center gap-1 p-10 text-center">
        <h2 className="text-sm font-semibold">No pods</h2>
        <p className="text-xs text-muted">
          {namespace ? `0 pods in namespace ${namespace}.` : "0 pods."}
        </p>
      </div>
    );
  }

  return (
    <table data-testid="pods-table" className="w-full border-collapse text-xs">
      <thead>
        <tr className="border-b border-border text-left text-muted">
          {COLUMNS.map((col) => (
            <th key={col} scope="col" className="px-2 py-1.5 font-medium">
              {col}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {pods.map((pod) => {
          const tone = statusTone(pod.status);
          return (
            <tr
              key={`${pod.namespace}/${pod.name}`}
              data-testid={`pod-row-${pod.name}`}
              className={`border-b border-border/40 ${tone === "err" ? "err" : ""}`}
            >
              <td className="px-2 py-1">
                <span className={`inline-flex items-center gap-1.5 ${TONE_CLASS[tone]}`}>
                  <span aria-hidden="true">⬤</span>
                  <span>{pod.status}</span>
                </span>
              </td>
              <td className="px-2 py-1">
                <div className="mono max-w-[22rem] truncate" title={pod.name}>
                  {pod.name}
                </div>
              </td>
              <td className="px-2 py-1">{pod.ready}</td>
              <td className={`px-2 py-1 ${pod.restarts > 0 ? TONE_CLASS.err : ""}`}>
                {pod.restarts}
              </td>
              <td className="px-2 py-1 text-faint">
                <div className="max-w-[12rem] truncate" title={pod.node ?? undefined}>
                  {pod.node ?? "—"}
                </div>
              </td>
              <td className="mono px-2 py-1 text-muted">
                <div className="max-w-[10rem] truncate" title={pod.ip ?? undefined}>
                  {pod.ip ?? "—"}
                </div>
              </td>
              <td className="px-2 py-1 text-faint">{formatAge(pod.ageSecs)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
