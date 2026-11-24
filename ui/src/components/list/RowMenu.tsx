/**
 * CS-35 S6 (35-6): row action menu (ui-ux section 6). Tests: RowMenu.test.tsx.
 * - `role="menu"`, items `role="menuitem"` with `data-testid="row-menu-<action>"`;
 * - Open and Copy name are always enabled; Delete (all kinds), Restart (workloads), Scale
 *   (Deployments, StatefulSets), Cordon/Uncordon (Nodes) depend on RBAC from `access.get`;
 * - `denied` -> `aria-disabled="true"` plus a visible reason `row-menu-reason-<action>`;
 *   `allowed` and `unknown` -> enabled; `notApplicable` -> item omitted; a disabled item never
 *   calls `onAction`;
 * - focus moves to the first enabled item; Esc calls `onClose`; ArrowDown/ArrowUp move focus.
 * Text only. No IPC of its own: RBAC comes only from the injected `access`.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import Icon from "../icons/Icon";
import { copyText } from "../../lib/clipboard";
import type { TableRowMenuHover } from "../../lib/settings/tableSettings";
import type { Access } from "../../lib/bindings";
import type { AccessVerb, RowAccess } from "../../lib/mutation/rowAccess";
import type { ResourceRef } from "../../lib/mutation/mutation";

export type RowMenuAction = "open" | "copyName" | "restart" | "scale" | "cordon" | "uncordon" | "delete";

export type RowMenuProps = {
  clusterId: string;
  target: ResourceRef;
  access: RowAccess;
  onAction: (action: RowMenuAction) => void;
  onClose: () => void;
};

type Item = { action: RowMenuAction; label: string; verb?: AccessVerb };

const WORKLOADS = new Set(["deployments", "statefulsets", "daemonsets"]);
const SCALABLE = new Set(["deployments", "statefulsets"]);

function itemsFor(target: ResourceRef): Item[] {
  const items: Item[] = [
    { action: "open", label: "Open" },
    { action: "copyName", label: "Copy name" },
  ];
  const apps = target.group === "apps";
  if (apps && WORKLOADS.has(target.resource)) items.push({ action: "restart", label: "Restart", verb: "restart" });
  if (apps && SCALABLE.has(target.resource)) items.push({ action: "scale", label: "Scale", verb: "scale" });
  if (target.group === "" && target.resource === "nodes") {
    items.push({ action: "cordon", label: "Cordon", verb: "cordon" });
    items.push({ action: "uncordon", label: "Uncordon", verb: "cordon" });
  }
  items.push({ action: "delete", label: "Delete", verb: "delete" });
  return items;
}

function reasonFor(item: Item, target: ResourceRef): string {
  const where = target.namespace ? ` in ${target.namespace}` : "";
  return `You cannot ${item.action} ${target.resource}${where} (RBAC)`;
}

export default function RowMenu({ clusterId, target, access, onAction, onClose }: RowMenuProps): ReactElement {
  const [answers, setAnswers] = useState<Partial<Record<AccessVerb, Access>>>({});
  const menuRef = useRef<HTMLDivElement>(null);
  const focused = useRef(false);

  const items = itemsFor(target);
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

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const els = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    if (els.length === 0) return;
    const at = els.indexOf(document.activeElement as HTMLElement);
    const step = e.key === "ArrowDown" ? 1 : -1;
    els[(at + step + els.length) % els.length]?.focus();
  };

  return (
    <div ref={menuRef} role="menu" aria-label={`Actions for ${target.name}`} onKeyDown={onKeyDown}>
      {visible.map((item) => {
        const denied = item.verb !== undefined && answers[item.verb] === "denied";
        return (
          <div key={item.action} role="none">
            <button
              type="button"
              role="menuitem"
              data-testid={`row-menu-${item.action}`}
              aria-disabled={denied ? "true" : "false"}
              onClick={() => {
                if (!denied) onAction(item.action);
              }}
            >
              {item.label}
            </button>
            {denied && <span data-testid={`row-menu-reason-${item.action}`}>{reasonFor(item, target)}</span>}
          </div>
        );
      })}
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
  onAction: (action: Exclude<RowMenuAction, "open" | "copyName">, target: ResourceRef) => void;
};

/**
 * The trigger cell of one row: a button that opens `RowMenu` in a small popover. "open" and
 * "copyName" are handled here (`onOpen`, clipboard); the rest goes to `config.onAction`.
 * The click never reaches the row (no accidental inspect).
 */
export function RowMenuButton({
  config,
  target,
  onOpen,
}: {
  config: RowMenuConfig;
  target: ResourceRef;
  onOpen: () => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  // A stable ref per row: RowMenu re-queries RBAC when `target` changes identity.
  const stable = useMemo(
    () => target,
    [target.group, target.version, target.resource, target.namespace, target.name],
  );
  const trigger = useRef<HTMLButtonElement>(null);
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
        className={`rounded border border-border px-1.5 py-0.5 text-muted hover:text-fg focus-visible:opacity-100${
          config.hover === "hover" && !open ? " opacity-0 group-hover:opacity-100" : ""
        }`}
      >
        <Icon name="more" />
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 min-w-[10rem] rounded border border-border bg-panel p-1 text-xs shadow">
          <RowMenu
            clusterId={config.clusterId}
            target={stable}
            access={config.access}
            onClose={close}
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
