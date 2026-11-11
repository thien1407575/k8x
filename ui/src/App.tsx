/**
 * k8x workbench — CS-05 pods slice (feature.md B16–B26).
 *
 * Flow: mount → `listContexts()` fills the titlebar picker (B17) → select a
 * context → `connect()` → `listPods(id, defaultNamespace)` → static table
 * (B18/B19) with manual Refresh + 30 s auto-poll (B25; real watch → CS-06).
 *
 * - all backend access goes through `lib/api.ts` (DECISIONS #14, B13);
 * - errors render the feature §6 wording catalog with `IpcError`
 *   message/hint/path/reason **verbatim** (PRINCIPLES D7) — never a generic
 *   "Error occurred"; unknown future kinds hit the default branch
 *   (ipc-contract §3.5) — render, never crash;
 * - the view is pinned to the `(clusterId, namespace)` pair of the last
 *   successful connect — switching contexts reloads through the skeleton,
 *   stale in-flight results are discarded (B18, UXR-1 subset);
 * - layout is a page grid so DOM order = tab order (ui-ux §5):
 *   ContextPicker → Refresh → Retry → Reconnect, while the banner pill still
 *   renders inside the titlebar row (grid placement, D4 always visible).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import ContextPicker from "./components/ContextPicker";
import PodsTable from "./components/PodsTable";
import {
  appInfo,
  connect,
  isMockMode,
  listContexts,
  listPods,
  type AppInfo,
  type ClusterDto,
  type ContextInfo,
  type IpcError,
  type PodRow,
} from "./lib/api";

/** Auto-poll period while connected (design.md frozen — watch lands in CS-06). */
const POLL_INTERVAL_MS = 30_000;

/** Where an `IpcError` surfaced — selects the feature §6 wording row. */
type Surface = "contexts" | "connect" | "pods";

type ViewError = { surface: Surface; err: unknown; contextName?: string };

type Described = {
  heading: string;
  /** Body lines under the heading — error fields appear verbatim (D7). */
  lines: string[];
  action: "retry" | "focus-picker" | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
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

/**
 * S4/S5 — content-shaped skeleton (ui-shell §7 `loading`): static table
 * silhouette, 7 frozen columns × 5 rows, token colours. Static bars are the
 * reduced-motion fallback (ui-ux §6) — no shimmer animation in CS-05.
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

/** S1/S2 — centered first-run / no-context placeholders (exact §6 strings). */
function MainPlaceholder({ heading, body }: { heading: string; body: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <h1 className="text-lg font-semibold">{heading}</h1>
      <p className="max-w-md text-sm text-muted">{body}</p>
    </div>
  );
}

export default function App() {
  const [contexts, setContexts] = useState<ContextInfo[] | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  /** Last context the user picked — drives the `<select>` value (S4/S9). */
  const [selected, setSelected] = useState("");
  const [connecting, setConnecting] = useState<string | null>(null);
  const [pinned, setPinned] = useState<ClusterDto | null>(null);
  const [pods, setPods] = useState<PodRow[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [viewError, setViewError] = useState<ViewError | null>(null);
  const [disconnected, setDisconnected] = useState<{ context: string; reason: string } | null>(
    null,
  );

  const pickerCell = useRef<HTMLDivElement>(null);
  /** Bumps on every (re)connect attempt — invalidates stale in-flight results
   *  so old rows are never re-labelled as another cluster's data (B18). */
  const seq = useRef(0);

  const mock = isMockMode();

  const reloadContexts = useCallback(() => {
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

  useEffect(() => {
    reloadContexts();
    appInfo()
      .then(setInfo)
      .catch(() => {
        // Statusbar falls back to plain "k8x" — app_info is infallible by
        // contract; this only guards a broken IPC transport.
      });
  }, [reloadContexts]);

  /**
   * List pods for the pinned cluster. `background=true` (auto-poll) swaps
   * rows in place; `background=false` (initial load / Refresh / context
   * switch) clears to the skeleton first (S5, ui-ux §5).
   */
  const loadPods = useCallback(
    async (cluster: ClusterDto, background: boolean, token?: number) => {
      const started = token ?? seq.current;
      if (!background) setPods(null);
      setRefreshing(true);
      try {
        const rows = await listPods(cluster.id, cluster.defaultNamespace);
        if (started !== seq.current) return;
        setPods(rows);
        setViewError(null);
        setDisconnected(null);
      } catch (err) {
        if (started !== seq.current) return;
        const view: ViewError = { surface: "pods", err, contextName: cluster.contextName };
        setViewError(view);
        if (isConnectionLevel(err)) {
          setDisconnected({
            context: cluster.contextName,
            reason: describeViewError(view).lines[0] ?? view.contextName ?? "",
          });
        }
      } finally {
        if (started === seq.current) setRefreshing(false);
      }
    },
    [],
  );

  /** B18 main flow: connect → pin (clusterId, namespace) → list. */
  const selectContext = useCallback(
    async (name: string) => {
      const token = ++seq.current;
      setSelected(name);
      setViewError(null);
      setDisconnected(null);
      setPinned(null);
      setPods(null);
      setConnecting(name);
      try {
        const cluster = await connect(name);
        if (token !== seq.current) return;
        setConnecting(null);
        setPinned(cluster);
        await loadPods(cluster, false, token);
      } catch (err) {
        if (token !== seq.current) return;
        setConnecting(null);
        // S9 — connect failed → banner Disconnected + §6 connect wording.
        const view: ViewError = { surface: "connect", err, contextName: name };
        setViewError(view);
        setDisconnected({
          context: name,
          reason: describeViewError(view).lines[0] ?? name,
        });
      }
    },
    [loadPods],
  );

  // B25: auto-poll every 30 s while connected; paused in the error state,
  // resumed after a successful Retry (viewError/disconnected gate).
  const polling =
    pinned !== null &&
    pods !== null &&
    viewError === null &&
    connecting === null &&
    disconnected === null;
  useEffect(() => {
    if (!polling || pinned === null) return;
    const timer = setInterval(() => {
      void loadPods(pinned, true);
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [polling, pinned, loadPods]);

  /** B23: Retry re-issues exactly the failed call with the same pinned args. */
  const retry = useCallback(() => {
    if (viewError === null) return;
    if (viewError.surface === "connect" && viewError.contextName) {
      void selectContext(viewError.contextName);
    } else if (viewError.surface === "pods" && pinned !== null) {
      void loadPods(pinned, false);
    } else if (viewError.surface === "contexts") {
      reloadContexts();
    }
  }, [viewError, pinned, selectContext, loadPods, reloadContexts]);

  /** notFound action (§6): move focus to the picker — never auto-connect. */
  const focusPicker = useCallback(() => {
    pickerCell.current?.querySelector("select")?.focus();
  }, []);

  const busy = connecting !== null || refreshing;
  const described = viewError !== null ? describeViewError(viewError) : null;
  const chip = pinned !== null ? envChip(pinned.contextName) : null;

  return (
    <div className="grid h-full grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)_auto] bg-bg text-fg">
      {/* Titlebar row — `contents` promotes the cells to page-grid items so
          the banner (with Reconnect) can sit AFTER main in DOM order while
          rendering in the titlebar (tab order = ui-ux §5). */}
      <header data-testid="titlebar" className="contents">
        <div className="col-start-1 col-end-2 row-start-1 row-end-2 flex items-center border-b border-border bg-bg2 px-3 py-2">
          <span data-testid="titlebar-logo" className="font-bold tracking-wide">
            k8<span className="text-accent">x</span>
          </span>
        </div>
        <div
          ref={pickerCell}
          className="col-start-3 col-end-4 row-start-1 row-end-2 flex items-center border-b border-border bg-bg2 px-3 py-2"
        >
          <ContextPicker
            contexts={contexts ?? []}
            value={selected}
            onChange={(name) => void selectContext(name)}
          />
        </div>
      </header>

      <main className="col-start-1 col-end-4 row-start-2 row-end-3 flex min-h-0">
        {/* Static P0-scaffold sidebar placeholder, unchanged in CS-05
            (interactive nav → CS-16/CS-18 — ui-ux §1.1). */}
        <nav className="w-48 shrink-0 border-r border-border bg-bg2 p-2 text-xs text-faint">
          <p className="mb-2 uppercase tracking-wider">Navigate</p>
          <p>· Overview</p>
          <p>· Workloads</p>
          <p>· Terminal ⇄ UI</p>
          <p>· AI Assistant</p>
          <p>· Settings</p>
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">
          {pinned !== null && (
            <div className="flex items-center gap-3 border-b border-border bg-bg2/50 px-3 py-1.5 text-xs text-muted">
              <span data-testid="pods-scope">
                Pods · namespace:{" "}
                <b className="mono font-medium text-fg">{pinned.defaultNamespace}</b>
              </span>
              <button
                type="button"
                data-testid="refresh-pods"
                disabled={busy}
                className="ml-auto rounded border border-border px-2 py-0.5 hover:text-accent disabled:opacity-50"
                onClick={() => void loadPods(pinned, false)}
              >
                {busy ? "⟳ Refresh (busy)" : "⟳ Refresh"}
              </button>
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col overflow-auto">
            {viewError !== null && described !== null ? (
              <div
                data-testid="error-state"
                role="alert"
                className="m-3 rounded border border-err/40 bg-err/10 px-3 py-2 text-xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <b className="text-err">⚠ {described.heading}</b>
                  {described.action === "retry" && (
                    <button
                      type="button"
                      data-testid="error-retry"
                      className="rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg"
                      onClick={retry}
                    >
                      Retry
                    </button>
                  )}
                  {described.action === "focus-picker" && (
                    <button
                      type="button"
                      data-testid="error-focus-picker"
                      className="rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg"
                      onClick={focusPicker}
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
            ) : connecting !== null || (pinned !== null && pods === null) ? (
              <TableSkeleton />
            ) : pinned !== null && pods !== null ? (
              <div className="p-3">
                <PodsTable pods={pods} namespace={pinned.defaultNamespace} />
              </div>
            ) : contexts !== null && contexts.length === 0 ? (
              <MainPlaceholder
                heading="No Kubernetes contexts found"
                body="Add a kubeconfig or set the KUBECONFIG environment variable, then restart k8x."
              />
            ) : (
              <MainPlaceholder
                heading="No cluster connected"
                body="Select a kubeconfig context in the title bar to see its pods."
              />
            )}
          </div>
        </div>
      </main>

      {/* BannerPill (B16, D4 — always visible; ui-shell §4.2 state machine).
          After main in DOM so Reconnect tabs last (ui-ux §5); grid-placed
          into the titlebar row. */}
      <div className="col-start-2 col-end-3 row-start-1 row-end-2 flex items-center border-b border-border bg-bg2 px-3 py-2">
        {connecting !== null ? (
          <span
            data-testid="banner-pill"
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-2 rounded-full border border-border2 bg-panel2 px-3 py-0.5 text-xs text-info"
          >
            ◌ Connecting {connecting}…
          </span>
        ) : disconnected !== null ? (
          <span
            data-testid="banner-pill"
            role="status"
            aria-live="polite"
            title={disconnected.reason}
            className="inline-flex items-center gap-2 rounded-full border border-err/40 bg-err/10 px-3 py-0.5 text-xs text-err"
          >
            ✕ Disconnected — {disconnected.context}
            <button
              type="button"
              data-testid="reconnect"
              className="rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg"
              onClick={() => void selectContext(disconnected.context)}
            >
              Reconnect
            </button>
          </span>
        ) : pinned !== null && chip !== null ? (
          <span
            data-testid="banner-pill"
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-2 rounded-full border border-border2 bg-panel2 px-3 py-0.5 text-xs"
          >
            <span className="text-fg">◆ {pinned.contextName}</span>
            <span className={chip.className}>{chip.label}</span>
            <span className="text-ok">● connected</span>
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

      {/* Statusbar (ui-ux §1.1): connection line · app version · mock chip. */}
      <footer className="col-start-1 col-end-4 row-start-3 row-end-4 flex items-center gap-3 border-t border-border bg-bg2 px-3 py-1 text-[11px] text-muted">
        {connecting !== null ? (
          <span className="text-warn">● connecting…</span>
        ) : disconnected !== null ? (
          <span className="text-err">● disconnected</span>
        ) : pinned !== null ? (
          <span className="text-ok">● {pinned.contextName} connected</span>
        ) : (
          <span className="text-faint">● no cluster</span>
        )}
        <span className="text-border2">|</span>
        <span>{info !== null ? `k8x ${info.version}` : "k8x"}</span>
        {mock && (
          <>
            <span className="text-border2">|</span>
            <span
              data-testid="mock-chip"
              className="rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-[10px] text-warn"
            >
              mock data
            </span>
          </>
        )}
      </footer>
    </div>
  );
}
