/**
 * k8x workbench — CS-18a shell foundation (feature.md B78–B99) on top of the
 * CS-06 live pods slice (B79–B91 of CS-06) and CS-05 chrome.
 *
 * The workbench is a zoned tab shell: every view is an *activity* pinned at
 * open time to a cluster + namespace (UXR-1), rendered in main/bottom/right
 * zones with TabStrip strips (Move to / Pin / Close / Close all), a bounded
 * focus history walked by Alt+←/→ (UXR-14), and EXACTLY ONE live pods
 * subscription per window, selected by `liveWorkloadsId` (R5/ADR-003).
 *
 * Flow: mount → `listContexts()` fills the titlebar picker → select a context
 * → `connect()` → dispatch `open` (a `Pods · <defaultNamespace>` tab in main,
 * deduped) → the subscription effect keyed on `liveId` starts the CS-06
 * `watchPods` stream into the `liveStore` reducer. The `/` FilterBar pushes
 * server conditions into a resubscription ON THE CURRENT liveId and applies
 * local terms client-side; CS-06b-2b supersedes Q4 for tabs that HAD a
 * filter: every applied filter is stored on its tab as `toRouteQuery(ast)`
 * (shell `setRoute`) and re-applied (allowLarge:false) when the tab becomes
 * live again — a tab without a route still starts empty.
 * CS-06b-2a (UXR-12): a `-n a,b,c` subset opens ONE watch PER namespace
 * (unwatch-all-first, sequential), merged by `liveMulti` into the same
 * render path; `-L`/`--show-labels` opt each subscription into labels.
 *
 * - all backend access goes through `lib/api.ts` (DECISIONS #14);
 * - errors render the feature §6 wording catalog with `IpcError`
 *   message/hint/path/reason **verbatim** (PRINCIPLES D7);
 * - the subscription is bound to the live tab's pinned `(clusterId,
 *   namespace)`; a resubscribe on the same cluster keeps rows until the new
 *   sync completes, a different cluster clears them (UXR-1);
 * - the banner gains the server-version segment (ui-shell §4.1) fetched by
 *   the separate bounded `cluster_server_version` command; a version failure
 *   never gates `Connected` (design deviation 1, ruling Q5);
 * - layout is a page grid so DOM order = tab order (ui-ux §5): zones render
 *   main → bottom → right; the banner cell stays after main (Reconnect tabs
 *   last).
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import ContextPicker from "./components/ContextPicker";
import DemoStrip from "./components/DemoStrip";
import ClusterBanner from "./components/shell/ClusterBanner";
import EmptyMain from "./components/shell/EmptyMain";
import NewWindowButton from "./components/shell/NewWindowButton";
import NewTerminalButton from "./components/shell/NewTerminalButton";
import SettingsButton from "./components/shell/SettingsButton";
import SidebarResizer, { SIDEBAR_WIDTH_DEFAULT } from "./components/shell/SidebarResizer";
import { decideClusterSwitch } from "./lib/window/clusterSwitch";
import { openWindow, takeWindowIntent } from "./lib/window/windowIpc";
import {
  layoutGet,
  layoutPopOut,
  layoutRedock,
  layoutReload,
  layoutReset,
  layoutSave,
  layoutTakeSeed,
  onLayoutSeed,
} from "./lib/layout/layoutIpc";
import type { LayoutRole, LayoutView, WireLayout, WireSeed } from "./lib/bindings";
import FilterBar from "./components/FilterBar";
import ListFrame from "./components/list/ListFrame";
import { filterPlaceholder, kindTitle } from "./lib/nav/kindTitle";
import { usePodWarnings } from "./lib/usePodWarnings";
import Icon, { type IconName } from "./components/icons/Icon";
import { IconButton } from "./components/icons/IconButton";
import InspectorView from "./components/inspector/InspectorView";
import InspectorResizeHandle from "./components/inspector/frame/InspectorResizeHandle";
import { INSPECTOR_WIDTH_DEFAULT } from "./lib/inspect/panelWidth";
import { placePopover } from "./lib/popoverPosition";
import ObjectInspector, { type ObjectSnapshot } from "./components/inspector/ObjectInspector";
import LogsView from "./components/logs/LogsView";
import MutationDialog from "./components/mutation/MutationDialog";
import ResourceActions from "./components/mutation/ResourceActions";
import CheatSheet from "./components/palette/CheatSheet";
import CommandPalette from "./components/palette/CommandPalette";
import PortForwardBadge from "./components/portForward/PortForwardBadge";
import PortForwardDialog, {
  type PortForwardPreselected,
  type PortForwardStartChoice,
} from "./components/portForward/PortForwardDialog";
import PortForwardList, { type EndedForward } from "./components/portForward/PortForwardList";
import { type PodRowActions } from "./components/PodsTable";
import PodsColumnsMenu from "./components/PodsColumnsMenu";
import PodsUsageTable from "./components/PodsUsageTable";
import PodsStatusChips from "./components/PodsStatusChips";
import ResourceTable, { type ExtraColumnsWithBars } from "./components/ResourceTable";
import SettingsPanel from "./components/settings/SettingsPanel";
import type { SectionId } from "./lib/settings/settingsIndex";
import {
  contextAvailability,
  extraFilePaths,
  isFirstRun,
  sourceLabels,
  withUnavailable,
  type ContextAvailability,
  type SourceContext,
} from "./lib/kubeconfig/sources";
import Breadcrumb from "./components/shell/Breadcrumb";
import MainSplit from "./components/shell/MainSplit";
import Sidebar from "./components/shell/Sidebar";
import HelmPanel from "./components/helm/HelmPanel";
import TopologyPanel from "./components/topology/TopologyPanel";
import ApplyDocuments from "./components/yaml/ApplyDocuments";
import { topoKindOfGvr } from "./lib/topology/layout";
import type { TopoKind, TopoNode } from "./lib/bindings";
import TabStrip from "./components/shell/TabStrip";
import DockHeader from "./components/shell/DockHeader";
import DockRail from "./components/shell/DockRail";
import PodExecPicker, { type PodExecChoice } from "./components/terminal/PodExecPicker";
import TerminalView from "./components/terminal/TerminalView";
import NodeActions, { CordonDialog } from "./components/workload/NodeActions";
import RolloutPanel, { RolloutButton } from "./components/workload/RolloutPanel";
import UndoDialog from "./components/workload/UndoDialog";
import DrainDialog from "./components/workload/DrainDialog";
import CliBar from "./components/shell/CliBar";
import { ManifestEditor } from "./components/yaml/ManifestEditor";
import { createSchemaCache } from "./lib/schema/schemaCache";
import {
  appInfo,
  cancelConnect,
  connect,
  describePod,
  discoverResources,
  isMockMode,
  listContexts,
  addKubeconfigSource,
  getKubeconfigSources,
  kubeconfigSourceProgramDetail,
  removeKubeconfigSource,
  trustKubeconfigSource,
  untrustKubeconfigSource,
  type KubeconfigSourcesView,
  listResourceTable,
  podContainers,
  podUsageList,
  resourceObjectEvents,
  resourceObjectView,
  resourceSchema,
  serverVersion,
  startLogs,
  startServicePortForward,
  watchPods,
  type AppInfo,
  type ClusterDto,
  type ConnectProgress,
  type ContextInfo,
  type IpcError,
  type PodContainers,
  type PodRow,
  type PodUsageList,
  type PodUsageListArgs,
  type PodUsageSummary,
  type TableColumn,
  type TableRow,
  type WatchBatch,
  type WatchPodsArgs,
  type WatchSubscription,
  resourcePodEnvironment,
} from "./lib/api";
import { safeClusterSet, safeClusterSetAutoDetect } from "./lib/api";
import { PREFETCH_DEFAULT_COUNT } from "./lib/inspectorPrefetch";
import { useInspectorPrefetch } from "./lib/useInspectorPrefetch";
import { isContextSafe, safeClusterStore, safeStateFor, useSafeClusterList } from "./lib/safeCluster/state";
import { refusalText } from "./lib/safeCluster/refusalCopy";
import SafeClusterItem from "./components/statusbar/SafeClusterItem";
import { cheatSheet } from "./lib/commands/cheatsheet";
import { breadcrumbOf } from "./lib/commands/breadcrumb";
import {
  GOTO_PAGE_LIMIT,
  objectsFromPods,
  objectsFromTablePage,
  type ObjectList,
  type ObjectListRequest,
} from "./lib/commands/goto";
import {
  EMPTY_RECENT,
  recentEntryOf,
  recentFor,
  recordRecent,
  togglePinned,
  type RecentState,
} from "./lib/commands/recent";
import { POD_ALIASES, type PaletteRequest, type PaletteScope } from "./lib/commands/palette";
import { DNS1123_SUBDOMAIN_PATTERN, validateArgs, type ArgsSchema, type CommandArgs } from "./lib/commands/schema";
import {
  DEFAULT_KEYBINDINGS,
  chordOf,
  focusFacts,
  keybindingLabel,
  resolveKeybinding,
  type FocusFacts,
} from "./lib/commands/keybindings";
import {
  COMMANDS,
  createCommandRegistry,
  type CommandOutcome,
  type CommandRegistry,
  type CommandSource,
} from "./lib/commands/registry";
import type { WhenContext } from "./lib/commands/when";
import { buildKindIndex, parseGvrKey, resolveResource, type KindIndex } from "./lib/discovery/kinds";
import type { ChipTarget } from "./lib/terminal/detect";
import { resourceTargetOf } from "./lib/discovery/view";
import {
  NAV_GROUP_IDS,
  NAV_GROUP_LABELS,
  activeNavId,
  buildNavTree,
  navRequest,
  type NavGroupId,
  type NavItem,
} from "./lib/nav/tree";
import { initialNavState, revealItem, setCollapsed, type NavState } from "./lib/nav/navState";
import { MAX_LABEL_SCAN_ROWS, collectLabelSuggestions } from "./lib/filter/autocomplete";
import { EMPTY_FILTER, hasServerPart, isValidNamespace, needsLabels, type FilterAst } from "./lib/filter/parse";
import {
  canonicalFilter,
  INVALID_ROUTE_MESSAGE,
  ROUTE_NOT_STORED_MESSAGE,
  routeToFilter,
  toRouteQuery,
} from "./lib/filter/route";
import { awaitPendingCloses } from "./lib/closeWait";
import { inspectorTarget, podOfInspectorTarget } from "./lib/inspect/inspect";
import { objectInspectorTarget, objectRefOf, parseObjectTarget } from "./lib/inspect/object";
import { usageListArgsOf, usageScopeKey } from "./lib/metrics/listScope";
import {
  compareUsage,
  nextUsageSort,
  nodeUsageBanner,
  nodeUsageCell,
  nodeUsageKey,
  TOP_BY_CPU,
  usageSortValue,
  type ResourceExtraColumns,
  type UsageSort,
} from "./lib/metrics/nodeUsage";
import { indexUsage, type UsageKind } from "./lib/metrics/usage";
import { useNodeUsageList } from "./lib/metrics/useNodeUsageList";
import { LogSessions, logsTarget, podOfTarget } from "./lib/logs/sessions";
import { podManifestRef, viewManifest } from "./lib/manifest/manifest";
import {
  actionsFor,
  clusterActionsFor,
  clusterImpact,
  executeMutation,
  prepareMutation,
  targetFromGvr,
  type MutationKind,
  type ResourceRef,
} from "./lib/mutation/mutation";
import { createRowAccess } from "./lib/mutation/rowAccess";
import type { BulkConfig } from "./components/list/BulkBar";
import type { PodMenuAction, RowMenuConfig } from "./components/list/RowMenu";
import { usageBar } from "./lib/table/extras";
import { tableSettingsOf } from "./lib/settings/tableSettings";
import { collectNamespaces } from "./lib/namespaces";
import {
  WORKLOAD_NEEDS_DESKTOP,
  nodeTarget,
  opsAccess,
  opsAccessReason,
  opsActionsFor,
  rolloutSupported,
  type OpsAccess,
  type RolloutRevision,
} from "./lib/workload/workload";
import {
  defaultSnapshot,
  getSettings,
  onSettingsChanged,
  resetSettings,
  setSettings,
  type SettingKey,
  type SettingsPatch,
  type SettingsSnapshot,
} from "./lib/settings/settings";
import {
  listPortForwards,
  startPortForward,
  stopPortForwardById,
  type PortedContainer,
  type PortForwardEndReason,
  type PortForwardHandle,
  type PortForwardInfo,
} from "./lib/portForward/portForward";
import {
  type EndedServiceForward,
  type ServiceForwardController,
  type StartServiceForwardArgs,
} from "./lib/portForward/service";
import { AUTH_WAIT_GRACE_MS, formatCountdown } from "./lib/shell/authWait";
import { applyLocalFilter } from "./lib/filter/apply";
import { applyStatusChips, countStatusChips, toggleStatusChip, type StatusChip } from "./lib/filter/statusChips";
import { comparePodStatus } from "./lib/table/podStatusSort";
import { nextHeaderSort, sortRows, type SortableColumn } from "./lib/filter/sort";
import { labelIndex } from "./lib/table/labels";
import { HIDEABLE_POD_COLUMNS, type PodColumnState } from "./lib/table/podColumns";
import { comparePorts } from "./lib/table/podPorts";
import type { RowAction } from "./lib/table/rowKeys";
import { rowKey } from "./lib/table/selection";
import {
  applyBatch,
  initialLiveState,
  liveAgeSecs,
  rowsOf,
  subscribe,
  type LiveState,
} from "./lib/liveStore";
import {
  applyMultiBatch,
  bufferPending,
  collapseMulti,
  EMPTY_PENDING,
  forceCollapse,
  initialMultiState,
  MERGED_HARD_MAX_ROWS,
  MERGED_LARGE_LIST_THRESHOLD,
  multiView,
  subscribeMulti,
  type MultiLiveState,
  type MultiViewOptions,
  type NsOpen,
  type PendingBuffer,
} from "./lib/liveMulti";
import {
  ALL_NAMESPACES,
  SESSION_KINDS,
  ZONE_LABELS,
  activityTitle,
  closeRequiresConfirm,
  dedupeKey,
  staleLabel,
  tabBadge,
  type Activity,
  type ZoneId,
} from "./lib/shell/activity";
import {
  MAX_ACTIVITY_ROUTE_LENGTH,
  PODS_TARGET,
  activeOf,
  activeOfGroup,
  findHelmTab,
  focusedActivity,
  initialShellState,
  liveWorkloadsId,
  openOutcome,
  shellReducer,
  tabsOf,
  tabsOfGroup,
  type ShellAction,
} from "./lib/shell/shellStore";
import {
  LAYOUT_SAVE_DEBOUNCE_MS,
  mergeRestoredLayout,
  restoreContextLayout,
  snapshotContextLayout,
} from "./lib/shell/layout";
import { stickyNamespace } from "./lib/shell/stickyNamespace";
import { rescopedRoute, scopeControlState } from "./lib/shell/namespaceScope";
import { kindMetaOfGvr } from "./lib/nav/kindMeta";
import NamespaceScope, { type NamespacesStatus } from "./components/NamespaceScope";
import {
  DOCK_LEAVE_DELAY_MS,
  DOCK_PEEK_DELAY_MS,
  dockMode,
  shouldAutoHide,
  type DockId,
  type DockMode,
} from "./lib/shell/dock";
import { terminalFocusOf } from "./lib/terminal/focus";
import {
  DEFAULT_EXEC_SHELL,
  execContainers,
  execOpenErrorText,
  execTargetKey,
  parseExecTarget,
  type PodExecTarget,
} from "./lib/terminal/podExec";
import { applyTheme } from "./lib/theme/theme";
import { applyGroupColors } from "./lib/theme/groupColors";

/**
 * CS-29a (slice 29-4) — the generic resource table plus the metrics-server
 * CPU/MEM columns, mounted by App ONLY for the `v1/nodes` resources tab
 * (same pattern as PodsUsageTable: the poller runs only while the table is
 * rendered and stops on unmount). Cells / raw sort values / banner come
 * from the pure helpers of `lib/metrics/nodeUsage` (29-3); the extra-column
 * rendering and the LOCAL header sort live in ResourceTable (test
 * `ResourceTable.usage.test.tsx`). App re-renders each second (freshness
 * tick), so `elapsedMs` stays current between the 15 s usage polls.
 */
function NodesUsageTable({
  clusterId,
  initialSort,
  ...tableProps
}: Omit<ComponentProps<typeof ResourceTable>, "extraColumns"> & {
  clusterId: string | null;
  /** CS-29a (29-5): `view.topNodes` opens the tab pre-sorted (CPU desc).
   *  ResourceTable seeds its local extra sort at MOUNT — the App rides a
   *  token on the remount key so re-running the command re-sorts an
   *  already-open tab too. Absent ⇒ the 29-4 behaviour (server order). */
  initialSort?: ResourceExtraColumns["initialSort"];
}) {
  const view = useNodeUsageList(clusterId, clusterId !== null);
  const elapsedMs = view.receivedAt === null ? 0 : Math.max(0, Date.now() - view.receivedAt);
  const extraColumns: ExtraColumnsWithBars = {
    bar: (row, id) => {
      const n = view.index.get(nodeUsageKey(row.name));
      if (n === undefined) return null;
      return id === "cpu"
        ? usageBar(n.usage.cpuMillis, n.allocatable.cpuMillis)
        : usageBar(n.usage.memoryBytes, n.allocatable.memoryBytes);
    },
    headers: [
      { id: "cpu", label: "CPU", title: "Current CPU usage · source: metrics-server", sortable: true },
      { id: "mem", label: "MEM", title: "Current memory working set · source: metrics-server", sortable: true },
    ],
    cell: (row, id) =>
      nodeUsageCell(view.index.get(nodeUsageKey(row.name)), id === "cpu" ? "cpu" : "memory", view.state, elapsedMs),
    sortValue: (row, id) => usageSortValue(view.index.get(nodeUsageKey(row.name)), id === "cpu" ? "cpu" : "memory"),
    banner: nodeUsageBanner(view.state),
    initialSort,
  };
  return <ResourceTable {...tableProps} extraColumns={extraColumns} />;
}

/** CS-29a (29-5): stable empty usage index (no capture / other scope). */
const EMPTY_USAGE_INDEX: ReadonlyMap<string, PodUsageSummary> = new Map();

/**
 * CS-06b-2c-1 (D-S3, security review L4): `view.showWorkloads` text when the
 * open was rejected (zone full of pinned/session tabs, invalid request) —
 * the handler no longer claims success for a tab that never opened.
 */
const TAB_NOT_OPENED_MESSAGE = "cannot open another tab — close or unpin one";

/**
 * CS-26-6 (R-26-9): the three dockable panels. left = Resources sidebar,
 * bottom = Terminal · Logs panel, right = Inspector aux bar. `pinned` comes
 * from the settings snapshot; "hidden" (collapsed to a rail) is session state.
 */
const DOCK_IDS: readonly DockId[] = ["left", "bottom", "right"];
const DOCK_LABELS: Readonly<Record<DockId, string>> = {
  left: "Resources",
  bottom: "Terminal · Logs",
  right: "Inspector",
};
/** One camelCase wire key per pin toggle (26-0b); ONE key per `config_set`. */
const DOCK_PIN_FIELD: Readonly<
  Record<DockId, "workbenchSideBarPinned" | "workbenchPanelPinned" | "workbenchAuxBarPinned">
> = {
  left: "workbenchSideBarPinned",
  bottom: "workbenchPanelPinned",
  right: "workbenchAuxBarPinned",
};
/** Left rail: one group-colour dot per nav group, in sidebar order (R-26-1). */
const LEFT_RAIL_ITEMS: readonly { id: NavGroupId; label: string }[] = NAV_GROUP_IDS.map((id) => ({
  id,
  label: NAV_GROUP_LABELS[id],
}));
/** Right rail reads vertically as a single "Inspector" button (feature F4). */
const RIGHT_RAIL_ITEMS: readonly { id: string; label: string }[] = [{ id: "inspector", label: "Inspector" }];

/**
 * CS-07 (design §4.3): the text of a failed settings write — the typed
 * `IpcError.message` verbatim (paths/operations/keys only, never values).
 * Settings errors are `config`/`invalid`; both carry a message. The fallback
 * is unreachable for them and never echoes the thrown value.
 */
function settingsErrorMessage(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    const message = (err as { message: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "settings write failed";
}

/** Where an `IpcError` surfaced — selects the feature §6 wording row. */
type Surface = "contexts" | "connect" | "pods";

/**
 * CS-16a overlay (design §App wiring 4): the palette captures the focus facts
 * of the moment it opened (isEnabled/onRun combine them with CURRENT app
 * facts); the cheat-sheet captures the FULL when-context of the dispatch that
 * opened it — taken before the overlay steals focus, so `?` from the grid
 * still lists the Table section. `seq` remounts the palette on reopen.
 */
type OverlayState =
  | { kind: "palette"; text: string; focus: FocusFacts; scope: PaletteScope | null; seq: number }
  | { kind: "cheatsheet"; ctx: WhenContext }
  | { kind: "settings" }
  | { kind: "clibar" }
  | null;

/** The pod coordinates a resource command needs (validated args or a row). */
type PodRef = { namespace: string; name: string };

/**
 * CS-10b-2 (ui-ux §2.1/§4): the pod-exec entry flow. `s` / Inspector Shell /
 * palette resolve the pod's containers (`resource_pod_containers`), then show
 * the picker (>1 main container or none) or open directly (exactly one). The
 * popover is non-modal, anchored to `trigger`, rendered through a portal.
 */
type ShellFlow = {
  pod: PodRef;
  clusterId: string;
  /** Popover anchor (the row / Inspector button); null → the pods grid. */
  trigger: HTMLElement | null;
  /** Focus returns here on Cancel (the grid / Inspector button); null = none
   *  (the palette restores its own focus owner when it closes). */
  focusBack: HTMLElement | null;
  status: "resolving" | "ready" | "error";
  containers: PodContainers | null;
  /** `execOpenErrorText` of the failed container resolution. */
  error: string | null;
};

/**
 * CS-11-2 (ui-ux §2.1/§4): the port-forward dialog flow. Unlike the exec
 * picker the dialog opens IMMEDIATELY (a skeleton while `describePod`
 * resolves the declared ports); a failed describe behaves as "no declared
 * ports" (free entry), never an error frame. The panel is non-modal, anchored
 * to `trigger`, rendered inline with fixed positioning (design-review R2).
 */
type PfFlow = {
  pod: PodRef;
  clusterId: string;
  /** `null` = describePod still resolving; `[]` = no declared ports. */
  containers: PortedContainer[] | null;
  /** Panel anchor (the row); null → the pods grid (palette entry). */
  trigger: HTMLElement | null;
  /** Focus returns here on Cancel/success (the grid); null = none. */
  focusBack: HTMLElement | null;
  /** CS-39: remote port preselected by an Inspector port click. */
  preselected?: PortForwardPreselected;
};

/**
 * CS-12-2 (cs-12-mutations design §4.5 / ui-ux §1): the open mutation confirm
 * flow. ONE `MutationDialog` at the app root, bound to the window's connected
 * cluster (`clusterId`) and its context (`contextName`). The target is built
 * from the validated command args (`targetFromGvr`); nothing mutates before
 * the dialog's dry-run + confirm. `key` remounts the dialog per flow.
 */
type MutationFlow = {
  kind: MutationKind;
  target: ResourceRef;
  clusterId: string;
  contextName: string;
  /**
   * CS-07 security review 07-2 (M1/G4): the effective typed-delete gate
   * captured ONCE when the flow opens (`effectiveTypedDelete`). A later
   * `config-changed` broadcast must never unlock an open dialog — it only
   * applies to the NEXT flow.
   */
  typedDeleteConfirm: boolean;
  /**
   * CS-28 Q3 (CS-27): the window's sticky namespace captured ONCE when the
   * flow opens. The dialog shows the "Showing all namespaces" notice when
   * the deleted Namespace is exactly this pin; App resets the pin to All
   * namespaces in `onDone`. `""` / `"*"` ⇒ no notice, no reset.
   */
  pinnedNamespace: string;
};

/**
 * CS-22-4 (cs-22-workload-ops design §4.2 / ui-ux §1–§4, Q2): the open
 * rollout panel flow. The panel docks to the RIGHT of the main-zone tab
 * that was active when the command ran (`anchorId`), bound to the window's
 * connected cluster — from a resources table that is the table itself
 * (ui-ux §1); it hides while another tab is focused and returns with the
 * anchor tab. A READ surface — nothing is prepared until an "Undo to"
 * button is used.
 */
type RolloutFlow = {
  clusterId: string;
  contextName: string;
  target: ResourceRef;
  /** The main-zone tab the panel docks beside. */
  anchorId: string;
  /** Display kind for the undo summary (discovery kind, static fallback). */
  kindLabel: string;
};

/**
 * CS-22-4/5: the open Confirm-only ops dialog (undo / cordon / uncordon) on
 * the CS-12 MutationDialog shell (`ops` prop), or the node DrainDialog
 * (22-5). ONE dialog at the app root; the dry-run + Confirm gate the write
 * (maintainer ruling 2026-11-16: no typed phrase).
 */
type OpsFlow =
  | {
      kind: "undo";
      clusterId: string;
      contextName: string;
      target: ResourceRef;
      kindLabel: string;
      /** The history row the user chose (never the current one). */
      revision: RolloutRevision;
    }
  | { kind: "cordon" | "uncordon"; clusterId: string; contextName: string; node: string }
  | {
      kind: "drain";
      clusterId: string;
      contextName: string;
      node: string;
      /** Cluster display name / server host the window knows (ui-ux Q13);
       *  null ⇒ the DrainDialog context block drops the Cluster row. */
      clusterName: string | null;
    };

/** Display kinds of the frozen `ROLLOUT_KINDS` (fallback when discovery has
 * not loaded yet — the undo summary must never depend on request timing). */
const ROLLOUT_KIND_LABELS: Record<string, string> = {
  deployments: "Deployment",
  statefulsets: "StatefulSet",
  daemonsets: "DaemonSet",
};

/**
 * CS-07 security review 07-2 (M2): the effective typed-delete gate — the
 * stored value OR read-only (`!writable`: newerVersion / untrusted /
 * noDirectory). A snapshot we cannot write must never weaken the gate:
 * fail-safe always requires typing `delete`.
 */
function effectiveTypedDelete(snapshot: SettingsSnapshot): boolean {
  return snapshot.values.confirmTypedDelete || !snapshot.writable;
}

/** macOS platform test — same probe the former B97 listener used. */
const IS_MAC =
  /Mac|iPhone|iPad|iPod/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent);
/** CS-H10: the Terminal shell setting row is shown on Windows only (the
 *  Rust side ignores the setting elsewhere — display hint, not a gate). */
const IS_WINDOWS = /Win/.test(navigator.platform);

type ViewError = { surface: Surface; err: unknown; contextName?: string };

type Described = {
  heading: string;
  /** Body lines under the heading — error fields appear verbatim (D7). */
  lines: string[];
  action: "retry" | "focus-picker" | null;
};

/** Actions for the `liveStore` reducer wrapper. */
type LiveAction =
  | { type: "subscribe"; clusterId: string; subscriptionId: string }
  | { type: "batch"; batch: WatchBatch; now: number }
  /** CS-06b-2a: entering a subset — the merged multi view owns the render. */
  | { type: "reset" };

function liveReducer(state: LiveState, action: LiveAction): LiveState {
  switch (action.type) {
    case "subscribe":
      return subscribe(state, action.clusterId, action.subscriptionId);
    case "batch":
      return applyBatch(state, action.batch, action.now);
    case "reset":
      return initialLiveState();
  }
}

/** Actions for the `liveMulti` reducer wrapper (CS-06b-2a, design wiring 4). */
type MultiAction =
  | { type: "subscribeMulti"; clusterId: string; opened: readonly NsOpen[] }
  /** CS-06b-2b: `view` = the allowLarge of the run (replay) or the live ref. */
  | { type: "batch"; batch: WatchBatch; now: number; view: MultiViewOptions }
  /** CS-06b-2c-1 (D-S4, L1): the pending buffer overflowed before the store
   *  could count it — collapse with the frozen warning count. */
  | { type: "forceCollapse"; collapsed: { count: number; limit: number } };

function multiReducer(state: MultiLiveState, action: MultiAction): MultiLiveState {
  switch (action.type) {
    case "subscribeMulti":
      return subscribeMulti(state, action.clusterId, action.opened);
    case "batch":
      // CS-06b-2b (D1): collapse IN THE REDUCER after every batch — React may
      // apply several batches before an effect runs; late batches of the
      // closed watches are then dropped (subscriptionId: null placeholders).
      return collapseMulti(applyMultiBatch(state, action.batch, action.now), action.view);
    case "forceCollapse":
      return forceCollapse(state, action.collapsed);
  }
}

/** Banner version segment lifecycle (B90/B91/B98). */
type VersionState =
  | { state: "loading" }
  | { state: "ok"; gitVersion: string }
  | { state: "err"; reason: string };

/**
 * Map the applied filter + the live activity's pin to `watchPods` args
 * (B92; design wiring 3). With no explicit scope the activity's pinned
 * namespace applies — `"*"` means all namespaces.
 */
function buildArgs(activity: Activity, ast: FilterAst, allowLarge: boolean): WatchPodsArgs {
  const allNamespaces =
    ast.scope?.kind === "all" || (ast.scope === null && activity.namespace === ALL_NAMESPACES);
  const args: WatchPodsArgs = {
    clusterId: activity.clusterId,
    allNamespaces,
    allowLarge,
  };
  if (ast.scope?.kind === "namespace") {
    args.namespace = ast.scope.namespace;
  } else if (ast.scope === null && activity.namespace !== ALL_NAMESPACES) {
    args.namespace = activity.namespace;
  }
  if (ast.labelSelector) args.labelSelector = ast.labelSelector;
  if (ast.fieldSelector) args.fieldSelector = ast.fieldSelector;
  return args;
}

/**
 * CS-06b-2a (design wiring 1): the applied filter + the live activity's pin
 * as a LIST of `watchPods` args — a subset `-n a,b,c` opens one watch per
 * namespace (order kept, never `-A`); every other scope is the single CS-06
 * args. `includeLabels: true` is added ONLY when the filter needs labels.
 */
function buildArgsList(activity: Activity, ast: FilterAst, allowLarge: boolean): WatchPodsArgs[] {
  if (ast.scope?.kind === "namespaces") {
    return ast.scope.namespaces.map((namespace) => {
      const args: WatchPodsArgs = {
        clusterId: activity.clusterId,
        allNamespaces: false,
        allowLarge,
        namespace,
      };
      if (ast.labelSelector) args.labelSelector = ast.labelSelector;
      if (ast.fieldSelector) args.fieldSelector = ast.fieldSelector;
      if (needsLabels(ast)) args.includeLabels = true;
      return args;
    });
  }
  const args = buildArgs(activity, ast, allowLarge);
  if (needsLabels(ast)) args.includeLabels = true;
  return [args];
}

/** Identity of the server-side part of a filter (scope + selectors + labels). */
function serverKey(ast: FilterAst): string {
  return JSON.stringify([ast.scope, ast.labelSelector, ast.fieldSelector, needsLabels(ast)]);
}

/** Best-effort sequential close of a subscription set (teardown/resubscribe). */
async function unwatchAll(subs: readonly WatchSubscription[]): Promise<void> {
  for (const sub of subs) {
    try {
      await sub.unwatch();
    } catch {
      // unwatch is best-effort during teardown/resubscribe.
    }
  }
}

/** Sanitized apiserver hint for `filter-server-error` (never a body — B21). */
function sanitizedHint(err: IpcError): string {
  if (err.kind === "k8s") return err.hint;
  if (err.kind === "config") return `${err.path}: ${err.message}`;
  if (err.kind === "safeCluster") return refusalText(err.contextName, err.reason);
  return err.message;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * CS-31 (OQ-25, feature §6): the layout toast. Static text only — the file's
 * content, paths and ids are never echoed. `message` carries either a Rust
 * static `IpcError{kind:"invalid"}` message (verbatim) or a UI static fallback.
 */
type LayoutToast =
  | { kind: "defaulted" }
  | { kind: "readOnly" }
  | { kind: "dropped"; count: number }
  | { kind: "saveFailed" }
  | { kind: "loadFailed" }
  | { kind: "message"; text: string };

function layoutToastText(toast: LayoutToast): string {
  switch (toast.kind) {
    case "defaulted":
      return "The layout file could not be read, so the default layout is shown. Fix or delete layout.json, then run Reload layout.";
    case "readOnly":
      return "layout.json was written by a newer version of k8x. The default layout is shown and your changes will not be saved.";
    case "dropped":
      return `${toast.count} layout entries were ignored because they were not valid.`;
    case "saveFailed":
      return "Could not save the layout. It will be tried again after your next change.";
    case "loadFailed":
      return "The saved layout could not be loaded. Changes to the layout will not be saved until you run Reload layout.";
    case "message":
      return toast.text;
  }
}

/** Static fallbacks for pop-out / re-dock failures that are not `invalid` (never echo the cause). */
const POP_OUT_FALLBACK = "Too many windows are open. Close one and try again.";
const REDOCK_FALLBACK = "No window for this cluster is open to dock into. Open the cluster in a window first.";
const POP_OUT_SESSION = "Live sessions cannot move between windows yet.";
const POP_OUT_UNBOUND = "Connect to a cluster before popping out a tab.";
const POP_OUT_PINNED = "Pinned tab popped out — it will not be restored after restart.";

/** `IpcError{kind:"invalid"}` message verbatim; anything else → the static fallback. */
function layoutErrorText(err: unknown, fallback: string): string {
  return isRecord(err) && err.kind === "invalid" && typeof err.message === "string" ? err.message : fallback;
}

/**
 * CS-16b: a pod `select` must be a DNS-1123 subdomain — reuses the frozen
 * validator + pattern (same check as the palette's exact pod path). The
 * name is only ever compared with listed rows / opened in the inspector.
 */
const POD_SELECT_SCHEMA: ArgsSchema = {
  type: "object",
  properties: {
    name: { type: "string", minLength: 1, maxLength: 253, pattern: DNS1123_SUBDOMAIN_PATTERN },
  },
  required: ["name"],
  additionalProperties: false,
};

function isPodSelectName(value: string): boolean {
  return validateArgs(POD_SELECT_SCHEMA, { name: value }).ok;
}

/**
 * Version failure reason (B91, feature §6): `k8s` → the error's `hint`; any
 * other kind → its `message`; neither present → `unknown error`. Static,
 * sanitized strings only — never a body.
 */
/** The version to render for `clusterId` — `loading` unless it was fetched for that cluster (L4). */
function versionFor(
  versionOf: { clusterId: string; version: VersionState } | null,
  clusterId: string,
): VersionState {
  return versionOf !== null && versionOf.clusterId === clusterId
    ? versionOf.version
    : { state: "loading" };
}

function versionReason(err: unknown): string {
  if (isRecord(err)) {
    if (err.kind === "k8s" && typeof err.hint === "string") return err.hint;
    if (typeof err.message === "string") return err.message;
  }
  return "unknown error";
}

/**
 * The exact wording catalog (feature §6): *what broke + why + next step*,
 * with `message`/`hint`/`path`/`reason` rendered verbatim (D7). Per-surface
 * headings: `k8s` → `Cannot load pods` / `Cannot connect to <ctx>`; `auth` →
 * `Cannot connect to <ctx>` + `Authentication failed` / `Authentication
 * failed`; `config` → `Cannot read kubeconfig` (contexts) / `Config error`;
 * `notFound` → focus-picker, never auto-connect; `invalid` → names the field.
 */
function describeViewError(view: ViewError): Described {
  const { surface, err } = view;
  const ctx = view.contextName ?? "";
  if (isRecord(err)) {
    const kind = err.kind;
    if (typeof kind === "string") {
      switch (kind) {
        case "k8s": {
          const e = err as unknown as Extract<IpcError, { kind: "k8s" }>;
          return {
            heading: surface === "connect" ? `Cannot connect to ${ctx}` : "Cannot load pods",
            lines: [`Kubernetes API error ${e.code} · ${e.reason}`, e.hint],
            action: "retry",
          };
        }
        case "auth": {
          const e = err as unknown as Extract<IpcError, { kind: "auth" }>;
          const step = "Refresh your kubeconfig credentials (token/exec plugin), then try again.";
          return surface === "connect"
            ? {
                heading: `Cannot connect to ${ctx}`,
                lines: ["Authentication failed", e.message, step],
                action: "retry",
              }
            : { heading: "Authentication failed", lines: [e.message, step], action: "retry" };
        }
        case "config": {
          const e = err as unknown as Extract<IpcError, { kind: "config" }>;
          return surface === "contexts"
            ? {
                heading: "Cannot read kubeconfig",
                lines: [
                  `${e.path}: ${e.message}`,
                  "Fix the file or point KUBECONFIG at a valid kubeconfig, then restart.",
                ],
                action: null,
              }
            : { heading: "Config error", lines: [`${e.path}: ${e.message}`], action: "retry" };
        }
        case "notFound": {
          const e = err as unknown as Extract<IpcError, { kind: "notFound" }>;
          return {
            heading: "Cluster not connected",
            lines: [e.message, "Select a context in the title bar to connect."],
            action: "focus-picker",
          };
        }
        case "invalid": {
          const e = err as unknown as Extract<IpcError, { kind: "invalid" }>;
          return { heading: "Invalid request", lines: [e.message], action: null };
        }
        case "cancelled": {
          // CS-18b: never rendered as an error frame (connectAnd returns to
          // "No cluster" quietly); kept so the catalog stays exhaustive.
          const e = err as unknown as Extract<IpcError, { kind: "cancelled" }>;
          return { heading: "Cancelled", lines: [e.message], action: null };
        }
        default: {
          // Unknown future kind — defensive branch (ipc-contract §3.5 rule 5).
          const message = typeof err.message === "string" ? err.message : null;
          return {
            heading: "Unexpected error",
            lines: [`kind: ${kind}`, ...(message ? [message] : [])],
            action: "retry",
          };
        }
      }
    }
  }
  return {
    heading: "Unexpected error",
    lines: [err instanceof Error ? err.message : String(err)],
    action: "retry",
  };
}

/**
 * ui-shell §4.2: `auth`/`notFound` are connection-level → banner
 * `Disconnected`; a `k8s` error (even 403) is view-level (S8) — the banner
 * stays `connected`.
 */
function isConnectionLevel(err: unknown): boolean {
  return isRecord(err) && (err.kind === "auth" || err.kind === "notFound");
}

/** B16 fail-safe client-side env heuristic (`cluster.profiles.*` → CS-07). */
function envChip(contextName: string): { label: string; className: string } {
  return /(prod|prd|live)/i.test(contextName)
    ? { label: "PROD", className: "text-prod" }
    : { label: "unclassified", className: "text-muted" };
}

/** Local 24 h `hh:mm:ss` for the `stale since …` label (ui-ux §4 S9/S10). */
function clockTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * S4/S5 — content-shaped skeleton (ui-shell §7 `loading`): static table
 * silhouette, frozen columns × 5 rows, token colours. Static bars are the
 * reduced-motion fallback (ui-ux §6) — no shimmer animation.
 */
function TableSkeleton() {
  return (
    <div data-testid="pods-skeleton" aria-hidden="true" className="flex flex-col gap-2.5 p-3">
      {Array.from({ length: 5 }, (_, row) => (
        <div key={row} className="grid grid-cols-7 gap-3">
          {Array.from({ length: 7 }, (_, col) => (
            <div key={col} className="h-4 rounded bg-panel2" />
          ))}
        </div>
      ))}
    </div>
  );
}

/** The `error-state` frame (CS-05 catalog) — shared by connect/pods failures. */
function ErrorState({
  described,
  onRetry,
  onFocusPicker,
}: {
  described: Described;
  onRetry: () => void;
  onFocusPicker: () => void;
}) {
  return (
    <div
      data-testid="error-state"
      role="alert"
      className="m-3 rounded border border-err/40 bg-err/10 px-3 py-2 text-xs"
    >
      <div className="flex items-start justify-between gap-3">
        <b className="inline-flex items-center gap-1 text-err">
          <Icon name="warning" className="shrink-0" />
          {described.heading}
        </b>
        {described.action === "retry" && (
          <button
            type="button"
            data-testid="error-retry"
            className="rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg"
            onClick={onRetry}
          >
            Retry
          </button>
        )}
        {described.action === "focus-picker" && (
          <button
            type="button"
            data-testid="error-focus-picker"
            className="rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg"
            onClick={onFocusPicker}
          >
            Select context
          </button>
        )}
      </div>
      {described.lines.map((line, index) => (
        // Sequential body lines of one message — index is stable.
        <p key={index} className="mt-1 whitespace-pre-line text-muted">
          {line}
        </p>
      ))}
    </div>
  );
}

/**
 * The banner's server-version segment (B90/B91, ui-ux S13–S15): `v…` while
 * loading, the sanitized `gitVersion` as text on success, `—` + reason on
 * failure. Rendered inside the Connected and Reconnecting pills only; a
 * version failure never changes the connection state (ruling Q5).
 */
function BannerVersion({ version }: { version: VersionState }) {
  if (version.state === "err") {
    return (
      <span
        data-testid="banner-version"
        className="text-muted"
        title={version.reason}
        aria-label={`Server version unavailable: ${version.reason}`}
      >
        —
      </span>
    );
  }
  return (
    <span data-testid="banner-version" className="text-muted">
      {version.state === "loading" ? "v…" : version.gitVersion}
    </span>
  );
}

const toSourceContext = (c: ContextInfo): SourceContext => ({ name: c.name, current: c.current, source: c.source ?? null });

export default function App() {
  const [contexts, setContexts] = useState<ContextInfo[] | null>(null);
  /** CS-36 36-3: kubeconfig sources view (`null` = loading / failed), loaded with the contexts. */
  const [sourcesView, setSourcesView] = useState<KubeconfigSourcesView | null>(null);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesFailed, setSourcesFailed] = useState(false);
  const sourcesPending = useRef(false);
  /** Contexts of the previous load whose source is no longer readable (picker: disabled). */
  const [carriedContexts, setCarriedContexts] = useState<ContextInfo[]>([]);
  const previousContexts = useRef<ContextInfo[]>([]);
  /** Settings is opened at this section (first-run "Add kubeconfig"); `undefined` = top. */
  const [settingsSection, setSettingsSection] = useState<SectionId | undefined>(undefined);
  const [info, setInfo] = useState<AppInfo | null>(null);
  /** Last context the user picked — drives the `<select>` value (S4/S9). */
  const [selected, setSelected] = useState("");
  const [connecting, setConnecting] = useState<string | null>(null);
  /**
   * CS-18b auth-wait: set on the first valid awaitingCredentials progress;
   * `shown` flips after the 800 ms grace (a cached token never flashes it).
   * The countdown is display-only; the Rust side owns the timeout.
   */
  const [authWait, setAuthWait] = useState<{
    since: number;
    timeoutSecs: number;
    shown: boolean;
  } | null>(null);
  const [authNow, setAuthNow] = useState(() => Date.now());
  const connectingRef = useRef<string | null>(null);
  const graceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pinned, setPinned] = useState<ClusterDto | null>(null);
  const [viewError, setViewError] = useState<ViewError | null>(null);
  const [disconnected, setDisconnected] = useState<{ context: string; reason: string } | null>(
    null,
  );

  // CS-18a shell state (activities, zones, focus history — pure reducer).
  const [shell, dispatchShellState] = useReducer(shellReducer, undefined, initialShellState);

  // CS-16a: ONE command registry per window (the CS-20 app-control surface).
  const registryRef = useRef<CommandRegistry | null>(null);
  if (registryRef.current === null) registryRef.current = createCommandRegistry();
  const registry = registryRef.current;
  /** Palette / cheat-sheet overlay (design §App wiring 4). */
  const [overlay, setOverlay] = useState<OverlayState>(null);
  /** Latest values for the single window listener + handlers (read at call
   *  time — the listener is registered once and never goes stale). */
  const overlayRef = useRef<OverlayState>(null);
  overlayRef.current = overlay;
  /** CS-30 Q23: `terminal.focusLastChip` bumps the token for one terminal
   *  activity; the view focuses its last chip on change (no-op when none). */
  const [chipFocus, setChipFocus] = useState<{ id: string; token: number } | null>(null);
  const shellRef = useRef(shell);
  shellRef.current = shell;
  /**
   * CS-06b-2c-1 (design-review R6 — MUST): the ref advances SYNCHRONOUSLY
   * inside the dispatch wrapper, BEFORE setState — two dispatches in one
   * React batch never run the L4 pre-check (`openOutcome`) against stale
   * state. The render-time sync above re-aligns the ref with committed state.
   */
  const dispatchShell = useCallback((action: ShellAction): void => {
    shellRef.current = shellReducer(shellRef.current, action);
    dispatchShellState(action);
  }, []);
  /**
   * CS-26-4 (R-26-5, OQ-26-17): open context of a SIDEBAR click, read by the
   * `view.showWorkloads` / `view.showResource` handlers while the synchronous
   * `registry.dispatch` runs. The command arg schemas are frozen
   * (`additionalProperties: false`), so the preview/newTab intent travels
   * here — palette goto, breadcrumb and agent dispatches never set it and
   * keep today's dedupe+append behaviour.
   */
  const navOpenOptsRef = useRef<{ newTab: boolean } | null>(null);
  /** When-context of the last keyboard dispatch — the cheat-sheet shows it. */
  const lastCtxRef = useRef<WhenContext>({});
  /** Element to refocus when the overlay closes (Esc / backdrop / run). */
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  /** Remount key: reopening the palette replaces its text with fresh state. */
  const overlaySeq = useRef(0);
  /** CS-16b: in-session recent + pinned palette entries, per cluster (no
   *  persistence — CS-07). Only successful palette runs are recorded. */
  const [recentState, setRecentState] = useState<RecentState>(EMPTY_RECENT);
  /** CS-16b: go-to row for a `resources` tab (`key` = the tab's dedupeKey;
   *  `token` increases so re-running the same go-to selects again). */
  const [tableSelect, setTableSelect] = useState<{
    key: string;
    namespace: string | null;
    name: string;
    token: number;
  } | null>(null);
  /** CS-29a (29-5): the pending `view.topNodes` request (`key` = the tab's
   *  dedupeKey; `token` increases so re-running the command remounts the
   *  Nodes table pre-sorted even when the tab is already open). A plain
   *  `view.showResource` open of `v1/nodes` clears it (server order). */
  const [nodesTopRequest, setNodesTopRequest] = useState<{ key: string; token: number } | null>(null);
  /** CS-29a (29-5): the ONE usage sort of the live pods view (App state,
   *  not a `--sort-by` filter — the caller sorts the rows). Keyed by the
   *  tab's dedupeKey so a sort requested for one pods tab never applies to
   *  another; `view.topPods` seeds it with TOP_BY_CPU (CPU desc). */
  const [podsUsageSort, setPodsUsageSort] = useState<{ key: string; sort: UsageSort } | null>(null);
  /** CS-40: the Ports header sort (App state; rows sorted by the caller like the usage sort). At most one of
   *  {kubectl column sort, usage sort, ports sort} is active — starting one clears the other two. */
  const [podsPortsSort, setPodsPortsSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  /** CS-55: the Status header sort (exclusive with the other three, like ports). */
  const [podsStatusSort, setPodsStatusSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  /** CS-55 (part B): active status chips, keyed by the tab's dedupeKey (App-owned, not in the AST/route). */
  const [podsStatusChips, setPodsStatusChips] = useState<{ key: string; chips: StatusChip[] } | null>(null);
  /** CS-29a (29-5): the latest pod usage index, captured through the
   *  `loadUsageList` seam of PodsUsageTable (the poller stays the SINGLE
   *  usePodUsageList instance — no second subscription). Tagged with its
   *  scope key: a capture of another scope is never used for sorting. */
  const [podUsageCapture, setPodUsageCapture] = useState<{
    scope: string;
    index: ReadonlyMap<string, PodUsageSummary>;
  } | null>(null);
  /** Stable loader wrapper: observes every settled usage list (success OR
   *  rejection) for the row sort, then behaves exactly like `podUsageList`
   *  (the hook owns the gate / epoch / state). Never logs anything. */
  const loadPodUsageList = useCallback(async (args: PodUsageListArgs): Promise<PodUsageList> => {
    const scope = usageScopeKey(args);
    try {
      const list = await podUsageList(args);
      setPodUsageCapture({ scope, index: indexUsage(list) });
      return list;
    } catch (err) {
      // Unavailable ⇒ no numbers to sort on (rows fall back to null-last).
      setPodUsageCapture({ scope, index: EMPTY_USAGE_INDEX });
      throw err;
    }
  }, []);

  /** CS-21-1 (design wiring 1): sidebar state — in-session only (Q-persist;
   *  persistence across runs = CS-07, Zone A). */
  const [navState, setNavState] = useState<NavState>(initialNavState);
  // CS-H9 (D4): expanded sidebar width, in-session only (like `collapsed`).
  const [sidebarWidth, setSidebarWidth] = useState<number>(SIDEBAR_WIDTH_DEFAULT);
  /** CS-21-1: kind index of the window's cluster (sidebar tree source). */
  const [navKindIndex, setNavKindIndex] = useState<KindIndex | null>(null);

  // CS-15: ONE log-session store per window (stable ref). Session ids flow
  // into the shell via setSession so close-confirm/Close-all/LRU see them.
  const sessionsRef = useRef<LogSessions | null>(null);
  if (sessionsRef.current === null) {
    sessionsRef.current = new LogSessions(startLogs, (key, sessionId) => {
      dispatchShell({ type: "setSession", id: key, sessionId });
    });
  }
  const sessions = sessionsRef.current;
  /** Activity id awaiting the "Stop and close" confirm (CS-15, W5/W7). */
  const [confirmClose, setConfirmClose] = useState<string | null>(null);
  /** CS-09-2 (design-review R4): yaml tabs with unsent edits (activity id →
   *  dirty). Reported by ManifestEditor's `onDirtyChange`; cleared on unmount. */
  const [yamlDirty, setYamlDirty] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const yamlDirtyRef = useRef(yamlDirty);
  yamlDirtyRef.current = yamlDirty;
  /** The pending yaml discard confirm (R4): the dirty tab + the action to run
   *  after "Discard changes" (close / focus another tab / open another yaml). */
  const [discardConfirm, setDiscardConfirm] = useState<{ id: string; action: () => void } | null>(null);
  /** Focus lands on Cancel when the discard confirm opens (safe default). */
  const discardCancelRef = useRef<HTMLButtonElement | null>(null);
  /** CS-10b-2: the open pod-exec picker flow (null = none). */
  const [shellFlow, setShellFlow] = useState<ShellFlow | null>(null);
  // CS-34-6: per-container Logs requests, keyed by the logs tab's dedupe key.
  const [logsRequests, setLogsRequests] = useState<Record<string, { name: string; seq: number }>>({});
  const shellFlowRef = useRef<ShellFlow | null>(null);
  shellFlowRef.current = shellFlow;
  /** Bumps per flow start — a late container result of an old flow is dropped. */
  const shellFlowSeq = useRef(0);
  /** The resolution-error frame takes focus when it appears (keyboard path). */
  const shellFlowErrorRef = useRef<HTMLDivElement | null>(null);
  /** CS-11-2: the open port-forward dialog flow (null = none). */
  const [pfFlow, setPfFlow] = useState<PfFlow | null>(null);
  const pfFlowRef = useRef<PfFlow | null>(null);
  pfFlowRef.current = pfFlow;
  /** Bumps per flow start — a late describePod result of an old flow is dropped. */
  const pfFlowSeq = useRef(0);
  /** CS-12-2: the open mutation confirm flow (null = none). One dialog. */
  const [mutationFlow, setMutationFlow] = useState<MutationFlow | null>(null);
  /** CS-22-4: the open rollout panel flow (null = none), docked in its tab. */
  const [rolloutFlow, setRolloutFlow] = useState<RolloutFlow | null>(null);
  /** CS-22-4: bumps after a successful undo so the panel reloads history. */
  const [rolloutReload, setRolloutReload] = useState(0);
  /** CS-22-4: the open Confirm-only ops dialog (null = none). One dialog. */
  const [opsFlow, setOpsFlow] = useState<OpsFlow | null>(null);
  /** CS-11-2: live forwards of this window (badge count = length, B37/B39). */
  const [forwardInfos, setForwardInfos] = useState<PortForwardInfo[]>([]);
  /** Handles of started forwards — stop() and the ended hook need them. */
  const forwardHandlesRef = useRef<Map<string, PortForwardHandle>>(new Map());
  /** Ended forwards stay in the list until Dismiss (never counted in the badge). */
  const [endedForwards, setEndedForwards] = useState<EndedForward[]>([]);
  /** The badge's forwards list panel (counters poll ≤ 1/s only while open). */
  const [forwardsOpen, setForwardsOpen] = useState(false);
  /** CS-33 (33-3b): the standalone Topology view (palette `topology.open`) covers main while open. */
  const [topologyOpen, setTopologyOpen] = useState(false);
  /** CS-33 (33-3c): the Apply-documents view (palette `yaml.applyDocuments`, or
   *  Helm manifest "Open in editor") covers main while open. `seq` remounts it
   *  so a fresh `initialText` is taken. */
  const [applyBusy, setApplyBusy] = useState(false);
  const [applyDocs, setApplyDocs] = useState<{ open: boolean; text: string | undefined; seq: number }>({
    open: false,
    text: undefined,
    seq: 0,
  });
  /** Statusbar anchor for the list; badge ref so Esc returns focus to it. */
  const footerRef = useRef<HTMLElement | null>(null);
  const badgeRef = useRef<HTMLButtonElement | null>(null);
  /** CS-37 (37-3a): safe cluster list (per window), the context whose row
   *  Settings › Clusters focuses on open, and the bottom item (focus return). */
  const safeList = useSafeClusterList();
  const [settingsFocusCluster, setSettingsFocusCluster] = useState<string | null>(null);
  useEffect(() => safeClusterStore.start(), []);
  /** CS-08a: the inspector tab `d` last targeted (its dedupe key) + a focus
   *  token. Only that tab's InspectorView takes DOM focus — `Enter` opens
   *  the same tab without touching focus (design.md §"App wiring" 2). */
  const [inspectorFocus, setInspectorFocus] = useState<{ key: string; token: number } | null>(null);
  /** CS-21-2a (design §21-2a "Snapshot"): overview snapshot per generic
   *  inspector tab, keyed by the activity's dedupeKey, captured from the table
   *  row at open time. A reloaded tab has no entry ⇒ manifest only, no
   *  overview. A ref (not state): it is written synchronously right before the
   *  shell dispatch that re-renders, so the panel reads the fresh value.
   *  CS-21-2c (review A1): entries are PRUNED on retarget and tab close — a
   *  snapshot is only valid for the open-at-that-moment row, never reused. */
  const objectSnapshotRef = useRef<Map<string, ObjectSnapshot>>(new Map());
  /** CS-21-2a (R3): ↑↓ retarget debounce (150 ms) — ONE shared timer for the
   *  pods grid and every resources table; rapid moves collapse to the last. */
  const retargetTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (retargetTimerRef.current !== null) window.clearTimeout(retargetTimerRef.current);
    },
    [],
  );
  /** Bumped on every successful connect so Reconnect resubscribes even when
   *  dedupe kept the same liveId (the effect below is keyed on liveId). */
  const [watchEpoch, setWatchEpoch] = useState(0);
  /** Banner version segment (B90/B91/B98). */
  /** Keyed by cluster so another cluster's value is never rendered (L4). */
  const [versionOf, setVersionOf] = useState<{ clusterId: string; version: VersionState } | null>(
    null,
  );

  // CS-06 live-view state.
  const [live, dispatch] = useReducer(liveReducer, undefined, initialLiveState);
  /** CS-06b-2a: one CS-06 store per subset namespace (empty outside a subset). */
  const [multi, dispatchMulti] = useReducer(multiReducer, undefined, initialMultiState);
  const [appliedAst, setAppliedAst] = useState<FilterAst>(EMPTY_FILTER);
  const [appliedText, setAppliedText] = useState("");
  // CS-07 (design §4.3): the effective settings snapshot — Rust owns the
  // file; the App applies it (theme / density / typed delete) and re-applies
  // every `config-changed` broadcast. A failed load keeps the defaults.
  const [settings, setSettingsSnapshot] = useState<SettingsSnapshot>(defaultSnapshot);
  /** Latest snapshot for handlers that must not go stale (mutation flow open). */
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  // CS-35 G2 H1: the `table.*` settings snapshot values + the bulk config shared by every
  // production table. `rowAccess` is one cache per cluster (cleared on a cluster change);
  // `bulkOps` reuses the single-object prepare -> execute path (no batch IPC).
  const tableSettings = tableSettingsOf(settings.values);
  const pinnedClusterId = pinned?.id ?? null;
  const rowAccess = useMemo(() => createRowAccess(), [pinnedClusterId]);
  const bulkConfig = useMemo<BulkConfig | undefined>(
    () =>
      pinnedClusterId === null
        ? undefined
        : {
            clusterId: pinnedClusterId,
            access: rowAccess,
            ops: { prepare: prepareMutation, execute: executeMutation },
            threshold: tableSettings.confirmTypeThreshold,
            hiddenRows: tableSettings.hiddenRowsOnFilter,
          },
    [pinnedClusterId, rowAccess, tableSettings.confirmTypeThreshold, tableSettings.hiddenRowsOnFilter],
  );
  // CS-35 G2 H2 (35-6): the per-row action menu. Actions go through the same registered commands
  // (and so the same prepare -> confirm -> execute dialog) as the palette / context menu.
  // CS-49: `safeCluster` is added by `rowMenuConfigFull` (windowSafe is declared further down).
  const rowMenuConfig = useMemo<Omit<RowMenuConfig, "safeCluster"> | undefined>(
    () =>
      pinnedClusterId === null
        ? undefined
        : {
            clusterId: pinnedClusterId,
            access: rowAccess,
            hover: tableSettings.rowMenuHover,
            onAction: (action, target) => {
              const gvr = target.group === "" ? `${target.version}/${target.resource}` : `${target.group}/${target.version}/${target.resource}`;
              const ctx = whenContextOf(document.activeElement);
              const ns = target.namespace ?? "";
              if (action === "evict") return; // dormant until a backend command exists (CS-49 OQ1)
              if (action === "editYaml") {
                registry.dispatch({ id: "resource.editYaml", args: { gvr, namespace: ns, name: target.name }, source: "menu" }, ctx);
                return;
              }
              if (action === "describe") {
                if (gvr === "v1/pods") {
                  registry.dispatch({ id: "resource.describe", args: { namespace: ns, name: target.name }, source: "menu" }, ctx);
                  return;
                }
                // CS-46 has no Describe tab: Describe = open the object inspector + move focus into it.
                registry.dispatch({ id: "resource.openInspector", args: { gvr, namespace: ns, name: target.name }, source: "menu" }, ctx);
                let tries = 0;
                const focusInspector = () => {
                  const root = document.querySelector<HTMLElement>('[data-testid="object-inspector"]');
                  if (root === null) {
                    if (tries++ < 20) requestAnimationFrame(focusInspector);
                    return;
                  }
                  const el = root.querySelector<HTMLElement>('[role="tab"][tabindex="0"]') ?? root;
                  if (el === root && !root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
                  el.focus();
                };
                requestAnimationFrame(focusInspector);
                return;
              }
              if (action === "portForward") {
                if (gvr === "v1/services") {
                  registry.dispatch({ id: "resource.portForwardService", args: { namespace: ns, name: target.name }, source: "menu" }, ctx);
                }
                return;
              }
              if (action === "cordon" || action === "uncordon") {
                registry.dispatch({ id: `resource.${action}`, args: { name: target.name }, source: "menu" }, ctx);
                return;
              }
              if (action === "delete" && target.namespace === null) {
                openMutation("delete", { gvr, name: target.name });
                return;
              }
              registry.dispatch(
                { id: `resource.${action}`, args: { gvr, namespace: target.namespace ?? "", name: target.name }, source: "menu" },
                ctx,
              );
            },
          },
    [pinnedClusterId, rowAccess, tableSettings.rowMenuHover],
  );
  /**
   * CS-07 security review 07-2 (L1): monotonic settings generation. Bumped
   * when a `getSettings` request STARTS and whenever a snapshot is APPLIED
   * (fetch / write / broadcast). A fetch result applies only while it is
   * still the newest request and nothing newer was applied while it was in
   * flight — a stale mount load / openSettings refetch never overwrites a
   * newer snapshot from a write or broadcast.
   */
  const settingsSeq = useRef(0);
  /** Apply a snapshot from any source; invalidates every in-flight fetch. */
  const applySettings = useCallback((snapshot: SettingsSnapshot): void => {
    settingsSeq.current += 1;
    setSettingsSnapshot(snapshot);
  }, []);
  /** Ordered `getSettings` (mount load / openSettings refetch — L1). */
  const fetchSettings = useCallback((): void => {
    const token = ++settingsSeq.current;
    getSettings()
      .then((snapshot) => {
        if (token === settingsSeq.current) applySettings(snapshot);
      })
      .catch(() => {
        // keep the current snapshot (design §4.3)
      });
  }, [applySettings]);
  /** Last failed panel write (IpcError message, plain text); null = none. */
  const [settingsError, setSettingsError] = useState<string | null>(null);
  /** R6: transient statusbar notice after a failed density write (panel
   *  closed) — the in-memory value stays applied for this session. */
  const [settingsNotice, setSettingsNotice] = useState(false);
  const [density, setDensity] = useState<"compact" | "comfortable">("compact");

  // CS-07: load once on mount + subscribe for the App lifetime (unlisten on
  // unmount). A failed load keeps `defaultSnapshot()` — no error UI. The
  // load is ordered (L1): a late result never clobbers a newer broadcast.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;
    fetchSettings();
    onSettingsChanged((snapshot) => {
      if (active) applySettings(snapshot);
    })
      .then((stop) => {
        if (active) unlisten = stop;
        else stop();
      })
      .catch(() => {
        // no broadcast channel — the mount load still applies
      });
    return () => {
      active = false;
      // Invalidate any in-flight fetch so a result landing after unmount is
      // dropped (L1).
      settingsSeq.current += 1;
      unlisten?.();
    };
  }, [fetchSettings, applySettings]);

  // CS-07: theme follows the snapshot (`auto` keeps following the OS until
  // the preference changes — applyTheme's cleanup removes the OS listener).
  const themePreference = settings.values.workbenchTheme;
  useEffect(() => applyTheme(themePreference), [themePreference]);

  // CS-07: density follows every snapshot replacement (load, broadcast,
  // successful write). A FAILED density write does not replace the snapshot,
  // so the optimistic value stays applied for this session (R6).
  useEffect(() => {
    setDensity(settings.values.tableDensity);
  }, [settings]);

  // CS-26 (R-26-3): user group colours follow every snapshot replacement —
  // mount load, successful write and each accepted `config-changed`
  // broadcast. applyGroupColors re-validates and fails closed to the theme.
  useEffect(() => {
    applyGroupColors(settings.values.workbenchGroupColors);
  }, [settings]);

  // CS-26-6 (R-26-9): dock session state. `dockHidden` = a pinned panel
  // collapsed to its rail via Hide (never persisted); `dockPeek` = the
  // auto-hide overlay is open. `pinned` lives in the settings snapshot; the
  // effective mode is dockMode(pinned, hidden). The 150/400 ms timers and the
  // native hover listeners live here (the pure model stays timer/DOM-free).
  const [dockHidden, setDockHidden] = useState<Record<DockId, boolean>>({
    left: false,
    bottom: false,
    right: false,
  });
  const [dockPeek, setDockPeek] = useState<Record<DockId, boolean>>({
    left: false,
    bottom: false,
    right: false,
  });
  const dockHiddenRef = useRef(dockHidden);
  dockHiddenRef.current = dockHidden;
  const dockPeekRef = useRef(dockPeek);
  dockPeekRef.current = dockPeek;
  /** Live wrapper elements: native hover listeners, focus guard, click-outside. */
  const dockEls = useRef<Record<DockId, HTMLElement | null>>({ left: null, bottom: null, right: null });
  /** One pending peek/hide timer per dock (they can never both be pending). */
  const dockTimers = useRef<Record<DockId, number | null>>({ left: null, bottom: null, right: null });
  const dockEnterFn = useRef<Record<DockId, (() => void) | null>>({ left: null, bottom: null, right: null });
  const dockLeaveFn = useRef<Record<DockId, (() => void) | null>>({ left: null, bottom: null, right: null });

  /** Effective mode from the LIVE snapshot + session state (never stale). */
  const dockModeOf = useCallback((id: DockId): DockMode => {
    const values = settingsRef.current.values;
    const pinned =
      id === "left"
        ? values.workbenchSideBarPinned
        : id === "bottom"
          ? values.workbenchPanelPinned
          : values.workbenchAuxBarPinned;
    return dockMode(pinned, dockHiddenRef.current[id]);
  }, []);

  const clearDockTimer = useCallback((id: DockId): void => {
    const timer = dockTimers.current[id];
    if (timer !== null) {
      clearTimeout(timer);
      dockTimers.current[id] = null;
    }
  }, []);

  /** Open the overlay now (cancels any pending peek/hide). */
  const peekDock = useCallback(
    (id: DockId): void => {
      clearDockTimer(id);
      setDockPeek((p) => (p[id] ? p : { ...p, [id]: true }));
    },
    [clearDockTimer],
  );

  /** Close the overlay now (Esc, click outside, choosing an item, the chord). */
  const closeDockPeek = useCallback(
    (id: DockId): void => {
      clearDockTimer(id);
      setDockPeek((p) => (p[id] ? { ...p, [id]: false } : p));
    },
    [clearDockTimer],
  );

  /** Chord in auto mode: toggle the overlay. */
  const toggleDockPeek = useCallback(
    (id: DockId): void => {
      clearDockTimer(id);
      setDockPeek((p) => ({ ...p, [id]: !p[id] }));
    },
    [clearDockTimer],
  );

  /** Mouse-leave: hide after 400 ms unless focus is inside at fire time. */
  const scheduleDockHide = useCallback(
    (id: DockId): void => {
      clearDockTimer(id);
      dockTimers.current[id] = window.setTimeout(() => {
        dockTimers.current[id] = null;
        const el = dockEls.current[id];
        const focusInside = el !== null && el.contains(document.activeElement);
        if (shouldAutoHide(focusInside)) {
          setDockPeek((p) => (p[id] ? { ...p, [id]: false } : p));
        }
      }, DOCK_LEAVE_DELAY_MS);
    },
    [clearDockTimer],
  );

  /** Rail hover: peek after 150 ms; leaving before it fires cancels it. */
  const onDockRailHover = useCallback(
    (id: DockId, entered: boolean): void => {
      if (dockModeOf(id) !== "auto") return;
      if (entered) {
        clearDockTimer(id);
        dockTimers.current[id] = window.setTimeout(() => {
          dockTimers.current[id] = null;
          peekDock(id);
        }, DOCK_PEEK_DELAY_MS);
      } else if (!dockPeekRef.current[id]) {
        clearDockTimer(id);
      }
    },
    [dockModeOf, clearDockTimer, peekDock],
  );

  /** Re-entering the panel cancels a pending hide. */
  const onDockEnter = useCallback(
    (id: DockId): void => {
      if (dockModeOf(id) !== "auto") return;
      clearDockTimer(id);
    },
    [dockModeOf, clearDockTimer],
  );

  /** Leaving the panel schedules the 400 ms hide (only while peeked). */
  const onDockLeave = useCallback(
    (id: DockId): void => {
      if (dockModeOf(id) !== "auto") return;
      if (dockPeekRef.current[id]) scheduleDockHide(id);
    },
    [dockModeOf, scheduleDockHide],
  );

  /** Callback ref: native mouseenter/mouseleave follow the element (React's
   *  synthetic onMouseEnter/Leave are derived from mouseover/mouseout, so a
   *  plain `mouseenter` must still reach us). Handlers read state via refs. */
  const attachDock = useCallback(
    (id: DockId, el: HTMLElement | null): void => {
      const prev = dockEls.current[id];
      if (prev === el) return;
      if (prev !== null) {
        const enter = dockEnterFn.current[id];
        const leave = dockLeaveFn.current[id];
        if (enter !== null) prev.removeEventListener("mouseenter", enter);
        if (leave !== null) prev.removeEventListener("mouseleave", leave);
      }
      dockEls.current[id] = el;
      if (el !== null) {
        let enter = dockEnterFn.current[id];
        let leave = dockLeaveFn.current[id];
        if (enter === null) {
          enter = () => onDockEnter(id);
          dockEnterFn.current[id] = enter;
        }
        if (leave === null) {
          leave = () => onDockLeave(id);
          dockLeaveFn.current[id] = leave;
        }
        el.addEventListener("mouseenter", enter);
        el.addEventListener("mouseleave", leave);
      }
    },
    [onDockEnter, onDockLeave],
  );
  const leftDockRef = useCallback((el: HTMLElement | null) => attachDock("left", el), [attachDock]);
  const bottomDockRef = useCallback((el: HTMLElement | null) => attachDock("bottom", el), [attachDock]);
  const rightDockRef = useCallback((el: HTMLElement | null) => attachDock("right", el), [attachDock]);

  /** Esc on a panel control closes the overlay and returns focus to the rail;
   *  Esc inside xterm passes through (the shell owns it). */
  const onDockKeyDown = useCallback(
    (id: DockId, e: KeyboardEvent<HTMLElement>): void => {
      if (e.key !== "Escape") return;
      if (terminalFocusOf(e.target)) return;
      if (dockModeOf(id) !== "auto" || !dockPeekRef.current[id]) return;
      e.preventDefault();
      closeDockPeek(id);
      const railButton = dockEls.current[id]?.querySelector<HTMLElement>(
        `[data-testid="dock-rail-${id}"] button`,
      );
      railButton?.focus();
    },
    [dockModeOf, closeDockPeek],
  );

  /** Pin toggle: ONE camelCase key per config_set (A4); same write/error path
   *  as the settings panel. A rejected write keeps the current snapshot. */
  const onDockTogglePin = useCallback(
    (id: DockId): void => {
      const next = !settingsRef.current.values[DOCK_PIN_FIELD[id]];
      const patch: SettingsPatch =
        id === "left"
          ? { workbenchSideBarPinned: next }
          : id === "bottom"
            ? { workbenchPanelPinned: next }
            : { workbenchAuxBarPinned: next };
      setSettings(patch)
        .then((snapshot) => {
          applySettings(snapshot);
          setSettingsError(null);
        })
        .catch((err: unknown) => setSettingsError(settingsErrorMessage(err)));
    },
    [applySettings],
  );

  /** Hide: session-only collapse to the rail (never persisted). */
  const onDockHide = useCallback(
    (id: DockId): void => {
      closeDockPeek(id);
      setDockHidden((h) => (h[id] ? h : { ...h, [id]: true }));
    },
    [closeDockPeek],
  );

  /** Show: restore a hidden panel (rail button / chord). */
  const onDockShow = useCallback((id: DockId): void => {
    setDockHidden((h) => (h[id] ? { ...h, [id]: false } : h));
  }, []);

  /** Rail item click peeks at once (no 150 ms wait). Left expands the group;
   *  bottom/right focus the tab then peek. */
  const onDockRailItem = useCallback(
    (id: DockId, itemId: string): void => {
      if (id === "left") {
        setNavState((s) => ({
          ...s,
          collapsed: false,
          expanded: s.expanded.includes(itemId) ? s.expanded : [...s.expanded, itemId],
        }));
        peekDock("left");
        return;
      }
      const zone: ZoneId = id === "bottom" ? "bottom" : "right";
      const target =
        id === "bottom" ? (shellRef.current.activities[itemId] ?? null) : activeOf(shellRef.current, zone);
      if (target !== null) dispatchShell({ type: "focus", id: target.id });
      peekDock(id);
    },
    [peekDock, dispatchShell],
  );

  /** Opening/showing a terminal reveals the bottom dock (clears Hide; peeks
   *  when unpinned) so a new shell is never hidden behind a rail. */
  const revealBottomDock = useCallback((): void => {
    setDockHidden((h) => (h.bottom ? { ...h, bottom: false } : h));
    if (dockModeOf("bottom") === "auto") {
      setDockPeek((p) => (p.bottom ? p : { ...p, bottom: true }));
    }
  }, [dockModeOf]);

  // Click outside a peeked overlay closes it (a click inside a dock keeps that
  // dock's peek). Registered once; reads the live elements/peek via refs.
  useEffect(() => {
    const onDown = (e: globalThis.MouseEvent): void => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      for (const id of DOCK_IDS) {
        const el = dockEls.current[id];
        const inside = el !== null && el.contains(target);
        if (!inside && dockPeekRef.current[id]) {
          clearDockTimer(id);
          setDockPeek((p) => (p[id] ? { ...p, [id]: false } : p));
        }
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [clearDockTimer]);

  // Cancel any pending peek/hide timers on unmount.
  useEffect(
    () => () => {
      for (const id of DOCK_IDS) {
        const timer = dockTimers.current[id];
        if (timer !== null) clearTimeout(timer);
      }
    },
    [],
  );

  // R6: the statusbar notice is transient (auto-clears; no toast system).
  useEffect(() => {
    if (!settingsNotice) return;
    const timer = setTimeout(() => setSettingsNotice(false), 5000);
    return () => clearTimeout(timer);
  }, [settingsNotice]);
  const [watching, setWatching] = useState(false);
  /** 1 s tick — drives the "updated Xs ago" statusline and pod ages. */
  const [now, setNow] = useState(() => Date.now());
  /** CS-17 Step B: bumped by Refresh / `r` → manual usage refresh (1 s floor). */
  const [usageRefreshToken, setUsageRefreshToken] = useState(0);

  const pickerCell = useRef<HTMLDivElement>(null);
  const podsViewRef = useRef<HTMLDivElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  /** Open subscriptions — ONE for a single scope, one PER namespace for a subset. */
  const subsRef = useRef<WatchSubscription[]>([]);
  /** Bumps on every (re)connect attempt — invalidates stale in-flight results. */
  const seq = useRef(0);
  /** Guards concurrent `startWatch` calls (only the latest wins). */
  const watchToken = useRef(0);
  /** Serializes `startWatch` runs (one open/close run in flight — M1). */
  const watchChain = useRef<Promise<void>>(Promise.resolve());
  /**
   * CS-06b-2b (D2, security review LOW): closes started OUTSIDE a run
   * (`stopWatch`, the merged-tooLarge effect, unmount) stay here until they
   * settle; every run awaits them before opening anything. A ref (not
   * `watchChain`) because a "Load anyway" run may already be queued ahead of
   * the close, and a ref survives StrictMode cleanup → remount.
   */
  const closingRef = useRef<Set<Promise<void>>>(new Set());
  /**
   * CS-06b-2b (D5): the last (liveId, watchEpoch, route) the subscription
   * effect applied — the effect skips when all three are unchanged, so
   * Enter/Esc/header clicks (which store the route themselves) never
   * double-apply.
   */
  const lastAppliedRef = useRef<{ liveId: string | null; epoch: number; route: string; namespace: string }>({
    liveId: null,
    epoch: -1,
    route: "",
    namespace: "",
  });
  /**
   * CS-06b-2a: while a subset run is opening, the multi store does not know
   * the new subscription ids yet — `api.ts` replays early batches BEFORE
   * `watchPods` resolves, so `onBatch` buffers them here and the run replays
   * them into the store right after `subscribeMulti`. CS-06b-2c-1 (D-S4, L1):
   * the buffer is BOUNDED by the merged memory cap (`bufferPending`) — an
   * overflow drops the batches and freezes the warning count.
   */
  const multiOpeningRef = useRef(false);
  const multiPendingRef = useRef<PendingBuffer>(EMPTY_PENDING);
  /** Latest applied AST / allowLarge for callbacks that must not go stale. */
  const appliedAstRef = useRef<FilterAst>(EMPTY_FILTER);
  const allowLargeRef = useRef(false);

  const mock = isMockMode();

  // ---- shell-derived state (B99: one source for badges AND liveness) -------
  const windowClusterId = pinned?.id ?? null;
  /** CS-37 (37-3a): effective safe state of THIS window's cluster. */
  const safeContext = pinned?.contextName ?? null;
  const safeState = safeStateFor(safeList, safeContext);
  const windowSafe = isContextSafe(safeList, safeContext);
  // CS-48 48-3: RBAC check for the focused Node inspector's cordon/drain icons (same `opsAccess`
  // as `NodeActions`; a failed check stays fail-open, the server decides).
  const focusedNodeName = (() => {
    const f = focusedActivity(shell);
    if (f === null || f.kind !== "inspector") return null;
    const p = parseObjectTarget(f.target);
    return p !== null && p.gvr === "v1/nodes" ? p.name : null;
  })();
  const nodeAccessKey = windowClusterId !== null && focusedNodeName !== null ? `${windowClusterId}\u0000${focusedNodeName}` : null;
  const [nodeAccess, setNodeAccess] = useState<{ key: string; access: OpsAccess | null }>({ key: "", access: null });
  useEffect(() => {
    if (nodeAccessKey === null || windowClusterId === null || focusedNodeName === null || mock) return;
    let alive = true;
    opsAccess(windowClusterId, nodeTarget(focusedNodeName)).then(
      (access) => {
        if (alive) setNodeAccess({ key: nodeAccessKey, access });
      },
      () => {
        if (alive) setNodeAccess({ key: nodeAccessKey, access: null });
      },
    );
    return () => {
      alive = false;
    };
  }, [nodeAccessKey, windowClusterId, focusedNodeName, mock]);
  /** Write through the adapter, then re-read (the change event also fires). */
  const setSafeFlag = async (contextName: string, safe: boolean | null): Promise<void> => {
    await safeClusterSet(contextName, safe);
    await safeClusterStore.refresh();
  };
  const setSafeAutoDetect = async (enabled: boolean): Promise<void> => {
    await safeClusterSetAutoDetect(enabled);
    await safeClusterStore.refresh();
  };
  /** Titlebar toggle / tab menu: plain toggle, records manual on / manual off. */
  const toggleWindowSafe = (): void => {
    if (safeContext === null) return;
    void setSafeFlag(safeContext, !windowSafe).catch(() => undefined);
  };
  /** CS-37 (37-3b): the reason-line / notice link → Settings › Clusters (same command as the status item). */
  const openClusters = (): void => {
    registryRef.current?.dispatch(
      { id: "settings.openClusters", args: {}, source: "menu" },
      whenContextOf(document.activeElement),
    );
  };
  const liveId = liveWorkloadsId(shell, windowClusterId);
  const liveActivity = liveId === null ? null : (shell.activities[liveId] ?? null);
  /** CS-06b-2b (D5): the live tab's stored route ("" when it has none). */
  const liveRoute = liveActivity?.route ?? "";
  /** CS-43: the live tab's pin; an in-place `setNamespace` must resubscribe. */
  const liveNs = liveActivity?.namespace ?? "";
  /** Latest values for the subscription effect / async callbacks. */
  const liveActivityRef = useRef<Activity | null>(null);
  liveActivityRef.current = liveActivity;
  const pinnedRef = useRef<ClusterDto | null>(null);
  pinnedRef.current = pinned;
  /**
   * CS-27 (R-27-a): the window's sticky "current namespace" — the namespace
   * of the most recently active NAMESPACED list tab of the bound cluster
   * (all zones; `"*"` kept), else the context default. Only the namespace of
   * NEW tabs reads it (`onNavOpen`, `view.showWorkloads`/`view.showResource`
   * without an explicit namespace, terminals, palette hint); the live Pods
   * tab keeps its own pin for scope label/columns/statusline/subscription.
   * `isNamespaced` comes from the sidebar's discovery index (no new IPC);
   * an unknown gvr answers `false` and never becomes sticky.
   */
  const isNamespaced = useCallback(
    (gvr: string): boolean => navKindIndex?.byKey.get(gvr)?.info.namespaced ?? false,
    [navKindIndex],
  );
  /** CS-43: latest kind index for command handlers (cluster-scoped pin, scope gate). */
  const navKindIndexRef = useRef(navKindIndex);
  navKindIndexRef.current = navKindIndex;
  /**
   * cs-ui-q4 q4-2: last-known namespace scope per cluster. A cluster-scoped list
   * (Nodes, Namespaces) replaces the unpinned namespaced preview tab, so
   * `stickyNamespace` returns null; without this the scope would reset to the
   * context default. Written only from a real sticky value (idempotent).
   */
  const lastScopeRef = useRef<Map<string, string>>(new Map());
  const stickyScope = stickyNamespace(shell, windowClusterId, isNamespaced);
  if (windowClusterId !== null && stickyScope !== null) {
    lastScopeRef.current.set(windowClusterId, stickyScope);
  }
  const currentNamespace =
    stickyScope ??
    (windowClusterId === null ? undefined : lastScopeRef.current.get(windowClusterId)) ??
    pinned?.defaultNamespace ??
    "";
  /** Latest value for command handlers / async callbacks (like liveActivityRef). */
  const currentNamespaceRef = useRef(currentNamespace);
  currentNamespaceRef.current = currentNamespace;
  /**
   * CS-53 (design §1a item 2): Helm open-or-activate. One `main` helm tab per
   * (cluster, namespace) found by `findHelmTab` whatever its target — a plain
   * `open` would add a second tab (the dedupe key includes the target). `newTab`
   * always appends. Returns the tab id, or `null` when no cluster is connected.
   */
  const openHelmTab = useCallback(
    (newTab: boolean): string | null => {
      const cluster = pinnedRef.current;
      if (cluster === null) return null;
      const cur = currentNamespaceRef.current;
      const namespace = cur === "" ? ALL_NAMESPACES : cur;
      const existing = findHelmTab(shellRef.current, cluster.id, namespace);
      if (existing !== null && !newTab) {
        dispatchShell({ type: "focus", id: existing });
        return existing;
      }
      dispatchShell({ type: "open", request: { kind: "helm", clusterId: cluster.id, namespace, target: "" }, newTab });
      return focusedActivity(shellRef.current)?.id ?? null;
    },
    [dispatchShell],
  );
  /** CS-53 (design §5): rollback/uninstall entry — see the command table. */
  const helmReleaseCommand = (): CommandOutcome => {
    if (pinnedRef.current === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
    setTopologyOpen(false);
    setApplyDocs((a) => ({ ...a, open: false }));
    const active = activeOf(shellRef.current, "main");
    if (active !== null && active.kind === "helm" && active.target.startsWith("release/")) {
      dispatchShell({ type: "focus", id: active.id });
      let tries = 0;
      const focusInspector = (): void => {
        const root = document.querySelector<HTMLElement>('[data-testid="helm-inspector"]');
        if (root === null) {
          if (tries++ < 20) requestAnimationFrame(focusInspector);
          return;
        }
        const el = root.querySelector<HTMLElement>('[role="tab"][tabindex="0"]') ?? root;
        if (el === root && !root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
        el.focus();
      };
      requestAnimationFrame(focusInspector);
      return { ok: true };
    }
    openHelmTab(false);
    return { ok: false, code: "unavailable", message: "Select a release first" };
  };
  /**
   * CS-06b-2a (design wiring 4/9): a subset `-n a,b,c` renders the MERGED
   * view of its per-namespace watches; every other scope renders the single
   * CS-06 store. Same derived-render code for both (status line, skeleton,
   * stale, warnings). `liveRef` (palette cache) always sees the rendered view.
   */
  const subsetMode = appliedAst.scope?.kind === "namespaces";
  const multiResult = subsetMode ? multiView(multi, { allowLarge: allowLargeRef.current }) : null;
  const liveView = multiResult !== null ? multiResult.live : live;
  const nsFailures = multiResult !== null ? multiResult.failures : [];
  /** Latest live rows for the palette's pods cache (read at call time). */
  const liveRef = useRef<LiveState>(liveView);
  liveRef.current = liveView;
  /**
   * CS-30 D6: the live-cache gate for terminal name links — `ns/name` of
   * every committed pod in the rendered watch view. Only the pods watch
   * cache is lifted here; resource-table caches are not (a link to a
   * non-pod kind simply stays inert until its cache is lifted too).
   */
  const terminalKnownNames = useMemo(() => {
    const names = new Set<string>();
    for (const entry of rowsOf(liveView)) names.add(`${entry.row.namespace}/${entry.row.name}`);
    return names;
  }, [liveView]);

  /**
   * CS-16b (design §App wiring 6): ONE object list for the palette. Pods
   * come from the live watch cache when the live tab of the SAME cluster
   * covers the scope (`*` covers any; a namespace tab only that namespace,
   * never `-A`) — 0 requests. Every other kind is ONE `resource_list_table`
   * page of `GOTO_PAGE_LIMIT` rows. A page of another cluster/gvr, or one
   * arriving after the window switched cluster, is rejected as stale.
   */
  const loadObjects = useCallback((request: ObjectListRequest): Promise<ObjectList> => {
    const cluster = pinnedRef.current;
    if (cluster === null) return Promise.reject({ reason: "no cluster connected" });
    const clusterId = cluster.id;
    if (request.gvr === PODS_TARGET) {
      const liveTab = liveActivityRef.current;
      if (
        liveTab !== null &&
        liveTab.clusterId === clusterId &&
        (liveTab.namespace === ALL_NAMESPACES ||
          (!request.allNamespaces && request.namespace === liveTab.namespace))
      ) {
        const rows = rowsOf(liveRef.current).map((e) => ({
          ...e.row,
          // Watch rows are the Deserialize variant (ageSecs/ip/node optional);
          // objectsFromPods takes the Serialize shape and reads only
          // name/namespace/status — normalize the unused optional fields.
          ageSecs: e.row.ageSecs ?? null,
          ip: e.row.ip ?? null,
          node: e.row.node ?? null,
        }));
        return Promise.resolve(objectsFromPods(rows, request.allNamespaces ? null : request.namespace));
      }
    }
    const gvr = parseGvrKey(request.gvr);
    if (gvr === null) return Promise.reject({ reason: "invalid resource type" });
    return listResourceTable({
      clusterId,
      group: gvr.group,
      version: gvr.version,
      resource: gvr.resource,
      namespace: request.namespace,
      allNamespaces: request.allNamespaces,
      labelSelector: null,
      fieldSelector: null,
      limit: GOTO_PAGE_LIMIT,
      continueToken: null,
    }).then((page) => {
      if (pinnedRef.current?.id !== clusterId) {
        return Promise.reject({ reason: "stale response" });
      }
      const list = objectsFromTablePage(page, { clusterId, gvr: request.gvr });
      if (list === null) return Promise.reject({ reason: "stale response" });
      return list;
    });
  }, []);

  const refreshContexts = useCallback(() => {
    listContexts()
      .then((list) => {
        setContexts(list);
        setViewError(null);
      })
      .catch((err: unknown) => {
        // S3 — empty:no-kubeconfig / error:config on contexts load.
        setViewError({ surface: "contexts", err });
      });
  }, []);

  /** CS-36: read the sources again; never starts a second load while one is pending. */
  const loadSources = useCallback(() => {
    if (sourcesPending.current) return;
    sourcesPending.current = true;
    setSourcesLoading(true);
    Promise.resolve()
      .then(() => getKubeconfigSources())
      .then((view) => {
        setSourcesView(view);
        setSourcesFailed(false);
      })
      .catch(() => setSourcesFailed(true))
      .finally(() => {
        sourcesPending.current = false;
        setSourcesLoading(false);
      });
  }, []);

  const reloadContexts = useCallback(() => {
    refreshContexts();
    loadSources();
  }, [refreshContexts, loadSources]);

  // CS-36: the window regains focus ⇒ read the files again (a pending load is never doubled).
  useEffect(() => {
    const onFocus = (): void => {
      if (!sourcesPending.current) reloadContexts();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [reloadContexts]);

  // CS-36: after each command the view is the command's result; the contexts follow.
  const storeSourcesView = useCallback(
    (view: KubeconfigSourcesView): void => {
      setSourcesView(view);
      setSourcesFailed(false);
      refreshContexts();
    },
    [refreshContexts],
  );

  // CS-36: contexts of a source that stopped being readable stay in the picker, disabled.
  useEffect(() => {
    if (contexts === null || sourcesView === null) return;
    const merged = withUnavailable(
      previousContexts.current.map(toSourceContext),
      contexts.map(toSourceContext),
      sourcesView.reports,
    );
    const byName = new Map([...previousContexts.current, ...contexts].map((c) => [c.name, c]));
    const carried = merged
      .filter((m) => m.unavailable)
      .flatMap((m) => {
        const c = byName.get(m.name);
        return c === undefined ? [] : [{ ...c, current: false }];
      });
    previousContexts.current = [...contexts, ...carried];
    setCarriedContexts(carried);
  }, [contexts, sourcesView]);

  /** CS-36: picker labels and trust/availability; absent until the sources are known. */
  const pickerSources = useMemo(() => {
    if (sourcesView === null) return undefined;
    const availability = new Map<string, ContextAvailability>(
      sourcesView.contextMeta.map((m) => [
        m.name,
        contextAvailability({ name: m.name, needsTrust: m.needsTrust, unavailable: m.unavailable }),
      ]),
    );
    for (const c of carriedContexts) availability.set(c.name, "unavailable");
    return {
      labels: sourceLabels(sourcesView.reports.flatMap((r) => [r.path, ...r.files.map((f) => f.path)])),
      extraFiles: extraFilePaths(sourcesView.reports),
      availability,
    };
  }, [sourcesView, carriedContexts]);

  useEffect(() => {
    reloadContexts();
    appInfo()
      .then(setInfo)
      .catch(() => {
        // Statusbar falls back to plain "k8x" — app_info is infallible by
        // contract; this only guards a broken IPC transport.
      });
  }, [reloadContexts]);

  // CS-18b: 1 s countdown tick, only while the auth-wait banner is shown.
  const authWaitShown = authWait?.shown === true;
  useEffect(() => {
    if (!authWaitShown) return undefined;
    setAuthNow(Date.now());
    const timer = setInterval(() => setAuthNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [authWaitShown]);

  // CS-18b: drop a pending grace timer on unmount.
  useEffect(() => {
    return () => {
      if (graceTimer.current !== null) clearTimeout(graceTimer.current);
    };
  }, []);

  // 1 s tick for freshness + ages (UXR-19); stops nothing, just re-renders.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  /** Best-effort sequential close of a subscription set, tracked until it
   *  settles (CS-06b-2b D2) — the next run awaits every pending close. */
  const trackClose = useCallback((subs: readonly WatchSubscription[]) => {
    if (subs.length === 0) return;
    const closing = unwatchAll(subs);
    closingRef.current.add(closing);
    const settled = () => {
      closingRef.current.delete(closing);
    };
    void closing.then(settled, settled);
  }, []);

  // Unwatch on unmount (B91/UXR-1 cleanup).
  useEffect(() => {
    return () => {
      // Invalidate any in-flight startWatch so a late `watchPods` result is
      // unwatched instead of stored (security review CS-18a L3).
      watchToken.current += 1;
      const subs = subsRef.current;
      subsRef.current = [];
      trackClose(subs);
    };
  }, [trackClose]);

  const onBatch = useCallback((batch: WatchBatch) => {
    const now = Date.now();
    dispatch({ type: "batch", batch, now });
    // CS-06b-2a (design wiring 9): every batch goes to BOTH stores — each
    // drops subscriptions it does not own. While a subset run is opening,
    // the multi store cannot route the new ids yet → buffer (see refs above).
    // CS-06b-2b: the live allowLarge decides the merged-cap view options.
    // CS-06b-2c-1 (D-S4): the buffer is bounded by the merged memory cap.
    if (multiOpeningRef.current) multiPendingRef.current = bufferPending(multiPendingRef.current, batch);
    else dispatchMulti({ type: "batch", batch, now, view: { allowLarge: allowLargeRef.current } });
  }, []);

  /**
   * Open (or re-open) the live subscription(s) for the live activity with
   * the server part of `ast`. Unwatches EVERY previous subscription first;
   * a subset opens one watch per namespace SEQUENTIALLY (design §DECISION
   * UXR-12). A synchronous `watchPods` failure becomes a `pods`-surface view
   * error — for a subset only when EVERY namespace was rejected; a partial
   * failure is isolated per namespace (`ns-failures`, design wiring 3/6).
   */
  const startWatch = useCallback(
    (activity: Activity, ast: FilterAst, allowLarge: boolean): Promise<void> => {
      const token = ++watchToken.current;
      // Serialized (security review CS-18a M1): at most one open/close run in
      // flight; a call superseded while queued or while unwatching never
      // reaches the server, so rapid liveId flips cannot stack watches up to
      // the per-cluster cap.
      const run = async (): Promise<void> => {
        if (token !== watchToken.current) return; // superseded while queued
        // CS-06b-2b (D2): await every close started outside a run BEFORE
        // opening anything — the per-cluster cap is never hit by
        // not-yet-closed watches. CS-06b-2c-1 (D-S5, Info): the wait is
        // BOUNDED (CLOSE_WAIT_TIMEOUT_MS) — a hung `unwatch` never blocks the
        // next run forever; closes added while waiting are awaited too, and
        // on expiry the hung closes are abandoned and the run proceeds.
        const waited = await awaitPendingCloses(closingRef.current, () => token === watchToken.current);
        if (waited === "superseded" || token !== watchToken.current) return;
        const prev = subsRef.current;
        subsRef.current = [];
        await unwatchAll(prev);
        if (token !== watchToken.current) return; // superseded while unwatching
        const subset = ast.scope?.kind === "namespaces";
        const argsList = buildArgsList(activity, ast, allowLarge);
        setWatching(true);
        if (subset) multiOpeningRef.current = true;
        const runSubs: WatchSubscription[] = [];
        const opens: NsOpen[] = [];
        try {
          for (const args of argsList) {
            if (token !== watchToken.current) {
              // Superseded mid-open: close every watch THIS run opened and
              // never request the remaining namespaces.
              await unwatchAll(runSubs);
              if (subsRef.current === runSubs) subsRef.current = [];
              return;
            }
            try {
              const sub = await watchPods(args, onBatch);
              if (token !== watchToken.current) {
                // A newer startWatch superseded this one — drop the stale sub
                // plus everything this run already opened.
                await unwatchAll([sub, ...runSubs]);
                if (subsRef.current === runSubs) subsRef.current = [];
                return;
              }
              runSubs.push(sub);
              subsRef.current = runSubs;
              if (subset) {
                opens.push({ namespace: args.namespace ?? "", subscriptionId: sub.subscriptionId });
              }
            } catch (err) {
              if (token !== watchToken.current) {
                await unwatchAll(runSubs);
                if (subsRef.current === runSubs) subsRef.current = [];
                return;
              }
              if (!subset) throw err; // single watch: existing view-error path
              // Synchronous rejection (cap, RBAC, …) → an isolated failed part.
              opens.push({ namespace: args.namespace ?? "", error: err as IpcError });
            }
          }
          if (subset) {
            dispatchMulti({ type: "subscribeMulti", clusterId: activity.clusterId, opened: opens });
            dispatch({ type: "reset" });
            // Replay batches that arrived before the multi store knew the ids
            // (CS-06b-2b: with THIS run's allowLarge — the replay path must
            // collapse too). CS-06b-2c-1 (D-S4, L1): on overflow the stored
            // batches are already dropped — collapse every part with the
            // frozen count (limit as multiView rule 1); the existing tooLarge
            // effect then closes every watch.
            const buf = multiPendingRef.current;
            multiPendingRef.current = EMPTY_PENDING;
            if (buf.overflow) {
              dispatchMulti({
                type: "forceCollapse",
                collapsed: {
                  count: buf.rows,
                  limit: allowLarge ? MERGED_HARD_MAX_ROWS : MERGED_LARGE_LIST_THRESHOLD,
                },
              });
            }
            for (const batch of buf.batches) {
              dispatchMulti({ type: "batch", batch, now: Date.now(), view: { allowLarge } });
            }
            if (opens.length > 0 && opens.every((o) => "error" in o)) {
              // Every namespace rejected → the existing whole-view error path
              // with the FIRST error (the merged view is all-failed too).
              const first = opens[0];
              if ("error" in first) throw first.error;
            }
          } else {
            // Single scope: the subset store is emptied (it owns nothing now).
            dispatchMulti({ type: "subscribeMulti", clusterId: activity.clusterId, opened: [] });
            dispatch({
              type: "subscribe",
              clusterId: activity.clusterId,
              subscriptionId: runSubs[0].subscriptionId,
            });
          }
          setViewError(null);
          setDisconnected(null);
        } catch (err) {
          if (token !== watchToken.current) return;
          const contextName = pinnedRef.current?.contextName ?? activity.clusterId;
          const view: ViewError = { surface: "pods", err, contextName };
          setViewError(view);
          if (isConnectionLevel(err)) {
            setDisconnected({
              context: contextName,
              reason: describeViewError(view).lines[0] ?? contextName,
            });
          }
        } finally {
          multiOpeningRef.current = false;
          multiPendingRef.current = EMPTY_PENDING;
          if (token === watchToken.current) setWatching(false);
        }
      };
      const next = watchChain.current.then(run, run);
      watchChain.current = next.catch(() => undefined);
      return next;
    },
    [onBatch],
  );

  /** Stop the current subscription(s) (liveId became null — B92). */
  const stopWatch = useCallback(() => {
    watchToken.current += 1; // invalidate any in-flight startWatch
    const prev = subsRef.current;
    subsRef.current = [];
    setWatching(false);
    // CS-06b-2b (D2): tracked, so the next run awaits these closes.
    trackClose(prev);
  }, [trackClose]);

  /**
   * B92 — the ONE subscription effect, keyed on `liveId` + `watchEpoch` + the
   * live tab's route (CS-06b-2b D5, supersedes Q4 for tabs that HAD a filter).
   * It skips when all three equal the last applied ones (Enter/Esc/header
   * clicks store the route themselves — never double-apply). Otherwise the
   * stored route is decoded through `routeToFilter` (UNTRUSTED path; failure
   * → empty filter) and applied with `allowLarge: false`; a tab without a
   * route starts empty. Reconnect (watchEpoch) re-applies the stored route.
   * `liveId === null` → unwatch, subscribe nothing.
   */
  useEffect(() => {
    const last = lastAppliedRef.current;
    if (last.liveId === liveId && last.epoch === watchEpoch && last.route === liveRoute && last.namespace === liveNs) {
      return;
    }
    const activity = liveActivityRef.current;
    if (liveId === null || activity === null) {
      appliedAstRef.current = EMPTY_FILTER;
      allowLargeRef.current = false;
      setAppliedAst(EMPTY_FILTER);
      setAppliedText("");
      lastAppliedRef.current = { liveId, epoch: watchEpoch, route: liveRoute, namespace: liveNs };
      stopWatch();
      return;
    }
    const decoded = routeToFilter(liveRoute);
    const ast = decoded.ok ? decoded.ast : EMPTY_FILTER;
    const text = decoded.ok ? decoded.text : "";
    appliedAstRef.current = ast;
    allowLargeRef.current = false;
    setAppliedAst(ast);
    setAppliedText(text);
    lastAppliedRef.current = { liveId, epoch: watchEpoch, route: liveRoute, namespace: liveNs };
    void startWatch(activity, ast, false);
  }, [liveId, watchEpoch, liveRoute, liveNs, startWatch, stopWatch]);

  /**
   * CS-06b-2a (design wiring 4): a MERGED `tooLarge` view unwatches EVERY
   * part once — no namespace keeps streaming behind the warning. The token
   * is NOT bumped: a queued "Load anyway" run must survive and reopen every
   * namespace with `allowLarge: true`. CS-06b-2b (D1): the reducer already
   * collapsed the parts to count-only placeholders (the warning count is
   * frozen); this effect only issues the closes — tracked (D2) so the next
   * run awaits them.
   */
  useEffect(() => {
    if (appliedAst.scope?.kind !== "namespaces") return;
    // A run mid-open owns subsRef (its batches are buffered, the multi state
    // cannot change) — only the settled merged view may close watches.
    if (multiOpeningRef.current) return;
    const view = multiView(multi, { allowLarge: allowLargeRef.current });
    if (view.live.status.state !== "tooLarge") return;
    const subs = subsRef.current;
    subsRef.current = [];
    trackClose(subs);
  }, [appliedAst, multi, trackClose]);

  /**
   * B98 — banner version lifecycle: fetch on every window-cluster change;
   * the cleanup flag drops late results of a previous cluster (a slow A
   * response must never overwrite B's banner).
   */
  useEffect(() => {
    const clusterId = pinned?.id;
    if (clusterId === undefined) return;
    let active = true;
    setVersionOf({ clusterId, version: { state: "loading" } });
    serverVersion(clusterId).then(
      (v) => {
        if (active) setVersionOf({ clusterId, version: { state: "ok", gitVersion: v.gitVersion } });
      },
      (err: unknown) => {
        if (active) setVersionOf({ clusterId, version: { state: "err", reason: versionReason(err) } });
      },
    );
    return () => {
      active = false;
    };
  }, [pinned?.id]);

  /**
   * CS-21-1 (design wiring 1): the sidebar tree comes from the SAME
   * `discoverResources` the palette/goto uses (Rust keeps its own discovery
   * cache — no new IPC). One load per window cluster; the cleanup flag drops
   * late results of a previous cluster. Failure ⇒ empty tree (the palette
   * still surfaces the discovery error).
   */
  useEffect(() => {
    const clusterId = pinned?.id;
    if (clusterId === undefined) {
      setNavKindIndex(null);
      return;
    }
    let active = true;
    discoverResources(clusterId).then(
      (discovery) => {
        if (active) setNavKindIndex(buildKindIndex(discovery));
      },
      () => {
        if (active) setNavKindIndex(null);
      },
    );
    return () => {
      active = false;
    };
  }, [pinned?.id]);

  /** CS-21-1 (design wiring 4): highlight the main zone's active tab and
   *  reveal its group (manual collapse of other groups is preserved). */
  const navTree = useMemo(() => buildNavTree(navKindIndex), [navKindIndex]);
  const activeNav = activeNavId(activeOf(shell, "main"));
  useEffect(() => {
    if (activeNav === null) return;
    setNavState((s) => revealItem(s, navTree, activeNav));
  }, [activeNav, navTree]);

  /**
   * CS-16a when-context: focus facts of the event target + current app facts
   * (design §when.ts). Reads refs only — safe for the once-registered window
   * listener and for handlers dispatched later. CS-10a: `terminalFocus` =
   * target inside `.terminal-view`; while true, xterm's helper textarea must
   * NOT count as an input (`inputFocus`/`tableFocus` forced false) so shell
   * chords pass through. `editorFocus` stays false until CS-09;
   * `clusterEnv`/`aiEnabled` are unset (missing ⇒ false).
   */
  const whenContextOf = useCallback((target: EventTarget | null): WhenContext => {
    const shellNow = shellRef.current;
    const facts = focusFacts(target);
    // CS-23-4: also treat any xterm host as terminal (readline passthrough for
    // Ctrl+Shift+N); real terminals always sit inside `.terminal-view` too.
    const terminalFocus =
      terminalFocusOf(target) || (target instanceof Element && target.closest(".xterm") !== null);
    return {
      ...facts,
      inputFocus: terminalFocus ? false : facts.inputFocus,
      tableFocus: terminalFocus ? false : facts.tableFocus,
      terminalFocus,
      editorFocus: false,
      paletteOpen: overlayRef.current !== null,
      clusterConnected: pinnedRef.current !== null,
      hasTabs: Object.keys(shellNow.activities).length > 0,
      activeActivityKind: activeOf(shellNow, "main")?.kind ?? "",
      focusedActivityKind: focusedActivity(shellNow)?.kind ?? "",
      isMac: IS_MAC,
    };
  }, []);

  /** Close the overlay and return focus to its owner (design wiring 4). */
  const closeOverlay = useCallback(() => {
    setOverlay(null);
    const owner = restoreFocusRef.current;
    restoreFocusRef.current = null;
    owner?.focus();
  }, []);

  /** Remember the focus owner once per overlay "session" (palette reopen
   *  and palette → cheat-sheet keep the original owner). */
  const rememberFocusOwner = useCallback(() => {
    if (restoreFocusRef.current === null) {
      restoreFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
  }, []);

  /** Open (or reopen with new text) the palette; `focus` = facts at open,
   *  `scope` = the breadcrumb level being changed (CS-16b, null = none). */
  const openPalette = useCallback(
    (text: string, focus: FocusFacts, scope: PaletteScope | null = null) => {
      rememberFocusOwner();
      overlaySeq.current += 1;
      setOverlay({ kind: "palette", text, focus, scope, seq: overlaySeq.current });
    },
    [rememberFocusOwner],
  );

  /**
   * CS-30 30-3: resolve a chip/link resource token (verbatim from the
   * detected intent) to a gvr key. Pod aliases need no discovery; every
   * other token goes through the sidebar's kind index. `null` = unresolved.
   */
  const resolveChipGvr = useCallback(
    (token: string): string | null => {
      if (POD_ALIASES.includes(token)) return "v1/pods";
      if (navKindIndex === null) return null;
      return resolveResource(navKindIndex, token)[0]?.key ?? null;
    },
    [navKindIndex],
  );

  /** CS-30: chip click / Enter / Space — navigate, never a PTY write (D4). */
  const onTerminalNavigate = useCallback(
    (target: ChipTarget) => {
      const ctx = whenContextOf(document.activeElement);
      if (target.kind === "logs") {
        if (target.name !== null && target.namespace !== null) {
          registry.dispatch(
            { id: "resource.logs", args: { namespace: target.namespace, name: target.name }, source: "menu" },
            ctx,
          );
        } else {
          // Selector logs (or no namespace): open the pods list to pick one.
          const namespace = target.namespace === null ? ALL_NAMESPACES : target.namespace;
          registry.dispatch({ id: "view.showWorkloads", args: { namespace }, source: "menu" }, ctx);
        }
        return;
      }
      const gvr = resolveChipGvr(target.resource);
      if (gvr === null) {
        // Unresolved kind: hand the token to the palette's `:` mode.
        openPalette(`:${target.resource}`, focusFacts(document.activeElement));
        return;
      }
      if (target.kind === "object") {
        const namespaced = navKindIndex?.byKey.get(gvr)?.info.namespaced ?? true;
        if (!namespaced) {
          registry.dispatch(
            { id: "resource.openInspector", args: { gvr, name: target.name }, source: "menu" },
            ctx,
          );
        } else if (target.namespace === null) {
          registry.dispatch(
            { id: "view.showResource", args: { gvr, namespace: ALL_NAMESPACES, select: target.name }, source: "menu" },
            ctx,
          );
        } else {
          registry.dispatch(
            { id: "resource.openInspector", args: { gvr, namespace: target.namespace, name: target.name }, source: "menu" },
            ctx,
          );
        }
        return;
      }
      const namespace = target.namespace === null ? ALL_NAMESPACES : target.namespace;
      if (gvr === "v1/pods") {
        registry.dispatch({ id: "view.showWorkloads", args: { namespace }, source: "menu" }, ctx);
      } else {
        registry.dispatch({ id: "view.showResource", args: { gvr, namespace }, source: "menu" }, ctx);
      }
    },
    [registry, whenContextOf, resolveChipGvr, openPalette, navKindIndex],
  );

  /** CS-30: Ctrl/Cmd+click on a linked name → the object's Inspector (D6). */
  const onTerminalOpenObject = useCallback(
    (ref: { resource: string; namespace: string | null; name: string }) => {
      const ctx = whenContextOf(document.activeElement);
      const gvr = resolveChipGvr(ref.resource);
      if (gvr === null) {
        openPalette(`:${ref.resource}`, focusFacts(document.activeElement));
        return;
      }
      const namespaced = navKindIndex?.byKey.get(gvr)?.info.namespaced ?? true;
      if (!namespaced) {
        registry.dispatch({ id: "resource.openInspector", args: { gvr, name: ref.name }, source: "menu" }, ctx);
      } else if (ref.namespace === null) {
        registry.dispatch(
          { id: "view.showResource", args: { gvr, namespace: ALL_NAMESPACES, select: ref.name }, source: "menu" },
          ctx,
        );
      } else {
        registry.dispatch(
          { id: "resource.openInspector", args: { gvr, namespace: ref.namespace, name: ref.name }, source: "menu" },
          ctx,
        );
      }
    },
    [registry, whenContextOf, resolveChipGvr, openPalette, navKindIndex],
  );

  /** CS-16b: Ctrl/Cmd+Enter in the palette — pin/unpin the active request
   *  for the window's cluster (in-session only). */
  const onPaletteTogglePin = useCallback((request: PaletteRequest) => {
    const cluster = pinnedRef.current;
    if (cluster === null) return;
    const entry = recentEntryOf(request, cluster.id);
    if (entry !== null) setRecentState((s) => togglePinned(s, entry));
  }, []);

  /** Open the cheat-sheet with the when-context captured at dispatch time. */
  const openCheatSheet = useCallback(
    (ctx: WhenContext) => {
      rememberFocusOwner();
      setOverlay({ kind: "cheatsheet", ctx });
    },
    [rememberFocusOwner],
  );

  /**
   * CS-07 (design §4.3, D10): open the Settings overlay — works with or
   * without a cluster. Remembers the focus owner (restored by closeOverlay),
   * clears a stale write error (ui-ux Q-U7) and re-fetches the file so a hand
   * edit shows up (D12/B50); a failed re-fetch keeps the current snapshot.
   */
  const openSettings = useCallback(() => {
    rememberFocusOwner();
    setSettingsError(null);
    setSettingsSection(undefined);
    setOverlay({ kind: "settings" });
    // Ordered refetch (L1): a stale result never overwrites a newer write
    // or broadcast that lands while the file is being read.
    fetchSettings();
  }, [rememberFocusOwner, fetchSettings]);

  /** CS-36 first run: open Settings at Kubeconfig sources (focus lands on the path field). */
  const openKubeconfigSettings = useCallback(() => {
    openSettings();
    setSettingsSection("kubeconfig");
  }, [openSettings]);

  /** Panel write: snapshot = result, error cleared; reject ⇒ message text. */
  const onSettingsChange = useCallback((patch: SettingsPatch) => {
    setSettings(patch)
      .then((snapshot) => {
        applySettings(snapshot);
        setSettingsError(null);
      })
      .catch((err: unknown) => setSettingsError(settingsErrorMessage(err)));
  }, [applySettings]);

  /** Panel reset: same success/error handling as a write. */
  const onSettingsReset = useCallback((keys: SettingKey[]) => {
    resetSettings(keys)
      .then((snapshot) => {
        applySettings(snapshot);
        setSettingsError(null);
      })
      .catch((err: unknown) => setSettingsError(settingsErrorMessage(err)));
  }, [applySettings]);

  /**
   * CS-07 D13 + design-review R6: the pods Density button applies at once
   * (optimistic), then persists `{tableDensity}`. A rejected write keeps the
   * in-memory value for this session and shows the transient statusbar
   * notice "Settings not saved" (the panel shows write errors when open).
   */
  const toggleDensity = useCallback(() => {
    const next = density === "compact" ? "comfortable" : "compact";
    setDensity(next);
    setSettings({ tableDensity: next })
      .then((snapshot) => applySettings(snapshot))
      .catch(() => setSettingsNotice(true));
  }, [density, applySettings]);

  /** Focus facts for a palette opened by a command: the keyboard dispatch's
   *  captured context, or the live focus for palette/menu/agent sources. */
  const focusAtDispatch = useCallback((source: CommandSource): FocusFacts => {
    if (source === "keyboard") {
      const ctx = lastCtxRef.current;
      return { inputFocus: ctx.inputFocus === true, tableFocus: ctx.tableFocus === true };
    }
    return focusFacts(document.activeElement);
  }, []);

  /**
   * CS-16a — the SINGLE window keydown listener (replaces B97; design §App
   * wiring 3). Resolves global keybindings through the registry; a matched
   * binding ALWAYS preventDefault — even when dispatch reports `disabled`
   * (Ctrl+P must not open the print dialog, Alt+← must not reload WebView2).
   * Dispatch errors are silent (no console in the UI). Registered once; all
   * state is read through refs.
   */
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      const chord = chordOf(event);
      if (chord === null) return;
      const ctx = whenContextOf(event.target);
      const binding = resolveKeybinding(DEFAULT_KEYBINDINGS, chord, ctx);
      if (binding === null) return;
      event.preventDefault();
      lastCtxRef.current = ctx;
      registryRef.current?.dispatch(
        { id: binding.command, args: binding.args ?? {}, source: "keyboard" },
        ctx,
      );
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [whenContextOf]);

  /**
   * CS-05 connect flow (unchanged wording/teardown) + a shell step afterwards
   * (B78: `open` a pods tab; B80: `focus` the existing tab — never a new one).
   * The subscription itself starts in the liveId effect, not here.
   */
  const clearGraceTimer = useCallback(() => {
    if (graceTimer.current !== null) {
      clearTimeout(graceTimer.current);
      graceTimer.current = null;
    }
  }, []);

  /** CS-H3 H3-11: set once `flushLayoutSave` exists (declared further down);
   *  returns the settlement of a pending layout save, or null when none. */
  const flushLayoutSaveRef = useRef<(() => Promise<void> | null) | null>(null);

  const connectAnd = useCallback(
    async (name: string, afterConnect: (cluster: ClusterDto) => void) => {
      // A different context was still connecting: stop waiting for it first
      // (same name: Rust supersedes by key; no cancel, so none can race).
      const previous = connectingRef.current;
      if (previous !== null && previous !== name) void cancelConnect(previous);
      const token = ++seq.current;
      // CS-H3 H3-11: write the pending layout save under the OLD binding BEFORE
      // the rebind starts (layout_save reads the binding at save time). It never
      // rejects (failure => saveFailed toast) so the connect is never blocked.
      const settling = flushLayoutSaveRef.current?.() ?? null;
      if (settling !== null) {
        await settling;
        if (token !== seq.current) return;
      }
      clearGraceTimer();
      setAuthWait(null);
      setSelected(name);
      setViewError(null);
      setDisconnected(null);
      setPinned(null);
      connectingRef.current = name;
      setConnecting(name);
      const onProgress = (p: ConnectProgress) => {
        // Same attempt, this context, known phase only (forward-compat).
        if (token !== seq.current || p.context !== name || p.phase !== "awaitingCredentials") {
          return;
        }
        clearGraceTimer();
        setAuthWait({ since: Date.now(), timeoutSecs: p.timeoutSecs, shown: false });
        graceTimer.current = setTimeout(() => {
          graceTimer.current = null;
          if (token !== seq.current) return;
          setAuthNow(Date.now());
          setAuthWait((w) => (w === null ? w : { ...w, shown: true }));
        }, AUTH_WAIT_GRACE_MS);
      };
      try {
        const cluster = await connect(name, onProgress);
        if (token !== seq.current) return;
        clearGraceTimer();
        setAuthWait(null);
        setPinned(cluster);
        afterConnect(cluster);
        setWatchEpoch((n) => n + 1);
        connectingRef.current = null;
        setConnecting(null);
      } catch (err) {
        if (token !== seq.current) return;
        clearGraceTimer();
        setAuthWait(null);
        connectingRef.current = null;
        setConnecting(null);
        if (isRecord(err) && err.kind === "cancelled") {
          // Superseded / window reloaded: quiet return to "No cluster" with
          // the picker back on its placeholder.
          setSelected("");
          return;
        }
        // S9 — connect failed → banner Disconnected + §6 connect wording.
        const view: ViewError = { surface: "connect", err, contextName: name };
        setViewError(view);
        setDisconnected({
          context: name,
          reason: describeViewError(view).lines[0] ?? name,
        });
      }
    },
    [clearGraceTimer],
  );

  /** Cancel button (auth-wait): stop waiting, back to "No cluster" (not an error). */
  const cancelPendingConnect = useCallback(() => {
    const name = connectingRef.current;
    if (name === null) return;
    void cancelConnect(name);
    seq.current += 1; // a late result of the abandoned attempt is ignored
    clearGraceTimer();
    setAuthWait(null);
    connectingRef.current = null;
    setConnecting(null);
    setSelected("");
  }, [clearGraceTimer]);

  /** Picker / Reconnect: connect → open (dedupe) the window's pods tab (B78). */
  const selectContext = useCallback(
    (name: string) =>
      connectAnd(name, (cluster) => {
        dispatchShell({
          type: "open",
          request: {
            kind: "workloads",
            clusterId: cluster.id,
            namespace: cluster.defaultNamespace,
            target: PODS_TARGET,
          },
        });
      }),
    [connectAnd],
  );

  // ---- CS-23-4: per-window cluster binding (design 23-4) --------------------
  /** Shown as `window-error`: IpcError.message for `invalid`, else static text. */
  const [windowError, setWindowError] = useState<string | null>(null);
  /** LOW-2 UI guard: targets with a `window_open` in flight (cleared in finally). */
  const pendingOpens = useRef<Set<string>>(new Set());
  const intentTaken = useRef(false);

  /** `openWindow(target)`; `null` = an empty window. Never throws. */
  const requestWindow = useCallback(async (target: string | null) => {
    const key = target === null ? "\0empty" : target;
    if (pendingOpens.current.has(key)) return;
    pendingOpens.current.add(key);
    setWindowError(null);
    try {
      await openWindow(target);
    } catch (err) {
      setWindowError(
        isRecord(err) && err.kind === "invalid" && typeof err.message === "string"
          ? err.message
          : "Could not open a new window.",
      );
    } finally {
      pendingOpens.current.delete(key);
    }
  }, []);

  /**
   * Picker / `workbench.switchContext`: ONLY these go through the policy
   * (OQ-23-4-2). Reconnect / retry / "Switch window to X" call `connectAnd`
   * directly (explicit intent or same cluster).
   */
  const chooseContext = useCallback(
    (name: string) => {
      const decision = decideClusterSwitch(
        settingsRef.current.values.windowOnClusterSwitch,
        pinnedRef.current?.id ?? null,
        name,
      );
      switch (decision.kind) {
        case "connectInPlace":
        case "rebindInPlace":
          void selectContext(name);
          return;
        case "noop":
          return;
        case "openOrFocusWindow":
          void requestWindow(decision.cluster);
          return;
      }
    },
    [selectContext, requestWindow],
  );

  // Mount: ask Rust once for this window's intent cluster (ref guard keeps it
  // single under StrictMode double effects). Connect in place, never openWindow.
  useEffect(() => {
    if (intentTaken.current) return;
    intentTaken.current = true;
    void takeWindowIntent().then(
      (name) => {
        if (name !== null) void selectContext(name);
      },
      () => undefined,
    );
  }, [selectContext]);

  // ---- CS-31 (31-3): layout load / save / seeds (design §5, LOW-4) ---------
  /** Window role from the layout load; `null` until the first view settles.
   *  A pop-out renders compact chrome and never saves (the owner does). */
  const [layoutRole, setLayoutRole] = useState<LayoutRole | null>(null);
  /** The one layout toast (OQ-25); a newer event replaces it. */
  const [layoutToast, setLayoutToast] = useState<LayoutToast | null>(null);
  /** Reset-layout confirmation (OQ-16): initial focus on Cancel. */
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const resetCancelRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (resetConfirmOpen) resetCancelRef.current?.focus();
  }, [resetConfirmOpen]);
  /** Baseline of the persisted projection for the CURRENT binding (load ≠
   *  change): `null` until the binding's load settles. Deep-equal via JSON. */
  const layoutBaselineRef = useRef<{ cluster: string; json: string } | null>(null);
  /** The pending debounced save: its timer + the projection to write. */
  const layoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const layoutPendingWireRef = useRef<WireLayout | null>(null);
  /** A taken seed waits here until the window binds (a pop-out takes its seed
   *  on mount while still unbound — OQ-20); adopted exactly once. */
  const pendingSeedRef = useRef<WireSeed | null>(null);
  const seedTakenRef = useRef(false);

  /** Apply a layout view (load / reload / reset): role, restore (primary +
   *  bound only), baseline, toast. G2 fix round (MED-1, #46): the restore
   *  replaces ONLY the persisted projection — `mergeRestoredLayout` keeps
   *  every non-persisted activity (unpinned, right zone, other cluster, live
   *  sessions) appended after the restored tabs. MED-2: any pending debounced
   *  save is dropped here too, so an edit made while the IPC was in flight
   *  can never overwrite the applied view. `dispatchShell` advances `shellRef`
   *  synchronously, so the baseline is the projection AFTER the merge — the
   *  load itself never saves. */
  const applyLayoutView = useCallback(
    (view: LayoutView, clusterId: string | null): void => {
      if (layoutTimerRef.current !== null) {
        clearTimeout(layoutTimerRef.current);
        layoutTimerRef.current = null;
      }
      layoutPendingWireRef.current = null;
      setLayoutRole(view.role);
      if (clusterId !== null && view.role === "primary" && view.layout != null) {
        dispatchShell({
          type: "restoreContextLayout",
          state: mergeRestoredLayout(shellRef.current, restoreContextLayout(view.layout, clusterId), clusterId),
        });
      }
      layoutBaselineRef.current =
        clusterId === null
          ? null
          : { cluster: clusterId, json: JSON.stringify(snapshotContextLayout(shellRef.current, clusterId)) };
      if (view.status === "defaulted") setLayoutToast({ kind: "defaulted" });
      else if (view.status === "readOnly") setLayoutToast({ kind: "readOnly" });
      else if (view.dropped > 0) setLayoutToast({ kind: "dropped", count: view.dropped });
      else setLayoutToast(null);
    },
    [dispatchShell],
  );

  /** Write the pending projection now (debounce fire / unmount / beforeunload).
   *  Idempotent: nothing pending → no call. The UI stays authoritative — a
   *  failure is a static toast, never a rollback (design §1). */
  const flushLayoutSave = useCallback((): Promise<void> => {
    if (layoutTimerRef.current !== null) {
      clearTimeout(layoutTimerRef.current);
      layoutTimerRef.current = null;
    }
    const wire = layoutPendingWireRef.current;
    layoutPendingWireRef.current = null;
    if (wire === null) return Promise.resolve();
    const cluster = pinnedRef.current;
    if (cluster === null) return Promise.resolve();
    // CS-H3 H3-13: remember the previous baseline; a rejected save restores it
    // (unless a newer baseline was set meanwhile) so the next change retries.
    const previous = layoutBaselineRef.current;
    const optimistic = { cluster: cluster.id, json: JSON.stringify(wire) };
    layoutBaselineRef.current = optimistic;
    // saved:false (notOwner / readOnly / unbound) is silent. Never rejects:
    // callers (CS-H3 H3-11 rebind) may await the settlement.
    return layoutSave(wire).then(
      () => undefined,
      () => {
        if (layoutBaselineRef.current === optimistic) layoutBaselineRef.current = previous;
        setLayoutToast({ kind: "saveFailed" });
      },
    );
  }, []);
  flushLayoutSaveRef.current = (): Promise<void> | null =>
    layoutPendingWireRef.current !== null && pinnedRef.current !== null ? flushLayoutSave() : null;

  // Load on bind (+ once on mount for the role, while still unbound). A rebind
  // drops the previous binding's pending save and baseline; a late result of a
  // superseded load never applies.
  useEffect(() => {
    let active = true;
    if (layoutTimerRef.current !== null) {
      clearTimeout(layoutTimerRef.current);
      layoutTimerRef.current = null;
      layoutPendingWireRef.current = null;
    }
    layoutBaselineRef.current = null;
    const clusterId = windowClusterId;
    layoutGet()
      .then((view) => {
        if (active) applyLayoutView(view, clusterId);
      })
      .catch(() => {
        // CS-H3 H3-12: static toast, no cause; the baseline stays null so this
        // window never saves until Reload layout succeeds.
        if (active) setLayoutToast({ kind: "loadFailed" });
      });
    return () => {
      active = false;
    };
  }, [windowClusterId, applyLayoutView]);

  // Debounced save: any change of the persisted projection schedules ONE save
  // after LAYOUT_SAVE_DEBOUNCE_MS; an identical projection (deep-equal to the
  // baseline) cancels a pending one. Pop-outs and unbound windows never save.
  useEffect(() => {
    const baseline = layoutBaselineRef.current;
    if (
      windowClusterId === null ||
      layoutRole !== "primary" ||
      baseline === null ||
      baseline.cluster !== windowClusterId
    ) {
      return;
    }
    const wire = snapshotContextLayout(shell, windowClusterId);
    const json = JSON.stringify(wire);
    if (json === baseline.json) {
      if (layoutTimerRef.current !== null) {
        clearTimeout(layoutTimerRef.current);
        layoutTimerRef.current = null;
        layoutPendingWireRef.current = null;
      }
      return;
    }
    layoutPendingWireRef.current = wire;
    if (layoutTimerRef.current !== null) clearTimeout(layoutTimerRef.current);
    layoutTimerRef.current = setTimeout(() => {
      layoutTimerRef.current = null;
      void flushLayoutSave();
    }, LAYOUT_SAVE_DEBOUNCE_MS);
  }, [shell, windowClusterId, layoutRole, flushLayoutSave]);

  // Unmount / beforeunload: flush a pending save exactly once.
  useEffect(() => {
    const flush = (): void => {
      void flushLayoutSave();
    };
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      void flushLayoutSave();
    };
  }, [flushLayoutSave]);

  /** Adopt the held seed once the window is bound (the seed carries no
   *  cluster — T6 — so the App passes the window's binding, OQ-20). */
  const adoptPendingSeed = useCallback((): void => {
    const seed = pendingSeedRef.current;
    const cluster = pinnedRef.current;
    if (seed === null || cluster === null) return;
    pendingSeedRef.current = null;
    dispatchShell({ type: "adoptSeed", seed, clusterId: cluster.id });
  }, [dispatchShell]);

  useEffect(() => {
    if (windowClusterId !== null) adoptPendingSeed();
  }, [windowClusterId, adoptPendingSeed]);

  // LOW-4: take the seed ONCE on mount and again on EVERY seed event (empty
  // payload — the handler forwards nothing). A null result is a no-op; the
  // unlisten runs on unmount even if the listen promise settles late.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;
    const take = (): void => {
      layoutTakeSeed()
        .then((seed) => {
          // Not gated on `active`: under StrictMode the first mount's take
          // must still land in the ref (the take itself is guarded once).
          if (seed === null) return;
          pendingSeedRef.current = seed;
          adoptPendingSeed();
        })
        .catch(() => undefined);
    };
    if (!seedTakenRef.current) {
      seedTakenRef.current = true;
      take();
    }
    onLayoutSeed(() => {
      if (active) take();
    })
      .then((stop) => {
        if (active) unlisten = stop;
        else stop();
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unlisten?.();
    };
  }, [adoptPendingSeed]);

  /** Pop out a tab (B10, T6): the seed is ONLY kind/namespace/target; the tab
   *  leaves this window AFTER Rust accepted (a refusal keeps it). A pinned
   *  tab warns it will not be restored (OQ-4). */
  const popOutTab = useCallback(
    (id: string): void => {
      const activity = shellRef.current.activities[id];
      if (activity === undefined) return;
      if (SESSION_KINDS.includes(activity.kind)) {
        setLayoutToast({ kind: "message", text: POP_OUT_SESSION });
        return;
      }
      if (pinnedRef.current === null) {
        setLayoutToast({ kind: "message", text: POP_OUT_UNBOUND });
        return;
      }
      const wasPinned = activity.pinned;
      const seed: WireSeed = { kind: activity.kind, namespace: activity.namespace, target: activity.target };
      void layoutPopOut(seed)
        .then(() => {
          dispatchShell({ type: "removeForPopOut", id });
          if (wasPinned) setLayoutToast({ kind: "message", text: POP_OUT_PINNED });
        })
        .catch((err: unknown) => {
          setLayoutToast({ kind: "message", text: layoutErrorText(err, POP_OUT_FALLBACK) });
        });
    },
    [dispatchShell],
  );

  /** Re-dock a pop-out tab into the owner window; Rust closes this window on
   *  success. Without an owner the tab stays and the static message shows. */
  const redockTab = useCallback(
    (id: string): void => {
      const activity = shellRef.current.activities[id];
      if (activity === undefined) return;
      const seed: WireSeed = { kind: activity.kind, namespace: activity.namespace, target: activity.target };
      void layoutRedock(seed)
        .then(() => {
          dispatchShell({ type: "removeForPopOut", id });
        })
        .catch((err: unknown) => {
          setLayoutToast({ kind: "message", text: layoutErrorText(err, REDOCK_FALLBACK) });
        });
    },
    [dispatchShell],
  );

  /** Tab menu Split right/down: split (or re-orient), then move the clicked
   *  tab into group 2 and focus it (ui-ux §5). */
  const onSplitTab = useCallback(
    (id: string, orientation: "horizontal" | "vertical"): void => {
      dispatchShell({ type: "splitMain", orientation });
      dispatchShell({ type: "moveToGroup", id, group: 1 });
    },
    [dispatchShell],
  );

  /** Tab menu Move to other group (only while split): toggle the tab's group. */
  const onMoveToGroupTab = useCallback(
    (id: string): void => {
      const activity = shellRef.current.activities[id];
      if (activity === undefined) return;
      dispatchShell({ type: "moveToGroup", id, group: (activity.group ?? 0) === 0 ? 1 : 0 });
    },
    [dispatchShell],
  );

  /** workbench.reloadLayout / the defaulted toast's Reload: re-read the file
   *  and apply what it returns (a defaulted result shows the toast).
   *  G2 fix round (MED-2, #46): the pending debounced save is cancelled
   *  BEFORE the IPC call — it must never overwrite the reload. */
  const reloadLayout = useCallback(async (): Promise<void> => {
    const clusterId = pinnedRef.current?.id ?? null;
    if (layoutTimerRef.current !== null) {
      clearTimeout(layoutTimerRef.current);
      layoutTimerRef.current = null;
    }
    layoutPendingWireRef.current = null;
    try {
      const view = await layoutReload();
      applyLayoutView(view, clusterId);
    } catch {
      setLayoutToast({ kind: "defaulted" });
    }
  }, [applyLayoutView]);

  /** The reset dialog's confirm: layoutReset removes this cluster's entry.
   *  G2 fix round (MED-2, #46): the pending debounced save is cancelled
   *  BEFORE the IPC call — it must never recreate the reset entry. */
  const confirmReset = useCallback((): void => {
    setResetConfirmOpen(false);
    const clusterId = pinnedRef.current?.id ?? null;
    if (layoutTimerRef.current !== null) {
      clearTimeout(layoutTimerRef.current);
      layoutTimerRef.current = null;
    }
    layoutPendingWireRef.current = null;
    void layoutReset()
      .then((view) => applyLayoutView(view, clusterId))
      .catch(() => {
        setLayoutToast({ kind: "message", text: "Could not reset the layout." });
      });
  }, [applyLayoutView]);

  /**
   * B80 — "Switch window to <ctx>": connect like the picker, then FOCUS the
   * stale tab (no new tab). Window state only — the kubeconfig and its
   * current-context are never written (DECISIONS #29 / UXR-2).
   */
  const switchWindowTo = useCallback(
    (activity: Activity) =>
      connectAnd(activity.clusterId, () => {
        dispatchShell({ type: "focus", id: activity.id });
      }),
    [connectAnd],
  );

  /**
   * CS-06b-2b (D5, design wiring 3): store the applied filter on the live tab
   * as `toRouteQuery(ast)` — NEVER the raw text; an oversize route stores ""
   * so a stale route is never restored. Remembered as the applied route so
   * the liveId effect skips its own store (no double-apply).
   */
  const storeRoute = useCallback(
    (ast: FilterAst) => {
      if (liveActivity === null) return;
      const query = toRouteQuery(ast);
      const route = query.length > MAX_ACTIVITY_ROUTE_LENGTH ? "" : query;
      dispatchShell({ type: "setRoute", id: liveActivity.id, route });
      lastAppliedRef.current = {
        liveId: liveActivity.id,
        epoch: watchEpoch,
        route,
        namespace: liveActivity.namespace,
      };
    },
    [liveActivity, watchEpoch],
  );

  /** FilterBar Enter: resubscribe only when the SERVER part changed (B82/B83). */
  const handleApply = useCallback(
    (ast: FilterAst, text: string) => {
      const prev = appliedAstRef.current;
      appliedAstRef.current = ast;
      setAppliedAst(ast);
      setAppliedText(text);
      storeRoute(ast);
      if (liveActivity !== null && serverKey(ast) !== serverKey(prev)) {
        allowLargeRef.current = false;
        void startWatch(liveActivity, ast, false);
      }
    },
    [liveActivity, startWatch, storeRoute],
  );

  /** FilterBar Esc: clear; if a server part was applied, resubscribe bare (B85).
   *  CS-06b-2a: label-only filters count too — Esc drops `includeLabels`.
   *  CS-06b-2b: Esc also clears the tab's stored route. */
  const handleClear = useCallback(() => {
    const prev = appliedAstRef.current;
    appliedAstRef.current = EMPTY_FILTER;
    allowLargeRef.current = false;
    setAppliedAst(EMPTY_FILTER);
    setAppliedText("");
    setPodsStatusChips(null);
    storeRoute(EMPTY_FILTER);
    if (liveActivity !== null && serverKey(prev) !== serverKey(EMPTY_FILTER)) {
      void startWatch(liveActivity, EMPTY_FILTER, false);
    }
  }, [liveActivity, startWatch, storeRoute]);

  /**
   * CS-06b-2c-1 (UXR-11, design wiring 4–6): the columns menu / resize handles
   * store the state on the LIVE tab (`setColumns`). Column changes never
   * resubscribe, never store a route and never touch `lastAppliedRef` — the
   * state travels with the tab (history, Alt+←/→), not with the filter route.
   */
  const handleColumnsChange = useCallback(
    (next: PodColumnState) => {
      const activity = liveActivityRef.current;
      if (activity === null) return;
      dispatchShell({ type: "setColumns", id: activity.id, columns: next });
    },
    [dispatchShell],
  );

  /**
   * CS-06b-2b (D4, design wiring 5): a header click cycles the sort and
   * rewrites the applied filter CANONICALLY (grammar order, paste-mode
   * `ignored` flags dropped) through the same path as Enter. Sort is local —
   * the server key is unchanged, so this never resubscribes.
   */
  const handleHeaderSort = useCallback(
    (column: SortableColumn) => {
      // CS-29a (29-5): a column sort takes over from any usage sort — one
      // row order, and the usage headers go back to `aria-sort="none"`.
      setPodsUsageSort(null);
      setPodsPortsSort(null);
      setPodsStatusSort(null);
      const sort = nextHeaderSort(appliedAstRef.current.sort, column);
      const canonical = canonicalFilter({ ...appliedAstRef.current, sort });
      if (canonical.ok) handleApply(canonical.ast, canonical.text);
    },
    [handleApply],
  );

  /**
   * CS-29a (29-5): a usage header click (CPU / MEM) cycles the App-owned
   * usage sort none → asc → desc → none on the same kind; the other kind
   * starts ascending (`nextUsageSort`, CS-06b-2b behaviour). Rows are
   * sorted HERE (the caller), numerically on the raw captured values —
   * never through the `--sort-by` filter. While a usage sort is active it
   * supersedes the kubectl column sort: the AST sort is cleared
   * canonically (local only — the server key is unchanged, so this never
   * resubscribes), exactly like a column header click.
   */
  const handleUsageSort = useCallback(
    (kind: UsageKind) => {
      const activity = liveActivityRef.current;
      if (activity === null) return;
      const key = dedupeKey(activity);
      setPodsPortsSort(null);
      setPodsStatusSort(null);
      setPodsUsageSort((cur) => {
        const current = cur !== null && cur.key === key ? cur.sort : null;
        const next = nextUsageSort(current, kind);
        return next === null ? null : { key, sort: next };
      });
      if (appliedAstRef.current.sort !== undefined) {
        const canonical = canonicalFilter({ ...appliedAstRef.current, sort: undefined });
        if (canonical.ok) handleApply(canonical.ast, canonical.text);
      }
    },
    [handleApply],
  );

  /**
   * CS-40: the Ports header click cycles none → asc → desc → none on the live
   * tab. Exclusive with the usage sort and the kubectl `--sort-by` (both are
   * cleared here, canonically and locally, like `handleUsageSort`).
   */
  const handlePortsSort = useCallback(() => {
    const activity = liveActivityRef.current;
    if (activity === null) return;
    const key = dedupeKey(activity);
    setPodsUsageSort(null);
    setPodsStatusSort(null);
    setPodsPortsSort((cur) => {
      const current = cur !== null && cur.key === key ? cur.dir : null;
      return current === null ? { key, dir: "asc" } : current === "asc" ? { key, dir: "desc" } : null;
    });
    if (appliedAstRef.current.sort !== undefined) {
      const canonical = canonicalFilter({ ...appliedAstRef.current, sort: undefined });
      if (canonical.ok) handleApply(canonical.ast, canonical.text);
    }
  }, [handleApply]);

  /**
   * CS-55: the Status header click cycles none → asc → desc → none on the live
   * tab. Exclusive with the usage sort, the ports sort and the kubectl `--sort-by`
   * (all cleared here, canonically and locally, like `handlePortsSort`).
   */
  const handleStatusSort = useCallback(() => {
    const activity = liveActivityRef.current;
    if (activity === null) return;
    const key = dedupeKey(activity);
    setPodsUsageSort(null);
    setPodsPortsSort(null);
    setPodsStatusSort((cur) => {
      const current = cur !== null && cur.key === key ? cur.dir : null;
      return current === null ? { key, dir: "asc" } : current === "asc" ? { key, dir: "desc" } : null;
    });
    if (appliedAstRef.current.sort !== undefined) {
      const canonical = canonicalFilter({ ...appliedAstRef.current, sort: undefined });
      if (canonical.ok) handleApply(canonical.ast, canonical.text);
    }
  }, [handleApply]);

  /** CS-55 (part B): toggle one status chip on the live tab (local only: no resubscribe, no route). */
  const handleToggleStatusChip = useCallback((chip: StatusChip) => {
    const activity = liveActivityRef.current;
    if (activity === null) return;
    const key = dedupeKey(activity);
    setPodsStatusChips((cur) => ({
      key,
      chips: toggleStatusChip(cur !== null && cur.key === key ? cur.chips : [], chip),
    }));
  }, []);

  /**
   * CS-43: ONE namespace list loader shared by the palette (`:ns`) and the
   * title-bar scope control. Never persisted; a failure rejects.
   */
  const fetchNamespaceNames = useCallback((): Promise<{ names: string[]; truncated: boolean }> => {
    const cluster = pinnedRef.current;
    if (cluster === null) return Promise.reject(new Error("no cluster connected"));
    return listResourceTable({
      clusterId: cluster.id,
      group: "",
      version: "v1",
      resource: "namespaces",
      namespace: null,
      allNamespaces: false,
      labelSelector: null,
      fieldSelector: null,
      limit: 500,
      continueToken: null,
    }).then((page) => ({
      names: page.rows.map((r) => r.name),
      truncated: page.continueToken !== null,
    }));
  }, []);

  /**
   * CS-43 (design §5): names for the scope control, requested the first time
   * the control is used on a cluster (no request at mount), merged with the
   * cache-only sources at render. Never persisted.
   */
  const [nsLoad, setNsLoad] = useState<{
    clusterId: string;
    status: NamespacesStatus;
    names: string[];
  } | null>(null);
  const nsRequestedRef = useRef<string | null>(null);
  const ensureNamespaceNames = useCallback((): void => {
    const cluster = pinnedRef.current;
    if (cluster === null || nsRequestedRef.current === cluster.id) return;
    const clusterId = cluster.id;
    nsRequestedRef.current = clusterId;
    setNsLoad({ clusterId, status: "loading", names: [] });
    fetchNamespaceNames().then(
      ({ names, truncated }) => {
        if (pinnedRef.current?.id !== clusterId) return;
        setNsLoad({ clusterId, status: truncated ? "truncated" : "ok", names });
      },
      () => {
        if (pinnedRef.current?.id !== clusterId) return;
        nsRequestedRef.current = null; // the next open retries
        setNsLoad({ clusterId, status: "error", names: [] });
      },
    );
  }, [fetchNamespaceNames]);

  /** UXR-10 "Load anyway": same scope, `allowLarge: true` (B87). */
  const loadAnyway = useCallback(() => {
    if (liveActivity === null) return;
    allowLargeRef.current = true;
    void startWatch(liveActivity, appliedAstRef.current, true);
    podsViewRef.current?.focus();
  }, [liveActivity, startWatch]);

  /** Refresh / `r`: resubscribe with EXACTLY the same args (B88). */
  const refresh = useCallback(() => {
    if (liveActivity === null) return;
    setUsageRefreshToken((t) => t + 1);
    void startWatch(liveActivity, appliedAstRef.current, allowLargeRef.current);
  }, [liveActivity, startWatch]);

  /** Retry re-issues the failed call (B23/B88 semantics). */
  const retry = useCallback(() => {
    if (viewError === null) return;
    if (viewError.surface === "connect" && viewError.contextName) {
      void selectContext(viewError.contextName);
    } else if (viewError.surface === "pods" && liveActivity !== null) {
      void startWatch(liveActivity, appliedAstRef.current, allowLargeRef.current);
    } else if (viewError.surface === "contexts") {
      reloadContexts();
    }
  }, [viewError, liveActivity, selectContext, startWatch, reloadContexts]);

  /** notFound action (§6): move focus to the picker — never auto-connect. */
  const focusPicker = useCallback(() => {
    pickerCell.current?.querySelector("select")?.focus();
  }, []);

  // ---- shell callbacks (TabStrip props; design wiring 8) --------------------
  const onTabFocus = useCallback(
    (id: string) => {
      // CS-09-2 (R4): switching away from a yaml tab with unsent edits asks
      // once — only the ACTIVE tab of the target's zone unmounts its body.
      const target = shellRef.current.activities[id];
      const current = target !== undefined ? activeOf(shellRef.current, target.zone) : null;
      if (
        current !== null &&
        current.id !== id &&
        current.kind === "yaml" &&
        yamlDirtyRef.current.get(current.id) === true
      ) {
        setDiscardConfirm({ id: current.id, action: () => dispatchShell({ type: "focus", id }) });
        return;
      }
      dispatchShell({ type: "focus", id });
    },
    [dispatchShell],
  );

  // CS-34-3: right-zone panel width. Live resizing stays in memory; the saved
  // `inspector.width` is the initial value (and follows every snapshot change),
  // and the handle's `onCommit` is the only writer (once per gesture).
  const savedInspectorWidth = settings.values.inspectorWidth;
  const [inspectorWidth, setInspectorWidth] = useState(INSPECTOR_WIDTH_DEFAULT);
  useEffect(() => {
    setInspectorWidth(savedInspectorWidth);
  }, [savedInspectorWidth]);
  const commitInspectorWidth = useCallback(
    (width: number) => {
      setInspectorWidth(width);
      onSettingsChange({ inspectorWidth: width });
    },
    [onSettingsChange],
  );

  const onTabClose = useCallback(
    (id: string) => {
      const activity = shell.activities[id];
      // CS-09-2 (R4): a yaml tab with unsent edits confirms before closing
      // (the CS-15 confirm pattern). A locked/clean tab closes right away.
      if (activity !== undefined && activity.kind === "yaml" && yamlDirtyRef.current.get(id) === true) {
        setDiscardConfirm({ id, action: () => dispatchShell({ type: "close", id }) });
        return;
      }
      // B95 (W5/W7 fallback, CS-15): a LIVE session tab asks before stopping.
      if (activity !== undefined && closeRequiresConfirm(activity)) {
        setConfirmClose(id);
        return;
      }
      // A session tab without a live stream (ended/failed/starting): dispose
      // the entry, then close right away — no confirm. CS-10a: terminal tabs
      // NEVER go through the logs store — unmount ⇒ TerminalView cleanup ⇒
      // `terminal_close`.
      if (activity !== undefined && SESSION_KINDS.includes(activity.kind) && activity.kind !== "terminal") {
        void sessions.dispose(id);
      }
      // CS-21-2c (review A1): drop the closed inspector tab's row snapshot so
      // reopening the same object later never shows a stale overview.
      if (activity !== undefined && activity.kind === "inspector") {
        objectSnapshotRef.current.delete(dedupeKey(activity));
      }
      dispatchShell({ type: "close", id });
    },
    [shell, sessions, dispatchShell],
  );

  /** CS-09-2 (R4) "Discard changes": drop the dirty mark, then run the pending
   *  close/focus/open. The editor's unmount report clears the mark as well. */
  const confirmYamlDiscard = useCallback(() => {
    if (discardConfirm === null) return;
    const { id, action } = discardConfirm;
    setDiscardConfirm(null);
    setYamlDirty((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
    action();
  }, [discardConfirm]);

  // The discard confirm opens with focus on Cancel (safe default, R1/§4.7).
  useEffect(() => {
    if (discardConfirm !== null) discardCancelRef.current?.focus();
  }, [discardConfirm]);

  /** CS-09-2 (R4): ManifestEditor dirty reporting → the per-tab map. */
  const handleYamlDirty = useCallback((id: string, dirty: boolean) => {
    setYamlDirty((prev) => {
      if ((prev.get(id) ?? false) === dirty) return prev;
      const next = new Map(prev);
      if (dirty) next.set(id, true);
      else next.delete(id);
      return next;
    });
  }, []);

  /** Confirm "Stop and close": dispose the session, then close the tab.
   *  CS-10a: for a terminal the tab close alone ends the shell (unmount ⇒
   *  `terminal_close`); the logs store is never touched. */
  const confirmStopClose = useCallback(
    async (id: string) => {
      setConfirmClose(null);
      const activity = shellRef.current.activities[id];
      if (activity === undefined || activity.kind !== "terminal") {
        await sessions.dispose(id);
      }
      dispatchShell({ type: "close", id });
    },
    [sessions],
  );

  /** CS-10a: TerminalView session marks flow into the shell so
   *  close-confirm/Close-all/LRU see them (same contract as CS-15 logs). */
  const onTerminalSession = useCallback((id: string, sessionId: string | null) => {
    dispatchShell({ type: "setSession", id, sessionId });
  }, []);

  /** CS-10a `+ Terminal`: another shell pinned to the window's context +
   *  namespace — `Terminal · N`, the lowest unused N among LOCAL terminal tabs
   *  with the same pin (design §4.2). CS-10b-2: pod-exec tabs (an exec target)
   *  never join the numbering. Always a NEW tab (`newTab`). */
  const openExtraTerminal = useCallback(() => {
    const cluster = pinnedRef.current;
    if (cluster === null) return;
    const shellNow = shellRef.current;
    // CS-27 (R-27-a): the window's sticky namespace, not the live Pods pin.
    const namespace = currentNamespaceRef.current;
    const samePin = Object.values(shellNow.activities).filter(
      (a) =>
        a.kind === "terminal" &&
        parseExecTarget(a.target) === null &&
        a.clusterId === cluster.id &&
        a.namespace === namespace,
    );
    let target = "";
    if (samePin.length > 0) {
      const used = new Set(samePin.map((a) => a.target));
      let n = 2;
      while (used.has(String(n))) n += 1;
      target = String(n);
    }
    dispatchShell({
      type: "open",
      request: { kind: "terminal", clusterId: cluster.id, namespace, target, zone: "bottom" },
      newTab: true,
    });
  }, []);

  // ---- CS-10b-2 pod-exec entry flow (ui-ux §2.1/§4, design §4.2) ------------

  /** Open a pod-shell tab: kind `terminal` with an exec target (design-review
   *  R6). Always a NEW tab — a second shell to the same target shows `· 2` in
   *  the strip (ui-ux §4). CS-10a keep-mounted rule applies to the zone. */
  const openExecTab = useCallback((target: PodExecTarget, clusterId: string) => {
    dispatchShell({
      type: "open",
      request: {
        kind: "terminal",
        clusterId,
        namespace: target.namespace,
        target: execTargetKey(target),
        zone: "bottom",
      },
      newTab: true,
    });
  }, []);

  /** Cancel the picker flow; focus returns to the trigger (ui-ux §5). */
  const cancelShellFlow = useCallback(() => {
    const focusBack = shellFlowRef.current?.focusBack ?? null;
    shellFlowSeq.current += 1; // drop any in-flight container resolution
    setShellFlow(null);
    if (focusBack !== null && focusBack.isConnected) focusBack.focus();
  }, []);

  /** `resource.shell` / Inspector Shell: resolve the pod's containers, then
   *  show the picker (>1 main container, or none) or open directly with
   *  `/bin/sh` (exactly one — design §4.2). No UI while resolving (§4). */
  const startShellFlow = useCallback(
    (pod: PodRef, trigger: HTMLElement | null, focusBack: HTMLElement | null) => {
      const cluster = pinnedRef.current;
      if (cluster === null) return;
      const clusterId = cluster.id;
      shellFlowSeq.current += 1;
      const seq = shellFlowSeq.current;
      setShellFlow({
        pod,
        clusterId,
        trigger,
        focusBack,
        status: "resolving",
        containers: null,
        error: null,
      });
      void podContainers(clusterId, pod.namespace, pod.name).then(
        (pc) => {
          // Stale: flow cancelled/replaced, or the window switched cluster.
          if (seq !== shellFlowSeq.current || pinnedRef.current?.id !== clusterId) return;
          const { names, defaultName } = execContainers(pc);
          if (names.length === 1 && defaultName !== null) {
            shellFlowSeq.current += 1;
            setShellFlow(null);
            openExecTab(
              {
                namespace: pod.namespace,
                pod: pod.name,
                container: defaultName,
                shell: DEFAULT_EXEC_SHELL,
              },
              clusterId,
            );
            return;
          }
          setShellFlow({
            pod,
            clusterId,
            trigger,
            focusBack,
            status: "ready",
            containers: pc,
            error: null,
          });
        },
        (err: unknown) => {
          if (seq !== shellFlowSeq.current || pinnedRef.current?.id !== clusterId) return;
          setShellFlow({
            pod,
            clusterId,
            trigger,
            focusBack,
            status: "error",
            containers: null,
            error: execOpenErrorText(err),
          });
        },
      );
    },
    [openExecTab],
  );

  /** Picker "Open shell": the choice becomes a new bottom-zone exec tab. */
  const confirmShellFlow = useCallback(
    (choice: PodExecChoice) => {
      const flow = shellFlowRef.current;
      if (flow === null || flow.status !== "ready") return;
      shellFlowSeq.current += 1;
      setShellFlow(null);
      openExecTab(
        {
          namespace: flow.pod.namespace,
          pod: flow.pod.name,
          container: choice.container,
          shell: choice.shell,
        },
        flow.clusterId,
      );
    },
    [openExecTab],
  );

  /** Error-frame Retry: resolve the same pod again (same trigger). */
  const retryShellFlow = useCallback(() => {
    const flow = shellFlowRef.current;
    if (flow === null) return;
    startShellFlow(flow.pod, flow.trigger, flow.focusBack);
  }, [startShellFlow]);

  // CS-13-6: one shared kind-schema cache per window (design §4/T7). A
  // disconnect / context switch drops the previous cluster's entries so a
  // schema can never leak across clusters; the epoch bump also discards
  // in-flight fetches of the old cluster.
  const schemaCache = useMemo(() => createSchemaCache({ fetch: resourceSchema }), []);
  const prevSchemaClusterRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevSchemaClusterRef.current;
    const cur = pinned?.id ?? null;
    if (prev !== null && prev !== cur) schemaCache.invalidateCluster(prev);
    prevSchemaClusterRef.current = cur;
  }, [pinned?.id, schemaCache]);

  // CS-12-2: a disconnect / context switch closes the mutation dialog — a
  // ticket prepared for cluster A must never be executable while the window
  // shows B. Unmounting drops the dialog's pending execute result; nothing
  // here can reopen it.
  useEffect(() => {
    if (mutationFlow !== null && pinned?.id !== mutationFlow.clusterId) {
      setMutationFlow(null);
    }
  }, [pinned, mutationFlow]);

  // CS-22-4: same cluster pin for the rollout panel and the ops dialogs — a
  // disconnect / context switch closes them (a panel polling cluster A and
  // a ticket prepared for A must never stay open while the window shows B).
  useEffect(() => {
    if (rolloutFlow !== null && pinned?.id !== rolloutFlow.clusterId) {
      setRolloutFlow(null);
    }
    if (opsFlow !== null && pinned?.id !== opsFlow.clusterId) {
      setOpsFlow(null);
    }
  }, [pinned, rolloutFlow, opsFlow]);

  // A disconnect / context switch invalidates an open picker (its cluster pin).
  useEffect(() => {
    if (shellFlow !== null && (pinned === null || pinned.id !== shellFlow.clusterId)) {
      shellFlowSeq.current += 1;
      setShellFlow(null);
    }
  }, [pinned, shellFlow]);

  // The resolution-error frame takes DOM focus when it appears (keyboard path).
  useEffect(() => {
    if (shellFlow?.status === "error") shellFlowErrorRef.current?.focus();
  }, [shellFlow?.status]);

  // ---- CS-11-2 port-forward flow (ui-ux §2–§6, design §4.3) -----------------

  /** Re-read the window's forwards from the backend (badge + list, B39). */
  const refreshForwards = useCallback(async (): Promise<void> => {
    try {
      setForwardInfos(await listPortForwards());
    } catch {
      // Best-effort: keep the last snapshot; the next poll/event retries.
    }
  }, []);

  /** An `ended` event: move the forward to the ended rows, refresh the store. */
  const endForward = useCallback(
    (forwardId: string, reason: PortForwardEndReason): void => {
      const handle = forwardHandlesRef.current.get(forwardId);
      forwardHandlesRef.current.delete(forwardId);
      if (handle !== undefined) {
        setEndedForwards((ended) => [
          ...ended.filter((e) => e.info.forwardId !== forwardId),
          { info: handle.info, reason },
        ]);
      }
      setForwardInfos((infos) => infos.filter((i) => i.forwardId !== forwardId));
      void refreshForwards();
    },
    [refreshForwards],
  );

  /** Start one forward; register the handle + ended hook (the dialog owns the
   *  starting/error frames — a typed rejection propagates back to it). */
  const startForward = useCallback(
    async (flow: PfFlow, remotePort: number, localPort: number): Promise<void> => {
      // An `ended` can arrive before `port_forward_start` resolves — buffer
      // the reason until the forwardId is known, then replay it.
      const pending: PortForwardEndReason[] = [];
      let forwardId: string | null = null;
      const handle = await startPortForward(
        {
          clusterId: flow.clusterId,
          namespace: flow.pod.namespace,
          pod: flow.pod.name,
          remotePort,
          localPort,
        },
        (reason) => {
          if (forwardId === null) pending.push(reason);
          else endForward(forwardId, reason);
        },
      );
      forwardId = handle.info.forwardId;
      forwardHandlesRef.current.set(forwardId, handle);
      setForwardInfos((infos) => [...infos.filter((i) => i.forwardId !== forwardId), handle.info]);
      for (const reason of pending) endForward(forwardId, reason);
      void refreshForwards();
    },
    [endForward, refreshForwards],
  );

  /** CS-25-2: start one SERVICE forward — the backend resolves the Service
   *  port to a Ready backing pod, then forwards pod-direct with the SAME
   *  handle/ended machinery as CS-11 (caps/ownership included). A typed
   *  rejection propagates back to the popover's error frame. */
  const startServiceForward = useCallback(
    async (args: StartServiceForwardArgs): Promise<void> => {
      const cluster = pinnedRef.current;
      if (cluster === null) {
        throw { kind: "notFound", message: "Cluster is not connected" } satisfies IpcError;
      }
      // An `ended` can arrive before the start resolves — buffer the reason
      // until the forwardId is known, then replay it (as startForward).
      const pending: PortForwardEndReason[] = [];
      let forwardId: string | null = null;
      const handle = await startServicePortForward(
        {
          clusterId: cluster.id,
          namespace: args.namespace,
          service: args.service,
          servicePort: args.servicePort,
          localPort: args.localPort,
        },
        (reason) => {
          if (forwardId === null) pending.push(reason);
          else endForward(forwardId, reason);
        },
      );
      forwardId = handle.info.forwardId;
      forwardHandlesRef.current.set(forwardId, handle);
      setForwardInfos((infos) => [...infos.filter((i) => i.forwardId !== forwardId), handle.info]);
      for (const reason of pending) endForward(forwardId, reason);
      void refreshForwards();
    },
    [endForward, refreshForwards],
  );

  /** Dialog Start: run the request; on success close the dialog + focus back.
   *  Q-UX2: Cancel while starting already hid it — a late success still
   *  registers above (visible in the badge); a late failure reaches nobody. */
  const confirmPfFlow = useCallback(
    async (choice: PortForwardStartChoice): Promise<void> => {
      const flow = pfFlowRef.current;
      if (flow === null) return;
      await startForward(flow, choice.remotePort, choice.localPort);
      if (pfFlowRef.current === flow) {
        pfFlowSeq.current += 1;
        setPfFlow(null);
        if (flow.focusBack !== null && flow.focusBack.isConnected) flow.focusBack.focus();
      }
    },
    [startForward],
  );

  /** Cancel the dialog (also while starting — Q-UX2); focus back to the grid. */
  const cancelPfFlow = useCallback(() => {
    const focusBack = pfFlowRef.current?.focusBack ?? null;
    pfFlowSeq.current += 1; // drop any in-flight describePod
    setPfFlow(null);
    if (focusBack !== null && focusBack.isConnected) focusBack.focus();
  }, []);

  /** `resource.portForward` / Shift+F: open the dialog immediately (skeleton),
   *  then fill the declared ports from describePod; failure ⇒ free entry. */
  const startPfFlow = useCallback(
    (
      pod: PodRef,
      trigger: HTMLElement | null,
      focusBack: HTMLElement | null,
      preselected?: PortForwardPreselected,
    ) => {
      const cluster = pinnedRef.current;
      if (cluster === null) return;
      const clusterId = cluster.id;
      pfFlowSeq.current += 1;
      const seq = pfFlowSeq.current;
      setPfFlow({ pod, clusterId, containers: null, trigger, focusBack, preselected });
      void describePod(clusterId, pod.namespace, pod.name).then(
        (desc) => {
          // Stale: flow cancelled/replaced, or the window switched cluster.
          if (seq !== pfFlowSeq.current || pinnedRef.current?.id !== clusterId) return;
          const containers: PortedContainer[] = desc.containers.map((c) => ({
            name: c.name,
            kind: c.kind,
            ports: c.ports,
          }));
          setPfFlow({ pod, clusterId, containers, trigger, focusBack, preselected });
        },
        () => {
          if (seq !== pfFlowSeq.current || pinnedRef.current?.id !== clusterId) return;
          // ui-ux §4: a failed describe behaves as "no declared ports" — the
          // free-entry frame, no extra error.
          setPfFlow({ pod, clusterId, containers: [], trigger, focusBack, preselected });
        },
      );
    },
    [],
  );

  /** List Stop: optimistic removal, then the idempotent handle.stop()
   *  (never rejects); refresh reconciles the badge with the backend. */
  const stopForward = useCallback(
    (forwardId: string): void => {
      const handle = forwardHandlesRef.current.get(forwardId);
      setForwardInfos((infos) => infos.filter((i) => i.forwardId !== forwardId));
      if (handle === undefined) {
        // Listed by the backend but no local handle (e.g. after a webview reload).
        void stopPortForwardById(forwardId).then(() => refreshForwards());
        return;
      }
      forwardHandlesRef.current.delete(forwardId);
      void handle.stop().then(() => refreshForwards());
    },
    [refreshForwards],
  );

  /** Ended rows stay until Dismiss (ui-ux §2.5). */
  const dismissEnded = useCallback((forwardId: string): void => {
    setEndedForwards((ended) => ended.filter((e) => e.info.forwardId !== forwardId));
  }, []);

  /** CS-25-2: the Service-section controller — built from the EXISTING
   *  forwards state (the 8-cap counts all kinds), ended Service forwards
   *  derived from the shared ended list (kept until Restart/Dismiss),
   *  stop/dismiss reuse the CS-11 handlers. IPC stays in startServiceForward. */
  const serviceForwardController = useMemo<ServiceForwardController>(() => {
    const serviceEnded: EndedServiceForward[] = [];
    for (const { info, reason } of endedForwards) {
      if (typeof info.service === "string" && typeof info.servicePort === "number") {
        serviceEnded.push({
          forwardId: info.forwardId,
          namespace: info.namespace,
          service: info.service,
          servicePort: info.servicePort,
          localPort: info.localPort,
          reason,
        });
      }
    }
    return {
      forwards: forwardInfos,
      ended: serviceEnded,
      connected: pinned !== null,
      start: startServiceForward,
      stop: stopForward,
      dismiss: dismissEnded,
    };
  }, [forwardInfos, endedForwards, pinned, startServiceForward, stopForward, dismissEnded]);

  // A disconnect / context switch invalidates an open dialog (its cluster pin).
  useEffect(() => {
    if (pfFlow !== null && (pinned === null || pinned.id !== pfFlow.clusterId)) {
      pfFlowSeq.current += 1;
      setPfFlow(null);
    }
  }, [pinned, pfFlow]);

  // B39: refresh on mount and on every connect/disconnect/context switch (the
  // backend ends the old cluster's forwards with `clusterDisconnected`).
  useEffect(() => {
    void refreshForwards();
  }, [pinned?.id, refreshForwards]);

  // Counters poll ≤ 1/s ONLY while the list is open (ui-ux §4, feature B38).
  useEffect(() => {
    if (!forwardsOpen) return;
    void refreshForwards();
    const timer = setInterval(() => void refreshForwards(), 1000);
    return () => clearInterval(timer);
  }, [forwardsOpen, refreshForwards]);

  /** CS-15 entry point: pods row → a `logs` activity in the bottom zone.
   *  Dedupe (CS-18a) makes opening the same pod again focus the existing tab.
   *  CS-16a: takes the pod's coordinates (a row or validated command args). */
  const openLogs = useCallback(
    (pod: PodRef, container?: string) => {
      const clusterId = liveActivity?.clusterId ?? pinned?.id;
      if (clusterId == null) return;
      const request = {
        kind: "logs" as const,
        clusterId,
        namespace: pod.namespace,
        target: logsTarget(pod.name),
        zone: "bottom" as const,
      };
      // CS-34-6: per-container Logs. The tab stays deduped per pod; the
      // requested container travels as `containerRequest` (new seq each time),
      // keyed by the tab's dedupe key.
      if (container !== undefined) {
        const key = dedupeKey(request);
        setLogsRequests((prev) => ({
          ...prev,
          [key]: { name: container, seq: (prev[key]?.seq ?? 0) + 1 },
        }));
      }
      dispatchShell({ type: "open", request });
    },
    [liveActivity, pinned],
  );

  /** CS-40 (40-3): the pods table's row menu = `rowMenuConfig` + the pod actions (design §4.4).
   *  Every action reuses an existing entry point; no new IPC. Built here because the entry
   *  points are declared after `rowMenuConfig`. */
  const rowMenuConfigFull = useMemo<RowMenuConfig | undefined>(
    () => (rowMenuConfig === undefined ? undefined : { ...rowMenuConfig, safeCluster: windowSafe }),
    [rowMenuConfig, windowSafe],
  );
  const podRowMenuConfig = useMemo<RowMenuConfig | undefined>(() => {
    if (rowMenuConfigFull === undefined) return undefined;
    const onAction = async (action: PodMenuAction, pod: PodRef): Promise<void> => {
      const clusterId = liveActivity?.clusterId ?? pinned?.id;
      if (clusterId == null) return;
      switch (action.kind) {
        case "logs":
          openLogs(pod, action.container);
          return;
        case "shell":
          // Defence in depth: the menu already disables Shell on a safe cluster; the backend
          // stays the authority (#55).
          if (windowSafe) return;
          openExecTab(
            { namespace: pod.namespace, pod: pod.name, container: action.container, shell: DEFAULT_EXEC_SHELL },
            clusterId,
          );
          return;
        case "portDialog":
          startPfFlow(pod, null, null);
          return;
      }
    };
    return { ...rowMenuConfigFull, pod: { safeCluster: windowSafe, onAction } };
  }, [rowMenuConfigFull, windowSafe, liveActivity, pinned, openLogs, openExecTab, startPfFlow]);

  /** CS-08a entry point: pods row → an `inspector` activity in the right
   *  zone (design.md §"App wiring" 2). Dedupe (CS-18a) makes opening the same
   *  pod again focus the existing tab; the pods tab stays live in main.
   *  `focus=false` (`Enter`) keeps DOM focus on the grid; `focus=true` (`d`)
   *  moves focus into `inspector-view` after render — even mid-load. */
  const openInspector = useCallback(
    (pod: PodRef, focus: boolean) => {
      const clusterId = liveActivity?.clusterId ?? pinned?.id;
      if (clusterId == null) return;
      const request = {
        kind: "inspector" as const,
        clusterId,
        namespace: pod.namespace,
        target: inspectorTarget(pod.name),
        zone: "right" as const,
        // CS-26-4 (R-26-5/F3): the Inspector keeps ONE preview tab; a pinned
        // tab of the same object still dedupes (right-zone rule 1).
        preview: true,
      };
      dispatchShell({ type: "open", request });
      if (focus) {
        setInspectorFocus((prev) => ({ key: dedupeKey(request), token: (prev?.token ?? 0) + 1 }));
      }
    },
    [liveActivity, pinned],
  );

  /** CS-09-2 entry point: pods row → a `yaml` activity in the MAIN zone
   *  (design §4.3). Dedupe (CS-18a) makes `y` on the same pod focus the
   *  existing tab. R4: opening a DIFFERENT yaml tab while the active one has
   *  unsent edits asks once before discarding them. */
  const openYaml = useCallback(
    (pod: PodRef) => {
      const clusterId = liveActivity?.clusterId ?? pinned?.id;
      if (clusterId == null) return;
      const request = {
        kind: "yaml" as const,
        clusterId,
        namespace: pod.namespace,
        target: `pod/${pod.name}`,
        zone: "main" as const,
      };
      const current = activeOf(shellRef.current, "main");
      if (
        current !== null &&
        current.kind === "yaml" &&
        yamlDirtyRef.current.get(current.id) === true &&
        dedupeKey(current) !== dedupeKey(request)
      ) {
        setDiscardConfirm({ id: current.id, action: () => dispatchShell({ type: "open", request }) });
        return;
      }
      dispatchShell({ type: "open", request });
    },
    [liveActivity, pinned, dispatchShell],
  );

  /** CS-21-2a (design §21-2a): the `inspector` request for ONE generic object
   *  — target `obj/<gvrKey>@<name>`, right zone; `namespace` null
   *  (cluster-scoped) ⇒ `"*"` (ui-shell §13.9). Shared by the open path and
   *  the row-action snapshot capture so both compute the SAME dedupeKey.
   *  Null when no cluster is connected. */
  const objectInspectorRequest = useCallback(
    (gvr: string, namespace: string | null, name: string) => {
      const clusterId = liveActivity?.clusterId ?? pinned?.id;
      if (clusterId == null) return null;
      return {
        kind: "inspector" as const,
        clusterId,
        namespace: namespace ?? ALL_NAMESPACES,
        target: objectInspectorTarget(gvr, name),
        zone: "right" as const,
      };
    },
    [liveActivity, pinned],
  );

  /** CS-21-2a: generic object → an `inspector` activity in the right zone
   *  (pods keep `pod/<name>` + InspectorView). Reached through the registry
   *  handler (`resource.openInspector` with `gvr`, R2); never steals DOM
   *  focus — click / Enter / retarget all keep focus on the grid. */
  const openObjectInspector = useCallback(
    (gvr: string, namespace: string | null, name: string) => {
      const request = objectInspectorRequest(gvr, namespace, name);
      if (request === null) return;
      // CS-26-4 (R-26-5/F3): same preview rule as the pod Inspector.
      dispatchShell({ type: "open", request: { ...request, preview: true } });
    },
    [objectInspectorRequest, dispatchShell],
  );

  /** CS-21-2a: generic object → a `yaml` activity in the MAIN zone (target
   *  `obj/<gvrKey>@<name>`). Same R4 dirty-guard as the pod `openYaml`. */
  const openObjectYaml = useCallback(
    (gvr: string, namespace: string | null, name: string) => {
      const clusterId = liveActivity?.clusterId ?? pinned?.id;
      if (clusterId == null) return;
      const request = {
        kind: "yaml" as const,
        clusterId,
        namespace: namespace ?? ALL_NAMESPACES,
        target: objectInspectorTarget(gvr, name),
        zone: "main" as const,
      };
      const current = activeOf(shellRef.current, "main");
      if (
        current !== null &&
        current.kind === "yaml" &&
        yamlDirtyRef.current.get(current.id) === true &&
        dedupeKey(current) !== dedupeKey(request)
      ) {
        setDiscardConfirm({ id: current.id, action: () => dispatchShell({ type: "open", request }) });
        return;
      }
      dispatchShell({ type: "open", request });
    },
    [liveActivity, pinned, dispatchShell],
  );

  /** CS-21-2a (R3): a move key CHANGED the table selection — retarget the
   *  OPEN right-zone inspector to the new row after a 150 ms debounce (one
   *  shared timer; rapid moves collapse to the last target). NEVER opens a
   *  panel when none is open: the check runs at schedule time AND again when
   *  the timer fires (the panel may have closed in between). Retarget passes
   *  NO snapshot — manifest only, like a reloaded tab; the retargeted panel's
   *  old snapshot is pruned (CS-21-2c review A1: click A, ↓B, ↑A must never
   *  show A's stale overview). */
  const retargetInspector = useCallback(
    (gvr: string, namespace: string | null, name: string) => {
      if (retargetTimerRef.current !== null) window.clearTimeout(retargetTimerRef.current);
      retargetTimerRef.current = null;
      const panel = activeOf(shellRef.current, "right");
      if (panel === null || panel.kind !== "inspector") return;
      retargetTimerRef.current = window.setTimeout(() => {
        retargetTimerRef.current = null;
        const now = activeOf(shellRef.current, "right");
        if (now === null || now.kind !== "inspector") return;
        // A1: the row snapshot of the panel being retargeted is stale now.
        objectSnapshotRef.current.delete(dedupeKey(now));
        if (gvr === "v1/pods") openInspector({ namespace: namespace ?? "", name }, false);
        else openObjectInspector(gvr, namespace, name);
      }, 150);
    },
    [openInspector, openObjectInspector],
  );

  /** CS-21-2d (OQ-l): resolve an ownerReference (apiVersion, kind) to a
   *  served resource of the WINDOW's cluster via the discovery kind index
   *  (preferred + listable entries). Unknown owner kinds ⇒ null — the panel
   *  renders plain text then. Never a cluster/context argument (DECISIONS
   *  #34): the index belongs to the connected cluster already. */
  const resolveOwner = useCallback(
    (apiVersion: string, kind: string): { gvr: string; namespaced: boolean } | null => {
      if (navKindIndex === null) return null;
      for (const entry of navKindIndex.entries) {
        const info = entry.info;
        const av = info.group === "" ? info.version : `${info.group}/${info.version}`;
        if (info.kind === kind && av === apiVersion) return { gvr: entry.key, namespaced: info.namespaced };
      }
      return null;
    },
    [navKindIndex],
  );

  /** CS-21-2d (OQ-l): Controlled By click ⇒ registry `view.showResource`
   *  (opens the owner's table + go-to row), source "menu" like the sidebar —
   *  never a direct shell dispatch. */
  const showOwnerResource = useCallback(
    (args: { gvr: string; namespace: string; select: string }) => {
      registry.dispatch(
        {
          id: "view.showResource",
          args: { gvr: args.gvr, namespace: args.namespace, select: args.select },
          source: "menu",
        },
        whenContextOf(document.activeElement),
      );
    },
    [registry],
  );

  /** CS-33 (33-3b): opening a topology node shows that object's table row in
   *  this window (same cluster, through `view.showResource`); the standalone
   *  Topology view closes so the table is visible. */
  const openTopologyNode = useCallback(
    (namespace: string, node: TopoNode) => {
      const gvrOfKind: Record<TopoKind, string> = {
        Pod: "v1/pods",
        Service: "v1/services",
        Deployment: "apps/v1/deployments",
        StatefulSet: "apps/v1/statefulsets",
        DaemonSet: "apps/v1/daemonsets",
        ReplicaSet: "apps/v1/replicasets",
        Job: "batch/v1/jobs",
        CronJob: "batch/v1/cronjobs",
        Ingress: "networking.k8s.io/v1/ingresses",
      };
      setTopologyOpen(false);
      showOwnerResource({ gvr: gvrOfKind[node.kind], namespace, select: node.name });
    },
    [showOwnerResource],
  );

  /** CS-08a row actions (UXR-5) — CS-16a: dispatched through the registry
   *  with source `menu` (same handlers as the view keys; behavior unchanged).
   *  CS-10b-2 adds `shell`, CS-11-2 adds `portForward`, CS-09-2 adds `yaml`
   *  (`resource.editYaml`) — the "not available yet" hint is gone in App. */
  const rowActions = useMemo<PodRowActions>(
    () => ({
      inspect: (pod) => {
        registryRef.current?.dispatch(
          { id: "resource.openInspector", args: { namespace: pod.namespace, name: pod.name }, source: "menu" },
          whenContextOf(document.activeElement),
        );
      },
      describe: (pod) => {
        registryRef.current?.dispatch(
          { id: "resource.describe", args: { namespace: pod.namespace, name: pod.name }, source: "menu" },
          whenContextOf(document.activeElement),
        );
      },
      logs: (pod) => {
        registryRef.current?.dispatch(
          { id: "resource.logs", args: { namespace: pod.namespace, name: pod.name }, source: "menu" },
          whenContextOf(document.activeElement),
        );
      },
      shell: (pod) => {
        registryRef.current?.dispatch(
          { id: "resource.shell", args: { namespace: pod.namespace, name: pod.name }, source: "menu" },
          whenContextOf(document.activeElement),
        );
      },
      portForward: (pod) => {
        registryRef.current?.dispatch(
          { id: "resource.portForward", args: { namespace: pod.namespace, name: pod.name }, source: "menu" },
          whenContextOf(document.activeElement),
        );
      },
      yaml: (pod) => {
        registryRef.current?.dispatch(
          { id: "resource.editYaml", args: { namespace: pod.namespace, name: pod.name }, source: "menu" },
          whenContextOf(document.activeElement),
        );
      },
    }),
    [whenContextOf],
  );

  const onCloseAll = useCallback((zone: ZoneId) => {
    dispatchShell({ type: "closeAll", zone });
  }, []);

  const onMoveTo = useCallback((id: string, zone: ZoneId) => {
    dispatchShell({ type: "moveTo", id, zone });
  }, []);

  const onTogglePin = useCallback((id: string) => {
    dispatchShell({ type: "togglePin", id });
  }, []);

  /** CS-26-4 (R-26-5, OQ-26-18): Duplicate — copy the tab, pin both, focus
   *  the copy (the reducer no-ops for sessions / a full zone). */
  const onDuplicateTab = useCallback((id: string) => {
    dispatchShell({ type: "duplicate", id });
  }, []);

  /** empty-main "Open Pods" (B87/B94d): the window's cluster + default ns. */
  const openPods = useCallback(() => {
    if (pinned === null) return;
    dispatchShell({
      type: "open",
      request: {
        kind: "workloads",
        clusterId: pinned.id,
        namespace: pinned.defaultNamespace,
        target: PODS_TARGET,
      },
    });
  }, [pinned]);

  /** `/` and `r` fire when `pods-view` itself is the target OR the event
   *  bubbles from the pods grid (CS-08a) — never while typing in an input or
   *  on a child button (ui-shell §6.3). The grid is identified by its
   *  semantic `pods-grid` class (PodsTable, interactive mode), never by a
   *  test attribute. */
  const onViewKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      const target = e.target;
      const fromGrid = target instanceof HTMLElement && target.classList.contains("pods-grid");
      if (target !== e.currentTarget && !fromGrid) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        filterInputRef.current?.focus();
      } else if (e.key === "r") {
        e.preventDefault();
        refresh();
      }
    },
    [refresh],
  );

  // ---- CS-12-2 mutation handlers (design §4.5, D7/D8) ----------------------
  // Opens ONE MutationDialog for the window's cluster. Refuses (`unavailable`)
  // when no cluster is connected or the focused tab is stale (pinned to
  // another cluster); a bad target / unsupported action is `failed`. Nothing
  // mutates here — the dialog's dry-run + typed confirm gate the write, and
  // the commands are never agent-reachable (the registry refuses `agent`
  // before this runs).
  // CS-28 (28-3w): this SAME handler serves cluster-scoped Delete (no
  // namespace ⇒ Delete only, scope proven by the backend). The registry
  // `resource.delete` schema keeps `namespace` REQUIRED (frozen TARGET_ARGS,
  // Q4: the command/palette path stays closed for cluster-scoped objects),
  // so the cluster UI surfaces call this handler directly.
  const openMutation = (kind: MutationKind, args: CommandArgs): CommandOutcome => {
    const cluster = pinnedRef.current;
    if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
    const focused = focusedActivity(shellRef.current);
    if (focused !== null && focused.clusterId !== cluster.id) {
      return { ok: false, code: "unavailable", message: "the focused tab belongs to another cluster" };
    }
    const gvr = typeof args.gvr === "string" ? args.gvr : "";
    const namespace = typeof args.namespace === "string" ? args.namespace : "";
    const name = typeof args.name === "string" ? args.name : "";
    const target = targetFromGvr(gvr, namespace, name);
    if (target === null) return { ok: false, code: "failed", message: "invalid resource target" };
    // CS-28 (design D1/D8): no namespace = a cluster-scoped CLAIM — Delete
    // only; the backend PROVES the scope from discovery before any dry-run
    // and refuses a namespaced kind without a namespace. Canonicalize the
    // claim to `null` (the wire's cluster-scope value, G2 L2).
    const clusterScope = target.namespace === "";
    const flowTarget = clusterScope ? { ...target, namespace: null } : target;
    const supported = clusterScope ? clusterActionsFor(flowTarget) : actionsFor(flowTarget);
    if (!supported.includes(kind)) {
      return { ok: false, code: "failed", message: "action not supported for this resource" };
    }
    setMutationFlow({
      kind,
      target: flowTarget,
      clusterId: cluster.id,
      contextName: cluster.contextName,
      // Security review 07-2 (M1/M2): freeze the effective gate at flow
      // open — read-only always requires typing; a later broadcast only
      // affects the NEXT dialog, never this one.
      typedDeleteConfirm: effectiveTypedDelete(settingsRef.current),
      // CS-28 Q3: freeze the window's pin at flow open (same pattern) — the
      // notice/reset compare against the pin the user started the flow with.
      pinnedNamespace: currentNamespaceRef.current,
    });
    return { ok: true };
  };

  // ---- CS-22-4/5 workload ops handlers (design §4.2, D12; ui-ux §1–§5) ------
  // Cordon / uncordon open the ONE Confirm-only node dialog; drain opens the
  // DrainDialog — both for the window's cluster. Same refusals as openMutation:
  // `unavailable` with no cluster or a stale focused tab; the node name is
  // schema-validated (OBJECT_NAME_PATTERN) before this runs. Nothing mutates
  // here — the dialog's dry-run + Confirm gate the write, and the commands are
  // never agent-reachable.
  const openNodeOps = (kind: "cordon" | "uncordon" | "drain", args: CommandArgs): CommandOutcome => {
    const cluster = pinnedRef.current;
    if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
    const focused = focusedActivity(shellRef.current);
    if (focused !== null && focused.clusterId !== cluster.id) {
      return { ok: false, code: "unavailable", message: "the focused tab belongs to another cluster" };
    }
    const node = typeof args.name === "string" ? args.name : "";
    if (node === "") return { ok: false, code: "failed", message: "invalid resource target" };
    if (kind === "drain") {
      // ui-ux Q13: the cluster display name / server host the window already
      // knows from the context list (no new IPC); absent ⇒ drop the Cluster row.
      const entry = (contexts ?? []).find((c) => c.name === cluster.contextName);
      const clusterName = entry?.cluster ?? entry?.server ?? null;
      setOpsFlow({ kind, clusterId: cluster.id, contextName: cluster.contextName, node, clusterName });
    } else {
      setOpsFlow({ kind, clusterId: cluster.id, contextName: cluster.contextName, node });
    }
    return { ok: true };
  };

  // ---- CS-16a command handlers (design §App wiring 2) -----------------------
  // Re-set EVERY render so closures never go stale. Handlers return outcomes,
  // never throw; no command takes a `clusterId` — they act on the window's
  // cluster (`pinnedRef`). `table.filter`/`table.filter.clear` get NO handler
  // (view-local keys) ⇒ palette hides them, dispatch ⇒ unavailable.
  registry.setHandlers({
    "workbench.showPalette": (args, source) => {
      // CS-16b scope (breadcrumb): keep the levels the caller did not name.
      const ns = typeof args.namespace === "string" ? args.namespace : null;
      const gvrArg = typeof args.gvr === "string" ? args.gvr : null;
      const gvr = gvrArg !== null && parseGvrKey(gvrArg) !== null ? gvrArg : null;
      const scope = ns !== null || gvr !== null ? { namespace: ns, gvr } : null;
      openPalette(typeof args.text === "string" ? args.text : "", focusAtDispatch(source), scope);
      return { ok: true };
    },
    "workbench.quickOpen": (_args, source) => {
      openPalette("", focusAtDispatch(source));
      return { ok: true };
    },
    "workbench.switchContext": (args, source) => {
      if (typeof args.context !== "string") {
        openPalette(":ctx ", focusAtDispatch(source));
        return { ok: true };
      }
      const name = args.context;
      // Only a name from listContexts — the normal connect flow (pin,
      // auth-wait; kubeconfig never written — DECISIONS #29).
      if (!(contexts ?? []).some((c) => c.name === name)) {
        return { ok: false, code: "failed", message: "unknown context" };
      }
      chooseContext(name);
      return { ok: true, value: { context: name } };
    },
    // CS-23-4: user-only (agentAllowed:false) — opens an empty window.
    "workbench.newWindow": () => {
      void requestWindow(null);
      return { ok: true };
    },
    "workbench.switchNamespace": (args, source) => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      if (typeof args.namespace !== "string") {
        openPalette(":ns ", focusAtDispatch(source));
        return { ok: true };
      }
      const namespace = args.namespace;
      // CS-06b-2c-3 (D-4, CS-20 gate): defence in depth — the handler
      // validates its own argument BEFORE any dispatch (the registry schema
      // already filters dispatches; CS-20 callers reach the handler directly).
      // "*" (ALL_NAMESPACES) stays valid. Fixed message; never echoes the value.
      if (namespace !== ALL_NAMESPACES && !isValidNamespace(namespace)) {
        return { ok: false, code: "failed", message: "invalid namespace" };
      }
      // CS-43 (G1 B-1): branch on the scope control's state. Enabled → change
      // the scope tab's pin in place (same tab id; stale `ns=` dropped from its
      // route). Disabled (no scope tab, or a cluster-scoped list/inspector is
      // focused) → today's Pods-tab open, so the change is always visible and
      // never silently retargets a background tab.
      const control = scopeControlState(
        shellRef.current,
        cluster.id,
        (gvr) => navKindIndexRef.current?.byKey.get(gvr)?.info.namespaced ?? false,
        (gvr) => kindMetaOfGvr(gvr).label,
      );
      if (control.enabled) {
        dispatchShell({
          type: "setNamespace",
          id: control.targetId,
          namespace,
          route: rescopedRoute(shellRef.current.activities[control.targetId]?.route),
        });
        return { ok: true, value: { namespace } };
      }
      // Open/dedupe a Pods tab pinned to the choice (UXR-1/Q1) — the normal
      // shell `open` + watch path keeps the UXR-10 gate (allowLarge:false).
      dispatchShell({
        type: "open",
        request: { kind: "workloads", clusterId: cluster.id, namespace, target: PODS_TARGET },
      });
      return { ok: true, value: { namespace } };
    },
    "workbench.showKeybindings": () => {
      // The context captured at dispatch time — BEFORE the overlay takes
      // focus, so `?` from the grid still shows the Table section (UXR-22).
      openCheatSheet(lastCtxRef.current);
      return { ok: true };
    },
    // CS-07 (design §4.4): Ctrl/Cmd+, / palette — never agent-reachable
    // (the registry refuses `agent` before this runs; agentAllowed:false).
    "workbench.openSettings": () => {
      setSettingsFocusCluster(null);
      openSettings();
      return { ok: true };
    },
    // CS-37 (37-3a): bottom item / reason links open Settings › Clusters with
    // this window's cluster row focused. User-only (agentAllowed:false).
    "settings.openClusters": () => {
      setSettingsFocusCluster(safeContext);
      openSettings();
      return { ok: true };
    },
    // CS-37 (37-3a): plain toggle of this window's cluster; user-only.
    "cluster.toggleSafe": () => {
      toggleWindowSafe();
      return { ok: true };
    },
    // CS-30 30-3 (ui-ux §3–§6): the one-line CLI bar. User-only
    // (agentAllowed:false). The bar captures/restores focus itself (Q24),
    // so this does NOT rememberFocusOwner / closeOverlay.
    "workbench.openCliBar": () => {
      setOverlay({ kind: "clibar" });
      return { ok: true };
    },
    // CS-30 30-3 (Q6/Q18/Q23): focus the last chip of the active terminal.
    // Bumps the view's focusChipToken; a no-op when that terminal has none.
    "terminal.focusLastChip": () => {
      const shellNow = shellRef.current;
      const bottomTerminals = tabsOf(shellNow, "bottom").filter((t) => t.kind === "terminal");
      if (bottomTerminals.length === 0) {
        return { ok: false, code: "unavailable", message: "no terminal open" };
      }
      const active = activeOf(shellNow, "bottom");
      const target =
        active !== null && active.kind === "terminal" ? active : bottomTerminals[0];
      setChipFocus((prev) => ({ id: target.id, token: (prev?.token ?? 0) + 1 }));
      return { ok: true };
    },
    "workbench.navigateBack": () => {
      dispatchShell({ type: "navigateBack" });
      return { ok: true };
    },
    "workbench.navigateForward": () => {
      dispatchShell({ type: "navigateForward" });
      return { ok: true };
    },
    // CS-26-6: the panel chords keep their meaning per mode (ui-ux "Panels"):
    // docked -> today's zone toggle; hidden -> Show; auto -> toggle the peek.
    "workbench.togglePanel": () => {
      const mode = dockModeOf("bottom");
      if (mode === "hidden") {
        onDockShow("bottom");
        return { ok: true };
      }
      if (mode === "auto") {
        toggleDockPeek("bottom");
        return { ok: true };
      }
      dispatchShell({ type: "toggleZone", zone: "bottom" });
      return { ok: true };
    },
    "workbench.toggleAuxBar": () => {
      const mode = dockModeOf("right");
      if (mode === "hidden") {
        onDockShow("right");
        return { ok: true };
      }
      if (mode === "auto") {
        toggleDockPeek("right");
        return { ok: true };
      }
      dispatchShell({ type: "toggleZone", zone: "right" });
      return { ok: true };
    },
    // CS-21-1 (ruling A): Ctrl/Cmd+B — same navState as the rail `nav-toggle`
    // button; in-session only (persist = CS-07), never steals focus.
    "workbench.toggleSideBar": () => {
      const mode = dockModeOf("left");
      if (mode === "hidden") {
        onDockShow("left");
        return { ok: true };
      }
      if (mode === "auto") {
        toggleDockPeek("left");
        return { ok: true };
      }
      setNavState((s) => setCollapsed(s, !s.collapsed));
      return { ok: true };
    },
    // CS-10a (design §4.2): never opens a second shell — first terminal,
    // else show/focus the most recent one, or hide when focus is already
    // inside a terminal. Hiding never stops a shell (keep-mounted rule).
    "workbench.toggleTerminal": () => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      const shellNow = shellRef.current;
      const bottomTerminals = tabsOf(shellNow, "bottom").filter((t) => t.kind === "terminal");
      if (bottomTerminals.length === 0) {
        // CS-27 (R-27-a): the window's sticky namespace, not the live Pods pin.
        const namespace = currentNamespaceRef.current;
        dispatchShell({
          type: "open",
          request: { kind: "terminal", clusterId: cluster.id, namespace, target: "", zone: "bottom" },
        });
        revealBottomDock();
        return { ok: true };
      }
      if (shellNow.zones.bottom.visible && terminalFocusOf(document.activeElement)) {
        dispatchShell({ type: "toggleZone", zone: "bottom" });
        return { ok: true };
      }
      // Show + activate the most recently active terminal tab (focusCore
      // also makes the zone visible).
      const ids = new Set(bottomTerminals.map((t) => t.id));
      let target = bottomTerminals[0].id;
      for (let i = shellNow.recency.length - 1; i >= 0; i -= 1) {
        if (ids.has(shellNow.recency[i])) {
          target = shellNow.recency[i];
          break;
        }
      }
      dispatchShell({ type: "focus", id: target });
      revealBottomDock();
      return { ok: true };
    },
    // CS-26-5 (R-26-8): ALWAYS opens a NEW bottom terminal on the window's
    // pinned context — the same request shape as toggleTerminal's first
    // shell plus `newTab: true` (DECISIONS #35). `open` focuses the new tab,
    // which also makes a hidden bottom zone visible; shells keep running.
    // Never agent-reachable (the registry refuses `agent` before this runs).
    "workbench.newTerminal": () => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      const namespace = liveActivityRef.current?.namespace ?? cluster.defaultNamespace;
      dispatchShell({
        type: "open",
        request: { kind: "terminal", clusterId: cluster.id, namespace, target: "", zone: "bottom" },
        newTab: true,
      });
      revealBottomDock();
      return { ok: true };
    },
    // CS-31 (design §5): the seven layout commands — user-only, no args, no
    // default keybinding. popOut/redock act on the ACTIVE main tab.
    "workbench.popOut": () => {
      // G2 fix round (LOW-5, #46): a pop-out window never pops out again.
      if (layoutRole === "popout") {
        return { ok: false, code: "unavailable", message: "already a pop-out window" };
      }
      const active = activeOf(shellRef.current, "main");
      if (active === null) return { ok: false, code: "unavailable", message: "no active tab" };
      popOutTab(active.id);
      return { ok: true };
    },
    "workbench.redock": () => {
      const active = activeOf(shellRef.current, "main");
      if (active === null) return { ok: false, code: "unavailable", message: "no active tab" };
      redockTab(active.id);
      return { ok: true };
    },
    "workbench.splitRight": () => {
      dispatchShell({ type: "splitMain", orientation: "horizontal" });
      return { ok: true };
    },
    "workbench.splitDown": () => {
      dispatchShell({ type: "splitMain", orientation: "vertical" });
      return { ok: true };
    },
    "workbench.unsplit": () => {
      dispatchShell({ type: "unsplitMain" });
      return { ok: true };
    },
    "workbench.reloadLayout": () => {
      void reloadLayout();
      return { ok: true };
    },
    "workbench.resetLayout": () => {
      setResetConfirmOpen(true);
      return { ok: true };
    },
    // CS-10a escape hatch out of xterm (mod+shift+m): focus the active
    // main-zone tab body (the pods view when it is live).
    "workbench.focusMain": () => {
      const main = activeOf(shellRef.current, "main");
      if (main?.kind === "workloads" && podsViewRef.current !== null) {
        podsViewRef.current.focus();
        return { ok: true };
      }
      const zoneEl = document.querySelector<HTMLElement>(`section[aria-label="${ZONE_LABELS.main}"]`);
      const focusable = zoneEl?.querySelector<HTMLElement>(
        '[tabindex="0"], button, input, select, textarea, a[href]',
      );
      if (focusable === undefined || focusable === null) {
        return { ok: false, code: "unavailable", message: "no focusable main area" };
      }
      focusable.focus();
      return { ok: true };
    },
    "workbench.closeAllTabs": (args) => {
      const zone = args.zone === "bottom" || args.zone === "right" ? args.zone : "main";
      dispatchShell({ type: "closeAll", zone });
      return { ok: true };
    },
    "workbench.refresh": () => {
      if (liveActivityRef.current === null) {
        return { ok: false, code: "unavailable", message: "no live pods view" };
      }
      refresh();
      return { ok: true };
    },
    "view.showWorkloads": (args) => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      // CS-27 (R-27-a): no explicit namespace ⇒ the window's sticky one.
      const namespace =
        typeof args.namespace === "string" ? args.namespace : currentNamespaceRef.current;
      // CS-06b-2b (D6): the route is UNTRUSTED (palette today, agent CS-20) —
      // decode it through routeToFilter (all filter caps) BEFORE opening
      // anything. CS-06b-2c-1 (D-S2, L3): EVERY decode failure reports ONE
      // generic message — codec messages can echo decoded values, and the
      // agent must never get them back. The route's `ns` stays a filter
      // scope — the tab pin is `namespace`.
      let route: string | undefined;
      if (typeof args.route === "string") {
        const decoded = routeToFilter(args.route);
        if (!decoded.ok) return { ok: false, code: "failed", message: INVALID_ROUTE_MESSAGE };
        route = toRouteQuery(decoded.ast);
      }
      // CS-26-4 (R-26-5, OQ-26-17): a sidebar click opens in preview
      // (Ctrl/Cmd/middle-click = newTab); palette/agent dispatches carry no
      // nav context and keep today's dedupe+append behaviour.
      const navOpts = navOpenOptsRef.current;
      const newTab = navOpts?.newTab === true ? true : undefined;
      const request = {
        kind: "workloads" as const,
        clusterId: cluster.id,
        namespace,
        target: PODS_TARGET,
        route,
        ...(navOpts !== null ? { preview: true } : {}),
      };
      // CS-06b-2c-1 (D-S3, L4): success ONLY when the tab really opened and
      // the canonical route is on it. Pre-check against the CURRENT shell ref
      // (R6: the dispatch wrapper keeps it synchronous) BEFORE dispatching —
      // a rejected open or an unstorable route dispatches NOTHING.
      const outcome = openOutcome(shellRef.current, request, newTab);
      if (outcome.id === null) {
        return { ok: false, code: "failed", message: TAB_NOT_OPENED_MESSAGE };
      }
      if (route !== undefined && route !== "" && outcome.state.activities[outcome.id]?.route !== route) {
        return { ok: false, code: "failed", message: ROUTE_NOT_STORED_MESSAGE };
      }
      dispatchShell({ type: "open", request, newTab });
      return { ok: true, value: { namespace } };
    },
    "view.showResource": (args): CommandOutcome => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      const key = typeof args.gvr === "string" ? args.gvr : "";
      if (parseGvrKey(key) === null) {
        return { ok: false, code: "failed", message: "invalid resource type" };
      }
      // CS-27 (R-27-a): no explicit namespace ⇒ the window's sticky one.
      // CS-43: a cluster-scoped kind (index loaded, not namespaced) always
      // opens pinned to "*", so it is one tab per window, not one per namespace.
      const kindInfo = navKindIndexRef.current?.byKey.get(key);
      const namespace =
        kindInfo !== undefined && !kindInfo.info.namespaced
          ? ALL_NAMESPACES
          : typeof args.namespace === "string"
            ? args.namespace
            : currentNamespaceRef.current;
      const select = typeof args.select === "string" ? args.select : null;
      // CS-26-4 (R-26-5, OQ-26-17): sidebar-click context only (see
      // navOpenOptsRef) — palette goto keeps today's behaviour.
      const navOpts = navOpenOptsRef.current;
      const newTab = navOpts?.newTab === true ? true : undefined;
      const preview = navOpts !== null ? { preview: true } : {};
      if (key === PODS_TARGET) {
        // CS-16b go-to: a pod `select` opens that pod's inspector — it needs
        // a real namespace and a valid pod name (never sent to Rust).
        if (select !== null) {
          if (namespace === ALL_NAMESPACES) {
            return { ok: false, code: "failed", message: "a namespace is required to select a pod" };
          }
          if (!isPodSelectName(select)) {
            return { ok: false, code: "failed", message: "invalid pod name" };
          }
        }
        dispatchShell({
          type: "open",
          request: { kind: "workloads", clusterId: cluster.id, namespace, target: PODS_TARGET, ...preview },
          newTab,
        });
        if (select !== null) openInspector({ namespace, name: select }, false);
        return { ok: true, value: select === null ? { namespace } : { namespace, select } };
      }
      // CS-29a (29-5): a PLAIN open of the Nodes tab drops any pending
      // `view.topNodes` request — the tab (re)opens in server order.
      if (key === "v1/nodes") setNodesTopRequest(null);
      // `resources` activity with target = gvrKey; a `select` becomes the
      // tab's go-to row once the table lists it (CS-16b design wiring 3).
      dispatchShell({
        type: "open",
        request: { kind: "resources", clusterId: cluster.id, namespace, target: key, ...preview },
        newTab,
      });
      if (select !== null) {
        const tab = {
          kind: "resources" as const,
          clusterId: cluster.id,
          namespace,
          target: key,
          zone: "main" as const,
        };
        setTableSelect((prev) => ({
          key: dedupeKey(tab),
          namespace: namespace === ALL_NAMESPACES ? null : namespace,
          name: select,
          token: (prev?.token ?? 0) + 1,
        }));
      }
      return { ok: true, value: select === null ? { gvr: key, namespace } : { gvr: key, namespace, select } };
    },
    // CS-29a (29-5, design Q5): "Top: nodes by CPU" — opens/focuses the
    // Nodes resources tab pre-sorted by CPU descending (TOP_BY_CPU). No
    // args, never agent-reachable (the registry refuses `agent` first).
    // The request token rides the NodesUsageTable remount key, so an
    // ALREADY-open tab also re-opens sorted (ResourceTable seeds its local
    // extra sort at mount only). Same open pre-check as view.showWorkloads
    // (D-S3): success ONLY when the tab really opened.
    // CS-33 (33-3a): the three Helm commands (user-only, no args — the
    // registry refuses agents and any argument first). Rollback / uninstall
    // need a chosen release, so they open the Helm releases view where the
    // release is picked and the confirm dialog (context, plan, typed name)
    // runs; they never act on their own.
    // CS-53 (design §5): the Helm view is a tab. `releases.open` = open-or-activate;
    // rollback/uninstall never act on their own — with a release selected in the
    // active main helm tab they activate it and move focus into its inspector;
    // without one they open/activate the list and refuse with a reason.
    "helm.releases.open": (): CommandOutcome => {
      if (pinnedRef.current === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      setTopologyOpen(false);
      setApplyDocs((a) => ({ ...a, open: false }));
      openHelmTab(navOpenOptsRef.current?.newTab === true);
      return { ok: true };
    },
    "helm.release.rollback": (): CommandOutcome => helmReleaseCommand(),
    "helm.release.uninstall": (): CommandOutcome => helmReleaseCommand(),
    // CS-33 (33-3c): `yaml.applyDocuments` (user-only, no args — no text or
    // cluster can be passed) opens an EMPTY editor of the window's own cluster;
    // applying still needs the dry-run ticket.
    "yaml.applyDocuments": (): CommandOutcome => {
      if (pinnedRef.current === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      setTopologyOpen(false);
      setApplyDocs((a) => ({ open: true, text: undefined, seq: a.seq + 1 }));
      return { ok: true };
    },
    // CS-33 (33-3b): `topology.open` (user-only, no args) opens the standalone
    // Topology view of the window's own cluster; the root is typed in the panel.
    "topology.open": (): CommandOutcome => {
      if (pinnedRef.current === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      setApplyDocs((a) => ({ ...a, open: false }));
      setTopologyOpen(true);
      return { ok: true };
    },
    "view.topNodes": (): CommandOutcome => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      // Nodes are cluster-scoped; the sticky namespace rides along like
      // view.showResource (the table plan ignores it for cluster kinds).
      const namespace = currentNamespaceRef.current;
      const request = { kind: "resources" as const, clusterId: cluster.id, namespace, target: "v1/nodes" };
      const outcome = openOutcome(shellRef.current, request);
      if (outcome.id === null) return { ok: false, code: "failed", message: TAB_NOT_OPENED_MESSAGE };
      dispatchShell({ type: "open", request });
      const key = dedupeKey({ ...request, zone: "main" as const });
      setNodesTopRequest((prev) => ({ key, token: (prev?.token ?? 0) + 1 }));
      return { ok: true, value: { gvr: "v1/nodes", namespace } };
    },
    // CS-29a (29-5, design Q5): "Top: pods by CPU" — opens/focuses the
    // live pods view with the App-owned usage sort = CPU descending
    // (TOP_BY_CPU). Rows are sorted by the App on the captured usage
    // index, NOT through a --sort-by filter. User-only until CS-20.
    "view.topPods": (): CommandOutcome => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      const namespace = currentNamespaceRef.current;
      const request = { kind: "workloads" as const, clusterId: cluster.id, namespace, target: PODS_TARGET };
      const outcome = openOutcome(shellRef.current, request);
      if (outcome.id === null) return { ok: false, code: "failed", message: TAB_NOT_OPENED_MESSAGE };
      dispatchShell({ type: "open", request });
      setPodsPortsSort(null);
      setPodsStatusSort(null);
      setPodsUsageSort({ key: dedupeKey({ ...request, zone: "main" as const }), sort: TOP_BY_CPU });
      return { ok: true, value: { namespace } };
    },
    "resource.openInspector": (args) => {
      const namespace = typeof args.namespace === "string" ? args.namespace : "";
      const name = typeof args.name === "string" ? args.name : "";
      // CS-21-2a (R2): absent gvr ⇒ v1/pods (backward compatible); any other
      // gvr opens the generic ObjectInspector panel — no focus steal (the
      // pod `d` focus behavior stays on resource.describe).
      const gvr = typeof args.gvr === "string" ? args.gvr : "v1/pods";
      if (gvr === "v1/pods") openInspector({ namespace, name }, false);
      else openObjectInspector(gvr, namespace === "" ? null : namespace, name);
      return { ok: true };
    },
    "resource.describe": (args) => {
      openInspector(
        { namespace: typeof args.namespace === "string" ? args.namespace : "", name: typeof args.name === "string" ? args.name : "" },
        true,
      );
      return { ok: true };
    },
    "resource.logs": (args) => {
      openLogs({
        namespace: typeof args.namespace === "string" ? args.namespace : "",
        name: typeof args.name === "string" ? args.name : "",
      });
      return { ok: true };
    },
    // CS-10b-2 (design §4.2): the first MUTATING command — exec is a write
    // into the container (DECISIONS #37); never agent-reachable (the registry
    // refuses `agent` before this handler runs). Anchors the picker to the
    // pod's row when it is in the DOM, else to the current focus target.
    "resource.shell": (args) => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      const namespace = typeof args.namespace === "string" ? args.namespace : "";
      const name = typeof args.name === "string" ? args.name : "";
      const row = document.getElementById(`pod-row-${namespace}.${name}`);
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      // Anchor to the pod's row when present; focus returns to the grid (the
      // row itself is not focusable). From the palette there is no row — the
      // popover falls back to the table and the palette restores its own focus.
      startShellFlow({ namespace, name }, row ?? active, row !== null ? active : null);
      return { ok: true };
    },
    // CS-11-2 (design §4.2/§4.3): port-forward — mutating like exec, never
    // agent-reachable (the registry refuses `agent` before this handler runs).
    // Opens the dialog; NOTHING is forwarded before the user presses Start.
    // Anchors to the pod's row exactly like resource.shell.
    "resource.portForward": (args) => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      const namespace = typeof args.namespace === "string" ? args.namespace : "";
      const name = typeof args.name === "string" ? args.name : "";
      const row = document.getElementById(`pod-row-${namespace}.${name}`);
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      startPfFlow({ namespace, name }, row ?? active, row !== null ? active : null);
      return { ok: true };
    },
    // CS-25-2 (design §3/§4): port-forward from a Service — opens the
    // Service's object inspector, whose port rows / header button open the
    // forward popover. Mutating and never agent-reachable (the registry
    // refuses `agent` before this handler runs). NOTHING is forwarded before
    // the user presses Start in the popover.
    "resource.portForwardService": (args) => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      const namespace = typeof args.namespace === "string" ? args.namespace : "";
      const name = typeof args.name === "string" ? args.name : "";
      openObjectInspector("v1/services", namespace, name);
      return { ok: true };
    },
    // CS-09-2 (design §4.2/§4.3, D13): opens (or focuses) the pod's YAML
    // editor tab. Mutating (the editor can apply) and never agent-reachable
    // (the registry refuses `agent` before this handler runs). Opening alone
    // writes nothing — the write is gated by dry-run + explicit confirms.
    "resource.editYaml": (args) => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      const namespace = typeof args.namespace === "string" ? args.namespace : "";
      const name = typeof args.name === "string" ? args.name : "";
      // CS-21-2a (R2): absent gvr ⇒ v1/pods; any other gvr opens the generic
      // object's YAML tab (same R4 dirty-guard as the pod path).
      const gvr = typeof args.gvr === "string" ? args.gvr : "v1/pods";
      if (gvr === "v1/pods") openYaml({ namespace, name });
      else openObjectYaml(gvr, namespace === "" ? null : namespace, name);
      return { ok: true };
    },
    // CS-12-2 (design D7/D8): delete / scale / rollout restart — mutating and
    // never agent-reachable (the registry refuses `agent` first). Each opens
    // the ONE D5 confirm dialog; no direct key, no palette entry (required
    // args). The write is gated by the dialog's dry-run + typed confirm.
    "resource.delete": (args) => openMutation("delete", args),
    "resource.scale": (args) => openMutation("scale", args),
    "resource.restart": (args) => openMutation("restart", args),
    // CS-22-4 (design D12/§4.2, ui-ux Q1/Q2): opens the rollout panel for the
    // target on the WINDOW's cluster — a read surface; nothing is prepared
    // until an "Undo to" button is used. The panel docks beside the main-zone
    // tab active at dispatch (from a resources table: right of that table,
    // ui-ux §1); it never opens or retargets a tab itself. Refusals:
    // `unavailable` with no cluster, a stale focused tab or no main tab to
    // dock beside; `failed` for an unsupported target. Never agent-reachable
    // (the registry refuses `agent` before this runs).
    "resource.rolloutUndo": (args) => {
      const cluster = pinnedRef.current;
      if (cluster === null) return { ok: false, code: "unavailable", message: "no cluster connected" };
      const focused = focusedActivity(shellRef.current);
      if (focused !== null && focused.clusterId !== cluster.id) {
        return { ok: false, code: "unavailable", message: "the focused tab belongs to another cluster" };
      }
      const gvr = typeof args.gvr === "string" ? args.gvr : "";
      const namespace = typeof args.namespace === "string" ? args.namespace : "";
      const name = typeof args.name === "string" ? args.name : "";
      const target = targetFromGvr(gvr, namespace, name);
      if (target === null) return { ok: false, code: "failed", message: "invalid resource target" };
      if (!rolloutSupported(target)) {
        return { ok: false, code: "failed", message: "action not supported for this resource" };
      }
      const anchor = activeOf(shellRef.current, "main");
      if (anchor === null || anchor.clusterId !== cluster.id) {
        return { ok: false, code: "unavailable", message: "no open tab to dock the rollout panel beside" };
      }
      setRolloutFlow({
        clusterId: cluster.id,
        contextName: cluster.contextName,
        target,
        anchorId: anchor.id,
        kindLabel:
          navKindIndex?.byKey.get(gvr)?.info.kind ?? ROLLOUT_KIND_LABELS[target.resource] ?? target.resource,
      });
      return { ok: true };
    },
    // CS-22-4 (design D12): Confirm-only cordon / uncordon dialogs.
    "resource.cordon": (args) => openNodeOps("cordon", args),
    "resource.uncordon": (args) => openNodeOps("uncordon", args),
    // CS-22-5 (design D12): the node DrainDialog (options + preview + progress).
    "resource.drain": (args) => openNodeOps("drain", args),
  });

  // ---- derived render state -------------------------------------------------
  // CS-06b-2a: `liveView` is the merged subset view or the single CS-06 store
  // (computed above) — the rest of the render path is unchanged.
  const status = liveView.status;
  const committedCount = liveView.rows.size;
  const entries = rowsOf(liveView);
  const rowsWithLiveAge: PodRow[] = entries.map((e) => ({
    ...e.row,
    ageSecs: liveAgeSecs(e, now),
  }));
  // CS-29a (29-5): the live pods view's usage scope — the SAME expression
  // the table's poller gets (hoisted so the row sort and the poller can
  // never drift apart). Subset views have no metrics list (CS-06b-2a).
  const podsUsageArgs = subsetMode
    ? null
    : liveActivity
      ? usageListArgsOf(buildArgs(liveActivity, appliedAst, false))
      : null;
  // The usage sort applies only to the tab it was requested for (a header
  // click or view.topPods); another live tab keeps the kubectl sort.
  const activeUsageSort =
    podsUsageSort !== null && liveActivity !== null && podsUsageSort.key === dedupeKey(liveActivity)
      ? podsUsageSort.sort
      : null;
  // Only a capture of the CURRENT scope may sort rows (a stale scope's
  // numbers never leak into a new one — same identity the poller uses).
  const usageIndex =
    podUsageCapture !== null && podsUsageArgs !== null && podUsageCapture.scope === usageScopeKey(podsUsageArgs)
      ? podUsageCapture.index
      : EMPTY_USAGE_INDEX;
  const activeStatusChips: readonly StatusChip[] =
    podsStatusChips !== null && liveActivity !== null && podsStatusChips.key === dedupeKey(liveActivity)
      ? podsStatusChips.chips
      : [];
  const typedRows = applyLocalFilter(rowsWithLiveAge, appliedAst.terms);
  // CS-55 (part B): status chips AND with the typed filter; counts are over the typed rows.
  const statusChipCounts = countStatusChips(typedRows);
  const filteredRows = applyStatusChips(typedRows, activeStatusChips);
  // CS-29a (29-5): with a usage sort the CALLER sorts the rows numerically
  // on the raw millicores / bytes (never the cell text); `null` last in
  // BOTH directions; Array#sort is stable ⇒ ties keep the filtered order.
  // CS-40: the Ports sort (first declared port, `null` last in both directions)
  // is exclusive with the usage sort and the kubectl sort, like the usage sort.
  const activePortsSort =
    podsPortsSort !== null && liveActivity !== null && podsPortsSort.key === dedupeKey(liveActivity)
      ? podsPortsSort.dir
      : null;
  // CS-55: the Status sort (tone rank, text, namespace, name) is exclusive with the other sorts.
  const activeStatusSort =
    podsStatusSort !== null && liveActivity !== null && podsStatusSort.key === dedupeKey(liveActivity)
      ? podsStatusSort.dir
      : null;
  const visibleRows =
    activeStatusSort !== null
      ? [...filteredRows].sort((a, b) => comparePodStatus(a, b, activeStatusSort))
      : activePortsSort !== null
      ? [...filteredRows].sort((a, b) => comparePorts(a.ports, b.ports, activePortsSort))
      : activeUsageSort === null
        ? sortRows(filteredRows, appliedAst.sort)
        : filteredRows
            .map((pod) => ({ pod, value: usageSortValue(usageIndex.get(rowKey(pod)), activeUsageSort.kind) }))
            .sort((a, b) => compareUsage(a.value, b.value, activeUsageSort.dir))
            .map((d) => d.pod);

  // CS-41: warm the pod Inspector describe cache for the first rows shown.
  const inspectorPrefetch = useInspectorPrefetch({
    enabled: !subsetMode && liveActivity !== null && windowClusterId !== null,
    clusterId: liveActivity?.clusterId ?? null,
    namespace: liveActivity?.namespace ?? null,
    rows: visibleRows,
    count: PREFETCH_DEFAULT_COUNT,
  });

  // CS-44: Warning events for the Pods Warning column (one read-only events call per load/refresh
  // and per 60 s tick; subset mode = one all-namespaces call). Off while the column is hidden.
  const warningNamespace =
    appliedAst.scope?.kind === "namespace"
      ? appliedAst.scope.namespace
      : (liveActivity?.namespace ?? pinned?.defaultNamespace ?? "");
  const podWarningMap = usePodWarnings({
    enabled:
      liveActivity !== null &&
      pinned !== null &&
      windowClusterId !== null &&
      !(liveActivity.columns?.hidden ?? []).includes("warning"),
    clusterId: liveActivity?.clusterId ?? null,
    namespace: warningNamespace,
    allNamespaces: subsetMode || appliedAst.scope?.kind === "all" || warningNamespace === ALL_NAMESPACES,
    refreshKey: usageRefreshToken,
  });

  // CS-06b-2c-2 (D-6): titlebar namespace picker — CACHE-ONLY sources: the
  // rows already in the live/merged view + every activity pin of this cluster
  // ("*" and invalid names are dropped by collectNamespaces). Opening the
  // picker never sends a request. Initial checked set: the applied `-n`
  // scope, else the live tab's pin ("*" → none).
  const nsPins = Object.values(shell.activities)
    .filter((a) => a.clusterId === windowClusterId)
    .map((a) => a.namespace);
  const nsAvailable = collectNamespaces(
    entries.map((e) => e.row),
    nsPins,
  );
  // CS-43: the title-bar scope control. State comes from the focused tab; a
  // `-n a,b` subset on the target tab is labelled `Namespaces (n)`.
  const baseScopeControl = scopeControlState(shell, windowClusterId, isNamespaced, (gvr) => kindMetaOfGvr(gvr).label);
  let scopeControl = baseScopeControl;
  if (baseScopeControl.enabled) {
    const target = shell.activities[baseScopeControl.targetId];
    let subset: number | null = null;
    if (target !== undefined && liveActivity !== null && target.id === liveActivity.id) {
      subset = appliedAst.scope?.kind === "namespaces" ? appliedAst.scope.namespaces.length : null;
    } else if (target?.route !== undefined && target.route !== "") {
      const decoded = routeToFilter(target.route);
      if (decoded.ok && decoded.ast.scope?.kind === "namespaces") subset = decoded.ast.scope.namespaces.length;
    }
    if (subset !== null) scopeControl = { ...baseScopeControl, label: `Namespaces (${subset})` };
  }
  const nsLoadNow = nsLoad !== null && nsLoad.clusterId === pinned?.id ? nsLoad : null;
  const scopeNames = Array.from(new Set([...(nsLoadNow?.names ?? []), ...nsAvailable])).sort();
  const onScopeChoose = (namespace: string): void => {
    registry.dispatch(
      { id: "workbench.switchNamespace", args: { namespace }, source: "menu" },
      whenContextOf(document.activeElement),
    );
  };

  const failedError = status.state === "failed" ? status.error : null;
  const serverFilterFailed = failedError !== null && hasServerPart(appliedAst);
  const fatalNoFilter = failedError !== null && !hasServerPart(appliedAst);
  const tooLarge = status.state === "tooLarge" ? status : null;
  const podsViewError = viewError !== null && viewError.surface === "pods" ? viewError : null;
  /** Main-body priority (a): contexts/connect errors take over the zone (B94). */
  const mainError = viewError !== null && viewError.surface !== "pods" ? viewError : null;

  const showSkeleton =
    podsViewError === null &&
    !fatalNoFilter &&
    tooLarge === null &&
    committedCount === 0 &&
    !liveView.synced;

  const stale = status.state === "reconnecting" || serverFilterFailed;
  const staleTime = liveView.lastUpdate ?? now;

  // Effective scope label (pods-scope) mirrors the subscription scope — the
  // live tab's pin, not the connection default (design deviation 5).
  const liveNamespace = liveActivity?.namespace ?? pinned?.defaultNamespace ?? "";

  /** CS-21-1 (design wiring 3): a sidebar click dispatches the EXISTING
   *  registry commands (`view.showWorkloads` / `view.showResource`) with
   *  source `menu` — dedupe/focus is CS-18a's `open`. Namespace = the
   *  window's current scope, `"*"` kept (Q-ns); cluster-scoped kinds carry
   *  no namespace key and NO command ever carries a cluster (DECISIONS #34).
   *  CS-26-4 (R-26-5/R-26-7): the click opens in PREVIEW; Ctrl/Cmd+click and
   *  middle-click (`opts.newTab`) always append a new tab. The intent rides
   *  `navOpenOptsRef` for the synchronous dispatch (arg schemas are frozen). */
  const onNavOpen = (item: NavItem, opts?: { newTab?: boolean }): void => {
    // CS-27 (R-27-a): a new tab inherits the window's sticky namespace
    // (BUG-1: switching resource kind must not fall back to the default).
    // CS-26-6: choosing an item in the peeked left overlay closes it (F4).
    if (dockModeOf("left") === "auto") closeDockPeek("left");
    setTopologyOpen(false);
    setApplyDocs((a) => ({ ...a, open: false }));
    const namespace = currentNamespace === "" ? ALL_NAMESPACES : currentNamespace;
    navOpenOptsRef.current = { newTab: opts?.newTab === true };
    try {
      registry.dispatch({ ...navRequest(item, namespace), source: "menu" }, whenContextOf(document.activeElement));
    } finally {
      navOpenOptsRef.current = null;
    }
  };
  const scopeLabel =
    appliedAst.scope?.kind === "all"
      ? "Pods · all namespaces"
      : appliedAst.scope?.kind === "namespaces"
        ? `Pods · namespaces: ${appliedAst.scope.namespaces.join(", ")}`
        : appliedAst.scope?.kind === "namespace"
          ? `Pods · namespace: ${appliedAst.scope.namespace}`
          : liveNamespace === ALL_NAMESPACES
            ? "Pods · all namespaces"
            : `Pods · namespace: ${liveNamespace}`;

  const showNamespace =
    appliedAst.scope?.kind === "all" ||
    appliedAst.scope?.kind === "namespaces" ||
    (appliedAst.scope === null && liveNamespace === ALL_NAMESPACES);

  // CS-06b-2c-1 (design wiring 4): the Columns menu lists only the columns
  // this view can actually show — `namespace` only with the Namespace column,
  // `cpu`/`mem` only where usage columns can be shown (never for a subset).
  // CS-40: the menu only mounts with a live tab, so no `liveActivity` check;
  // `ports` / `logs` are always listed.
  const availableColumns = HIDEABLE_POD_COLUMNS.filter((id) => {
    if (id === "namespace") return showNamespace;
    if (id === "cpu" || id === "mem") return !subsetMode;
    return true;
  });

  // Statusline (live-status) text — exact copy (feature §6 / ui-ux §2).
  let statusText: string | null = null;
  let statusToneClass = "text-muted";
  switch (status.state) {
    case "syncing":
      statusText = "Syncing…";
      statusToneClass = "text-info";
      break;
    case "live": {
      const n = liveView.lastUpdate == null ? 0 : Math.max(0, Math.floor((now - liveView.lastUpdate) / 1000));
      statusText = `Live · updated ${n}s ago`;
      statusToneClass = "text-muted";
      break;
    }
    case "reconnecting":
      statusText = `Reconnecting… (retry ${status.attempt})`;
      statusToneClass = "text-warn";
      break;
    case "failed":
      statusText = "Failed";
      statusToneClass = "text-err";
      break;
    default:
      statusText = null; // tooLarge (hidden), stopped (no-op), idle
  }
  const statusIcon: IconName =
    status.state === "live" ? "status-dot" : status.state === "failed" ? "error" : "pending";

  const busy = connecting !== null || watching;
  const chip = pinned !== null ? envChip(pinned.contextName) : null;
  const reconnectAttempt = status.state === "reconnecting" ? status.attempt : null;

  // ---- tab bodies (B94 priority chain inside each zone) ---------------------

  /** The intact CS-06 pods view — rendered ONLY for the live tab (R5). */
  const renderPodsView = (): ReactNode => {
    if (pinned === null) return null;
    return (
      <div
        ref={podsViewRef}
        data-testid="pods-view"
        tabIndex={0}
        role="region"
        aria-label="Pods"
        onKeyDown={onViewKeyDown}
        className="pods-view flex min-h-0 flex-1 flex-col outline-none focus-visible:border-accent"
      >
        {/* CS-44: the shared ListFrame header — title, count, meta (scope, live status, stale),
            filter (+ status chips) and controls Refresh, Columns, Density. The body chain below
            stays in App (ready state), so the frame only provides the header. */}
        <ListFrame
          title={kindTitle(null, "pods")}
          count={
            showSkeleton
              ? ""
              : visibleRows.length < committedCount
                ? `${visibleRows.length} of ${committedCount} pods`
                : `${committedCount} ${committedCount === 1 ? "pod" : "pods"}`
          }
          state={{ kind: "ready" }}
          meta={
            <>
              {appliedAst.scope?.kind === "namespaces" && (
                <span data-testid="pods-scope" className="text-xs text-muted">
                  {scopeLabel}
                </span>
              )}
              {statusText !== null && (
                <span
                  data-testid="live-status"
                  aria-live="off"
                  className={`inline-flex items-center gap-1 text-xs ${statusToneClass}`}
                >
                  <Icon name={statusIcon} className="shrink-0" />
                  {statusText}
                </span>
              )}
              {stale && (
                <span data-testid="stale-label" className="text-xs text-warn">
                  stale since {clockTime(staleTime)}
                </span>
              )}
            </>
          }
          toolbar={
            liveActivity !== null ? (
              <PodsStatusChips active={activeStatusChips} counts={statusChipCounts} onToggle={handleToggleStatusChip} />
            ) : undefined
          }
          filter={
            <>
              <FilterBar
                appliedText={appliedText}
                onApply={handleApply}
                onClear={handleClear}
                placeholder={filterPlaceholder("Pods")}
                serverError={serverFilterFailed && failedError !== null ? sanitizedHint(failedError) : null}
                inputRef={filterInputRef}
                kubectlTarget={
                  liveActivity
                    ? { context: liveActivity.clusterId, namespace: liveActivity.namespace }
                    : null
                }
                // CS-06b-2c-3 (D-3): cache-only sources, computed LAZILY on input
                // change (never per render, never a request). Namespaces = the
                // picker's list; label keys/values only while -L/--show-labels is
                // applied (labels: null otherwise → never suggested). Pods bar only.
                getSuggestionSources={() => ({
                  namespaces: nsAvailable,
                  labels: needsLabels(appliedAst)
                    ? collectLabelSuggestions(entries.slice(0, MAX_LABEL_SCAN_ROWS).map((e) => e.labels))
                    : null,
                })}
              />
            </>
          }
          controls={
            <>
              <IconButton
                icon="refresh"
                label={busy ? "Refresh (busy)" : "Refresh"}
                data-testid="refresh-pods"
                disabled={busy}
                onClick={refresh}
              />
              {/* CS-06b-2c-1: the Columns menu (live tab only; state lives on the activity). */}
              {liveActivity !== null && (
                <PodsColumnsMenu
                  columns={liveActivity.columns ?? {}}
                  available={availableColumns}
                  onChange={handleColumnsChange}
                />
              )}
              <IconButton
                icon="density"
                label="Density"
                data-testid="density-toggle"
                aria-pressed={density === "comfortable"}
                onClick={toggleDensity}
              />
            </>
          }
        >

        {/* CS-06b-2a (design wiring 6, ui-ux §2.3): isolated namespace failures
            — shown only when SOME (not every) namespace failed. Icon + text
            (cs-ui-q1: the ✕ glyph became <Icon name="error">). */}
        {subsetMode && nsFailures.length > 0 && nsFailures.length < multi.parts.length && (
          <div
            data-testid="ns-failures"
            role="status"
            className="border-b border-warn/40 bg-warn/10 px-3 py-1.5 text-xs text-warn"
          >
            {nsFailures.map((f) => (
              <p key={f.namespace} className="flex items-center gap-1">
                <Icon name="error" className="shrink-0" />
                <span>
                  {f.namespace}: {sanitizedHint(f.error)}
                </span>
              </p>
            ))}
          </div>
        )}

        {/* Content area — exactly one of skeleton / table / warning / error */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {podsViewError !== null ? (
            <ErrorState
              described={describeViewError(podsViewError)}
              onRetry={retry}
              onFocusPicker={focusPicker}
            />
          ) : fatalNoFilter && failedError !== null ? (
            <ErrorState
              described={describeViewError({
                surface: "pods",
                err: failedError,
                contextName: pinned.contextName,
              })}
              onRetry={retry}
              onFocusPicker={focusPicker}
            />
          ) : tooLarge !== null ? (
            <div
              data-testid="large-list-warning"
              role="status"
              className="m-3 rounded border border-warn/40 bg-warn/10 px-3 py-3 text-xs"
            >
              <p className="flex items-center gap-1 font-medium text-warn">
                <Icon name="warning" className="shrink-0" />
                <span>
                  Too many pods — this scope has {tooLarge.count} pods, above the safe limit
                  of {tooLarge.limit}.
                </span>
              </p>
              <p className="mt-1 text-muted">
                {"Narrow it with -n <namespace>, -l <label-selector> or --field-selector … , or load everything (may be slow)."}
              </p>
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  data-testid="load-anyway"
                  className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
                  onClick={loadAnyway}
                >
                  Load anyway
                </button>
              </div>
            </div>
          ) : showSkeleton || connecting !== null ? (
            <TableSkeleton />
          ) : (
            <div className={`flex min-h-0 flex-1 flex-col ${stale ? "opacity-60" : ""}`}>
              <PodsUsageTable
                pods={visibleRows}
                // CS-29a (29-5): while a usage sort is active the rows are
                // usage-sorted — no column header may claim the order
                // (aria-sort "none"); the kubectl sort resumes when it ends.
                sort={
                  activeUsageSort !== null || activePortsSort !== null || activeStatusSort !== null
                    ? null
                    : (appliedAst.sort ?? null)
                }
                onSort={handleHeaderSort}
                usageSortable={{ sort: activeUsageSort, onSort: handleUsageSort }}
                portsColumn={{ sortable: { sort: activePortsSort, onSort: handlePortsSort } }}
                statusSort={{ sort: activeStatusSort, onSort: handleStatusSort }}
                loadUsageList={loadPodUsageList}
                columns={liveActivity?.columns ?? {}}
                onColumnsChange={handleColumnsChange}
                namespace={
                  subsetMode
                    ? ""
                    : appliedAst.scope?.kind === "namespace"
                      ? appliedAst.scope.namespace
                      : liveNamespace === ALL_NAMESPACES
                        ? ""
                        : liveNamespace
                }
                showNamespace={showNamespace}
                density={density}
                onOpenLogs={openLogs}
                rowActions={rowActions}
                bulk={bulkConfig}
                rowMenu={podRowMenuConfig}
                openOnClick
                onSelectionChange={(pod) => retargetInspector("v1/pods", pod.namespace, pod.name)}
                labels={
                  needsLabels(appliedAst)
                    ? {
                        keys: appliedAst.labelColumns ?? [],
                        showAll: appliedAst.showLabels === true,
                        index: labelIndex(entries),
                      }
                    : undefined
                }
                // CS-06b-2a (design wiring 8): no metrics list for a subset
                // (one per namespace is a follow-up; never an `-A` call).
                // CS-29a (29-5): hoisted to `podsUsageArgs` (derived render
                // state) so the row sort reads the SAME scope identity.
                usageArgs={podsUsageArgs}
                usageRefreshToken={usageRefreshToken}
                warnings={podWarningMap}
              />
            </div>
          )}
        </div>
        </ListFrame>
      </div>
    );
  };

  /**
   * Body of one activity (B94): live → the CS-06 pods view; stale (another
   * cluster, data kind) → the pinned ≠ window panel with Switch/Close;
   * inspector → the CS-08a describe snapshot; same-cluster workloads but not
   * live → paused + Resume; other kinds → the B96 guard placeholder.
   */
  const renderTabBody = (activity: Activity): ReactNode => {
    // CS-10a: terminal bodies are rendered by the zone's keep-mounted map
    // (every terminal tab stays mounted) — never through the active-only path.
    if (activity.kind === "terminal") return null;
    // CS-15: session kinds render in ANY zone and are never stale — the
    // stream stays pinned to the cluster it was opened on (UXR-1/UXR-14).
    if (activity.kind === "logs") {
      return (
        <LogsView
          key={activity.id}
          activity={activity}
          sessions={sessions}
          containerRequest={logsRequests[dedupeKey(activity)]}
        />
      );
    }
    // CS-09-2: `yaml` is a DATA kind pinned at open time. The branch sits
    // BEFORE the generic stale panel: a stale/disconnected yaml tab keeps its
    // text read-only inside the editor (locked note + Close tab, NO
    // switch-window action — design-review R6) and never re-loads for the
    // wrong cluster. Remount per tab (`key`): each focus reloads the object.
    if (activity.kind === "yaml") {
      const podName = podOfInspectorTarget(activity.target);
      const locked = tabBadge(activity, windowClusterId).stale ? staleLabel(activity, windowClusterId) : null;
      // CS-21-2a: a generic `obj/<gvr>@<name>` target resolves through
      // objectRefOf; pods keep the podManifestRef path (objectRefOf is null
      // for `pod/...`). Normalize namespace to string|null for the editor.
      const objYamlRef = objectRefOf(activity);
      const yamlTarget =
        objYamlRef !== null
          ? { ...objYamlRef, namespace: objYamlRef.namespace ?? null }
          : podManifestRef(activity.namespace, podName ?? activity.target);
      return (
        <ManifestEditor
          key={activity.id}
          safeCluster={windowSafe}
          onOpenClusters={openClusters}
          clusterId={activity.clusterId}
          target={yamlTarget}
          locked={locked}
          onDirtyChange={(dirty) => handleYamlDirty(activity.id, dirty)}
          onClose={() => onTabClose(activity.id)}
          schemaCache={schemaCache}
        />
      );
    }
    if (activity.id === liveId) return renderPodsView();
    if (tabBadge(activity, windowClusterId).stale) {
      return (
        <div
          data-testid="stale-tab"
          role="status"
          className="m-3 rounded border border-warn/40 bg-warn/10 px-3 py-3 text-xs"
        >
          <p className="flex items-center gap-1 font-medium text-warn">
            <Icon name="warning" className="shrink-0" />
            {staleLabel(activity, windowClusterId)}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              data-testid="switch-window-context"
              className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
              onClick={() => void switchWindowTo(activity)}
            >
              Switch window to {activity.clusterId}
            </button>
            <button
              type="button"
              data-testid="close-stale-tab"
              className="rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg"
              onClick={() => onTabClose(activity.id)}
            >
              Close tab
            </button>
          </div>
        </div>
      );
    }
    // CS-08a: inspector is a DATA kind — the branch sits AFTER the stale
    // check, so a window context switch shows `stale-tab` and never
    // re-describes (design.md §"App wiring" 3). `focusToken` is set only for
    // the tab `d` last targeted; `Enter` leaves DOM focus on the grid.
    if (activity.kind === "inspector") {
      // CS-21-2a: a generic `obj/<gvr>@<name>` target renders ObjectInspector
      // (manifest + overview snapshot); pods keep `pod/<name>` + InspectorView.
      const objRefRaw = objectRefOf(activity);
      if (objRefRaw !== null) {
        // Normalize namespace to string|null (bindings.ResourceRef permits
        // undefined; the manifest/mutation ref types require string|null).
        const objRef = { ...objRefRaw, namespace: objRefRaw.namespace ?? null };
        const snapshot = objectSnapshotRef.current.get(dedupeKey(activity)) ?? null;
        const gvr = parseObjectTarget(activity.target)?.gvr ?? "";
        const { namespace: objNs, name: objName } = objRef;
        // Toolbar (ui-ux §5.1): Open YAML · Copy name · Delete… — mutation
        // buttons for a connected cluster. CS-28 (28-3w, ui-ux §1): a
        // cluster-scoped object (no namespace) gets ResourceActions
        // scope="cluster" (Delete… only, protected/RBAC-aware); namespaced
        // objects keep the CS-12 behaviour. YAML goes THROUGH the registry (R2).
        const objClusterScope = objNs === null || objNs === "";
        // CS-46: Copy name / Edit YAML come from the inspector model (same registry
        // command); Scale/Restart are icons in the row, Delete only in the ⋯ menu —
        // both halves are the SAME ResourceActions gating and the SAME dispatch.
        const onObjAction = (kind: MutationKind): void => {
          if (objClusterScope) {
            // CS-28: the cluster surface uses the SAME resource.delete
            // handler (openMutation). The registry schema keeps
            // `namespace` required (frozen TARGET_ARGS; Q4: the
            // command path stays closed for cluster-scoped objects),
            // so the button calls the handler directly — same guards,
            // same ONE dialog; the backend proves the scope.
            openMutation(kind, { gvr, name: objName });
            return;
          }
          registry.dispatch(
            { id: `resource.${kind}`, args: { gvr, namespace: objNs, name: objName }, source: "menu" },
            whenContextOf(document.activeElement),
          );
        };
        const objResourceActions = (part: "row" | "menu") =>
          pinned !== null ? (
            <ResourceActions
              presentation="frame"
              framePart={part}
              safeCluster={windowSafe}
              onOpenClusters={openClusters}
              clusterId={pinned.id}
              target={objRef}
              scope={objClusterScope ? "cluster" : "namespaced"}
              onAction={onObjAction}
            />
          ) : undefined;
        const onObjEditYaml = (): void => {
          registry.dispatch(
            {
              id: "resource.editYaml",
              args: { gvr, name: objName, ...(objNs !== null ? { namespace: objNs } : {}) },
              source: "menu",
            },
            whenContextOf(document.activeElement),
          );
        };
        // CS-48 48-3: Node cordon/uncordon/drain and Namespace use-namespace icons. Same dispatch and
        // gates as the CS-22 toolbar (#50 dialogs, #55 safe cluster, RBAC via opsAccess); no context arg (#34).
        const nodeAccessNow = nodeAccess.key === nodeAccessKey ? nodeAccess.access : null;
        const nodeOpReason = (kind: "cordon" | "uncordon" | "drain"): string | undefined => {
          if (mock) return WORKLOAD_NEEDS_DESKTOP;
          if (windowSafe) return "This cluster is marked safe: node operations are disabled.";
          const a = nodeAccessNow === null ? null : kind === "drain" ? nodeAccessNow.drain : nodeAccessNow.cordon;
          return a === "denied" ? opsAccessReason(kind, nodeTarget(objName)) : undefined;
        };
        const modelActions =
          gvr === "v1/nodes"
            ? (["cordon", "uncordon", "drain"] as const).reduce<Partial<Record<"cordon" | "uncordon" | "drain", { onClick: () => void; disabledReason?: string }>>>(
                (acc, kind) => {
                  const reason = nodeOpReason(kind);
                  acc[kind] = {
                    onClick: () =>
                      void registry.dispatch({ id: `resource.${kind}`, args: { name: objName }, source: "menu" }, whenContextOf(document.activeElement)),
                    ...(reason !== undefined ? { disabledReason: reason } : {}),
                  };
                  return acc;
                },
                {},
              )
            : gvr === "v1/namespaces"
              ? {
                  "use-namespace": {
                    onClick: () =>
                      void registry.dispatch(
                        { id: "workbench.switchNamespace", args: { namespace: objName }, source: "menu" },
                        whenContextOf(document.activeElement),
                      ),
                  },
                }
              : undefined;
        return (
          <ObjectInspector
            key={activity.id}
            activity={activity}
            modelActions={modelActions}
            snapshot={snapshot}
            loadManifest={(cid, t) => viewManifest(cid, { ...t, namespace: t.namespace ?? null })}
            loadObject={resourceObjectView}
            loadEvents={resourceObjectEvents}
            resolveOwner={resolveOwner}
            onShowResource={showOwnerResource}
            onOpenLogs={(pod) => openLogs(pod)}
            serviceForward={serviceForwardController}
            rememberSections={settings.values.inspectorRememberCollapsed}
            sectionShortcuts={settings.values.inspectorSectionShortcuts}
            keepDeletedSnapshot={settings.values.inspectorKeepDeletedSnapshot}
            serviceEndpoints={settings.values.inspectorServiceEndpoints}
            actions={objResourceActions("row")}
            menuActions={objResourceActions("menu")}
            onEditYaml={onObjEditYaml}
            topology={
              pinned !== null && !objClusterScope && objNs !== null && topoKindOfGvr(gvr) !== null
                ? {
                    root: { kind: topoKindOfGvr(gvr) as TopoKind, name: objName },
                    namespace: objNs,
                    context: pinned.contextName,
                    onOpenNode: (node) => openTopologyNode(objNs, node),
                  }
                : undefined
            }
            onClose={() => onTabClose(activity.id)}
          />
        );
      }
      const focusToken =
        inspectorFocus !== null && inspectorFocus.key === dedupeKey(activity)
          ? inspectorFocus.token
          : undefined;
      // CS-10b-2 (ui-ux §5): the Shell button runs the SAME flow as row `s`.
      // This branch sits after the stale check ⇒ the tab's cluster is the
      // window's; the button is absent while no cluster is connected.
      const shellPod = podOfInspectorTarget(activity.target);
      const onShell =
        pinned !== null && shellPod !== null && activity.namespace !== ALL_NAMESPACES
          ? () => {
              const trigger = document.querySelector<HTMLElement>('[data-testid="inspector-shell"]');
              startShellFlow({ namespace: activity.namespace, name: shellPod }, trigger, trigger);
            }
          : undefined;
      // CS-34-6: per-container Logs / Shell on the container cards. Shell
      // opens a new exec tab directly (no picker) — InspectorView only enables
      // it for a running main container.
      const onContainerLogs =
        pinned !== null && shellPod !== null && activity.namespace !== ALL_NAMESPACES
          ? (container: string) => openLogs({ namespace: activity.namespace, name: shellPod }, container)
          : undefined;
      const onContainerShell =
        pinned !== null && shellPod !== null && activity.namespace !== ALL_NAMESPACES
          ? (container: string) =>
              openExecTab(
                { namespace: activity.namespace, pod: shellPod, container, shell: DEFAULT_EXEC_SHELL },
                pinned.id,
              )
          : undefined;
      // CS-39: port buttons on the container cards run the same CS-11 dialog
      // flow with the clicked port preselected. The trigger is found by exact
      // data-testid comparison (never interpolated into a selector; WKWebView
      // does not focus a clicked button, so activeElement is unreliable).
      const onPortForward =
        pinned !== null && shellPod !== null && activity.namespace !== ALL_NAMESPACES
          ? (container: string, port: number) => {
              const want = `inspector-port-dialog-${container}-${port}-tcp`;
              const trigger =
                Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="inspector-port-"]')).find(
                  (el) => el.getAttribute("data-testid") === want,
                ) ?? null;
              startPfFlow({ namespace: activity.namespace, name: shellPod }, trigger, trigger, { container, port });
            }
          : undefined;
      // CS-12-2 (design §4.5 / ui-ux §2.1): RBAC-aware Delete… for this pod of
      // the window's cluster. Same guard as Shell (connected + real pod +
      // namespaced); the button dispatches resource.delete (source "menu") —
      // the handler re-checks the cluster and opens the one confirm dialog.
      // CS-46: Pod Delete lives only in the ⋯ menu (frame presentation, menu part).
      const inspectorMenuActions =
        pinned !== null && shellPod !== null && activity.namespace !== ALL_NAMESPACES ? (
          <ResourceActions
            presentation="frame"
            framePart="menu"
            safeCluster={windowSafe}
            onOpenClusters={openClusters}
            clusterId={pinned.id}
            target={{ group: "", version: "v1", resource: "pods", namespace: activity.namespace, name: shellPod }}
            onAction={(kind) => {
              registry.dispatch(
                {
                  id: `resource.${kind}`,
                  args: { gvr: "v1/pods", namespace: activity.namespace, name: shellPod },
                  source: "menu",
                },
                whenContextOf(document.activeElement),
              );
            }}
          />
        ) : undefined;
      const onPodEditYaml =
        pinned !== null && shellPod !== null && activity.namespace !== ALL_NAMESPACES
          ? () =>
              registry.dispatch(
                {
                  id: "resource.editYaml",
                  args: { gvr: "v1/pods", name: shellPod, namespace: activity.namespace },
                  source: "menu",
                },
                whenContextOf(document.activeElement),
              )
          : undefined;
      return (
        <InspectorView
          key={activity.id}
          activity={activity}
          loadDescribe={inspectorPrefetch.load}
          peekDescribe={(c, n, p) => {
            const hit = inspectorPrefetch.peek(c, n, p);
            return hit?.kind === "fresh" ? { data: hit.data, fetchedAt: hit.fetchedAt } : null;
          }}
          loadPodEnvironment={resourcePodEnvironment}
          focusToken={focusToken}
          onShell={onShell}
          onContainerLogs={onContainerLogs}
          onContainerShell={onContainerShell}
          onPortForward={onPortForward}
          portForwards={forwardInfos}
          onOpenPortForwards={() => setForwardsOpen(true)}
          safeCluster={windowSafe}
          menuActions={inspectorMenuActions}
          onEditYaml={onPodEditYaml}
          rememberSections={settings.values.inspectorRememberCollapsed}
          sectionShortcuts={settings.values.inspectorSectionShortcuts}
          keepDeletedSnapshot={settings.values.inspectorKeepDeletedSnapshot}
          rawJson={settings.values.inspectorPodRawJson}
          loadManifest={(cid, t) => viewManifest(cid, { ...t, namespace: t.namespace ?? null })}
          onClose={() => onTabClose(activity.id)}
          topology={
            pinned !== null && shellPod !== null && activity.namespace !== ALL_NAMESPACES
              ? {
                  namespace: activity.namespace,
                  context: pinned.contextName,
                  onOpenNode: (node) => openTopologyNode(activity.namespace, node),
                }
              : undefined
          }
        />
      );
    }
    // CS-13a-2: `resources` is a DATA kind — like the inspector, the branch
    // sits AFTER the stale check, so a tab pinned to another cluster shows
    // `stale-tab` and never lists (design.md §"App wiring"). Remount per tab
    // (`key`): each focus reloads the first page (Q6 — snapshot, no cache).
    // CS-53 (design §1c): `helm` is a DATA tab of `main` — after the stale check.
    // The TAB owns scope + selection: `namespace` = activity.namespace, the
    // release = the `release/<ns>/<name>` target; changes go through `setHelmView`.
    if (activity.kind === "helm" && pinned !== null) {
      const parts = activity.target.split("/");
      const selected =
        parts.length === 3 && parts[0] === "release" ? { namespace: parts[1], name: parts[2] } : null;
      const win = currentNamespace === "" || currentNamespace === ALL_NAMESPACES ? null : currentNamespace;
      return (
        <HelmPanel
          key={pinned.id}
          safeCluster={windowSafe}
          onOpenClusters={openClusters}
          clusterId={pinned.id}
          context={pinned.contextName}
          namespace={activity.namespace}
          selected={selected}
          narrowTo={win}
          onSelect={(ref) =>
            dispatchShell({
              type: "setHelmView",
              id: activity.id,
              namespace: activity.namespace,
              target: ref === null ? "" : `release/${ref.namespace}/${ref.name}`,
            })
          }
          onScope={(ns) =>
            dispatchShell({
              type: "setHelmView",
              id: activity.id,
              namespace: ns,
              target: ns === "*" || selected?.namespace === ns ? activity.target : "",
            })
          }
          onOpenInEditor={(text) => setApplyDocs((a) => ({ open: true, text, seq: a.seq + 1 }))}
        />
      );
    }
    if (activity.kind === "resources") {
      // CS-16b: the go-to row applies only to the tab it was requested for.
      const select =
        tableSelect !== null && tableSelect.key === dedupeKey(activity)
          ? { namespace: tableSelect.namespace, name: tableSelect.name, token: tableSelect.token }
          : null;
      // CS-12-2 (design §4.5 / ui-ux §2.2): RBAC-aware Delete… / Scale… /
      // Restart… for the SELECTED row of the window's cluster.
      // CS-28 (28-3w, ui-ux §1): a row without a namespace is a cluster-
      // scoped claim (the server-side table only returns such rows for
      // cluster-scoped kinds) — Delete… ONLY via scope="cluster"; the
      // backend proves the scope. A kind with no actions renders nothing.
      const resTarget = resourceTargetOf(activity);
      const rowActions =
        pinned !== null && resTarget !== null
          ? (row: TableRow): ReactNode => {
              const ns = row.namespace;
              const ref = targetFromGvr(resTarget.gvrKey, ns ?? "", row.name);
              if (ref === null) return null;
              // CS-22-4/5 (ui-ux §1): Rollout… for rollout kinds; Cordon… /
              // Uncordon… / Drain… for the selected node — through the
              // registry (source "menu"), like the CS-12 buttons. The table
              // has no `unschedulable` column ⇒ unknown ⇒ both toggles
              // (`opsActionsFor`); drain dispatches resource.drain, which
              // opens the DrainDialog (22-5).
              const workload = rolloutSupported(ref) ? (
                <RolloutButton
                  safeCluster={windowSafe}
                  onOpenClusters={openClusters}
                  onClick={() =>
                    registry.dispatch(
                      {
                        id: "resource.rolloutUndo",
                        args: { gvr: resTarget.gvrKey, namespace: ns ?? "", name: row.name },
                        source: "menu",
                      },
                      whenContextOf(document.activeElement),
                    )
                  }
                />
              ) : opsActionsFor(ref).length > 0 ? (
                <NodeActions
                  clusterId={pinned.id}
                  target={ref}
                  unschedulable={null}
                  safeCluster={windowSafe}
                  onOpenClusters={openClusters}
                  onAction={(kind) =>
                    registry.dispatch(
                      { id: `resource.${kind}`, args: { name: row.name }, source: "menu" },
                      whenContextOf(document.activeElement),
                    )
                  }
                />
              ) : null;
              // Cluster-scoped rows (nodes): no CS-12 namespaced actions (D3);
              // CS-28 (28-3w, ui-ux §1): Delete… ONLY via scope="cluster" —
              // the backend proves the scope. Render whichever exist.
              if (ns === null || ns === "") {
                const clusterRef = { ...ref, namespace: null };
                const clusterDelete =
                  clusterActionsFor(clusterRef).length === 0 ? null : (
                    <ResourceActions
                      safeCluster={windowSafe}
                      onOpenClusters={openClusters}
                      clusterId={pinned.id}
                      target={clusterRef}
                      scope="cluster"
                      onAction={(kind) => {
                        // CS-28: same resource.delete handler as the registry
                        // path (openMutation) — the frozen TARGET_ARGS keeps
                        // `namespace` required, so the cluster surface calls
                        // the handler directly (Q4: command path stays closed).
                        openMutation(kind, { gvr: resTarget.gvrKey, name: row.name });
                      }}
                    />
                  );
                if (clusterDelete === null) return workload;
                if (workload === null) return clusterDelete;
                return (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    {clusterDelete}
                    {workload}
                  </span>
                );
              }
              if (actionsFor(ref).length === 0) return workload;
              const cs12 = (
                <ResourceActions
                  safeCluster={windowSafe}
                  onOpenClusters={openClusters}
                  clusterId={pinned.id}
                  target={ref}
                  onAction={(kind) => {
                    registry.dispatch(
                      {
                        id: `resource.${kind}`,
                        args: { gvr: resTarget.gvrKey, namespace: ns, name: row.name },
                        source: "menu",
                      },
                      whenContextOf(document.activeElement),
                    );
                  }}
                />
              );
              return workload === null ? (
                cs12
              ) : (
                <span className="inline-flex flex-wrap items-center gap-2">
                  {cs12}
                  {workload}
                </span>
              );
            }
          : undefined;

      // CS-21-2a (design §21-2a "Wiring"): row actions go THROUGH the registry
      // (source "menu", R2) — generic kinds carry `gvr`; the pods defensive
      // branch keeps the pod-only commands (absent gvr ⇒ v1/pods). The R4
      // overview snapshot (rendered columns + row) is captured under the
      // tab's dedupeKey BEFORE the dispatch so the panel reads it on first
      // render. Generic `d` does not steal focus (same as click / Enter).
      const onRowAction = (
        action: RowAction,
        row: TableRow,
        columns?: readonly TableColumn[],
        allColumns?: readonly TableColumn[],
      ): void => {
        if (resTarget === null) return;
        const gvr = resTarget.gvrKey;
        const ns = row.namespace === "" ? null : row.namespace;
        const ctx = whenContextOf(document.activeElement);
        if (gvr === "v1/pods") {
          const id =
            action === "yaml"
              ? "resource.editYaml"
              : action === "describe"
                ? "resource.describe"
                : "resource.openInspector";
          registry.dispatch({ id, args: { namespace: ns ?? "", name: row.name }, source: "menu" }, ctx);
          return;
        }
        const args = { gvr, name: row.name, ...(ns !== null ? { namespace: ns } : {}) };
        if (action === "yaml") {
          registry.dispatch({ id: "resource.editYaml", args, source: "menu" }, ctx);
          return;
        }
        if (action === "inspect" || action === "describe") {
          const request = objectInspectorRequest(gvr, ns, row.name);
          if (request !== null && columns !== undefined) {
            const kindLabel = navKindIndex?.byKey.get(gvr)?.label ?? gvr.split("/").pop() ?? gvr;
            // CS-48: prefer the full server columns (1:1 with row.cells) over the rendered subset.
            objectSnapshotRef.current.set(dedupeKey(request), { kindLabel, columns: allColumns ?? columns, row });
          }
          registry.dispatch({ id: "resource.openInspector", args, source: "menu" }, ctx);
        }
      };
      // CS-21-2a (R3): a move key changed the selection — retarget an OPEN
      // inspector after 150 ms (never opens one; manifest-only, no snapshot).
      const onSelectionChange = (row: TableRow): void => {
        if (resTarget !== null) {
          retargetInspector(resTarget.gvrKey, row.namespace === "" ? null : row.namespace, row.name);
        }
      };
      // CS-29a (29-4): CPU/MEM usage columns for gvr `v1/nodes` ONLY. The
      // wrapper mounts `useNodeUsageList` only while THIS tab is rendered
      // (the stale check above already froze other-cluster tabs); every
      // other kind keeps the plain CS-13a-2 table.
      if (resTarget !== null && resTarget.gvrKey === "v1/nodes") {
        // CS-29a (29-5): a matching `view.topNodes` request opens the tab
        // pre-sorted by CPU descending (TOP_BY_CPU). The token rides the
        // remount key so re-running the command on an ALREADY-open tab
        // re-sorts it too (ResourceTable seeds its local sort at mount);
        // a plain open clears the request (view.showResource) ⇒ server order.
        const top =
          nodesTopRequest !== null && nodesTopRequest.key === dedupeKey(activity) ? nodesTopRequest : null;
        return (
          <NodesUsageTable
            key={top !== null ? `${activity.id}:top:${top.token}` : activity.id}
            initialSort={top !== null ? { id: TOP_BY_CPU.kind === "cpu" ? "cpu" : "mem", dir: TOP_BY_CPU.dir } : undefined}
            activity={activity}
            clusterId={pinned !== null ? pinned.id : null}
            sortCycle={tableSettings.sortCycle}
            bulk={bulkConfig}
            rowMenu={rowMenuConfigFull}
            select={select}
            rowActions={rowActions}
            onRowAction={onRowAction}
            onSelectionChange={onSelectionChange}
          />
        );
      }
      return (
        <ResourceTable
          key={`${activity.id}:${activity.namespace}`}
          activity={activity}
          onShowAllNamespaces={() =>
            dispatchShell({
              type: "setNamespace",
              id: activity.id,
              namespace: ALL_NAMESPACES,
              route: rescopedRoute(activity.route),
            })
          }
          sortCycle={tableSettings.sortCycle}
          bulk={bulkConfig}
          rowMenu={rowMenuConfigFull}
          select={select}
          rowActions={rowActions}
          onRowAction={onRowAction}
          onSelectionChange={onSelectionChange}
        />
      );
    }
    if (activity.kind === "workloads" && activity.clusterId === windowClusterId) {
      return (
        <div
          data-testid="tab-paused"
          role="status"
          className="m-3 rounded border border-border bg-panel px-3 py-3 text-xs"
        >
          <p className="font-medium text-fg">View paused</p>
          <p className="mt-1 text-muted">
            Only one pods view per cluster is live. Resume this tab to move the live view here.
          </p>
          <div className="mt-3">
            <button
              type="button"
              data-testid="resume-tab"
              className="rounded border border-border bg-panel2 px-3 py-1 text-fg hover:text-accent"
              onClick={() => onTabFocus(activity.id)}
            >
              Resume here
            </button>
          </div>
        </div>
      );
    }
    // B96 guard — the remaining kinds have no body yet (CS-08b+).
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted">
        Not available yet
      </div>
    );
  };

  /** Main-zone body priority chain (design wiring 5, B94). */
  /** The main body of ONE group's active tab (CS-31: the split renders two
   *  groups; without a split group 0 is the whole main area). `null` = the
   *  group holds no tab → the empty states below. */
  const renderMainBody = (active: Activity | null): ReactNode => {
    if (mainError !== null) {
      return (
        <ErrorState
          described={describeViewError(mainError)}
          onRetry={retry}
          onFocusPicker={focusPicker}
        />
      );
    }
    if (connecting !== null) return <TableSkeleton />;
    if (active !== null) {
      const body = renderTabBody(active);
      // CS-22-4 (ui-ux §1/Q2): the rollout panel docks to the RIGHT of the
      // anchor tab's body (430 px, inside the main zone — NOT the app right
      // zone; 22-6 moves it into the Inspector). Render-time cluster guard as
      // CS-12 C2: a disconnect / context switch removes it in the SAME
      // committed render (the close effect clears the flow). While another
      // tab is focused the panel hides and returns with the anchor tab.
      if (
        rolloutFlow !== null &&
        pinned?.id === rolloutFlow.clusterId &&
        active.id === rolloutFlow.anchorId &&
        active.clusterId === rolloutFlow.clusterId
      ) {
        return (
          <div className="flex min-h-0 flex-1 items-stretch">
            <div className="flex min-w-0 flex-1 flex-col">{body}</div>
            {/* 26.875rem = 430px (ui-ux §1); rem per convention C1. */}
            <div className="w-[26.875rem] shrink-0">
              <RolloutPanel
                clusterId={rolloutFlow.clusterId}
                target={rolloutFlow.target}
                reloadToken={rolloutReload}
                safeCluster={windowSafe}
                onOpenClusters={openClusters}
                onClose={() => setRolloutFlow(null)}
                onUndo={(revision) =>
                  setOpsFlow({
                    kind: "undo",
                    clusterId: rolloutFlow.clusterId,
                    contextName: rolloutFlow.contextName,
                    target: rolloutFlow.target,
                    kindLabel: rolloutFlow.kindLabel,
                    revision,
                  })
                }
              />
            </div>
          </div>
        );
      }
      return body;
    }
    if (pinned !== null) {
      return (
        <div
          data-testid="empty-main"
          className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center"
        >
          <h1 className="text-lg font-semibold">No open tabs</h1>
          <p className="max-w-md text-sm text-muted">
            Open the pods table for {pinned.contextName}, or switch context in the title bar.
          </p>
          <button
            type="button"
            data-testid="open-pods"
            className="rounded border border-border bg-panel px-3 py-1 text-sm text-fg hover:text-accent"
            onClick={openPods}
          >
            Open Pods
          </button>
        </div>
      );
    }
    return (
      <EmptyMain
        contextCount={contexts === null ? null : contexts.length}
        onChooseContext={focusPicker}
        onReload={reloadContexts}
        onAddKubeconfig={
          contexts !== null && sourcesView !== null && isFirstRun(contexts.map(toSourceContext), sourcesView.reports)
            ? openKubeconfigSettings
            : undefined
        }
      />
    );
  };

  /** CS-10b-2 (ui-ux §4, Q-UX5 proposal): exec tabs display as
   *  `Terminal · <pod> · <container>` in the strip. TabStrip computes the
   *  title from `target`, so it receives DISPLAY copies — the original
   *  activities (exec key intact) still drive TerminalView and the shell
   *  store. The k-th shell to the same pod+container gets ` · k` (k ≥ 2,
   *  tab order), like CS-10a's `Terminal · 2`. */
  const execDisplayTargets = useMemo(() => {
    const byId = new Map<string, string>();
    const count = new Map<string, number>();
    for (const a of Object.values(shell.activities)) {
      if (a.kind !== "terminal") continue;
      const t = parseExecTarget(a.target);
      if (t === null) continue;
      const base = `${t.pod} · ${t.container}`;
      const n = (count.get(base) ?? 0) + 1;
      count.set(base, n);
      byId.set(a.id, n === 1 ? base : `${base} · ${n}`);
    }
    return byId;
  }, [shell.activities]);

  /** CS-31: one main group — its own strip (layout menu items wired), its
   *  keep-mounted terminals and its active tab's body. Without a split the
   *  single group 0 keeps the exact pre-split tab/active derivation. */
  const renderMainGroup = (group: 0 | 1): ReactNode => {
    const groupTabs = shell.split === null ? tabsOf(shell, "main") : tabsOfGroup(shell, group);
    const active = shell.split === null ? activeOf(shell, "main") : activeOfGroup(shell, group);
    const terminals = groupTabs.filter((t) => t.kind === "terminal");
    return (
      <>
        {groupTabs.length > 0 && (
          <div className="flex items-stretch">
            <div className="min-w-0 flex-1">
              <TabStrip
                zone="main"
                tabs={groupTabs.map((t) => {
                  const display = execDisplayTargets.get(t.id);
                  return display === undefined ? t : { ...t, target: display };
                })}
                activeId={active?.id ?? null}
                windowClusterId={windowClusterId}
                onFocus={onTabFocus}
                onClose={onTabClose}
                onCloseAll={onCloseAll}
                onMoveTo={onMoveTo}
                onTogglePin={onTogglePin}
                onDuplicate={onDuplicateTab}
                onPopOut={layoutRole === "popout" ? undefined : popOutTab}
                onSplit={onSplitTab}
                onMoveToGroup={onMoveToGroupTab}
                splitActive={shell.split !== null}
                onRedock={layoutRole === "popout" ? redockTab : undefined}
                safeCluster={windowSafe}
                isNamespaced={isNamespaced}
                onToggleSafe={safeState !== null ? toggleWindowSafe : undefined}
              />
            </div>
          </div>
        )}
        {terminals.map((t) => {
          const isActive = active?.id === t.id;
          return (
            <div key={t.id} hidden={!isActive} className="flex min-h-0 flex-1 flex-col">
              <TerminalView
                activity={t}
                visible={isActive}
                safeCluster={windowSafe}
                safeContext={safeContext}
                onOpenClusters={openClusters}
                onSession={onTerminalSession}
                onNavigate={onTerminalNavigate}
                onOpenObject={onTerminalOpenObject}
                knownNames={terminalKnownNames}
                pinnedNamespace={currentNamespace === "" ? null : currentNamespace}
                focusChipToken={chipFocus?.id === t.id ? chipFocus.token : undefined}
              />
            </div>
          );
        })}
        {renderMainBody(active)}
      </>
    );
  };

  /** One zone: section + strip (only while it has tabs) + bodies (B93).
   *  CS-10a keep-mounted rule: EVERY terminal tab of the zone renders a
   *  TerminalView (inactive ones `visible=false` inside a `hidden` wrapper);
   *  only non-terminal bodies follow the active-tab-only rule. A zone holding
   *  a terminal stays in the DOM with `hidden` when toggled off.
   *  CS-31: the main zone renders through MainSplit (one or two groups). */
  const renderZone = (zone: ZoneId, className: string): ReactNode => {
    if (zone === "main") {
      return (
        <section
          data-testid="zone-main"
          aria-label={ZONE_LABELS.main}
          className={className}
          hidden={!shell.zones.main.visible}
        >
          <MainSplit
            split={shell.split}
            renderGroup={renderMainGroup}
            secondaryEmpty={tabsOfGroup(shell, 1).length === 0}
            onRatioChange={(ratio) => dispatchShell({ type: "setSplitRatio", ratio })}
            onUnsplit={() => dispatchShell({ type: "unsplitMain" })}
          />
        </section>
      );
    }
    const zoneTabs = tabsOf(shell, zone);
    const active = activeOf(shell, zone);
    // CS-26-6: bottom/right are docks. docked -> today's zone.visible; hidden ->
    // always collapsed; auto -> shown only while peeked. The section stays
    // MOUNTED either way (keep-mounted rule); `hidden` does the collapsing.
    const dockId: DockId | null = zone === "bottom" ? "bottom" : zone === "right" ? "right" : null;
    const mode: DockMode = dockId === null ? "docked" : dockModeOf(dockId);
    const shown =
      mode === "docked"
        ? shell.zones[zone].visible
        : mode === "auto" && dockId !== null && dockPeek[dockId];
    const terminals = zoneTabs.filter((t) => t.kind === "terminal");
    return (
      <section
        data-testid={`zone-${zone}`}
        aria-label={ZONE_LABELS[zone]}
        className={className}
        style={zone === "right" && mode === "docked" ? { width: `${inspectorWidth}px` } : undefined}
        hidden={!shown}
      >
        {zone === "right" && active !== null && (
          <InspectorResizeHandle width={inspectorWidth} onResize={setInspectorWidth} onCommit={commitInspectorWidth} />
        )}
        {zoneTabs.length > 0 && (
          <div className="flex items-stretch">
            <div className="min-w-0 flex-1">
              <TabStrip
                zone={zone}
                tabs={zoneTabs.map((t) => {
                  const display = execDisplayTargets.get(t.id);
                  return display === undefined ? t : { ...t, target: display };
                })}
                activeId={shell.zones[zone].active}
                windowClusterId={windowClusterId}
                onFocus={onTabFocus}
                onClose={onTabClose}
                onCloseAll={onCloseAll}
                onMoveTo={onMoveTo}
                onTogglePin={onTogglePin}
                onDuplicate={onDuplicateTab}
                safeCluster={windowSafe}
                isNamespaced={isNamespaced}
                onToggleSafe={safeState !== null ? toggleWindowSafe : undefined}
                frameOwnsClose={zone === "right"}
              />
            </div>
            {zone === "bottom" && (
              <IconButton
                icon="terminal"
                label="New terminal"
                data-testid="terminal-new"
                onClick={openExtraTerminal}
              />
            )}
            {dockId !== null && (
              <div className="flex shrink-0 items-center border-b border-border bg-panel px-1">
                <DockHeader
                  dock={dockId}
                  label={DOCK_LABELS[dockId]}
                  pinned={mode !== "auto"}
                  onTogglePin={() => onDockTogglePin(dockId)}
                  onHide={() => onDockHide(dockId)}
                  hidePin={dockId === "right"}
                />
              </div>
            )}
          </div>
        )}
        {terminals.map((t) => {
          const isActive = shown && active?.id === t.id;
          return (
            <div key={t.id} hidden={!isActive} className="flex min-h-0 flex-1 flex-col">
              <TerminalView
                activity={t}
                visible={isActive}
                safeCluster={windowSafe}
                safeContext={safeContext}
                onOpenClusters={openClusters}
                onSession={onTerminalSession}
                onNavigate={onTerminalNavigate}
                onOpenObject={onTerminalOpenObject}
                knownNames={terminalKnownNames}
                pinnedNamespace={currentNamespace === "" ? null : currentNamespace}
                focusChipToken={chipFocus?.id === t.id ? chipFocus.token : undefined}
              />
            </div>
          );
        })}
        {active !== null ? renderTabBody(active) : null}
      </section>
    );
  };

  // CS-10a: a zone holding ≥1 terminal tab stays in the DOM (hidden) when
  // toggled off; zones without terminals keep the CS-18a behaviour.
  const zoneRendered = (zone: ZoneId): boolean => {
    const z = shell.zones[zone];
    if (zone === "main") return true;
    if (z.tabs.length === 0) return false;
    // CS-26-6: a hidden/auto dock keeps its panel mounted (rail + overlay).
    const dockId: DockId = zone === "bottom" ? "bottom" : "right";
    if (dockModeOf(dockId) !== "docked") return true;
    return z.visible || tabsOf(shell, zone).some((t) => t.kind === "terminal");
  };
  const bottomVisible = zoneRendered("bottom");
  const rightVisible = zoneRendered("right");
  const confirmActivity = confirmClose === null ? undefined : shell.activities[confirmClose];
  /** CS-10b-2: exec target of the tab awaiting confirm (`null` = local shell). */
  const confirmExecTarget =
    confirmActivity !== undefined && confirmActivity.kind === "terminal"
      ? parseExecTarget(confirmActivity.target)
      : null;

  /** CS-10b-2: anchor of the exec popover — the trigger's rect, else the pods
   *  grid (the palette entry anchors to the table), else a fixed spot.
   *  Recomputed every render (the 1 s tick keeps it following scroll/resize
   *  while open); prefers below the trigger, flips above when there is no
   *  room. Fixed positioning through the portal (non-modal, ui-ux §2.1). */
  const shellFlowAnchor = (): { left: number; top: number } => {
    const trigger = shellFlow?.trigger ?? null;
    const el =
      trigger !== null && trigger.isConnected
        ? trigger
        : document.querySelector<HTMLElement>(".pods-grid");
    const width = 320; // the picker's `w-80`
    if (el === null) {
      return { left: Math.max(8, Math.round(window.innerWidth / 2 - width / 2)), top: 96 };
    }
    const rect = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const below = rect.bottom + 4;
    const top = below + 340 > window.innerHeight && rect.top > 344 ? rect.top - 344 : below;
    return { left: Math.round(left), top: Math.round(Math.max(8, top)) };
  };

  /** CS-11-2: anchor of the port-forward dialog — the same rule as the exec
   *  popover (trigger row, else the pods grid for the palette entry). Fixed
   *  positioning because the table's overflow clips inline panels
   *  (design-review R2); the panel itself stays inline in the App tree. */
  const pfFlowAnchor = (): { left: number; top: number } => {
    const trigger = pfFlow?.trigger ?? null;
    const el =
      trigger !== null && trigger.isConnected
        ? trigger
        : document.querySelector<HTMLElement>(".pods-grid");
    const width = 320; // the dialog's `w-80`
    if (el === null) {
      return { left: Math.max(8, Math.round(window.innerWidth / 2 - width / 2)), top: 96 };
    }
    const p = placePopover(
      el.getBoundingClientRect(),
      { width, height: 380 },
      { width: window.innerWidth, height: window.innerHeight },
    );
    return { left: Math.round(p.left), top: Math.round(p.top) };
  };

  /** CS-11-2: the forwards list sits above the statusbar's left side (ui-ux
   *  §1), fixed for the same clipping reason (design-review R2). */
  const forwardsAnchor = (): { left: number; bottom: number } => {
    const el = footerRef.current;
    if (el === null) return { left: 8, bottom: 40 };
    const rect = el.getBoundingClientRect();
    return {
      left: Math.max(8, Math.round(rect.left)),
      bottom: Math.round(window.innerHeight - rect.top + 4),
    };
  };

  // CS-26-6: per-dock render state. `peek` only means anything in auto mode;
  // masking it here keeps data-peek and the overlay correct across mode flips.
  const leftMode = dockModeOf("left");
  const bottomMode = dockModeOf("bottom");
  const rightMode = dockModeOf("right");
  const leftPeek = leftMode === "auto" && dockPeek.left;
  const bottomPeek = bottomMode === "auto" && dockPeek.bottom;
  const rightPeek = rightMode === "auto" && dockPeek.right;
  const bottomRailItems = tabsOf(shell, "bottom").map((t) => ({ id: t.id, label: activityTitle(t) }));
  // In hidden/auto the left overlay always shows the EXPANDED sidebar (the
  // DockRail replaces the sidebar's own collapsed rail).
  const leftSidebarState = leftMode === "docked" ? navState : { ...navState, collapsed: false };
  const leftHeaderActions = (
    <DockHeader
      dock="left"
      label={DOCK_LABELS.left}
      pinned={leftMode !== "auto"}
      onTogglePin={() => onDockTogglePin("left")}
      onHide={() => onDockHide("left")}
    />
  );

  return (
    <div className="grid h-full grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)_auto] bg-bg text-fg">
      {/* Titlebar row — `contents` promotes the cells to page-grid items so
          the banner (with Reconnect) can sit AFTER main in DOM order while
          rendering in the titlebar (tab order = ui-ux §5). */}
      <header data-testid="titlebar" className="contents">
        <div className="col-start-1 col-end-3 row-start-1 row-end-2 flex min-w-0 items-center gap-3 overflow-hidden border-b border-border bg-bg2 px-3 py-2 text-sm">
          <span data-testid="titlebar-logo" className="shrink-0 font-bold tracking-wide">
            k8<span className="text-accent">x</span>
          </span>
          <DemoStrip />
          {/* CS-16b: the MAIN zone's active tab, editable at every level.
              Dispatch source `menu` — a user surface, never an agent one. */}
          {/* CS-27 (R-27-b): the cluster appears ONCE in the titlebar — this
              button opens the context picker (source `menu`, DECISIONS #34);
              the breadcrumb starts at the namespace. */}
          <ClusterBanner
            cluster={pinned?.id ?? null}
            accentClass={chip?.label === "PROD" ? "text-prod" : undefined}
            onChange={() =>
              registry.dispatch(
                { id: "workbench.switchContext", args: {}, source: "menu" },
                whenContextOf(document.activeElement),
              )
            }
          />
          <Breadcrumb
            crumbs={breadcrumbOf(activeOf(shell, "main"), pinned?.id ?? null)}
            onRun={(request) => {
              registry.dispatch({ ...request, source: "menu" }, whenContextOf(document.activeElement));
            }}
          />
        </div>
        <div
          ref={pickerCell}
          className="col-start-3 col-end-4 row-start-1 row-end-2 flex items-center justify-end gap-2 whitespace-nowrap border-b border-border bg-bg2 px-3 py-2"
        >
          {/* Rendered once the context list has settled (loaded, or failed):
              an options-less select during the first load is unusable and made
              "pick right after first paint" racy (CS-18b). */}
          {/* CS-31: a pop-out window has compact chrome — no new-window /
              new-terminal / namespace extras (windowing-panels §10.4). */}
          {layoutRole !== "popout" && (
            <>
              <NewWindowButton
                onClick={() => void requestWindow(null)}
                shortcut={keybindingLabel(DEFAULT_KEYBINDINGS, "workbench.newWindow", IS_MAC)}
              />
              {/* CS-26-5 (R-26-8): right after the New window button; disabled
                  without a cluster. Dispatch source `menu` — a user surface. */}
              <NewTerminalButton
                safeCluster={windowSafe}
                onClick={() =>
                  registryRef.current?.dispatch(
                    { id: "workbench.newTerminal", args: {}, source: "menu" },
                    whenContextOf(document.activeElement),
                  )
                }
                disabled={pinned === null}
                shortcut={keybindingLabel(DEFAULT_KEYBINDINGS, "workbench.newTerminal", IS_MAC) ?? ""}
              />
              {/* CS-H9 (D1): visible entry to Settings; source `menu` (#38). */}
              <SettingsButton
                onClick={() =>
                  registryRef.current?.dispatch(
                    { id: "workbench.openSettings", args: {}, source: "menu" },
                    whenContextOf(document.activeElement),
                  )
                }
                shortcut={keybindingLabel(DEFAULT_KEYBINDINGS, "workbench.openSettings", IS_MAC) ?? ""}
              />
            </>
          )}
          {(contexts !== null || viewError?.surface === "contexts") && (
            <ContextPicker
              contexts={[...(contexts ?? []), ...carriedContexts]}
              value={selected}
              onChange={chooseContext}
              sources={pickerSources}
              safeContexts={
                new Set(
                  (safeList?.entries ?? []).filter((entry) => entry.state.safe).map((entry) => entry.contextName),
                )
              }
            />
          )}
          {/* CS-37 (ui-ux §2(e)): one-click manual mark next to the picker. */}
          {pinned !== null && safeState !== null && (
            <button
              type="button"
              data-testid="safe-cluster-toggle"
              aria-pressed={windowSafe}
              onClick={toggleWindowSafe}
              className="shrink-0 whitespace-nowrap rounded border border-border bg-panel px-2 py-1 text-xs text-fg outline-none hover:border-border2 focus-visible:ring-1 focus-visible:ring-accent"
            >
              {windowSafe ? "Remove safe flag" : "Mark as safe"}
            </button>
          )}
          {windowError !== null && (
            <span data-testid="window-error" role="alert" className="text-xs text-err">
              {windowError}
            </span>
          )}
          {/* CS-06b-2c-2 (D-6): namespace multi-select — only while a cluster
              is connected, AFTER ContextPicker so the select stays the first
              focusable of this cell. Cache-only; never changes the context. */}
          {pinned !== null && layoutRole !== "popout" && (contexts !== null || viewError?.surface === "contexts") && (
            <div
              onClickCapture={ensureNamespaceNames}
              onKeyDownCapture={(e) => {
                if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") ensureNamespaceNames();
              }}
            >
              <NamespaceScope
                state={scopeControl}
                names={scopeNames}
                namesStatus={nsLoadNow?.status ?? "ok"}
                onChoose={onScopeChoose}
                errorReason="the cluster did not return the list"
              />
            </div>
          )}
        </div>
      </header>

      <main className="col-start-1 col-end-4 row-start-2 row-end-3 flex min-h-0 overflow-hidden">
        {/* CS-21-1 (design wiring 2): the resource sidebar replaces the P0
            scaffold placeholder and exists ONLY while a cluster is connected
            (ui-ux §1: DOM order = tab order, titlebar → sidebar → main). */}
        {pinned !== null && layoutRole !== "popout" && (
          <div
            data-testid="dock-left"
            data-mode={leftMode}
            data-peek={leftPeek ? "true" : "false"}
            ref={leftDockRef}
            onKeyDown={(e) => onDockKeyDown("left", e)}
            className={leftMode === "docked" ? "contents" : "relative flex shrink-0"}
          >
            {leftMode !== "docked" && (
              <DockRail
                dock="left"
                label={DOCK_LABELS.left}
                mode={leftMode}
                items={LEFT_RAIL_ITEMS}
                onShow={() => onDockShow("left")}
                onItem={(id) => onDockRailItem("left", id)}
                onHover={(entered) => onDockRailHover("left", entered)}
              />
            )}
            <div
              className={leftMode === "docked" ? "contents" : "dock-overlay absolute inset-y-0 left-0 z-30 flex"}
              hidden={leftMode !== "docked" && !leftPeek}
            >
              <Sidebar
                tree={navTree}
                state={leftSidebarState}
                activeId={activeNav}
                onState={setNavState}
                onOpen={onNavOpen}
                headerActions={leftHeaderActions}
                helm={{
                  active: activeOf(shell, "main")?.kind === "helm",
                  onOpen: (opts) => {
                    if (dockModeOf("left") === "auto") closeDockPeek("left");
                    navOpenOptsRef.current = { newTab: opts?.newTab === true };
                    try {
                      registry.dispatch({ id: "helm.releases.open", args: {}, source: "menu" }, whenContextOf(document.activeElement));
                    } finally {
                      navOpenOptsRef.current = null;
                    }
                  },
                }}
                width={sidebarWidth}
              />
              {/* CS-H9 (D4): resize edge of the expanded sidebar only. */}
              {!leftSidebarState.collapsed && <SidebarResizer width={sidebarWidth} onWidthChange={setSidebarWidth} />}
            </div>
          </div>
        )}

        {/* Zones — DOM order main → bottom → right = tab order (B93). Bottom
            is a ≈40 % strip under main; right a ≈380 px column (fixed sizes,
            resize = P2/CS-07). Hidden or empty side zones leave the DOM. */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {/* CS-33: the Helm view covers main while open; the zone stays mounted
              (hidden) so tab state survives. */}
          <div className={(topologyOpen || applyDocs.open) && pinned !== null ? "hidden" : "contents"}>
            {renderZone("main", "flex min-h-0 flex-1 flex-col")}
          </div>
          {applyDocs.open && !topologyOpen && pinned !== null && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center border-b border-border bg-bg2 px-2 py-0.5">
                <IconButton
                  icon="arrow-left"
                  label="Back to tabs"
                  data-testid="apply-docs-back"
                  disabled={applyBusy}
                  onClick={() => setApplyDocs((a) => ({ ...a, open: false }))}
                />
              </div>
              {/* Default namespace = the picker's value; "all namespaces" falls
                  back to "default" (a namespaced document needs one). */}
              <ApplyDocuments
                key={`${pinned.id}:${applyDocs.seq}`}
                onApplyingChange={setApplyBusy}
                safeCluster={windowSafe}
                onOpenClusters={openClusters}
                clusterId={pinned.id}
                context={pinned.contextName}
                namespace={currentNamespace === "" || currentNamespace === ALL_NAMESPACES ? "default" : currentNamespace}
                initialText={applyDocs.text}
              />
            </div>
          )}
          {topologyOpen && pinned !== null && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center border-b border-border bg-bg2 px-2 py-0.5">
                <IconButton
                  icon="arrow-left"
                  label="Back to tabs"
                  data-testid="topology-back"
                  onClick={() => setTopologyOpen(false)}
                />
              </div>
              {/* Namespace = the picker's value; "all namespaces" falls back to
                  "default" (the topology is always one namespace, design §4). */}
              <TopologyPanel
                key={pinned.id}
                clusterId={pinned.id}
                context={pinned.contextName}
                namespace={currentNamespace === "" || currentNamespace === ALL_NAMESPACES ? "default" : currentNamespace}
                onOpenNode={(node) =>
                  openTopologyNode(
                    currentNamespace === "" || currentNamespace === ALL_NAMESPACES ? "default" : currentNamespace,
                    node,
                  )
                }
              />
            </div>
          )}
          {bottomVisible && layoutRole !== "popout" && (
            <div
              data-testid="dock-bottom"
              data-mode={bottomMode}
              data-peek={bottomPeek ? "true" : "false"}
              ref={bottomDockRef}
              onKeyDown={(e) => onDockKeyDown("bottom", e)}
              className={bottomMode === "docked" ? "contents" : "flex shrink-0 flex-col"}
            >
              {bottomMode !== "docked" && (
                <DockRail
                  dock="bottom"
                  label={DOCK_LABELS.bottom}
                  mode={bottomMode}
                  items={bottomRailItems}
                  onShow={() => onDockShow("bottom")}
                  onItem={(id) => onDockRailItem("bottom", id)}
                  onHover={(entered) => onDockRailHover("bottom", entered)}
                />
              )}
              <div
                className={
                  bottomMode === "docked"
                    ? "contents"
                    : "dock-overlay dock-overlay-bottom absolute inset-x-0 bottom-0 z-30 flex h-2/5 min-h-0 flex-col"
                }
                hidden={bottomMode !== "docked" && !bottomPeek}
              >
                {renderZone(
                  "bottom",
                  bottomMode === "docked"
                    ? "flex h-2/5 min-h-0 shrink-0 flex-col border-t border-border"
                    : "flex min-h-0 flex-1 flex-col border-t border-border",
                )}
              </div>
            </div>
          )}
          {/* CS-31 (B12): the pop-out's Re-dock bar — docks the active main
              tab into the owner window (Rust closes this one on success). */}
          {layoutRole === "popout" && (
            <div className="flex shrink-0 items-center justify-end border-t border-border bg-panel px-3 py-1.5">
              <button
                type="button"
                className="rounded border border-border bg-panel px-3 py-1 text-xs text-muted hover:text-fg"
                onClick={() => {
                  const active = activeOf(shellRef.current, "main");
                  if (active !== null) redockTab(active.id);
                }}
              >
                Re-dock
              </button>
            </div>
          )}
        </div>
        {rightVisible && layoutRole !== "popout" && (
          <div
            data-testid="dock-right"
            data-mode={rightMode}
            data-peek={rightPeek ? "true" : "false"}
            ref={rightDockRef}
            onKeyDown={(e) => onDockKeyDown("right", e)}
            className={rightMode === "docked" ? "contents" : "relative flex shrink-0"}
          >
            {rightMode !== "docked" && (
              <DockRail
                dock="right"
                label={DOCK_LABELS.right}
                mode={rightMode}
                items={RIGHT_RAIL_ITEMS}
                onShow={() => onDockShow("right")}
                onItem={(id) => onDockRailItem("right", id)}
                onHover={(entered) => onDockRailHover("right", entered)}
              />
            )}
            <div
              className={
                rightMode === "docked"
                  ? "contents"
                  : "dock-overlay dock-overlay-right absolute inset-y-0 right-0 z-30 flex min-h-0 flex-col"
              }
              style={rightMode === "docked" ? undefined : { width: `${inspectorWidth}px` }}
              hidden={rightMode !== "docked" && !rightPeek}
            >
              {renderZone(
                "right",
                rightMode === "docked"
                  ? "relative flex min-h-0 shrink-0 flex-col border-l border-border"
                  : "flex min-h-0 flex-1 flex-col border-l border-border",
              )}
            </div>
          </div>
        )}
      </main>

      {/* BannerPill (B16, D4 — always visible; ui-shell §4.2 state machine).
          After main in DOM so Reconnect tabs last (ui-ux §5); grid-placed
          into the titlebar row. CS-18a adds the version segment to the
          Connected + Reconnecting variants (B90/B98); a version failure
          never changes the connection state (ruling Q5). */}
      <div className="col-start-2 col-end-3 row-start-1 row-end-2 flex items-center border-b border-border bg-bg2 px-3 py-2">
        {connecting !== null && authWait !== null && authWait.shown ? (
          <span
            data-testid="banner-pill"
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-2 rounded-full border border-border2 bg-panel2 px-3 py-0.5 text-xs text-info"
          >
            <span className="inline-flex items-center gap-1">
              <Icon name="pending" className="shrink-0" />
              Waiting for browser login… (exec plugin/MFA)
            </span>
            <span className="text-fg">{connecting}</span>
            <span data-testid="auth-wait-countdown" className="tabular-nums text-muted">
              {formatCountdown(authWait.since + authWait.timeoutSecs * 1000 - authNow)}
            </span>
            <button
              type="button"
              data-testid="connect-cancel"
              className="rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg"
              onClick={cancelPendingConnect}
            >
              Cancel
            </button>
          </span>
        ) : connecting !== null ? (
          <span
            data-testid="banner-pill"
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-2 rounded-full border border-border2 bg-panel2 px-3 py-0.5 text-xs text-info"
          >
            <span className="inline-flex items-center gap-1">
              <Icon name="pending" className="shrink-0" />
              <span>Connecting {connecting}…</span>
            </span>
          </span>
        ) : disconnected !== null ? (
          <span
            data-testid="banner-pill"
            role="status"
            aria-live="polite"
            title={disconnected.reason}
            className="inline-flex items-center gap-2 rounded-full border border-err/40 bg-err/10 px-3 py-0.5 text-xs text-err"
          >
            <Icon name="error" className="shrink-0" />
            <span>Disconnected — {disconnected.context}</span>
            <button
              type="button"
              data-testid="reconnect"
              className="rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg"
              onClick={() => void selectContext(disconnected.context)}
            >
              Reconnect
            </button>
          </span>
        ) : pinned !== null && chip !== null && reconnectAttempt !== null ? (
          <span
            data-testid="banner-pill"
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-2 rounded-full border border-warn/40 bg-warn/10 px-3 py-0.5 text-xs text-warn"
          >
            <span className="inline-flex items-center gap-1 text-fg">
              <Icon name="context" className="shrink-0" />
              <span className="sr-only">{pinned.contextName}</span>
            </span>
            <span className={chip.className}>{chip.label}</span>
            <BannerVersion version={versionFor(versionOf, pinned.id)} />
            <span className="inline-flex items-center gap-1">
              <Icon name="pending" className="shrink-0" />
              <span>Reconnecting… (retry {reconnectAttempt})</span>
            </span>
          </span>
        ) : pinned !== null && chip !== null ? (
          <span
            data-testid="banner-pill"
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-2 rounded-full border border-border2 bg-panel2 px-3 py-0.5 text-xs"
          >
            <span className="inline-flex items-center gap-1 text-fg">
              <Icon name="context" className="shrink-0" />
              <span className="sr-only">{pinned.contextName}</span>
            </span>
            <span className={chip.className}>{chip.label}</span>
            <BannerVersion version={versionFor(versionOf, pinned.id)} />
            <span className="inline-flex items-center gap-1 text-ok">
              <Icon name="status-dot" className="shrink-0" />
              connected
            </span>
          </span>
        ) : (
          <span
            data-testid="banner-pill"
            role="status"
            aria-live="polite"
            className="inline-flex items-center rounded-full border border-border2 bg-panel2 px-3 py-0.5 text-xs text-muted"
          >
            No cluster
          </span>
        )}
      </div>

      {/* Statusbar (ui-ux §1.1): connection line · forwards badge (CS-11-2,
          hidden at 0) · app version · mock chip. CS-31: a pop-out has no
          status extras (compact chrome, windowing-panels §10.4). */}
      {layoutRole !== "popout" && (
      <footer
        ref={footerRef}
        className="col-start-1 col-end-4 row-start-3 row-end-4 flex items-center gap-3 border-t border-border bg-bg2 px-3 py-1 text-xs text-muted"
      >
        {connecting !== null && authWait !== null && authWait.shown ? (
          <span className="inline-flex items-center gap-1 text-warn">
            <Icon name="status-dot" className="shrink-0" />
            waiting for login…
          </span>
        ) : connecting !== null ? (
          <span className="inline-flex items-center gap-1 text-warn">
            <Icon name="status-dot" className="shrink-0" />
            connecting…
          </span>
        ) : disconnected !== null ? (
          <span className="inline-flex items-center gap-1 text-err">
            <Icon name="status-dot" className="shrink-0" />
            disconnected
          </span>
        ) : pinned !== null ? (
          <span className="inline-flex items-center gap-1 text-ok">
            <Icon name="status-dot" className="shrink-0" />
            <span>{pinned.contextName} connected</span>
          </span>
        ) : null}
        {(connecting !== null || disconnected !== null || pinned !== null) && (
          <span className="text-border2">|</span>
        )}
        {/* CS-37 (ui-ux §2(a)): after the connection text, before the
            forwards badge; hidden unless this window's cluster is safe. */}
        {safeState?.safe === true && (
          <>
            <SafeClusterItem
              state={safeState}
              onClick={() =>
                registryRef.current?.dispatch(
                  { id: "settings.openClusters", args: {}, source: "menu" },
                  whenContextOf(document.activeElement),
                )
              }
            />
            <span className="text-border2">|</span>
          </>
        )}
        <PortForwardBadge
          count={forwardInfos.length}
          expanded={forwardsOpen}
          onClick={() => setForwardsOpen((open) => !open)}
          buttonRef={badgeRef}
        />
        {forwardInfos.length > 0 && <span className="text-border2">|</span>}
        <span>{info !== null ? `k8x ${info.version}` : "k8x"}</span>
        {/* CS-07 design-review R6: a density write failed while the panel
            was closed — transient notice; the value stays applied. */}
        {settingsNotice && (
          <>
            <span className="text-border2">|</span>
            <span data-testid="settings-not-saved" role="status" className="text-warn">
              Settings not saved
            </span>
          </>
        )}
        {mock && (
          <>
            <span className="text-border2">|</span>
            <span
              data-testid="mock-chip"
              className="rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-2xs text-warn"
            >
              mock data
            </span>
          </>
        )}
      </footer>
      )}

      {/* CS-31 (OQ-25, feature §5/§6): the layout toast — static text,
          non-modal; the defaulted toast carries Reload / Reset actions. */}
      {layoutToast !== null && (
        <div
          data-testid="layout-toast"
          role="status"
          className="fixed bottom-10 right-4 z-40 flex max-w-md items-center gap-3 rounded border border-border bg-panel px-3 py-2 text-xs text-fg"
        >
          <span>{layoutToastText(layoutToast)}</span>
          {layoutToast.kind === "loadFailed" && (
            <span className="flex shrink-0 gap-2">
              <button
                type="button"
                className="rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg"
                onClick={() => void reloadLayout()}
              >
                Reload layout
              </button>
            </span>
          )}
          {layoutToast.kind === "defaulted" && (
            <span className="flex shrink-0 gap-2">
              <button
                type="button"
                className="rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg"
                onClick={() => void reloadLayout()}
              >
                Reload layout
              </button>
              <button
                type="button"
                className="rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg"
                onClick={() => setResetConfirmOpen(true)}
              >
                Reset layout
              </button>
            </span>
          )}
        </div>
      )}

      {/* CS-31 (OQ-16): reset confirmation — deletes saved state, so a modal
          with initial focus on Cancel (ui-ux §9 deviation, justified). */}
      {resetConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reset layout"
          data-testid="reset-layout-dialog"
          onKeyDown={(e) => {
            if (e.key === "Escape") setResetConfirmOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/50"
        >
          <div className="w-96 rounded border border-border bg-panel p-4 text-sm">
            <p className="font-medium text-fg">Reset the saved layout for {pinned?.id ?? ""}?</p>
            <p className="mt-1 text-muted">
              This deletes the saved layout of this cluster. Your open tabs stay as they are.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                ref={resetCancelRef}
                className="rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg"
                onClick={() => setResetConfirmOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded border border-border bg-panel px-3 py-1 text-err hover:text-fg"
                onClick={confirmReset}
              >
                Reset layout
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CS-15 (W5/W7 fallback): closing a LIVE session tab stops the stream
          only after an explicit confirm; Cancel/Escape keep it running.
          CS-10a (ruling A2): terminal tabs get terminal wording, never the
          logs copy. */}
      {confirmActivity !== undefined && (
        <div
          data-testid="confirm-stop-session"
          role="alertdialog"
          aria-modal="true"
          aria-label={confirmActivity.kind === "terminal" ? "Stop terminal" : "Stop log stream"}
          onKeyDown={(e) => {
            if (e.key === "Escape") setConfirmClose(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/50"
        >
          <div className="w-96 rounded border border-border bg-panel p-4 text-sm">
            <p className="font-medium text-fg">
              {confirmActivity.kind === "terminal" ? "Stop this terminal?" : "Stop streaming logs?"}
            </p>
            <p className="mt-1 text-muted">
              {confirmActivity.kind === "terminal" ? (
                confirmExecTarget !== null ? (
                  <>
                    Closing this tab ends the shell in{" "}
                    <span className="mono text-fg">
                      {confirmExecTarget.pod} ({confirmExecTarget.container})
                    </span>
                    .
                  </>
                ) : (
                  <>
                    Closing this tab stops the shell in{" "}
                    <span className="mono text-fg">{activityTitle(confirmActivity)}</span>.
                  </>
                )
              ) : (
                <>
                  Closing this tab stops the log stream for{" "}
                  <span className="mono text-fg">
                    {podOfTarget(confirmActivity.target) ?? confirmActivity.target}
                  </span>
                  .
                </>
              )}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                data-testid="confirm-cancel"
                className="rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg"
                onClick={() => setConfirmClose(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-stop"
                className="rounded border border-err/40 bg-err/10 px-3 py-1 text-err hover:text-fg"
                onClick={() => void confirmStopClose(confirmActivity.id)}
              >
                Stop and close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CS-09-2 (design-review R4): closing or switching a yaml tab with
          unsent edits asks once — the CS-15 confirm pattern. Cancel/Escape
          keep the edits; "Discard changes" runs the pending action. */}
      {discardConfirm !== null && (
        <div
          data-testid="confirm-discard-yaml"
          role="alertdialog"
          aria-modal="true"
          aria-label="Discard unsent changes?"
          onKeyDown={(e) => {
            if (e.key === "Escape") setDiscardConfirm(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/50"
        >
          <div className="w-96 rounded border border-border bg-panel p-4 text-sm">
            <p className="font-medium text-fg">Discard unsent changes?</p>
            <p className="mt-1 text-muted">
              This YAML tab has edits that were not applied to the cluster. Continuing discards them.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                ref={discardCancelRef}
                data-testid="confirm-discard-cancel"
                className="rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg"
                onClick={() => setDiscardConfirm(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-discard-ok"
                className="rounded border border-err/40 bg-err/10 px-3 py-1 text-err hover:text-fg"
                onClick={confirmYamlDiscard}
              >
                Discard changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CS-16a overlays (design §App wiring 8) — last in the root, outside
          the zones. Names are untrusted cluster data → text only (§9);
          colors via tokens. The palette remounts on reopen (key = seq). */}
      {overlay?.kind === "palette" && (
        <CommandPalette
          key={overlay.seq}
          initialText={overlay.text}
          commands={COMMANDS}
          isEnabled={(id) =>
            registry.isEnabled(id, { ...whenContextOf(null), ...overlay.focus, paletteOpen: false })
          }
          keybindings={DEFAULT_KEYBINDINGS}
          isMac={IS_MAC}
          contexts={contexts?.map((c) => c.name) ?? []}
          currentContext={pinned?.id ?? null}
          currentNamespace={currentNamespace === "" ? null : currentNamespace}
          loadNamespaces={fetchNamespaceNames}
          loadKinds={() => {
            const cluster = pinnedRef.current;
            if (cluster === null) return Promise.reject(new Error("no cluster connected"));
            return discoverResources(cluster.id).then(buildKindIndex);
          }}
          onRun={(request) => {
            // Focus facts at open + CURRENT app facts, palette already closed.
            const ctx = { ...whenContextOf(null), ...overlay.focus, paletteOpen: false };
            // CS-16b: record only a successful palette run, on the cluster
            // connected AT dispatch time (menu/breadcrumb runs never record).
            const clusterId = pinnedRef.current?.id ?? null;
            const outcome = registry.dispatch({ id: request.id, args: request.args, source: "palette" }, ctx);
            if (outcome.ok && clusterId !== null) {
              const entry = recentEntryOf(request, clusterId);
              if (entry !== null) setRecentState((s) => recordRecent(s, entry));
            }
          }}
          onClose={closeOverlay}
          loadObjects={loadObjects}
          recent={pinned !== null ? recentFor(recentState, pinned.id) : undefined}
          scope={overlay.scope}
          onTogglePin={onPaletteTogglePin}
        />
      )}
      {overlay?.kind === "cheatsheet" && (
        <CheatSheet
          sections={cheatSheet({
            commands: COMMANDS,
            keybindings: DEFAULT_KEYBINDINGS,
            ctx: overlay.ctx,
            isMac: IS_MAC,
          })}
          onClose={closeOverlay}
        />
      )}
      {/* CS-07 (design §4.3, D10): the Settings overlay — inline, modal,
          last in the root like the cheat-sheet (ui-ux §1, R5). Works
          disconnected; the snapshot is the single source of truth. */}
      {overlay?.kind === "settings" && (
        <SettingsPanel
          snapshot={settings}
          onChange={onSettingsChange}
          onReset={onSettingsReset}
          onClose={closeOverlay}
          error={settingsError}
          showWindowsShell={IS_WINDOWS}
          initialSection={settingsSection}
          kubeconfig={{
            view: sourcesView,
            loading: sourcesLoading,
            loadFailed: sourcesFailed,
            onReload: reloadContexts,
            onAdd: async (kind, path) => {
              const view = await addKubeconfigSource(kind, path);
              storeSourcesView(view);
              return view;
            },
            onRemove: async (kind, path) => {
              const view = await removeKubeconfigSource(kind, path);
              storeSourcesView(view);
              return view;
            },
            onTrust: async (path, digest) => {
              const view = await trustKubeconfigSource(path, digest);
              storeSourcesView(view);
              return view;
            },
            onUntrust: async (trustKey) => {
              const result = await untrustKubeconfigSource(trustKey);
              storeSourcesView(result.view);
              return result;
            },
            onProgramDetail: kubeconfigSourceProgramDetail,
          }}
          safeClusters={{
            list: safeList,
            focusContext: settingsFocusCluster,
            onSet: setSafeFlag,
            onSetAutoDetect: setSafeAutoDetect,
          }}
        />
      )}
      {/* CS-30 30-3 (ui-ux §3–§6): the CLI bar — a second surface of the
          palette's `:` grammar, docked above the statusbar. It captures and
          restores focus itself (Q24), so onClose only clears the overlay.
          Kind discovery reuses the sidebar's index (no new IPC). */}
      {overlay?.kind === "clibar" && (
        <CliBar
          kinds={navKindIndex !== null ? { state: "ok", index: navKindIndex } : { state: "loading" }}
          isEnabled={(id) =>
            registry.isEnabled(id, { ...whenContextOf(document.activeElement), paletteOpen: false })
          }
          dispatch={(request) => {
            registry.dispatch(
              { id: request.id, args: request.args, source: "palette" },
              whenContextOf(document.activeElement),
            );
          }}
          onClose={() => setOverlay(null)}
        />
      )}

      {/* CS-10b-2 (ui-ux §2.1/§2.8/§4): the exec picker — a NON-modal popover
          through a portal, anchored to its trigger; no UI while containers
          resolve. Resolution failure shows the typed error with Retry/Cancel
          (no tab is created). Names are cluster data → text only (§9). */}
      {shellFlow !== null &&
        shellFlow.status !== "resolving" &&
        createPortal(
          <div className="fixed z-40" style={shellFlowAnchor()}>
            {shellFlow.status === "ready" && shellFlow.containers !== null ? (
              <PodExecPicker
                safeCluster={windowSafe}
                onOpenClusters={openClusters}
                namespace={shellFlow.pod.namespace}
                pod={shellFlow.pod.name}
                containers={shellFlow.containers}
                onConfirm={confirmShellFlow}
                onCancel={cancelShellFlow}
              />
            ) : (
              <div
                ref={shellFlowErrorRef}
                role="alert"
                tabIndex={-1}
                data-testid="pod-exec-error"
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    cancelShellFlow();
                  }
                }}
                className="w-80 rounded border border-err/40 bg-err/10 p-3 text-xs shadow-lg outline-none"
              >
                <p className="flex items-start gap-2 break-words text-fg">
                  <Icon name="warning" className="mt-0.5 shrink-0 text-err" />
                  {shellFlow.error}
                </p>
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={cancelShellFlow}
                    className="rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={retryShellFlow}
                    className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
                  >
                    Retry
                  </button>
                </div>
              </div>
            )}
          </div>,
          document.body,
        )}

      {/* CS-11-2 (ui-ux §2.1/§4, design-review R2): the port-forward dialog —
          INLINE in the App tree (no portal), position:fixed because the
          table's overflow clips it; anchored under the selected row. Opens
          immediately with a skeleton while describePod resolves. Nothing is
          forwarded before Start; names are cluster data → text only (§7). */}
      {pfFlow !== null && (
        <div className="fixed z-50" style={pfFlowAnchor()}>
          <PortForwardDialog
            namespace={pfFlow.pod.namespace}
            pod={pfFlow.pod.name}
            containers={pfFlow.containers}
            preselected={pfFlow.preselected}
            activeCount={forwardInfos.length}
            onStart={confirmPfFlow}
            onCancel={cancelPfFlow}
            onOpenList={() => setForwardsOpen(true)}
          />
        </div>
      )}
      {/* CS-11-2 (ui-ux §2.5): the badge's forwards list — inline, fixed above
          the statusbar; Esc closes it and returns focus to the badge (§5). */}
      {forwardsOpen && (
        <div
          className="fixed z-40"
          style={forwardsAnchor()}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setForwardsOpen(false);
              badgeRef.current?.focus();
            }
          }}
        >
          <PortForwardList
            forwards={forwardInfos}
            ended={endedForwards}
            onStop={stopForward}
            onDismiss={dismissEnded}
          />
        </div>
      )}
      {/* CS-12-2 (design §4.5 / ui-ux §2): the ONE mutation confirm dialog —
          inline, modal (aria-modal + dim backdrop), above the port-forward
          layer. Nothing mutates before the dry-run + typed confirm; the
          window's cluster/context are shown as text. `key` remounts per flow.
          cs-p1-hardening C2 (design D-C2): render-time cluster guard — the
          dialog is mounted ONLY while the window still shows the flow's
          cluster, so a disconnect / context switch removes it in the SAME
          committed render (the close effect below still clears the flow).
          CS-28 (28-3w, ui-ux §6 / Q3): `pinnedNamespace` (frozen at flow
          open) drives the "Showing all namespaces" notice; `onDone` resets
          the window's pin to All namespaces when the deleted Namespace WAS
          the pin. Namespaced flows keep the CS-12 behaviour (the Inspector
          keeps showing the terminating pod; the reset condition never
          matches a namespaced target). */}
      {mutationFlow !== null && pinned?.id === mutationFlow.clusterId && (
        <MutationDialog
          key={`${mutationFlow.clusterId}:${mutationFlow.kind}:${mutationFlow.target.namespace ?? ""}:${mutationFlow.target.name}`}
          clusterId={mutationFlow.clusterId}
          contextName={mutationFlow.contextName}
          target={mutationFlow.target}
          kind={mutationFlow.kind}
          // CS-07 (DECISIONS #40 (2)): the gate FROZEN at flow open
          // (security review 07-2 M1/M2 — effectiveTypedDelete); force
          // delete is always typed, whatever this says (MutationDialog,
          // CS-12). Cluster delete is ALWAYS typed (Q2, MutationDialog).
          typedDeleteConfirm={mutationFlow.typedDeleteConfirm}
          pinnedNamespace={mutationFlow.pinnedNamespace}
          onClose={() => setMutationFlow(null)}
          onDone={(done) => {
            // CS-28 Q3: deleting the window's pinned Namespace resets the
            // pin to All namespaces through the SAME command the namespace
            // picker uses (opens/focuses the `*` Pods tab ⇒ the sticky pin
            // becomes `*`). The dialog shows the one-line notice itself.
            if (
              done.action.type === "delete" &&
              clusterImpact(mutationFlow.target) === "namespace" &&
              mutationFlow.pinnedNamespace !== "" &&
              mutationFlow.pinnedNamespace !== ALL_NAMESPACES &&
              done.name === mutationFlow.pinnedNamespace
            ) {
              registry.dispatch(
                { id: "workbench.switchNamespace", args: { namespace: ALL_NAMESPACES }, source: "menu" },
                whenContextOf(document.activeElement),
              );
            }
          }}
        />
      )}
      {/* CS-22-4/5 (design §4.2 / ui-ux §3–§5): the ONE ops dialog — undo /
          cordon / uncordon on the CS-12 shell, or the node DrainDialog (22-5)
          — same render-time cluster guard as the mutation dialog (a disconnect
          / context switch removes it in the SAME committed render; the close
          effect clears the flow). `key` remounts per flow. A successful undo
          bumps the panel's reloadToken so the history refreshes (ui-ux §2).
          Drain's Uncordon… swaps to the uncordon flow for the same node (Q11). */}
      {opsFlow !== null && pinned?.id === opsFlow.clusterId && (
        opsFlow.kind === "undo" ? (
          <UndoDialog
            key={`undo:${opsFlow.clusterId}:${opsFlow.target.namespace ?? ""}:${opsFlow.target.name}:${opsFlow.revision.revision}`}
            clusterId={opsFlow.clusterId}
            contextName={opsFlow.contextName}
            target={opsFlow.target}
            kindLabel={opsFlow.kindLabel}
            revision={opsFlow.revision}
            onClose={() => setOpsFlow(null)}
            onDone={() => setRolloutReload((n) => n + 1)}
          />
        ) : opsFlow.kind === "drain" ? (
          <DrainDialog
            key={`drain:${opsFlow.clusterId}:${opsFlow.node}`}
            clusterId={opsFlow.clusterId}
            contextName={opsFlow.contextName}
            node={opsFlow.node}
            clusterName={opsFlow.clusterName}
            onClose={() => setOpsFlow(null)}
            onUncordon={() =>
              setOpsFlow({
                kind: "uncordon",
                clusterId: opsFlow.clusterId,
                contextName: opsFlow.contextName,
                node: opsFlow.node,
              })
            }
          />
        ) : (
          <CordonDialog
            key={`${opsFlow.kind}:${opsFlow.clusterId}:${opsFlow.node}`}
            clusterId={opsFlow.clusterId}
            contextName={opsFlow.contextName}
            node={opsFlow.node}
            kind={opsFlow.kind}
            onClose={() => setOpsFlow(null)}
          />
        )
      )}
    </div>
  );
}
