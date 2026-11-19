/**
 * PortForwardList (CS-11-2, Zone C) — the badge's inline panel of live and
 * ended forwards (ui-ux.md §2.5/§3/§5–§7). Pure UI: snapshots come in as
 * props (the App polls `port_forward_list` ≤ 1/s ONLY while this is open),
 * Stop/Dismiss go out as callbacks — no IPC of its own.
 *
 * - row text `<pod>:<remotePort> -> 127.0.0.1:<localPort>` (`->` ASCII text);
 *   CS-25-2: a Service forward gains a `<service>:<servicePort> -> ` prefix
 *   (OQ-25-19), pod rows stay byte-identical;
 *   address from `localAddress(info)`; counters are the PortForwardInfo
 *   fields; bytes use the R1 DECIMAL formatter (never formatMemoryBytes);
 * - `Copy address` copies exactly `127.0.0.1:<port>` (never cluster text);
 *   success ⇒ `Copied` ~1.5 s + a polite live-region announcement, failure
 *   ⇒ `Copy failed`;
 * - ended rows show `endedMessage(reason)` until `Dismiss`; they do not
 *   count in the badge;
 * - pod names are cluster data → React text nodes only, truncation carries
 *   the full value in `title` (checklist 1).
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import { copyText } from "../../lib/clipboard";
import {
  endedMessage,
  localAddress,
  type PortForwardEndReason,
  type PortForwardInfo,
} from "../../lib/portForward/portForward";
import Icon from "../icons/Icon";

/** One forward that ended without a user stop — kept until Dismiss. */
export type EndedForward = { info: PortForwardInfo; reason: PortForwardEndReason };

export type PortForwardListProps = {
  forwards: PortForwardInfo[];
  ended: EndedForward[];
  onStop: (forwardId: string) => void;
  onDismiss: (forwardId: string) => void;
};

/**
 * Decimal byte formatter (design-review R1 — the mockups are authoritative):
 * `0 B`, `1.2 KB`, `48 KB`, `3.4 MB`, `1.1 GB`; one decimal below 10, whole
 * numbers from 10 up; bytes stay integral. NOT the binary formatMemoryBytes.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  if (unit === 0) return `${Math.round(value)} B`;
  const text = value < 10 ? value.toFixed(1) : Math.round(value).toString();
  return `${text} ${units[unit]}`;
}

/** The `Copied` / `Copy failed` feedback stays visible ~1.5 s (ui-ux §2.5). */
const COPY_FEEDBACK_MS = 1500;

const NEUTRAL_BUTTON = "rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg disabled:opacity-50";

export default function PortForwardList({
  forwards,
  ended,
  onStop,
  onDismiss,
}: PortForwardListProps): ReactElement {
  const [copyState, setCopyState] = useState<Record<string, "copied" | "failed">>({});
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState("");
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Clear any pending feedback reset on unmount (the panel closes freely).
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const scheduleCopyReset = (id: string): void => {
    const previous = timersRef.current.get(id);
    if (previous !== undefined) clearTimeout(previous);
    timersRef.current.set(
      id,
      setTimeout(() => {
        timersRef.current.delete(id);
        setCopyState((state) => {
          const next = { ...state };
          delete next[id];
          return next;
        });
      }, COPY_FEEDBACK_MS),
    );
  };

  const copyAddress = (info: PortForwardInfo): void => {
    const id = info.forwardId;
    // The ONLY clipboard value is the loopback address built from a u16 —
    // never cluster text, never a host from input (ui-ux §7).
    void copyText(localAddress(info)).then(
      () => {
        setCopyState((state) => ({ ...state, [id]: "copied" }));
        setAnnouncement("Address copied");
        scheduleCopyReset(id);
      },
      () => {
        setCopyState((state) => ({ ...state, [id]: "failed" }));
        setAnnouncement("Copy failed");
        scheduleCopyReset(id);
      },
    );
  };

  const stop = (id: string): void => {
    setStopping((ids) => new Set(ids).add(id));
    onStop(id);
  };

  const rowText = (info: PortForwardInfo): string => {
    // CS-25-2 (OQ-25-19): a Service forward is labelled by its Service port
    // first; pod forwards keep the CS-11 text byte for byte.
    const target = `${info.pod}:${info.remotePort} -> ${localAddress(info)}`;
    if (typeof info.service === "string" && typeof info.servicePort === "number") {
      return `${info.service}:${info.servicePort} -> ${target}`;
    }
    return target;
  };

  return (
    <div
      role="region"
      aria-label="Port forwards"
      data-testid="port-forward-list"
      className="max-h-80 w-96 overflow-y-auto rounded border border-border bg-panel p-3 text-xs shadow-lg"
    >
      {forwards.length === 0 && ended.length === 0 ? (
        <p className="text-muted">No active port forwards. Press Shift+F on a pod to start one.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {forwards.map((info) => {
            const copied = copyState[info.forwardId];
            return (
              <div key={info.forwardId} className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="mono min-w-0 truncate text-fg" title={rowText(info)}>
                    {rowText(info)}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <button type="button" onClick={() => copyAddress(info)} className={NEUTRAL_BUTTON}>
                      {copied === "copied" ? (
                        <span className="inline-flex items-center gap-1 text-ok">
                          <Icon name="check" className="shrink-0" />
                          Copied
                        </span>
                      ) : copied === "failed" ? (
                        <span className="inline-flex items-center gap-1 text-err">
                          <Icon name="error" className="shrink-0" />
                          Copy failed
                        </span>
                      ) : (
                        "Copy address"
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => stop(info.forwardId)}
                      disabled={stopping.has(info.forwardId)}
                      className={NEUTRAL_BUTTON}
                    >
                      Stop
                    </button>
                  </span>
                </div>
                <p className="tabular-nums text-muted">
                  {info.activeConnections} active · {info.totalConnections} total ·{" "}
                  {info.rejectedConnections} rejected · {info.connectionErrors} errors
                  <span className="ml-2">sent {formatBytes(info.bytesToPod)}</span>
                  <span className="ml-2">recv {formatBytes(info.bytesFromPod)}</span>
                </p>
              </div>
            );
          })}
          {ended.map(({ info, reason }) => (
            <div key={info.forwardId} className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="mono min-w-0 truncate text-muted" title={`ended ${rowText(info)}`}>
                  ended {rowText(info)}
                </span>
                <button
                  type="button"
                  onClick={() => onDismiss(info.forwardId)}
                  className={`${NEUTRAL_BUTTON} shrink-0`}
                >
                  Dismiss
                </button>
              </div>
              <p role="status" className="flex items-start gap-1 text-warn">
                <Icon name="warning" className="mt-0.5 shrink-0" />
                <span className="break-words">{endedMessage(reason)}</span>
              </p>
            </div>
          ))}
        </div>
      )}
      {/* Polite copy-result announcement (checklist 15). */}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
