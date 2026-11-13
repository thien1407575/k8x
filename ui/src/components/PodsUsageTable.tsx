/**
 * PodsUsageTable (CS-17 Step B) — the live pods table plus the optional
 * metrics-server usage columns. Mounted by App ONLY where `PodsTable` is
 * rendered (the live pods tab is the active tab of its zone), so the poller
 * runs only while the table is visible and stops on unmount.
 *
 * Contract (openspec/changes/cs-17-pod-metrics/design.md §"Bước B" —
 * frozen; test `PodsUsageTable.test.tsx`):
 * - every `PodsTable` prop is passed through unchanged;
 * - `view = usePodUsageList(usageArgs, usageRefreshToken, loadUsageList)`;
 * - columns (ruling Q7): `PodsTable.usage` is given ONLY when
 *   `view.everAvailable` → `{ state: view.state, index: view.index,
 *   elapsedMs: max(0, Date.now() - view.receivedAt) }`. Once shown they stay
 *   for this scope even if a later refresh is unavailable (cells then read
 *   `—` with the reason in the tooltip — no flicker);
 * - notice: while `!view.everAvailable` and `view.state?.state ===
 *   "unavailable"` → `data-testid="pods-usage-notice"` (`role="status"`)
 *   with the text `<reasonLabel(reason)> — <hint>` (text only) and a button
 *   `pods-usage-notice-dismiss` ("Dismiss"); dismissing hides it for the
 *   current scope (`usageScopeKey`); a new scope shows it again when
 *   applicable. Hidden columns + one notice — never two columns of `—`;
 * - truncated: when the columns are shown and `view.truncated` →
 *   `data-testid="pods-usage-truncated"` (`role="status"`):
 *   `Usage shown for <itemCount> pods only — the metrics list was truncated.`;
 * - notice / truncated note render ABOVE the table; nothing else changes.
 */
import type { ComponentProps } from "react";
import type { PodUsageListArgs } from "../lib/api";
import { usePodUsageList, type LoadUsageList } from "../lib/metrics/usePodUsageList";
import PodsTable from "./PodsTable";

export type PodsUsageTableProps = Omit<ComponentProps<typeof PodsTable>, "usage"> & {
  /** Scope of the live subscription (`usageListArgsOf`); `null` = idle. */
  usageArgs: PodUsageListArgs | null;
  /** Bumped by the pods view Refresh / `r` → manual usage refresh. */
  usageRefreshToken: number;
  /** Test seam; defaults to `podUsageList` (inside the hook). */
  loadUsageList?: LoadUsageList;
};

export default function PodsUsageTable({
  usageArgs,
  usageRefreshToken,
  loadUsageList,
  ...tableProps
}: PodsUsageTableProps) {
  const view = usePodUsageList(usageArgs, usageRefreshToken, loadUsageList);
  void view;
  return <PodsTable {...tableProps} />;
}
