/**
 * ServicePortPopover (CS-25-2, Zone C) — the Service port-forward popover
 * (openspec/changes/cs-25-service-port-forward, ui-ux.md §2–§6). Pure UI:
 * ports come in as props (the already loaded Service object), the start goes
 * out through `onStart` — the popover never calls IPC itself (the App wiring
 * owns `startServicePortForward`, like `PortForwardDialog`).
 *
 * - row entry: `preselected` port, no picker; header entry: `preselected`
 *   null ⇒ a radiogroup with ONE radio per FORWARDABLE (TCP) port, first
 *   checked, arrow keys move the selection;
 * - local port: default = the service port when >= 1024 and unused by any
 *   forward of this window, else 0 (auto) — recomputed while untouched when
 *   the picker selection changes; bind is FIXED read-only `127.0.0.1` text
 *   (no host/bind/address field exists);
 * - Starting… keeps Cancel enabled (no cancel IPC, as CS-11); a typed
 *   `IpcError` keeps the popover open: heading/body from `service.ts`
 *   (OQ-25-15) VERBATIM as React text; Start retries;
 * - Enter = Start, Esc = Cancel, Tab stays inside; focus lands on the local
 *   port field (picker: the first checked radio); a port-problem error sends
 *   focus back to the field, other errors focus the alert frame. Focus
 *   RETURN to the originating row/header button is the caller's job.
 * - Service/port names are cluster data → text nodes only; attributes carry
 *   sanitized text with `<`/`>` stripped (the ObjectBody innerHTML pin).
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";
import { placePopover } from "../../lib/popoverPosition";
import { parseLocalPort } from "../../lib/portForward/portForward";
import {
  defaultLocalPort,
  serviceErrorHeading,
  serviceErrorText,
  type ServicePortRow,
} from "../../lib/portForward/service";
import type { PortForwardInfo } from "../../lib/bindings";
import { sanitizeStripped } from "../../lib/inspect/objectSections";
import Icon from "../icons/Icon";

/** The fields the popover reads (a forwardable port; `reason` is irrelevant here). */
type PopoverPort = Pick<ServicePortRow, "name" | "port" | "protocol" | "targetPort">;

export type ServicePortChoice = { servicePort: number; localPort: number };

export type ServicePortPopoverProps = {
  namespace: string;
  service: string;
  /** Forwardable TCP ports, `spec.ports` order (at least one). */
  ports: readonly PopoverPort[];
  /** Port preselected by a row click; `null` ⇒ picker (header button). */
  preselected: number | null;
  /** Live forwards of this window — the default-local-port rule. */
  forwards: ReadonlyArray<Pick<PortForwardInfo, "localPort">>;
  onStart: (choice: ServicePortChoice) => Promise<void>;
  onCancel: () => void;
  /** Trigger element the popover is placed against (CS-49 §4.2); absent ⇒ top-right margin. */
  anchor?: HTMLElement | null;
};

const NEUTRAL_BUTTON = "rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg";
const ACCENT_BUTTON =
  "rounded border border-accent/40 bg-accent/10 px-3 py-1 text-accent hover:bg-accent/20 disabled:opacity-50";
const FIELD = "w-24 rounded border border-border bg-bg2 px-2 py-0.5 text-fg";
const RADIO_LABEL = "flex min-w-0 items-center gap-2 text-fg";

/** Sanitized + capped display text; `<`/`>` stripped so attribute values
 *  cannot smuggle markup into innerHTML (ObjectBody frozen pin). */
function safeText(raw: string): string {
  const s = sanitizeStripped(raw).replaceAll("<", "").replaceAll(">", "");
  return s.length > 128 ? s.slice(0, 128) : s;
}

/** `http 80/TCP → 8080` — the same description the Service section rows use. */
export function servicePortDescription(p: PopoverPort): string {
  const name = p.name !== null ? `${safeText(p.name)} ` : "";
  const target = p.targetPort !== null ? ` → ${safeText(String(p.targetPort))}` : "";
  return `${name}${p.port}/${safeText(p.protocol)}${target}`;
}

export default function ServicePortPopover({
  namespace,
  service,
  ports,
  preselected,
  forwards,
  onStart,
  onCancel,
  anchor,
}: ServicePortPopoverProps): ReactElement | null {
  const initialIdx = Math.max(0, preselected !== null ? ports.findIndex((p) => p.port === preselected) : 0);
  const [choiceIdx, setChoiceIdx] = useState(initialIdx);
  /** `null` = untouched ⇒ the default of the selected port. */
  const [localText, setLocalText] = useState<string | null>(null);
  const [phase, setPhase] = useState<"form" | "starting" | "error">("form");
  const [startError, setStartError] = useState<unknown>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const localInputRef = useRef<HTMLInputElement | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const radioRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [pos, setPos] = useState({ left: 8, top: 8, maxHeight: 600 });

  const selected = ports[choiceIdx] ?? ports[0];
  const effectiveText = localText ?? String(selected !== undefined ? defaultLocalPort(selected.port, forwards) : 0);
  const localParse = parseLocalPort(effectiveText);
  const localError = !localParse.ok && localText !== null ? localParse.message : null;
  const busy = phase === "starting";
  const serviceName = safeText(service);

  // Focus target (ui-ux §5/§6): the local port field; picker ⇒ first radio.
  // Mount only — the popover is remounted per open (keyed by the caller).
  useEffect(() => {
    if (preselected === null && radioRefs.current[0]) radioRefs.current[0].focus();
    else localInputRef.current?.focus();
  }, []);

  // The error frame takes focus when it appears; a port problem sends focus
  // to the local field so the user can edit it (ui-ux §4, as CS-11).
  useEffect(() => {
    if (phase !== "error") return;
    if (serviceErrorHeading(startError, service) === "Check the port") localInputRef.current?.focus();
    else errorRef.current?.focus();
  }, [phase, startError, service]);

  // Placement (CS-49 §4.2): fixed + clamped by `placePopover`; re-measured on resize/scroll.
  useLayoutEffect(() => {
    const measure = (): void => {
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const el = dialogRef.current;
      const size = { width: el?.offsetWidth || 320, height: el?.offsetHeight || 0 };
      if (anchor === null || anchor === undefined || !anchor.isConnected) {
        setPos({ left: Math.max(8, viewport.width - size.width - 8), top: 8, maxHeight: viewport.height - 16 });
        return;
      }
      const p = placePopover(anchor.getBoundingClientRect(), size, viewport);
      setPos({ left: Math.round(p.left), top: Math.round(p.top), maxHeight: Math.round(p.maxHeight) });
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [anchor]);

  if (selected === undefined) return null;

  const submit = (): void => {
    if (busy || !localParse.ok) return;
    setPhase("starting");
    setStartError(null);
    void onStart({ servicePort: selected.port, localPort: localParse.port }).then(
      // Success: the caller closes the popover (a late success after Cancel
      // still registers in the App store — Q-UX2).
      () => setPhase("form"),
      (err: unknown) => {
        setPhase("error");
        setStartError(err);
      },
    );
  };

  const moveChoice = (delta: number): void => {
    const next = (choiceIdx + delta + ports.length) % ports.length;
    setChoiceIdx(next);
    radioRefs.current[next]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
      return;
    }
    // Enter = Start — except on a button (its native click owns Enter).
    if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      submit();
      return;
    }
    // Tab trap (ui-ux §6 implementation requirement 3).
    if (e.key === "Tab" && dialogRef.current !== null) {
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === dialogRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    submit();
  };

  const title = preselected !== null ? `Forward ${serviceName}:${selected.port}/${safeText(selected.protocol)}` : `Forward ${serviceName}`;

  return createPortal(
    <div
      data-popover-host=""
      className="z-50"
      style={{ position: "fixed", left: `${pos.left}px`, top: `${pos.top}px`, maxHeight: `${pos.maxHeight}px`, overflowY: "auto" }}
    >
    <div
      ref={dialogRef}
      role="dialog"
      aria-label={`Port forward ${serviceName}`}
      data-testid="service-port-popover"
      onKeyDown={onKeyDown}
      className="w-80 rounded border border-border bg-panel p-3 text-xs shadow-lg"
    >
      <h2 className="mono truncate text-sm font-semibold text-fg" title={title}>
        {title}
      </h2>
      <p className="mono truncate text-muted" title={safeText(namespace)}>
        {namespace}
      </p>
      <form onSubmit={onSubmit} className="mt-2 flex flex-col gap-3">
        {preselected === null && (
          <div className="flex flex-col gap-1">
            <p id="service-port-picker-label" className="font-medium text-muted">
              Port
            </p>
            <div
              role="radiogroup"
              aria-labelledby="service-port-picker-label"
              className="flex max-h-40 flex-col gap-1 overflow-y-auto"
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowRight") {
                  e.preventDefault();
                  moveChoice(1);
                } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
                  e.preventDefault();
                  moveChoice(-1);
                }
              }}
            >
              {ports.map((p, i) => (
                <label key={`${p.port}-${i}`} className={RADIO_LABEL}>
                  <input
                    type="radio"
                    name="service-port-forward-port"
                    value={String(p.port)}
                    checked={choiceIdx === i}
                    onChange={() => setChoiceIdx(i)}
                    ref={(el) => {
                      radioRefs.current[i] = el;
                    }}
                  />
                  <span className="mono min-w-0 truncate" title={servicePortDescription(p)}>
                    {servicePortDescription(p)}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}
        <p className="text-muted">
          Local address <span className="mono text-fg">127.0.0.1</span> (read-only)
        </p>
        <div className="flex flex-col gap-1">
          <label htmlFor="service-port-forward-local" className="font-medium text-muted">
            Local port
          </label>
          <div className="flex items-center gap-2">
            <input
              ref={localInputRef}
              id="service-port-forward-local"
              type="number"
              min={0}
              max={65535}
              aria-describedby={localError !== null ? "service-port-forward-local-error" : undefined}
              value={effectiveText}
              onChange={(e) => setLocalText(e.target.value)}
              placeholder="0 = any free"
              className={FIELD}
            />
            <span className="text-muted">0 = any free port</span>
          </div>
          {localError !== null && (
            <p
              id="service-port-forward-local-error"
              className="flex items-start gap-1 break-words text-warn"
            >
              <Icon name="warning" className="mt-0.5 shrink-0" />
              {localError}
            </p>
          )}
        </div>
        {phase === "starting" && (
          <p role="status" className="flex items-center gap-1 text-muted">
            <Icon name="pending" className="shrink-0" />
            Starting…
          </p>
        )}
        {phase === "error" && (
          <div
            ref={errorRef}
            role="alert"
            tabIndex={-1}
            data-testid="service-port-popover-error"
            className="rounded border border-err/40 bg-err/10 p-2 outline-none"
          >
            <p className="flex items-start gap-2 break-words font-medium text-fg">
              <Icon name="warning" className="mt-0.5 shrink-0 text-err" />
              {serviceErrorHeading(startError, service)}
            </p>
            <p className="mt-1 break-words text-muted">{serviceErrorText(startError)}</p>
          </div>
        )}
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={onCancel} className={NEUTRAL_BUTTON}>
            Cancel
          </button>
          <button type="submit" disabled={busy || !localParse.ok} className={ACCENT_BUTTON}>
            Start
          </button>
        </div>
      </form>
    </div>
    </div>,
    document.body,
  );
}
