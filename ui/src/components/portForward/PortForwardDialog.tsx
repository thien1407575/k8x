/**
 * PortForwardDialog (CS-11-2, Zone C) — the inline non-modal port-forward
 * panel (ui-ux.md §2.1–2.4/§3–§6; design-review R2/R3). Pure UI: containers
 * come in as props (`api.describePod` → declared ports), the start goes out
 * through `onStart` — the dialog never calls IPC itself.
 *
 * - `containers: null` ⇒ one-line skeleton (never a spinner), Start disabled;
 *   `[]` ⇒ the no-declared-ports note + free entry (a failed describe behaves
 *   the same, no extra error — ui-ux §4);
 * - remote port = declared TCP ports of MAIN containers (radios, first
 *   preselected) + an `other` free entry; local port empty = any free port;
 *   validation is client-side BEFORE any IPC (messages name 1024 / 65535);
 * - Starting… keeps Cancel enabled (Q-UX2: no cancel IPC for a pending start;
 *   a late success still registers in the App store);
 * - a typed `IpcError` keeps the dialog open: static heading by kind
 *   (`invalid` ⇒ "Check the port", else "Cannot forward to <pod>"), body =
 *   the error's message / reason+hint VERBATIM as React text (never HTML);
 *   Retry re-runs the request with the current field values;
 * - Enter = Start, Esc = Cancel; focus lands on the first checked radio (or
 *   the free entry / local field); the error frame takes focus (port-in-use
 *   ⇒ the local field, so the user can edit it);
 * - pod/container/port names are cluster data → text nodes only; the heading
 *   truncates with the full name in `title` (checklist 1). No motion (§5).
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import {
  declaredPorts,
  parseLocalPort,
  parseRemotePort,
  type PortedContainer,
} from "../../lib/portForward/portForward";
import Icon from "../icons/Icon";

export type PortForwardStartChoice = { remotePort: number; localPort: number };

export type PortForwardPreselected = { container: string; port: number };

export type PortForwardDialogProps = {
  namespace: string;
  pod: string;
  /** `null` = describePod still resolving (skeleton); `[]` = free entry only. */
  containers: PortedContainer[] | null;
  /** Live forwards of this window — the footer link appears at ≥ 1. */
  activeCount: number;
  onStart: (choice: PortForwardStartChoice) => Promise<void>;
  onCancel: () => void;
  onOpenList: () => void;
  /** CS-39: preselect a remote port (Inspector port click). Absent = CS-11 behaviour. */
  preselected?: PortForwardPreselected;
};

const RADIO_LABEL = "flex min-w-0 items-center gap-2 text-fg";
const NEUTRAL_BUTTON = "rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg";
const ACCENT_BUTTON =
  "rounded border border-accent/40 bg-accent/10 px-3 py-1 text-accent hover:bg-accent/20 disabled:opacity-50";
const FIELD = "w-24 rounded border border-border bg-bg2 px-2 py-0.5 text-fg";

/**
 * Body text of a failed start (ui-ux §2.4): `k8s` ⇒ `reason — hint` (the k8s
 * variant carries NO message field); every other kind ⇒ its `message`; an
 * `Error` ⇒ its message; anything else ⇒ a static fallback. Rendered as a
 * React text node — never HTML, never rewritten.
 */
export function startErrorText(err: unknown): string {
  if (err instanceof Error && err.message !== "") return err.message;
  if (typeof err === "object" && err !== null) {
    const e = err as { kind?: unknown; message?: unknown; reason?: unknown; hint?: unknown };
    if (e.kind === "k8s") {
      const reason = typeof e.reason === "string" ? e.reason : "Error";
      const hint = typeof e.hint === "string" ? e.hint : "";
      return hint === "" ? reason : `${reason} — ${hint}`;
    }
    if (typeof e.message === "string" && e.message !== "") return e.message;
  }
  return "The forward could not be started.";
}

/** Static heading by IpcError kind (ui-ux §2.4 — proposal, not message-derived). */
function startErrorHeading(err: unknown, pod: string): string {
  if (typeof err === "object" && err !== null && (err as { kind?: unknown }).kind === "invalid") {
    return "Check the port";
  }
  return `Cannot forward to ${pod}`;
}

export default function PortForwardDialog({
  namespace,
  pod,
  containers,
  activeCount,
  onStart,
  onCancel,
  onOpenList,
  preselected,
}: PortForwardDialogProps): ReactElement {
  const ports = useMemo(() => (containers === null ? [] : declaredPorts(containers)), [containers]);
  /** Index of the preselected port among the declared ones (-1 = none / not declared). */
  const preselIndex = preselected === undefined ? -1 : ports.findIndex((p) => p.port === preselected.port);
  /** `null` = untouched ⇒ the default (first declared port, else "other"). */
  const [choice, setChoice] = useState<number | "other" | null>(null);
  const [remoteText, setRemoteText] = useState("");
  const [localText, setLocalText] = useState("");
  const [remoteEdited, setRemoteEdited] = useState(false);
  const [remoteTouched, setRemoteTouched] = useState(false);
  const [localTouched, setLocalTouched] = useState(false);
  const [phase, setPhase] = useState<"form" | "starting" | "error">("form");
  const [startError, setStartError] = useState<unknown>(null);

  const firstRadioRef = useRef<HTMLInputElement | null>(null);
  const otherInputRef = useRef<HTMLInputElement | null>(null);
  const localInputRef = useRef<HTMLInputElement | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);

  // Untouched + preselected + resolved: the declared match, else `other`.
  const preselApplies = choice === null && preselected !== undefined && containers !== null;
  const choiceIndex =
    typeof choice === "number" && choice < ports.length
      ? choice
      : preselApplies
        ? preselIndex >= 0
          ? preselIndex
          : null
        : choice === null && ports.length > 0
          ? 0
          : null;
  const isOther = choiceIndex === null;
  // `other` prefilled with the preselected port until the user edits the field.
  const effectiveRemoteText =
    preselApplies && preselIndex < 0 && !remoteEdited && remoteText === "" ? String(preselected.port) : remoteText;
  const remoteParse =
    choiceIndex !== null
      ? { ok: true as const, port: ports[choiceIndex].port }
      : parseRemotePort(effectiveRemoteText);
  const focusIndex = preselIndex >= 0 ? preselIndex : 0;
  const localParse = parseLocalPort(localText);

  const remoteError =
    isOther && !remoteParse.ok && (effectiveRemoteText.trim() !== "" || remoteTouched)
      ? remoteParse.message
      : null;
  const localError = !localParse.ok && (localText.trim() !== "" || localTouched) ? localParse.message : null;

  const busy = phase === "starting";
  const fieldsValid = containers !== null && remoteParse.ok && localParse.ok;

  // Focus target (ui-ux §5/§6): the first checked remote radio; with no
  // declared ports the free entry; while resolving, the local field.
  useEffect(() => {
    if (firstRadioRef.current !== null) firstRadioRef.current.focus();
    else if (otherInputRef.current !== null) otherInputRef.current.focus();
    else localInputRef.current?.focus();
  }, []);

  // CS-39: with a preselection, focus moves once when `containers` resolves
  // after a skeleton (the mount effect above already covered a resolved mount).
  const preselFocused = useRef(false);
  useEffect(() => {
    if (preselected === undefined || containers === null || preselFocused.current) return;
    preselFocused.current = true;
    if (firstRadioRef.current !== null) firstRadioRef.current.focus();
    else otherInputRef.current?.focus();
  }, [preselected, containers]);

  // The error frame takes focus when it appears; a port problem (invalid)
  // sends focus to the local field so the user can edit it (ui-ux §2.4).
  useEffect(() => {
    if (phase !== "error") return;
    const kind =
      typeof startError === "object" && startError !== null ? (startError as { kind?: unknown }).kind : null;
    if (kind === "invalid") localInputRef.current?.focus();
    else errorRef.current?.focus();
  }, [phase, startError]);

  const submit = (): void => {
    if (busy || !fieldsValid || !remoteParse.ok || !localParse.ok) return;
    setPhase("starting");
    setStartError(null);
    void onStart({ remotePort: remoteParse.port, localPort: localParse.port }).then(
      // Success: the App closes the dialog (a late success after Cancel still
      // registers there — Q-UX2). Returning to the form covers a replaced flow.
      () => setPhase("form"),
      (err: unknown) => {
        setPhase("error");
        setStartError(err);
      },
    );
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
    }
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    submit();
  };

  const remoteField = (
    <input
      ref={otherInputRef}
      id="port-forward-remote-free"
      type="text"
      inputMode="numeric"
      aria-label="Remote port"
      aria-describedby={remoteError !== null ? "port-forward-remote-error" : undefined}
      value={effectiveRemoteText}
      onChange={(e) => {
        setRemoteEdited(true);
        setRemoteText(e.target.value);
      }}
      onBlur={() => setRemoteTouched(true)}
      placeholder="1–65535"
      className={FIELD}
    />
  );

  return (
    <div
      role="dialog"
      aria-label={`Port forward ${pod}`}
      data-testid="port-forward-dialog"
      onKeyDown={onKeyDown}
      className="max-h-[70vh] w-80 overflow-y-auto rounded border border-border bg-panel p-3 text-xs shadow-lg"
    >
      <h2 className="mono truncate text-sm font-semibold text-fg" title={pod}>
        Port forward {pod}
      </h2>
      <p className="mono truncate text-muted" title={namespace}>
        {namespace}
      </p>
      <form onSubmit={onSubmit} className="mt-2 flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <p id="port-forward-remote-label" className="font-medium text-muted">
            Remote port (in the pod)
          </p>
          {containers === null ? (
            /* Skeleton while describePod resolves — one bar, radio height,
               no motion (ui-ux §4/§5). */
            <div className="h-5 rounded bg-panel2" aria-hidden="true" />
          ) : ports.length === 0 ? (
            <>
              <p role="status" className="break-words text-muted">
                This pod declares no TCP ports. You can still forward any port the container listens on.
              </p>
              <div className="flex items-center gap-2">
                <label htmlFor="port-forward-remote-free" className="text-muted">
                  Remote port
                </label>
                {remoteField}
              </div>
            </>
          ) : (
            <div role="radiogroup" aria-labelledby="port-forward-remote-label" className="flex flex-col gap-1">
              {ports.map((p, i) => (
                <label key={`${p.container}-${p.port}`} className={RADIO_LABEL}>
                  <input
                    type="radio"
                    name="port-forward-remote"
                    value={String(p.port)}
                    checked={choiceIndex === i}
                    onChange={() => setChoice(i)}
                    ref={i === focusIndex ? firstRadioRef : undefined}
                  />
                  <span className="mono">{p.port}</span>
                  <span className="min-w-0 break-words text-muted">
                    {p.container}
                    {p.name !== null ? ` · ${p.name}` : ""}
                  </span>
                </label>
              ))}
              <div className="flex items-center gap-2">
                <label className={RADIO_LABEL}>
                  <input
                    type="radio"
                    name="port-forward-remote"
                    value="other"
                    checked={isOther}
                    onChange={() => setChoice("other")}
                  />
                  <span>other:</span>
                </label>
                {remoteField}
              </div>
            </div>
          )}
          {remoteError !== null && (
            <p
              id="port-forward-remote-error"
              data-testid="port-forward-field-error"
              className="flex items-start gap-1 break-words text-warn"
            >
              <Icon name="warning" className="mt-0.5 shrink-0" />
              {remoteError}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="port-forward-local" className="font-medium text-muted">
            Local port
          </label>
          <div className="flex items-center gap-2">
            <input
              ref={localInputRef}
              id="port-forward-local"
              type="text"
              inputMode="numeric"
              aria-describedby={localError !== null ? "port-forward-local-error" : undefined}
              value={localText}
              onChange={(e) => setLocalText(e.target.value)}
              onBlur={() => setLocalTouched(true)}
              placeholder="any free port"
              className={FIELD}
            />
            <span className="text-muted">empty = any free port</span>
          </div>
          {localError !== null && (
            <p
              id="port-forward-local-error"
              data-testid="port-forward-field-error"
              className="flex items-start gap-1 break-words text-warn"
            >
              <Icon name="warning" className="mt-0.5 shrink-0" />
              {localError}
            </p>
          )}
        </div>
        <p className="text-muted">Listens on 127.0.0.1 only (this computer).</p>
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
            data-testid="port-forward-error"
            className="rounded border border-err/40 bg-err/10 p-2 outline-none"
          >
            <p className="flex items-start gap-2 break-words font-medium text-fg">
              <Icon name="warning" className="mt-0.5 shrink-0 text-err" />
              {startErrorHeading(startError, pod)}
            </p>
            <p className="mt-1 break-words text-muted">{startErrorText(startError)}</p>
          </div>
        )}
        <div className="flex items-center justify-end gap-2">
          {activeCount > 0 && (
            <button type="button" onClick={onOpenList} className={`${NEUTRAL_BUTTON} mr-auto`}>
              Active forwards ({activeCount})
            </button>
          )}
          <button type="button" onClick={onCancel} className={NEUTRAL_BUTTON}>
            Cancel
          </button>
          <button type="submit" disabled={busy || !fieldsValid} className={ACCENT_BUTTON}>
            {phase === "error" ? "Retry" : "Start"}
          </button>
        </div>
      </form>
    </div>
  );
}
