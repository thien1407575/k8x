/**
 * CS-34-1a — shared inspector frame (cs-34-inspector-ux design.md §34-1a,
 * ui-ux §2): header (2 rows), summary strip, jump bar, sections, states.
 */
import { useState, type KeyboardEvent, type ReactNode } from "react";
import Icon from "../../icons/Icon";
import IconButton from "../../icons/IconButton";
import InspectorTabs from "./InspectorTabs";
import SectionJumpBar, { type JumpSection } from "./SectionJumpBar";

export type FrameState =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "error"; message: string; onRetry: () => void }
  | { kind: "forbidden"; message: string; onRetry: () => void }
  | { kind: "deleted"; lastSeen: Date };

export type InspectorFrameProps = {
  /** Test-id prefix (`${idPrefix}-refresh`, `-copy-name`, `-close`, `-menu`,
   *  `-header`, `-summary`, `-jump`, `-deleted`, `-body`). Pod passes "inspector". */
  idPrefix: string;
  ariaLabel: string;
  kindLabel: string;
  kindIcon?: ReactNode;
  /** From the activity target, never cluster text. */
  name: string;
  chips?: ReactNode;
  /** Up to 3 primary actions. */
  actions?: ReactNode;
  /** Overflow menu items (role=menuitem). */
  menu?: ReactNode;
  summary?: ReactNode;
  sections: readonly JumpSection[];
  onJump?: (id: string) => void;
  state: FrameState;
  onRefresh?: () => void;
  onCopyName?: () => void;
  onClose?: () => void;
  /** Alt+1..9 (e.code Digit1..9) inside the panel; default false. */
  sectionShortcuts?: boolean;
  /** CS-34-3: "tabs" = the jump bar is a tablist and the children are ONE tabpanel; default "sections". */
  layout?: "sections" | "tabs";
  /** CS-34-3: the selected tab (tabs layout); default = the first section. */
  selectedId?: string | null;
  /** CS-46: small kind/namespace line above the name (replaces the sr-only kind span). */
  eyebrow?: string;
  /** CS-46: status badge beside the name. */
  badge?: ReactNode;
  /** CS-46: the ONE navigation level. Present ⇒ no jump bar and no built-in Copy name/Refresh. */
  tabs?: {
    items: readonly { id: string; label: string; count?: number }[];
    selected: string;
    onSelect: (id: string) => void;
  };
  children: ReactNode;
};

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** "<name> was deleted. Last seen HH:MM:SS." (local time, 24 h, zero-padded). */
export function deletedBannerText(name: string, lastSeen: Date): string {
  const t = `${pad2(lastSeen.getHours())}:${pad2(lastSeen.getMinutes())}:${pad2(lastSeen.getSeconds())}`;
  return `${name} was deleted. Last seen ${t}.`;
}

const BTN =
  "inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-muted hover:text-accent disabled:opacity-50";

const present = (n: ReactNode): boolean => n !== undefined && n !== null;

export default function InspectorFrame(props: InspectorFrameProps): ReactNode {
  const { idPrefix: p, state, sections } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const deleted = state.kind === "deleted";
  const showBody = state.kind === "ready" || deleted;
  const unified = props.tabs;
  const tabbed = props.layout === "tabs";
  const currentId =
    unified !== undefined
      ? unified.selected
      : ((tabbed ? props.selectedId : undefined) ?? current ?? sections[0]?.id ?? null);
  const tabs = unified !== undefined || tabbed ? { idPrefix: p, panelId: `${p}-tabpanel` } : undefined;

  const jump = (id: string) => {
    setCurrent(id);
    props.onJump?.(id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      if (menuOpen) setMenuOpen(false);
      else props.onClose?.();
      return;
    }
    if (props.sectionShortcuts === true && e.altKey && /^Digit[1-9]$/.test(e.code)) {
      const n = Number(e.code.slice(5)) - 1;
      const target = unified !== undefined ? unified.items[n] : sections[n];
      if (target !== undefined) {
        e.preventDefault();
        if (unified !== undefined) unified.onSelect(target.id);
        else jump(target.id);
      }
    }
  };

  return (
    <section aria-label={props.ariaLabel} onKeyDown={onKeyDown} className="flex h-full min-h-0 flex-col text-xs">
      <header data-testid={`${p}-header`} className="flex flex-col gap-1 border-b border-border p-3">
        <div className="flex items-center gap-2">
          {present(props.kindIcon) && (
            <span className="shrink-0 text-muted" title={props.kindLabel}>
              {props.kindIcon}
            </span>
          )}
          {props.eyebrow === undefined && <span className="sr-only">{props.kindLabel}</span>}
          {props.eyebrow === undefined && !present(props.badge) ? (
            <h2 className="mono min-w-0 flex-1 text-sm text-fg [overflow-wrap:anywhere]" title={props.name}>
              {props.name}
            </h2>
          ) : (
            <div className="min-w-0 flex-1">
              {props.eyebrow !== undefined && (
                <p className="truncate text-2xs uppercase tracking-wide text-muted">{props.eyebrow}</p>
              )}
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="mono min-w-0 text-sm text-fg [overflow-wrap:anywhere]" title={props.name}>
                  {props.name}
                </h2>
                {present(props.badge) && <span className="shrink-0">{props.badge}</span>}
              </div>
            </div>
          )}
          {unified !== undefined && present(props.actions) && (
            <div className="flex shrink-0 items-center gap-1">{props.actions}</div>
          )}
          {unified === undefined && (
            <>
              <IconButton icon="copy" label="Copy name" data-testid={`${p}-copy-name`} onClick={props.onCopyName} />
              <button
                type="button"
                data-testid={`${p}-refresh`}
                aria-label="Refresh"
                disabled={deleted}
                onClick={props.onRefresh}
                className={BTN}
              >
                <Icon name="refresh" className="shrink-0" />
              </button>
            </>
          )}
          {present(props.menu) && (
            <div className="relative">
              <button
                type="button"
                data-testid={`${p}-menu`}
                aria-label="More actions"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((o) => !o)}
                className={BTN}
              >
                <Icon name="more" className="shrink-0" />
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  onClick={() => setMenuOpen(false)}
                  className="absolute right-0 top-full z-20 mt-1 flex min-w-40 flex-col rounded border border-border bg-panel p-1 shadow"
                >
                  {props.menu}
                </div>
              )}
            </div>
          )}
          <button type="button" data-testid={`${p}-close`} aria-label="Close" onClick={props.onClose} className={BTN}>
            <Icon name="close" className="shrink-0" />
          </button>
        </div>
        {(present(props.chips) || (unified === undefined && present(props.actions))) && (
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1 text-muted">{props.chips}</div>
            {unified === undefined && <div className="flex shrink-0 items-center gap-1">{props.actions}</div>}
          </div>
        )}
      </header>

      {state.kind === "deleted" && (
        <p
          data-testid={`${p}-deleted`}
          role="status"
          className="border-b border-warn/40 bg-warn/10 px-3 py-2 text-warn"
        >
          {deletedBannerText(props.name, state.lastSeen)}
        </p>
      )}

      {showBody && present(props.summary) && (
        <div data-testid={`${p}-summary`} className="border-b border-border px-3 py-2">
          {props.summary}
        </div>
      )}

      {showBody && unified !== undefined && (
        <div data-testid={`${p}-tabs`} className="sticky top-0 z-10">
          <InspectorTabs
            items={unified.items}
            selected={unified.selected}
            onSelect={unified.onSelect}
            idPrefix={p}
            panelId={`${p}-tabpanel`}
            shortcuts={props.sectionShortcuts === true}
          />
        </div>
      )}

      {showBody && unified === undefined && (
        <div data-testid={`${p}-jump`} className="sticky top-0 z-10">
          <SectionJumpBar
            sections={sections}
            current={currentId}
            onJump={jump}
            shortcuts={props.sectionShortcuts === true}
            tabs={tabs}
          />
        </div>
      )}

      {state.kind === "loading" && (
        <div data-testid={`${p}-skeleton`} aria-hidden="true" className="flex flex-col gap-2.5 p-3">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="h-4 rounded bg-panel2" />
          ))}
        </div>
      )}

      {(state.kind === "error" || state.kind === "forbidden") && (
        <div role="alert" className="m-3 rounded border border-err/40 bg-err/10 px-3 py-3">
          <p className="flex items-center gap-1 font-medium text-err">
            <Icon name="warning" className="shrink-0" />
            <span>{state.message}</span>
          </p>
          <div className="mt-3 flex justify-end">
            <button type="button" onClick={state.onRetry} className={BTN}>
              Retry
            </button>
          </div>
        </div>
      )}

      {showBody && (
        <div
          data-testid={`${p}-body`}
          inert={deleted ? true : undefined}
          className={`min-h-0 flex-1 overflow-y-auto${deleted ? " opacity-60" : ""}`}
        >
          {tabs !== undefined && currentId !== null ? (
            <div role="tabpanel" id={tabs.panelId} aria-labelledby={`${p}-tab-${currentId}`}>
              {props.children}
            </div>
          ) : (
            props.children
          )}
        </div>
      )}
    </section>
  );
}
