/**
 * CS-35 S6 (35-6): row action menu (ui-ux section 6). Tests: RowMenu.test.tsx.
 * - `role="menu"`, items `role="menuitem"` with `data-testid="row-menu-<action>"`;
 * - Open and Copy name are always enabled; Delete (all kinds), Restart (workloads), Scale
 *   (Deployments, StatefulSets), Cordon/Uncordon (Nodes) depend on RBAC from `access.get`;
 * - `denied` -> `aria-disabled="true"` plus a visible reason `row-menu-reason-<action>`;
 *   `allowed` and `unknown` -> enabled; `notApplicable` -> item omitted; a disabled item never
 *   calls `onAction`;
 * - focus moves to the first enabled item; Esc calls `onClose`; ArrowDown/ArrowUp move focus.
 * No IPC of its own: RBAC comes only from the injected `access`.
 *
 * CS-40 (40-3): with the opt-in `pod` model the menu is the pod menu (Logs, Shell, Port forward,
 * Open, Copy name, Delete) with per-container / per-port submenus (design §4). Without `pod` the
 * menu is unchanged. Container and port names are cluster data: they are rendered as text and
 * used in test ids only; they are never part of a selector.
 */
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import { placePopover } from "../../lib/popoverPosition";
import Icon, { ICON_NAMES, type IconName } from "../icons/Icon";
import { copyText } from "../../lib/clipboard";
import { tcpPorts, type PodPort } from "../../lib/table/podPorts";
import type { TableRowMenuHover } from "../../lib/settings/tableSettings";
import type { Access } from "../../lib/bindings";
import type { AccessVerb, RowAccess } from "../../lib/mutation/rowAccess";
import { isProtectedClusterObject, type ResourceRef } from "../../lib/mutation/mutation";
import { writeGate, type WriteAction } from "../../lib/safeCluster/writeGate";

export type RowMenuAction =
  | "open"
  | "describe"
  | "editYaml"
  | "portForward"
  | "copyName"
  | "restart"
  | "scale"
  | "cordon"
  | "uncordon"
  | "evict"
  | "delete";

/** CS-49 §3: reads and port-forward are never blockable (#55 allows port-forward on a safe cluster). */
const NEVER_BLOCKED = new Set<RowMenuAction>(["open", "describe", "copyName", "portForward"]);

/** Same copy as the CS-28 protected refusal in `MutationDialog`. */
export const PROTECTED_DELETE_REASON = "This object is protected and cannot be deleted from k8x.";

const SAFE_GATED: readonly [RowMenuAction, WriteAction][] = [
  ["restart", "restart"],
  ["scale", "scale"],
  ["cordon", "cordon"],
  ["uncordon", "cordon"],
  ["delete", "delete"],
  ["evict", "delete"],
];

/**
 * CS-49 §3 (#51/#55): caller-side blocked set. A safe cluster blocks the write items with
 * `SAFE_REASON` (via `writeGate`); Edit YAML and Port-forward stay open (Apply is gated by
 * CS-37). A protected object blocks Delete; the safe-cluster reason wins when both apply.
 */
export function rowMenuBlocked(safeCluster: boolean, target: ResourceRef): Partial<Record<RowMenuAction, string>> {
  const out: Partial<Record<RowMenuAction, string>> = {};
  for (const [action, write] of SAFE_GATED) {
    const gate = writeGate(safeCluster, write);
    if (gate.disabled) out[action] = gate.reason;
  }
  if (!safeCluster && isProtectedClusterObject(target)) out.delete = PROTECTED_DELETE_REASON;
  return out;
}

export type PodMenuState = "running" | "waiting" | "terminated" | "unknown";
export type PodMenuModel = {
  /** Main containers, spec order (`PodRow.containers ?? []`). */
  containers: readonly { name: string; state: PodMenuState }[];
  /** `PodRow.defaultContainer ?? null`. */
  defaultContainer: string | null;
  /** `PodRow.ports ?? []`. */
  ports: readonly PodPort[];
  safeCluster: boolean;
};
export type PodMenuAction =
  | { kind: "logs"; container?: string }
  | { kind: "shell"; container: string }
  | { kind: "portDialog" };

export type RowMenuProps = {
  clusterId: string;
  target: ResourceRef;
  access: RowAccess;
  onAction: (action: RowMenuAction) => void;
  onClose: () => void;
  /** CS-40: opt-in pod menu model. */
  pod?: PodMenuModel;
  onPodAction?: (action: PodMenuAction) => void;
  /** CS-49: caller-computed reasons (#51 protected, #55 safe cluster); wins over RBAC. */
  blocked?: Partial<Record<RowMenuAction, string>>;
  /** CS-49: show Evict on pods (dormant until a backend command exists, OQ1). */
  evict?: boolean;
};

type Item = { action: RowMenuAction; label: string; verb?: AccessVerb };

const WORKLOADS = new Set(["deployments", "statefulsets", "daemonsets"]);
const SCALABLE = new Set(["deployments", "statefulsets"]);

/** CS-49 §3 order: open, describe, editYaml, portForward, restart/scale, cordon, evict, copyName, delete. */
function itemsFor(target: ResourceRef, hasPodModel: boolean, evict: boolean): Item[] {
  const items: Item[] = [
    { action: "open", label: "Open" },
    { action: "describe", label: "Describe" },
    { action: "editYaml", label: "Edit YAML" },
  ];
  const isPod = target.group === "" && target.resource === "pods";
  const isService = target.group === "" && target.resource === "services";
  // With the CS-40 pod model its own `row-menu-portforward` replaces the generic item.
  if ((isPod && !hasPodModel) || isService) items.push({ action: "portForward", label: "Port-forward" });
  const apps = target.group === "apps";
  if (apps && WORKLOADS.has(target.resource)) items.push({ action: "restart", label: "Restart", verb: "restart" });
  if (apps && SCALABLE.has(target.resource)) items.push({ action: "scale", label: "Scale", verb: "scale" });
  if (target.group === "" && target.resource === "nodes") {
    items.push({ action: "cordon", label: "Cordon", verb: "cordon" });
    items.push({ action: "uncordon", label: "Uncordon", verb: "cordon" });
  }
  if (isPod && evict) items.push({ action: "evict", label: "Evict" });
  items.push({ action: "copyName", label: "Copy name" });
  items.push({ action: "delete", label: "Delete", verb: "delete" });
  return items;
}

function reasonFor(item: Item, target: ResourceRef): string {
  const where = target.namespace ? ` in ${target.namespace}` : "";
  return `You cannot ${item.action} ${target.resource}${where} (RBAC)`;
}

type SubKey = "logs" | "shell" | "portforward";

/** The own items of one menu level (never the items of a nested submenu). */
function levelItems(menu: Element): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const wrapper of Array.from(menu.children)) {
    for (const el of Array.from(wrapper.children)) {
      if (el.getAttribute("role") === "menuitem") out.push(el as HTMLElement);
    }
  }
  return out;
}

/** Icons come from CS-38; a name that is not (yet) in the contract renders nothing. */
function MenuIcon({ name }: { name: string }): ReactElement | null {
  if (!(ICON_NAMES as readonly string[]).includes(name)) return null;
  return <Icon name={name as IconName} className="mr-1.5 inline-block align-[-0.125em]" />;
}

const STATE_DOT: Record<PodMenuState, string> = {
  running: "bg-ok",
  waiting: "bg-warn",
  terminated: "bg-muted",
  unknown: "bg-muted",
};

/** Trailing "has a submenu" indicator: a CSS border triangle (no glyph, no text node). */
function SubmenuTriangle(): ReactElement {
  return (
    <span
      aria-hidden="true"
      className="ml-2 inline-block h-0 w-0 border-y-4 border-l-4 border-y-transparent border-l-current align-middle"
    />
  );
}

const ITEM_CLASS = "flex w-full items-center rounded px-2 py-1 text-left hover:bg-bg2 focus-visible:bg-bg2";

export default function RowMenu({
  clusterId,
  target,
  access,
  onAction,
  onClose,
  pod,
  onPodAction,
  blocked,
  evict = false,
}: RowMenuProps): ReactElement {
  const [answers, setAnswers] = useState<Partial<Record<AccessVerb, Access>>>({});
  const [openSub, setOpenSub] = useState<SubKey | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  const focusSub = useRef(false);
  const uid = useId();
  const reasonId = (action: string) => `${uid}-reason-${action}`;

  const items = itemsFor(target, pod !== undefined, evict);
  const verbKey = [...new Set(items.flatMap((i) => (i.verb ? [i.verb] : [])))].join(",");

  useEffect(() => {
    let live = true;
    for (const verb of verbKey.split(",").filter(Boolean) as AccessVerb[]) {
      void access.get(clusterId, verb, target).then((a) => {
        if (live) setAnswers((prev) => ({ ...prev, [verb]: a }));
      });
    }
    return () => {
      live = false;
    };
  }, [access, clusterId, target, verbKey]);

  // Until an answer arrives the item is shown enabled (fail-open display, same as "unknown").
  const visible = items.filter((i) => !i.verb || answers[i.verb] !== "notApplicable");

  useEffect(() => {
    if (focused.current) return;
    focused.current = true;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, []);

  // Opening a submenu (click, Enter, Space, ArrowRight) moves focus to its first item.
  useEffect(() => {
    if (openSub === null || !focusSub.current) return;
    focusSub.current = false;
    const sub = menuRef.current?.querySelector("[data-submenu]");
    if (sub) levelItems(sub)[0]?.focus();
  }, [openSub]);

  const toggleSub = (key: SubKey) => {
    focusSub.current = openSub !== key;
    setOpenSub((cur) => (cur === key ? null : key));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = e.target as HTMLElement;
    const level = from.closest('[role="menu"]');
    const inSub = level !== null && level !== menuRef.current;
    if (e.key === "Escape" || (inSub && e.key === "ArrowLeft")) {
      e.preventDefault();
      if (inSub) {
        e.stopPropagation();
        const parent = level.previousElementSibling as HTMLElement | null;
        focusSub.current = false;
        setOpenSub(null);
        parent?.focus();
        return;
      }
      if (e.key === "Escape") onClose();
      return;
    }
    if (e.key === "ArrowRight") {
      if (!inSub && from.getAttribute("aria-haspopup") === "menu") {
        e.preventDefault();
        const key = from.getAttribute("data-submenu-key") as SubKey | null;
        if (key !== null) {
          if (openSub === key) {
            const sub = from.parentElement?.querySelector("[data-submenu]");
            if (sub) levelItems(sub)[0]?.focus();
          } else {
            focusSub.current = true;
            setOpenSub(key);
          }
        }
      }
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    if (level === null) return;
    const els = levelItems(level);
    if (els.length === 0) return;
    // The event target is the focused item; a key dispatched on the menu element itself falls
    // back to the active element (as before CS-40).
    const at = els.indexOf(els.includes(from) ? from : (document.activeElement as HTMLElement));
    const step = e.key === "ArrowDown" ? 1 : -1;
    els[(at + step + els.length) % els.length]?.focus();
  };

  const act = (a: PodMenuAction) => onPodAction?.(a);

  function podItems(model: PodMenuModel): ReactElement[] {
    const out: ReactElement[] = [];
    const multi = model.containers.length > 1;
    const running = model.containers.filter((c) => c.state === "running");

    // 1. Logs: always enabled.
    out.push(
      <div key="logs" role="none">
        {multi ? (
          <>
            <button
              type="button"
              role="menuitem"
              data-testid="row-menu-logs"
              data-submenu-key="logs"
              aria-haspopup="menu"
              aria-expanded={openSub === "logs"}
              aria-disabled="false"
              className={ITEM_CLASS}
              onClick={() => toggleSub("logs")}
            >
              <MenuIcon name="logs" />
              <span className="flex-1">Logs</span>
              <SubmenuTriangle />
            </button>
            {openSub === "logs" && (
              <div role="menu" data-submenu="logs" aria-label="Logs container" className="pl-4">
                {model.containers.map((c) => (
                  <div key={c.name} role="none">
                    <button
                      type="button"
                      role="menuitem"
                      data-testid={`row-menu-logs-${c.name}`}
                      aria-disabled="false"
                      className={ITEM_CLASS}
                      onClick={() => act({ kind: "logs", container: c.name })}
                    >
                      <span
                        aria-hidden="true"
                        data-state={c.state}
                        className={`mr-1.5 inline-block h-2 w-2 rounded-full ${STATE_DOT[c.state]}`}
                      />
                      <span>
                        {c.name}
                        {c.name === model.defaultContainer ? " (default)" : ""}
                      </span>
                      <span className="sr-only">{c.state}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <button
            type="button"
            role="menuitem"
            data-testid="row-menu-logs"
            aria-disabled="false"
            className={ITEM_CLASS}
            onClick={() => act({ kind: "logs" })}
          >
            <MenuIcon name="logs" />
            Logs
          </button>
        )}
      </div>,
    );

    // 2. Shell: safe cluster / no running container disable it; several running -> submenu.
    const shellReason = model.safeCluster
      ? "Safe cluster: shell is blocked (Settings › Clusters)"
      : running.length === 0
        ? "No running container"
        : null;
    const onlyRunning = running.length === 1 ? running[0] : undefined;
    out.push(
      <div key="shell" role="none">
        {shellReason !== null ? (
          <>
            <button
              type="button"
              role="menuitem"
              data-testid="row-menu-shell"
              aria-disabled="true"
              aria-describedby={reasonId("shell")}
              className={`${ITEM_CLASS} opacity-60`}
              onClick={() => undefined}
            >
              <MenuIcon name="shell" />
              Shell
            </button>
            <span id={reasonId("shell")} data-testid="row-menu-reason-shell" className="block px-2 pb-1 text-muted">
              {shellReason}
            </span>
          </>
        ) : onlyRunning !== undefined ? (
          <button
            type="button"
            role="menuitem"
            data-testid="row-menu-shell"
            aria-disabled="false"
            className={ITEM_CLASS}
            onClick={() => act({ kind: "shell", container: onlyRunning.name })}
          >
            <MenuIcon name="shell" />
            Shell
          </button>
        ) : (
          <>
            <button
              type="button"
              role="menuitem"
              data-testid="row-menu-shell"
              data-submenu-key="shell"
              aria-haspopup="menu"
              aria-expanded={openSub === "shell"}
              aria-disabled="false"
              className={ITEM_CLASS}
              onClick={() => toggleSub("shell")}
            >
              <MenuIcon name="shell" />
              <span className="flex-1">Shell</span>
              <SubmenuTriangle />
            </button>
            {openSub === "shell" && (
              <div role="menu" data-submenu="shell" aria-label="Shell container" className="pl-4">
                {running.map((c) => (
                  <div key={c.name} role="none">
                    <button
                      type="button"
                      role="menuitem"
                      data-testid={`row-menu-shell-${c.name}`}
                      aria-disabled="false"
                      className={ITEM_CLASS}
                      onClick={() => act({ kind: "shell", container: c.name })}
                    >
                      {c.name}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>,
    );

    // 3. Port forward: omitted without a declared TCP port; allowed on a safe cluster (#55).
    const tcp = tcpPorts(model.ports);
    if (tcp.length > 0) {
      out.push(
        <div key="portforward" role="none">
          <button
            type="button"
            role="menuitem"
            data-testid="row-menu-portforward"
            aria-disabled="false"
            className={ITEM_CLASS}
            onClick={() => act({ kind: "portDialog" })}
          >
            <MenuIcon name="port-forward" />
            Port-forward
          </button>
        </div>,
      );
    }
    return out;
  }

  const renderItem = (item: Item): ReactElement => {
    const rbacDenied = item.verb !== undefined && answers[item.verb] === "denied";
    const blockedReason = NEVER_BLOCKED.has(item.action) ? undefined : blocked?.[item.action];
    const denied = blockedReason !== undefined || rbacDenied;
    const reason = blockedReason ?? (rbacDenied ? reasonFor(item, target) : null);
    const destructive = item.action === "delete";
    const className = [pod !== undefined ? ITEM_CLASS : "", destructive ? "text-err" : ""].filter(Boolean).join(" ");
    return (
      <div key={item.action} role="none">
        <button
          type="button"
          role="menuitem"
          data-testid={`row-menu-${item.action}`}
          data-destructive={destructive ? "true" : undefined}
          aria-disabled={denied ? "true" : "false"}
          aria-describedby={denied ? reasonId(item.action) : undefined}
          className={className === "" ? undefined : className}
          onClick={() => {
            if (!denied) onAction(item.action);
          }}
        >
          {pod !== undefined && item.action === "copyName" && <MenuIcon name="copy" />}
          {item.label}
        </button>
        {denied && reason !== null && (
          <span id={reasonId(item.action)} data-testid={`row-menu-reason-${item.action}`}>
            {reason}
          </span>
        )}
      </div>
    );
  };

  return (
    <div ref={menuRef} role="menu" aria-label={`Actions for ${target.name}`} onKeyDown={onKeyDown}>
      {pod !== undefined && podItems(pod)}
      {visible.map((item) => (
        <Fragment key={item.action}>
          {item.action === "delete" && <div role="separator" className="my-1 border-t border-border" />}
          {renderItem(item)}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * CS-35 G2 H2: opt-in row menu wiring for a table (absent prop = no extra column). `hover` is the
 * `table.rowMenuHover` setting; `onAction` receives the actions a table cannot do itself
 * (restart, scale, cordon, uncordon, delete) with the row's resource ref.
 */
export type RowMenuConfig = {
  clusterId: string;
  access: RowAccess;
  hover: TableRowMenuHover;
  /** CS-49: effective safe state of the window's cluster (#55); builds `blocked` per row. */
  safeCluster: boolean;
  onAction: (action: Exclude<RowMenuAction, "open" | "copyName">, target: ResourceRef) => void;
  /** CS-40: pods table only. `safeCluster` gates Shell; `onAction` may return a promise (a rejection is shown as a hint). */
  pod?: {
    safeCluster: boolean;
    onAction: (action: PodMenuAction, pod: { namespace: string; name: string }) => void | Promise<void>;
  };
};

/**
 * The trigger cell of one row: a button that opens `RowMenu` in a small popover. "open" and
 * "copyName" are handled here (`onOpen`, clipboard); the rest goes to `config.onAction`.
 * The click never reaches the row (no accidental inspect). CS-40: `pod` is the model built by
 * `PodsTable` from the row; `onPodAction` receives the Logs / Shell / Port forward actions.
 */
export function RowMenuButton({
  config,
  target,
  onOpen,
  pod,
  onPodAction,
}: {
  config: RowMenuConfig;
  target: ResourceRef;
  onOpen: () => void;
  pod?: PodMenuModel;
  onPodAction?: (action: PodMenuAction) => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  // A stable ref per row: RowMenu re-queries RBAC when `target` changes identity.
  const stable = useMemo(
    () => target,
    [target.group, target.version, target.resource, target.namespace, target.name],
  );
  const blocked = useMemo(() => rowMenuBlocked(config.safeCluster, stable), [config.safeCluster, stable]);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; maxHeight: number }>({
    left: 8,
    top: 8,
    maxHeight: 480,
  });
  // CS-49 ui-ux §6: flip/clamp the menu inside the viewport (right edge aligned to the trigger).
  useLayoutEffect(() => {
    if (!open) return;
    const measure = (): void => {
      const t = trigger.current;
      const box = menuBox.current;
      if (t === null || box === null) return;
      const r = t.getBoundingClientRect();
      const width = box.offsetWidth;
      const p = placePopover(
        { left: r.right - width, top: r.top, right: r.right, bottom: r.bottom },
        { width, height: box.scrollHeight },
        { width: window.innerWidth, height: window.innerHeight },
      );
      setPlace({ left: Math.round(p.left), top: Math.round(p.top), maxHeight: Math.round(p.maxHeight) });
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <span className="relative inline-block" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <button
        ref={trigger}
        type="button"
        data-testid="row-menu-trigger"
        data-hover={config.hover}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${target.name}`}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex min-h-hit min-w-hit items-center justify-center rounded text-muted outline-none hover:bg-panel hover:text-fg focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent${
          config.hover === "hover" && !open
            ? " opacity-60 group-hover:opacity-100 group-focus-within:opacity-100 group-aria-selected:opacity-100"
            : ""
        }`}
      >
        <Icon name="more" />
      </button>
      {open && (
        <div
          ref={menuBox}
          data-testid="row-menu-popover"
          className="z-20 min-w-[10rem] overflow-y-auto rounded border border-border bg-panel p-1 text-xs shadow"
          style={{ position: "fixed", left: place.left, top: place.top, maxHeight: place.maxHeight }}
        >
          <RowMenu
            clusterId={config.clusterId}
            target={stable}
            access={config.access}
            blocked={blocked}
            onClose={close}
            pod={pod}
            onPodAction={
              onPodAction === undefined
                ? undefined
                : (action) => {
                    setOpen(false);
                    onPodAction(action);
                  }
            }
            onAction={(action) => {
              setOpen(false);
              if (action === "open") onOpen();
              else if (action === "copyName") void copyText(target.name).catch(() => undefined);
              else config.onAction(action, target);
            }}
          />
        </div>
      )}
    </span>
  );
}
