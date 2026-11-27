/**
 * Command registry + dispatcher (CS-16a, ui-shell §6.1, DECISIONS #33).
 *
 * The single entry point for user actions: keyboard (global keybindings),
 * palette, in-view UI (`menu`) and — from CS-20 — an `agent` (k8x MCP
 * app-control tools). Shape rules frozen for CS-20:
 *   - descriptors are pure JSON data (no closures) — `COMMANDS` survives a
 *     `JSON.stringify` round trip unchanged;
 *   - args are validated against the descriptor's JSON-Schema subset
 *     (`schema.ts`) before any handler runs;
 *   - `dispatch` is synchronous and returns a JSON-serializable result —
 *     async effects (connect, watch) are observed through app state;
 *   - every dispatch (accepted or rejected) appends one audit entry;
 *   - args never carry a `clusterId`: commands act on the window's
 *     connected cluster; `workbench.switchContext` goes through the normal
 *     connect flow (kubeconfig never written — DECISIONS #29);
 *   - an agent is bound to ONE window and uses that window's kube context
 *     (DECISIONS #34): it can never switch cluster/context — descriptors
 *     with `agentAllowed: false` (`workbench.switchContext`,
 *     `workbench.toggleTerminal` — CS-10a, `resource.shell` — CS-10b,
 *     `resource.portForward` — CS-11, `resource.portForwardService` — CS-25,
 *     `resource.editYaml` — CS-09,
 *     `resource.delete` / `resource.scale` / `resource.restart` — CS-12,
 *     `resource.rolloutUndo` / `resource.cordon` / `resource.uncordon` /
 *     `resource.drain` — CS-22,
 *     `workbench.openSettings` — CS-07,
 *     `view.topNodes` / `view.topPods` — CS-29a,
 *     `workbench.newTerminal` — CS-26-5) are
 *     refused for `agent` with `agentForbidden`;
 *   - `mutating` commands are refused for `agent` until CS-20 ships UI
 *     approval (CS-10b `resource.shell`, CS-11 `resource.portForward`,
 *     CS-25 `resource.portForwardService`,
 *     CS-09 `resource.editYaml`, CS-12 `resource.delete` / `resource.scale` /
 *     `resource.restart`).
 * Handlers are closures supplied by the App and are never part of a
 * descriptor. Nothing here logs (no `console`).
 * Frozen contract: openspec/changes/cs-16a-palette-registry/design.md.
 */
import {
  CONTEXT_NAME_PATTERN,
  DNS1123_LABEL_PATTERN,
  DNS1123_SUBDOMAIN_PATTERN,
  EMPTY_ARGS,
  GVR_KEY_PATTERN,
  NAMESPACE_ARG_PATTERN,
  OBJECT_NAME_PATTERN,
  PALETTE_TEXT_PATTERN,
  validateArgs,
  type ArgsSchema,
  type CommandArgs,
  type JsonValue,
} from "./schema";
import { whenMatches, type WhenContext } from "./when";
import { LAYOUT_COMMAND_IDS, LAYOUT_COMMANDS } from "./layout";
import { HELM_COMMAND_IDS, HELM_COMMANDS } from "./helm";
import { TOPOLOGY_COMMAND_IDS, TOPOLOGY_COMMANDS } from "./topology";
import { APPLY_DOCUMENTS_COMMAND_IDS, APPLY_DOCUMENTS_COMMANDS } from "./applyDocuments";
import { SAFE_CLUSTER_COMMAND_IDS, SAFE_CLUSTER_COMMANDS } from "./safeCluster";

export const COMMAND_IDS = [
  // CS-33 (33-3a): the three Helm commands are PREPENDED (indices 0-2) because
  // existing tests pin catalog positions from the END.
  ...HELM_COMMAND_IDS,
  // CS-33 (33-3b): `topology.open` follows at index 3.
  ...TOPOLOGY_COMMAND_IDS,
  // CS-33 (33-3c): `yaml.applyDocuments` follows at index 4.
  ...APPLY_DOCUMENTS_COMMAND_IDS,
  // CS-37 (37-3a): `cluster.toggleSafe`, `settings.openClusters` at indices 5-6.
  ...SAFE_CLUSTER_COMMAND_IDS,
  "workbench.showPalette",
  "workbench.quickOpen",
  "workbench.switchContext",
  "workbench.switchNamespace",
  "workbench.showKeybindings",
  "workbench.navigateBack",
  "workbench.navigateForward",
  "workbench.togglePanel",
  "workbench.toggleAuxBar",
  "workbench.toggleTerminal",
  "workbench.focusMain",
  "workbench.closeAllTabs",
  "workbench.refresh",
  "view.showWorkloads",
  "view.showResource",
  "view.topNodes",
  "view.topPods",
  "resource.openInspector",
  "resource.describe",
  "resource.logs",
  "resource.shell",
  "table.filter",
  "table.filter.clear",
  "resource.portForward",
  "resource.portForwardService",
  "resource.editYaml",
  "resource.delete",
  "resource.scale",
  "resource.restart",
  "workbench.openCliBar",
  "terminal.focusLastChip",
  "workbench.openSettings",
  "workbench.toggleSideBar",
  "workbench.newWindow",
  // CS-22 (design D12/§4.2): workload operations appended LAST — rollout
  // undo, node cordon / uncordon / drain. Mutating, agent-forbidden, no key.
  "resource.rolloutUndo",
  "resource.cordon",
  "resource.uncordon",
  "resource.drain",
  // CS-26-5 (R-26-8): user-only local terminal, appended after CS-22.
  "workbench.newTerminal",
  // CS-31 (design §5, OQ-24): the seven layout commands appended LAST.
  ...LAYOUT_COMMAND_IDS,
] as const;

export type CommandId = (typeof COMMAND_IDS)[number];

/** `domain.verb` camelCase (ui-shell §6.1); domains allowed in P1. */
export const COMMAND_ID_PATTERN = /^(workbench|view|resource|table|terminal|helm|topology|yaml|cluster|settings)\.[a-z][A-Za-z]*(\.[a-z][A-Za-z]*)?$/;

export const COMMAND_SOURCES = ["keyboard", "palette", "menu", "agent"] as const;
/**
 * `keyboard` = resolved by the global keybinding listener; `palette` = run
 * from the command palette; `menu` = any in-view control (buttons, menus,
 * row keys handled by a view); `agent` = CS-20 app-control (not wired yet).
 */
export type CommandSource = (typeof COMMAND_SOURCES)[number];

export type CommandCategory = "Workbench" | "View" | "Resource" | "Table" | "Helm" | "Topology" | "YAML";

export type CommandDescriptor = {
  id: CommandId;
  title: string;
  category: CommandCategory;
  /** when-clause (§6.2) that must hold for ANY source; `""` = always. */
  when: string;
  /** `true` ⇒ refused for `agent` (approvalRequired). `resource.shell` (CS-10b), `resource.portForward` (CS-11), `resource.portForwardService` (CS-25), `resource.editYaml` (CS-09), `resource.delete` / `resource.scale` / `resource.restart` (CS-12). */
  mutating: boolean;
  /**
   * `false` ⇒ refused for `agent` (`agentForbidden`) whatever the args.
   * DECISIONS #34: an agent stays on its window's context, so
   * `workbench.switchContext` is `false`; CS-10a adds `workbench.toggleTerminal`,
   * CS-10b adds `resource.shell` (exec is never agent-reachable), CS-11
   * adds `resource.portForward` (port-forward is never agent-reachable),
   * CS-25 adds `resource.portForwardService` (same rule for Service targets),
   * CS-09 adds `resource.editYaml` (apply is never agent-reachable) and
   * CS-12 adds `resource.delete` / `resource.scale` / `resource.restart`
   * (cluster mutations are never agent-reachable). CS-07 adds
   * `workbench.openSettings` (settings stay user-only — design D9,
   * DECISIONS #38; no registry command writes settings). CS-22 adds
   * `resource.rolloutUndo` / `resource.cordon` / `resource.uncordon` /
   * `resource.drain` (workload ops are never agent-reachable — D12). CS-29a adds
   * `view.topNodes` / `view.topPods` (design Q5: user-only until CS-20
   * app-control un-holds). CS-26-5 adds
   * `workbench.newTerminal` (a local shell is never agent-reachable —
   * R-26-8, DECISIONS #34/#35).
   */
  agentAllowed: boolean;
  args: ArgsSchema;
  /** `:` jump / CLI form shown in the palette (C8), or `null`. */
  cliEquivalent: string | null;
};

const POD_ARGS: ArgsSchema = {
  type: "object",
  properties: {
    namespace: { type: "string", minLength: 1, maxLength: 63, pattern: DNS1123_LABEL_PATTERN },
    name: { type: "string", minLength: 1, maxLength: 253, pattern: DNS1123_SUBDOMAIN_PATTERN },
  },
  required: ["namespace", "name"],
  additionalProperties: false,
};

const NAMESPACE_PROP = {
  type: "string",
  minLength: 1,
  maxLength: 63,
  pattern: NAMESPACE_ARG_PATTERN,
} as const;

/**
 * CS-21-2a (R2, kickoff 21-2a.1): `resource.openInspector` / `resource.editYaml`
 * address ONE object of any kind — additive optional `gvr` (absent ⇒ `v1/pods`,
 * backward compatible) and optional `namespace` (cluster-scoped kinds have
 * none; never the `"*"` sentinel — a DNS-1123 label only). `name` stays
 * required; the object-name pattern allows `:` (RBAC names like `system:node`),
 * same as CS-12 `TARGET_ARGS`. Dispatch refuses a pod (absent gvr or `v1/pods`)
 * without a namespace (`invalidArgs`) — the schema alone cannot express that
 * conditional requirement.
 */
const INSPECTOR_ARGS: ArgsSchema = {
  type: "object",
  properties: {
    gvr: { type: "string", minLength: 3, maxLength: 317, pattern: GVR_KEY_PATTERN },
    namespace: { type: "string", minLength: 1, maxLength: 63, pattern: DNS1123_LABEL_PATTERN },
    name: { type: "string", minLength: 1, maxLength: 253, pattern: OBJECT_NAME_PATTERN },
  },
  required: ["name"],
  additionalProperties: false,
};

/**
 * CS-12 (design D8): one namespaced object — `gvr` (GVR key), `namespace`
 * (a DNS-1123 LABEL, never `*`: mutations target one real namespace) and
 * `name`. All required, closed. No `clusterId`/context — the handler acts on
 * the window's connected cluster.
 */
const TARGET_ARGS: ArgsSchema = {
  type: "object",
  properties: {
    gvr: { type: "string", minLength: 3, maxLength: 317, pattern: GVR_KEY_PATTERN },
    namespace: { type: "string", minLength: 1, maxLength: 63, pattern: DNS1123_LABEL_PATTERN },
    name: { type: "string", minLength: 1, maxLength: 253, pattern: OBJECT_NAME_PATTERN },
  },
  required: ["gvr", "namespace", "name"],
  additionalProperties: false,
};

/**
 * CS-22 (design D12): one cluster-scoped node — `{name}` only, closed
 * (`OBJECT_NAME_PATTERN`, same object-name rules as CS-12 `TARGET_ARGS`).
 * No namespace (nodes are cluster-scoped), no `clusterId`/context — the
 * handler acts on the window's connected cluster.
 */
const NODE_ARGS: ArgsSchema = {
  type: "object",
  properties: {
    name: { type: "string", minLength: 1, maxLength: 253, pattern: OBJECT_NAME_PATTERN },
  },
  required: ["name"],
  additionalProperties: false,
};

/** The frozen P1 catalog — order = palette tie order. */
export const COMMANDS: readonly CommandDescriptor[] = [
  // CS-33 (33-3a): Helm descriptors PREPENDED (indices 0-2).
  ...HELM_COMMANDS,
  // CS-33 (33-3b): Topology descriptor at index 3.
  ...TOPOLOGY_COMMANDS,
  // CS-33 (33-3c): Apply-documents descriptor at index 4.
  ...APPLY_DOCUMENTS_COMMANDS,
  // CS-37 (37-3a): safe cluster descriptors at indices 5-6 (agentAllowed:false).
  ...SAFE_CLUSTER_COMMANDS,
  {
    id: "workbench.showPalette",
    title: "Show Command Palette",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: true,
    args: {
      type: "object",
      properties: {
        text: { type: "string", maxLength: 256, pattern: PALETTE_TEXT_PATTERN },
        // CS-16b palette scope (breadcrumb: change one level, keep the
        // others): `namespace` — kind items open there; `gvr` — `:ns` items
        // reopen that kind. UI navigation only, never a cluster.
        namespace: NAMESPACE_PROP,
        gvr: { type: "string", minLength: 3, maxLength: 317, pattern: GVR_KEY_PATTERN },
      },
      required: [],
      additionalProperties: false,
    },
    cliEquivalent: null,
  },
  {
    id: "workbench.quickOpen",
    title: "Go to Resource Type…",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: true,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    id: "workbench.switchContext",
    title: "Switch Context…",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: false,
    args: {
      type: "object",
      properties: {
        context: { type: "string", minLength: 1, maxLength: 253, pattern: CONTEXT_NAME_PATTERN },
      },
      required: [],
      additionalProperties: false,
    },
    cliEquivalent: ":ctx",
  },
  {
    id: "workbench.switchNamespace",
    title: "Switch Namespace…",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: true,
    args: {
      type: "object",
      properties: { namespace: NAMESPACE_PROP },
      required: [],
      additionalProperties: false,
    },
    cliEquivalent: ":ns",
  },
  {
    id: "workbench.showKeybindings",
    title: "Show Keyboard Shortcuts",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: true,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    id: "workbench.navigateBack",
    title: "Go Back",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: true,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    id: "workbench.navigateForward",
    title: "Go Forward",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: true,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    id: "workbench.togglePanel",
    title: "Toggle Bottom Panel",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: true,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    id: "workbench.toggleAuxBar",
    title: "Toggle Right Sidebar",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: true,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-10a: local shell pinned to the window's context. Refused for agents
    // (it spawns a local process with the user's credentials — an agent never
    // gets a shell; DECISIONS #34/#35). No context/cluster args.
    id: "workbench.toggleTerminal",
    title: "Toggle Terminal",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-10a: escape hatch out of xterm (mod+shift+m when terminalFocus).
    id: "workbench.focusMain",
    title: "Focus Main Area",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: true,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    id: "workbench.closeAllTabs",
    title: "Close All Tabs",
    category: "Workbench",
    when: "hasTabs",
    mutating: false,
    agentAllowed: true,
    args: {
      type: "object",
      properties: { zone: { type: "string", maxLength: 6, enum: ["main", "bottom", "right"] } },
      required: [],
      additionalProperties: false,
    },
    cliEquivalent: null,
  },
  {
    id: "workbench.refresh",
    title: "Refresh",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: true,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    id: "view.showWorkloads",
    title: "Show Pods",
    category: "View",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: true,
    args: {
      type: "object",
      properties: {
        namespace: NAMESPACE_PROP,
        // CS-06b-2b deep link: a pods route query (`ns=&l=&fs=&sort=&o=&L=&sl=&q=`)
        // applied as the tab's filter. UNTRUSTED — the handler decodes it with
        // `routeToFilter` (all filter caps) before opening anything; never
        // sets allowLarge, never connects.
        route: { type: "string", maxLength: 8192, pattern: PALETTE_TEXT_PATTERN },
      },
      required: [],
      additionalProperties: false,
    },
    cliEquivalent: ":po",
  },
  {
    id: "view.showResource",
    title: "Show Resource Type",
    category: "View",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: true,
    args: {
      type: "object",
      properties: {
        gvr: { type: "string", minLength: 3, maxLength: 317, pattern: GVR_KEY_PATTERN },
        namespace: NAMESPACE_PROP,
        // CS-16b go-to: select this object's row once the table lists it
        // (`v1/pods` ⇒ the pod's inspector). Never sent to Rust.
        select: { type: "string", minLength: 1, maxLength: 253, pattern: OBJECT_NAME_PATTERN },
      },
      required: ["gvr"],
      additionalProperties: false,
    },
    cliEquivalent: ":<kind>",
  },
  {
    // CS-29a (29-5, design Q5): "top" view — opens/focuses the Nodes list
    // sorted by CPU descending (handler in App). No args (never a
    // cluster/context — DECISIONS #34), no default keybinding. User-only
    // while CS-20 (app-control tools) is on hold: agentAllowed:false.
    // Inserted right AFTER view.showResource so the tail pins hold.
    id: "view.topNodes",
    title: "Top: nodes by CPU",
    category: "View",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-29a (29-5, design Q5): same rule for the Pods list — opens/focuses
    // the live pods view with the usage sort = CPU descending (App state,
    // not a --sort-by filter). User-only until CS-20 un-holds.
    id: "view.topPods",
    title: "Top: pods by CPU",
    category: "View",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    id: "resource.openInspector",
    title: "Open in Inspector",
    category: "Resource",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: true,
    // CS-21-2a (R2): additive optional `gvr` (absent ⇒ v1/pods); pods still
    // need a namespace — enforced by dispatch (INSPECTOR_ARGS doc).
    args: INSPECTOR_ARGS,
    cliEquivalent: null,
  },
  {
    id: "resource.describe",
    title: "Describe",
    category: "Resource",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: true,
    args: POD_ARGS,
    cliEquivalent: null,
  },
  {
    id: "resource.logs",
    title: "Show Logs",
    category: "Resource",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: true,
    args: POD_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-10b (design §4.2): exec is a WRITE into the container — the first
    // mutating command, and never agent-reachable (T2, DECISIONS #34/#35:
    // agents get `agentForbidden` before args are read).
    id: "resource.shell",
    title: "Shell",
    category: "Resource",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: POD_ARGS,
    cliEquivalent: null,
  },
  {
    id: "table.filter",
    title: "Filter Table",
    category: "Table",
    when: "tableFocus",
    mutating: false,
    agentAllowed: true,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    id: "table.filter.clear",
    title: "Clear Table Filter",
    category: "Table",
    when: "tableFocus",
    mutating: false,
    agentAllowed: true,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-11 (design §4.2): port-forward opens a network path into the pod
    // (RBAC `create pods/portforward`) — mutating like exec, and never
    // agent-reachable (T2, DECISIONS #34/#35). Appended after resource.shell
    // (22nd id — feature C5: the planner's registry.goto comment pins "22nd
    // id"; the frozen tests pin count/membership, not the slot). CS-09 then
    // appends resource.editYaml LAST (23rd).
    id: "resource.portForward",
    title: "Port Forward",
    category: "Resource",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: POD_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-25-2 (design §3/§4): port-forward from a Service — resolves to a
    // Ready backing pod, then forwards exactly like resource.portForward.
    // Mutating and never agent-reachable (DECISIONS #34/#45). Args are the
    // Service's `{namespace, name}` (OQ-25-21); the port is chosen in the
    // popover, never in args. Inserted right AFTER resource.portForward.
    id: "resource.portForwardService",
    title: "Port Forward Service",
    category: "Resource",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: POD_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-09 (design D13): the YAML editor can APPLY (server-side apply) —
    // mutating like exec/port-forward, and never agent-reachable (T2/T4,
    // DECISIONS #34/#35: apply is never exposed to an agent path). Appended
    // LAST (23rd id — design §4.2). Opening the editor is harmless; the
    // write itself is gated by the editor's dry-run + explicit confirms.
    id: "resource.editYaml",
    title: "Edit YAML",
    category: "Resource",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    // CS-21-2a (R2): additive optional `gvr` (absent ⇒ v1/pods); stays
    // mutating + agent-forbidden + no CLI form. Pods still need a namespace.
    args: INSPECTOR_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-12 (design D7/D8): delete a namespaced object — mutating and never
    // agent-reachable (T2/T4, DECISIONS #33/#34/#38: no agent path until
    // CS-20 ships UI approval). No direct key (ui-shell D5); the palette
    // cannot host it (required args). The App opens the D5 confirm dialog;
    // nothing is deleted before the dry-run + typed confirm. Appended LAST
    // (24th id — design §4.2).
    id: "resource.delete",
    title: "Delete Resource…",
    category: "Resource",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: TARGET_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-12 (design D7/D8): scale a workload (apps/v1 deployments /
    // statefulsets / replicasets) — mutating, never agent-reachable, no key.
    // The replica count is entered in the confirm dialog, never in args.
    // Appended LAST (25th id — design §4.2).
    id: "resource.scale",
    title: "Scale Workload…",
    category: "Resource",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: TARGET_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-12 (design D7/D8): rollout restart a workload (apps/v1 deployments /
    // statefulsets / daemonsets) — mutating, never agent-reachable, no key.
    // Appended LAST (26th id — design §4.2).
    id: "resource.restart",
    title: "Restart Workload…",
    category: "Resource",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: TARGET_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-30 30-3 (ui-ux §3–§6): the one-line CLI bar — a second surface of
    // the palette's `:` grammar. User-only (agentAllowed false): it is a
    // typing surface, not an app-control tool. No fixed args.
    id: "workbench.openCliBar",
    title: "Open CLI Bar",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-30 30-3, CS-H8 D4: open the newest terminal command link in the UI.
    // User-only keyboard access to the command links; never agent-reachable.
    id: "terminal.focusLastChip",
    title: "Open Last Terminal Command in UI",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-07 (design D9/§4.4): the Settings overlay — opens with Ctrl/Cmd+,
    // (ui-shell §6.3 `settings.open`) or the palette, works disconnected.
    // Not mutating, but never agent-reachable: settings stay user-only
    // (DECISIONS #38; no registry command writes settings). Appended LAST
    // (27th id — design §4.4).
    id: "workbench.openSettings",
    title: "Open Settings",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-21-1 (spec-owner ruling A, proposal Q-toggle): collapse/expand the
    // resource navigation sidebar — sibling of `workbench.toggleAuxBar`,
    // agent-ALLOWED (pure UI state, no process, no cluster mutation;
    // DECISIONS #34: no cluster/context args). Appended LAST (28th id).
    id: "workbench.toggleSideBar",
    title: "Toggle Sidebar",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: true,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-23-4 (design 23-4, OQ-4): open an empty window (no cluster bound).
    // User-only: never agent-reachable (DECISIONS #34 - agents never change
    // cluster/context; opening windows is a user gesture). Appended LAST (29th id).
    id: "workbench.newWindow",
    title: "New window",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-22 (design D12/§4.2, ui-ux Q1): opens the rollout panel for the
    // target workload — the revision is chosen from a history row, never
    // from args. Mutating (the panel's Undo-to writes), never agent-reachable
    // (DECISIONS #33/#34/#38), no direct key, no CLI form. Appended LAST.
    id: "resource.rolloutUndo",
    title: "Undo Rollout…",
    category: "Resource",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: TARGET_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-22 (design D12/§4.2): cordon a node (spec.unschedulable=true) —
    // Confirm-only after the dry-run (maintainer ruling 2026-11-16).
    // Mutating, never agent-reachable, no key, no CLI form. Appended LAST.
    id: "resource.cordon",
    title: "Cordon Node…",
    category: "Resource",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: NODE_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-22 (design D12/§4.2): uncordon a node (spec.unschedulable=false) —
    // same Confirm-only flow as cordon. Appended LAST.
    id: "resource.uncordon",
    title: "Uncordon Node…",
    category: "Resource",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: NODE_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-22 (design D12/§4.2): drain a node (cordon + evict, its own session).
    // The DrainDialog is slice 22-5; until then the App registers no handler
    // and dispatch answers `unavailable` (OQ-22-4-a). Appended LAST.
    id: "resource.drain",
    title: "Drain Node…",
    category: "Resource",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: NODE_ARGS,
    cliEquivalent: null,
  },
  {
    // CS-26-5 (R-26-8, OQ-26-14): open a NEW bottom-panel terminal on the
    // window's pinned context (same request shape as the first shell of
    // workbench.toggleTerminal — DECISIONS #35). User-only: it spawns a
    // local process with the user's credentials, so never agent-reachable
    // (DECISIONS #34/#35). No args — no context/cluster/kubeconfig/program.
    // Appended LAST (after the CS-22 workload ops).
    id: "workbench.newTerminal",
    title: "New Terminal",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  // CS-31 (design §5, OQ-24): the seven layout descriptors, appended LAST.
  ...LAYOUT_COMMANDS,
];

/** What a handler reports back (synchronous, JSON-serializable). */
export type CommandOutcome =
  | { ok: true; value?: JsonValue }
  | { ok: false; code: "unavailable" | "failed"; message: string };

export type CommandHandler = (args: CommandArgs, source: CommandSource) => CommandOutcome;

export type CommandHandlers = Partial<Record<CommandId, CommandHandler>>;

export type DispatchErrorCode =
  | "invalidRequest"
  | "unknownCommand"
  | "agentForbidden"
  | "invalidArgs"
  | "disabled"
  | "approvalRequired"
  | "unavailable"
  | "failed";

export type DispatchResult =
  | { ok: true; id: CommandId; value: JsonValue }
  | { ok: false; id: CommandId | null; code: DispatchErrorCode; message: string };

/** Untrusted request (palette today, agent tomorrow). */
export type CommandRequest = { id: unknown; args?: unknown; source: unknown };

export type AuditEntry = {
  /** 1-based, strictly increasing per registry, never reused. */
  seq: number;
  atMs: number;
  /** `null` when the request id was not a known command. */
  id: CommandId | null;
  /** `null` when the request source was not a `CommandSource`. */
  source: CommandSource | null;
  /** Validated args; `null` when validation did not pass (or did not run). */
  args: CommandArgs | null;
  outcome: "ok" | DispatchErrorCode;
};

export const AUDIT_LIMIT = 200;

export type CommandRegistry = {
  /** The catalog in declaration order (same objects every call). */
  descriptors(): readonly CommandDescriptor[];
  /** Own-key lookup — `"__proto__"`/`"toString"` → `null`. */
  descriptor(id: string): CommandDescriptor | null;
  /** Replace ALL handlers (the App calls this every render). */
  setHandlers(handlers: CommandHandlers): void;
  hasHandler(id: CommandId): boolean;
  /** Can `id` run now (descriptor `when` holds and a handler exists)? Args not checked. */
  isEnabled(id: CommandId, ctx: WhenContext): boolean;
  dispatch(request: CommandRequest, ctx: WhenContext): DispatchResult;
  /** Oldest → newest, at most `AUDIT_LIMIT` entries (oldest dropped). */
  audit(): readonly AuditEntry[];
};

/**
 * Create a registry over `catalog` (default `COMMANDS`).
 *
 * `dispatch` steps (first failure wins; every step appends exactly one
 * audit entry, then returns):
 *  1. `source` ∉ `COMMAND_SOURCES` → `invalidRequest`;
 *  2. `id` not a string naming an own catalog entry → `unknownCommand`
 *     (result/audit `id: null` — the raw id is never echoed);
 *  2b. `source === "agent" && !descriptor.agentAllowed` → `agentForbidden`,
 *     message `<id> is not available to agents` (args are NOT validated and
 *     the audit stores `args: null`) — DECISIONS #34;
 *  3. `validateArgs(descriptor.args, args)` fails → `invalidArgs`, message
 *     `invalid argument <path>: <reason>` (or `invalid arguments: <reason>`
 *     when path is null) — never the value;
 *  3b. CS-21-2a (R2): `resource.openInspector` / `resource.editYaml` with a
 *     pod gvr (absent ⇒ `v1/pods`) but no `namespace` → `invalidArgs`
 *     (`invalid argument namespace: missing`);
 *  4. `whenMatches(descriptor.when, ctx)` false → `disabled`;
 *  5. `descriptor.mutating && source === "agent"` → `approvalRequired`;
 *  6. no handler → `unavailable` (`<id> is not available here`);
 *  7. handler throws → `failed` with the fixed message `command failed`
 *     (the thrown value is never read); handler `{ok:false}` → its code +
 *     message; `{ok:true}` → `value ?? null`.
 * `now` (default `Date.now`) stamps `atMs`.
 */
export function createCommandRegistry(options?: {
  catalog?: readonly CommandDescriptor[];
  now?: () => number;
}): CommandRegistry {
  const catalog = options?.catalog ?? COMMANDS;
  const now = options?.now ?? Date.now;
  // Own-key lookups only — a Map never resolves "__proto__"/"toString".
  const byId = new Map<string, CommandDescriptor>(catalog.map((c) => [c.id, c]));
  let handlers = new Map<CommandId, CommandHandler>();
  const entries: AuditEntry[] = [];
  let seq = 0;

  const record = (
    id: CommandId | null,
    source: CommandSource | null,
    args: CommandArgs | null,
    outcome: AuditEntry["outcome"],
  ): void => {
    seq += 1;
    entries.push({ seq, atMs: now(), id, source, args, outcome });
    if (entries.length > AUDIT_LIMIT) entries.shift();
  };
  const reject = (
    id: CommandId | null,
    source: CommandSource | null,
    args: CommandArgs | null,
    code: DispatchErrorCode,
    message: string,
  ): DispatchResult => {
    record(id, source, args, code);
    return { ok: false, id, code, message };
  };

  return {
    descriptors: () => catalog,
    descriptor: (id) => byId.get(id) ?? null,
    setHandlers: (h) => {
      handlers = new Map(Object.entries(h) as [CommandId, CommandHandler][]);
    },
    hasHandler: (id) => handlers.has(id),
    isEnabled: (id, ctx) => {
      const d = byId.get(id);
      if (d === undefined || !handlers.has(id)) return false;
      return whenMatches(d.when, ctx);
    },
    dispatch: (request, ctx) => {
      // 1. source (before anything else — never echo the raw source).
      const rawSource = request.source;
      const source: CommandSource | null =
        typeof rawSource === "string" && (COMMAND_SOURCES as readonly string[]).includes(rawSource)
          ? (rawSource as CommandSource)
          : null;
      if (source === null) {
        return reject(null, null, null, "invalidRequest", "invalid request");
      }
      // 2. id — own catalog entry only; the raw id is never echoed.
      const descriptor = typeof request.id === "string" ? byId.get(request.id) : undefined;
      if (descriptor === undefined) {
        return reject(null, source, null, "unknownCommand", "unknown command");
      }
      const id = descriptor.id;
      // 2b. agents can never run a forbidden command — args are NOT read
      // (DECISIONS #34: an agent stays on its window's context).
      if (source === "agent" && !descriptor.agentAllowed) {
        return reject(id, source, null, "agentForbidden", `${id} is not available to agents`);
      }
      // 3. args — untrusted; validated before any handler runs.
      const validation = validateArgs(descriptor.args, request.args);
      if (!validation.ok) {
        const { path, reason } = validation.error;
        const message = path === null ? `invalid arguments: ${reason}` : `invalid argument ${path}: ${reason}`;
        return reject(id, source, null, "invalidArgs", message);
      }
      const args = validation.value;
      // 3b. CS-21-2a (R2): a pod (absent gvr ⇒ v1/pods, or explicit v1/pods)
      // always needs a real namespace — the schema marks it optional for
      // cluster-scoped kinds, so the conditional requirement lives here.
      if (
        (id === "resource.openInspector" || id === "resource.editYaml") &&
        (args.gvr === undefined || args.gvr === "v1/pods") &&
        args.namespace === undefined
      ) {
        return reject(id, source, null, "invalidArgs", "invalid argument namespace: missing");
      }
      // 4. when-clause — disables the command for every source.
      if (!whenMatches(descriptor.when, ctx)) {
        return reject(id, source, args, "disabled", `${id} is disabled`);
      }
      // 5. mutating commands need UI approval for agents (CS-20).
      if (descriptor.mutating && source === "agent") {
        return reject(id, source, args, "approvalRequired", `${id} requires approval`);
      }
      // 6. no handler — view-local keys (table.filter) stay unavailable.
      const handler = handlers.get(id);
      if (handler === undefined) {
        return reject(id, source, args, "unavailable", `${id} is not available here`);
      }
      // 7. run — a throw becomes a fixed message; the thrown value is never read.
      try {
        const outcome = handler(args, source);
        if (outcome.ok) {
          const value = outcome.value ?? null;
          record(id, source, args, "ok");
          return { ok: true, id, value };
        }
        return reject(id, source, args, outcome.code, outcome.message);
      } catch {
        return reject(id, source, args, "failed", "command failed");
      }
    },
    audit: () => [...entries],
  };
}
