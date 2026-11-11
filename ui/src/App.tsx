/**
 * k8x workbench — CS-06 live pods slice (feature.md B79–B91).
 *
 * Flow: mount → `listContexts()` fills the titlebar picker (B17) → select a
 * context → `connect()` → `watchPods(...)` opens a LIVE subscription (B79) that
 * streams `watch-batch` events into the `liveStore` reducer; the 30 s poll of
 * CS-05 is REMOVED (B80). The `/` FilterBar pushes server conditions
 * (`-n`/`-A`/`-l`/`--field-selector`) into a resubscription and applies local
 * terms (text/`!text`/`/regex/`) client-side (B82/B83).
 *
 * - all backend access goes through `lib/api.ts` (DECISIONS #14, B13);
 * - errors render the feature §6 wording catalog with `IpcError`
 *   message/hint/path/reason **verbatim** (PRINCIPLES D7) — never a generic
 *   "Error occurred"; unknown future kinds hit the default branch
 *   (ipc-contract §3.5) — render, never crash;
 * - the subscription is bound to the pinned `(clusterId, namespace)`; a
 *   resubscribe on the same cluster keeps rows until the new sync completes,
 *   a different cluster clears them (UXR-1, B66/B67);
 * - layout is a page grid so DOM order = tab order (ui-ux §5).
 */
import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import ContextPicker from "./components/ContextPicker";
import FilterBar from "./components/FilterBar";
import PodsTable from "./components/PodsTable";
import {
  appInfo,
  connect,
  isMockMode,
  listContexts,
  watchPods,
  type AppInfo,
  type ClusterDto,
  type ContextInfo,
  type IpcError,
  type PodRow,
  type WatchBatch,
  type WatchPodsArgs,
  type WatchSubscription,
} from "./lib/api";
import { EMPTY_FILTER, hasServerPart, type FilterAst } from "./lib/filter/parse";
import { applyLocalFilter } from "./lib/filter/apply";
import {
  applyBatch,
  initialLiveState,
  liveAgeSecs,
  rowsOf,
  subscribe,
  type LiveState,
} from "./lib/liveStore";

/** Where an `IpcError` surfaced — selects the feature §6 wording row. */
type Surface = "contexts" | "connect" | "pods";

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
  | { type: "batch"; batch: WatchBatch; now: number };

function liveReducer(state: LiveState, action: LiveAction): LiveState {
  switch (action.type) {
    case "subscribe":
      return subscribe(state, action.clusterId, action.subscriptionId);
    case "batch":
      return applyBatch(state, action.batch, action.now);
  }
}

/** Map the applied filter + pinned cluster to `watchPods` args (B79/B83/B87). */
function buildArgs(cluster: ClusterDto, ast: FilterAst, allowLarge: boolean): WatchPodsArgs {
  const args: WatchPodsArgs = {
    clusterId: cluster.id,
    allNamespaces: ast.scope?.kind === "all",
    allowLarge,
  };
  if (ast.scope?.kind === "namespace") {
    args.namespace = ast.scope.namespace;
  } else if (ast.scope === null) {
    // No explicit scope → the connection's default (pinned) namespace.
    args.namespace = cluster.defaultNamespace;
  }
  if (ast.labelSelector) args.labelSelector = ast.labelSelector;
  if (ast.fieldSelector) args.fieldSelector = ast.fieldSelector;
  return args;
}

/** Identity of the server-side part of a filter (scope + selectors). */
function serverKey(ast: FilterAst): string {
  return JSON.stringify([ast.scope, ast.labelSelector, ast.fieldSelector]);
}

/** Sanitized apiserver hint for `filter-server-error` (never a body — B21). */
function sanitizedHint(err: IpcError): string {
  if (err.kind === "k8s") return err.hint;
  if (err.kind === "config") return `${err.path}: ${err.message}`;
  return err.message;
}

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

/** S1/S2 — centered first-run / no-context placeholders (exact §6 strings). */
function MainPlaceholder({ heading, body }: { heading: string; body: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <h1 className="text-lg font-semibold">{heading}</h1>
      <p className="max-w-md text-sm text-muted">{body}</p>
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
        <b className="text-err">⚠ {described.heading}</b>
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

export default function App() {
  const [contexts, setContexts] = useState<ContextInfo[] | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  /** Last context the user picked — drives the `<select>` value (S4/S9). */
  const [selected, setSelected] = useState("");
  const [connecting, setConnecting] = useState<string | null>(null);
  const [pinned, setPinned] = useState<ClusterDto | null>(null);
  const [viewError, setViewError] = useState<ViewError | null>(null);
  const [disconnected, setDisconnected] = useState<{ context: string; reason: string } | null>(
    null,
  );

  // CS-06 live-view state.
  const [live, dispatch] = useReducer(liveReducer, undefined, initialLiveState);
  const [appliedAst, setAppliedAst] = useState<FilterAst>(EMPTY_FILTER);
  const [appliedText, setAppliedText] = useState("");
  const [density, setDensity] = useState<"compact" | "comfortable">("compact");
  const [watching, setWatching] = useState(false);
  /** 1 s tick — drives the "updated Xs ago" statusline and pod ages. */
  const [now, setNow] = useState(() => Date.now());

  const pickerCell = useRef<HTMLDivElement>(null);
  const podsViewRef = useRef<HTMLDivElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const subRef = useRef<WatchSubscription | null>(null);
  /** Bumps on every (re)connect attempt — invalidates stale in-flight results. */
  const seq = useRef(0);
  /** Guards concurrent `startWatch` calls (only the latest wins). */
  const watchToken = useRef(0);
  /** Latest applied AST / allowLarge for callbacks that must not go stale. */
  const appliedAstRef = useRef<FilterAst>(EMPTY_FILTER);
  const allowLargeRef = useRef(false);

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

  // 1 s tick for freshness + ages (UXR-19); stops nothing, just re-renders.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Unwatch on unmount (B91/UXR-1 cleanup).
  useEffect(() => {
    return () => {
      const sub = subRef.current;
      subRef.current = null;
      if (sub) void sub.unwatch();
    };
  }, []);

  const onBatch = useCallback((batch: WatchBatch) => {
    dispatch({ type: "batch", batch, now: Date.now() });
  }, []);

  /**
   * Open (or re-open) the live subscription for `cluster` with the server part
   * of `ast`. Unwatches the previous subscription first (B83/B85/B88); a
   * synchronous `watchPods` failure becomes a `pods`-surface view error.
   */
  const startWatch = useCallback(
    async (cluster: ClusterDto, ast: FilterAst, allowLarge: boolean) => {
      const token = ++watchToken.current;
      const prev = subRef.current;
      subRef.current = null;
      if (prev) {
        try {
          await prev.unwatch();
        } catch {
          // unwatch is best-effort during teardown/resubscribe.
        }
      }
      const args = buildArgs(cluster, ast, allowLarge);
      setWatching(true);
      try {
        const sub = await watchPods(args, onBatch);
        if (token !== watchToken.current) {
          // A newer startWatch superseded this one — drop the stale sub.
          try {
            await sub.unwatch();
          } catch {
            // best-effort
          }
          return;
        }
        subRef.current = sub;
        dispatch({
          type: "subscribe",
          clusterId: cluster.id,
          subscriptionId: sub.subscriptionId,
        });
        setViewError(null);
        setDisconnected(null);
      } catch (err) {
        if (token !== watchToken.current) return;
        const view: ViewError = { surface: "pods", err, contextName: cluster.contextName };
        setViewError(view);
        if (isConnectionLevel(err)) {
          setDisconnected({
            context: cluster.contextName,
            reason: describeViewError(view).lines[0] ?? cluster.contextName,
          });
        }
      } finally {
        if (token === watchToken.current) setWatching(false);
      }
    },
    [onBatch],
  );

  /** B79 main flow: connect → pin (clusterId, namespace) → watch. */
  const selectContext = useCallback(
    async (name: string) => {
      const token = ++seq.current;
      setSelected(name);
      setViewError(null);
      setDisconnected(null);
      setPinned(null);
      setConnecting(name);
      // A context switch resets the filter (new cluster, new scope).
      appliedAstRef.current = EMPTY_FILTER;
      allowLargeRef.current = false;
      setAppliedAst(EMPTY_FILTER);
      setAppliedText("");
      try {
        const cluster = await connect(name);
        if (token !== seq.current) return;
        setPinned(cluster);
        await startWatch(cluster, EMPTY_FILTER, false);
        if (token !== seq.current) return;
        setConnecting(null);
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
    [startWatch],
  );

  /** FilterBar Enter: resubscribe only when the SERVER part changed (B82/B83). */
  const handleApply = useCallback(
    (ast: FilterAst, text: string) => {
      const prev = appliedAstRef.current;
      appliedAstRef.current = ast;
      setAppliedAst(ast);
      setAppliedText(text);
      if (pinned !== null && serverKey(ast) !== serverKey(prev)) {
        allowLargeRef.current = false;
        void startWatch(pinned, ast, false);
      }
    },
    [pinned, startWatch],
  );

  /** FilterBar Esc: clear; if a server part was applied, resubscribe bare (B85). */
  const handleClear = useCallback(() => {
    const prev = appliedAstRef.current;
    appliedAstRef.current = EMPTY_FILTER;
    allowLargeRef.current = false;
    setAppliedAst(EMPTY_FILTER);
    setAppliedText("");
    if (pinned !== null && hasServerPart(prev)) {
      void startWatch(pinned, EMPTY_FILTER, false);
    }
  }, [pinned, startWatch]);

  /** UXR-10 "Load anyway": same scope, `allowLarge: true` (B87). */
  const loadAnyway = useCallback(() => {
    if (pinned === null) return;
    allowLargeRef.current = true;
    void startWatch(pinned, appliedAstRef.current, true);
    podsViewRef.current?.focus();
  }, [pinned, startWatch]);

  /** Refresh / `r`: resubscribe with EXACTLY the same args (B88). */
  const refresh = useCallback(() => {
    if (pinned === null) return;
    void startWatch(pinned, appliedAstRef.current, allowLargeRef.current);
  }, [pinned, startWatch]);

  /** Retry re-issues the failed call (B23/B88 semantics). */
  const retry = useCallback(() => {
    if (viewError === null) return;
    if (viewError.surface === "connect" && viewError.contextName) {
      void selectContext(viewError.contextName);
    } else if (viewError.surface === "pods" && pinned !== null) {
      void startWatch(pinned, appliedAstRef.current, allowLargeRef.current);
    } else if (viewError.surface === "contexts") {
      reloadContexts();
    }
  }, [viewError, pinned, selectContext, startWatch, reloadContexts]);

  /** notFound action (§6): move focus to the picker — never auto-connect. */
  const focusPicker = useCallback(() => {
    pickerCell.current?.querySelector("select")?.focus();
  }, []);

  /** `/` and `r` fire ONLY when `pods-view` itself is the target (ui-shell §6.3). */
  const onViewKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return; // never while typing in a child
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

  // ---- derived render state -------------------------------------------------
  const status = live.status;
  const committedCount = live.rows.size;
  const entries = rowsOf(live);
  const rowsWithLiveAge: PodRow[] = entries.map((e) => ({
    ...e.row,
    ageSecs: liveAgeSecs(e, now),
  }));
  const visibleRows = applyLocalFilter(rowsWithLiveAge, appliedAst.terms);

  const failedError = status.state === "failed" ? status.error : null;
  const serverFilterFailed = failedError !== null && hasServerPart(appliedAst);
  const fatalNoFilter = failedError !== null && !hasServerPart(appliedAst);
  const tooLarge = status.state === "tooLarge" ? status : null;
  const podsViewError = viewError !== null && viewError.surface === "pods" ? viewError : null;

  const showSkeleton =
    podsViewError === null &&
    !fatalNoFilter &&
    tooLarge === null &&
    committedCount === 0 &&
    !live.synced;

  const stale = status.state === "reconnecting" || serverFilterFailed;
  const staleTime = live.lastUpdate ?? now;

  // Effective scope label (pods-scope) mirrors the subscription scope.
  const scopeLabel =
    appliedAst.scope?.kind === "all"
      ? "Pods · all namespaces"
      : appliedAst.scope?.kind === "namespace"
        ? `Pods · namespace: ${appliedAst.scope.namespace}`
        : `Pods · namespace: ${pinned?.defaultNamespace ?? ""}`;

  const showNamespace = appliedAst.scope?.kind === "all";

  // Statusline (live-status) text — exact copy (feature §6 / ui-ux §2).
  let statusText: string | null = null;
  let statusToneClass = "text-muted";
  switch (status.state) {
    case "syncing":
      statusText = "Syncing…";
      statusToneClass = "text-info";
      break;
    case "live": {
      const n = live.lastUpdate == null ? 0 : Math.max(0, Math.floor((now - live.lastUpdate) / 1000));
      statusText = `Live · updated ${n}s ago`;
      statusToneClass = "text-ok";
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
  const statusGlyph =
    status.state === "live" ? "●" : status.state === "failed" ? "✕" : "◌";

  const busy = connecting !== null || watching;
  const chip = pinned !== null ? envChip(pinned.contextName) : null;
  const reconnectAttempt = status.state === "reconnecting" ? status.attempt : null;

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
        {/* Static P0-scaffold sidebar placeholder (interactive nav → CS-16/CS-18). */}
        <nav className="w-48 shrink-0 border-r border-border bg-bg2 p-2 text-xs text-faint">
          <p className="mb-2 uppercase tracking-wider">Navigate</p>
          <p>· Overview</p>
          <p>· Workloads</p>
          <p>· Terminal ⇄ UI</p>
          <p>· AI Assistant</p>
          <p>· Settings</p>
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">
          {pinned !== null ? (
            <div
              ref={podsViewRef}
              data-testid="pods-view"
              tabIndex={0}
              role="region"
              aria-label="Pods"
              onKeyDown={onViewKeyDown}
              className="flex min-h-0 flex-1 flex-col outline-none focus-visible:border-accent"
            >
              {/* Toolbar row */}
              <div className="flex items-center gap-3 border-b border-border bg-bg2/50 px-3 py-1.5 text-xs text-muted">
                <span data-testid="pods-scope">{scopeLabel}</span>
                {statusText !== null && (
                  <span data-testid="live-status" aria-live="off" className={statusToneClass}>
                    <span aria-hidden="true">{statusGlyph} </span>
                    {statusText}
                  </span>
                )}
                {stale && (
                  <span data-testid="stale-label" className="text-warn">
                    stale since {clockTime(staleTime)}
                  </span>
                )}
                <button
                  type="button"
                  data-testid="density-toggle"
                  aria-pressed={density === "comfortable"}
                  className="ml-auto rounded border border-border px-2 py-0.5 hover:text-accent"
                  onClick={() => setDensity((d) => (d === "compact" ? "comfortable" : "compact"))}
                >
                  Density
                </button>
                <button
                  type="button"
                  data-testid="refresh-pods"
                  disabled={busy}
                  className="rounded border border-border px-2 py-0.5 hover:text-accent disabled:opacity-50"
                  onClick={refresh}
                >
                  {busy ? "⟳ Refresh (busy)" : "⟳ Refresh"}
                </button>
              </div>

              {/* Filter row */}
              <div className="border-b border-border px-3 py-2">
                <FilterBar
                  appliedText={appliedText}
                  onApply={handleApply}
                  onClear={handleClear}
                  serverError={serverFilterFailed && failedError !== null ? sanitizedHint(failedError) : null}
                  inputRef={filterInputRef}
                />
              </div>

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
                    <p className="font-medium text-warn">
                      ⚠ Too many pods — this scope has {tooLarge.count} pods, above the safe limit
                      of {tooLarge.limit}.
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
                    <PodsTable
                      pods={visibleRows}
                      namespace={
                        appliedAst.scope?.kind === "namespace"
                          ? appliedAst.scope.namespace
                          : pinned.defaultNamespace
                      }
                      showNamespace={showNamespace}
                      density={density}
                    />
                  </div>
                )}
              </div>
            </div>
          ) : viewError !== null ? (
            <ErrorState
              described={describeViewError(viewError)}
              onRetry={retry}
              onFocusPicker={focusPicker}
            />
          ) : connecting !== null ? (
            <TableSkeleton />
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
      </main>

      {/* BannerPill (B16, D4 — always visible; ui-shell §4.2 state machine).
          After main in DOM so Reconnect tabs last (ui-ux §5); grid-placed
          into the titlebar row. CS-06 adds the Reconnecting variant (S10). */}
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
        ) : pinned !== null && chip !== null && reconnectAttempt !== null ? (
          <span
            data-testid="banner-pill"
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-2 rounded-full border border-warn/40 bg-warn/10 px-3 py-0.5 text-xs text-warn"
          >
            <span className="text-fg">◆ {pinned.contextName}</span>
            <span className={chip.className}>{chip.label}</span>
            <span>◌ Reconnecting… (retry {reconnectAttempt})</span>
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
