/**
 * LogsView (CS-15) — body of a `logs` activity (ui-shell §5.2 "Logs",
 * UXR-6). Contract frozen in openspec/changes/cs-15-logs-viewer/design.md
 * §"LogsView contract"; layout/copy beyond the pinned testids/labels comes
 * from the approved ui-ux.md.
 *
 * Renders a {@link LogSessionSnapshot} from the shared {@link LogSessions}
 * store (keyed by `activity.id`) via `useSyncExternalStore`; on first mount
 * without a session it loads the pod's containers and starts one with the
 * default container, `previous: false`, `tailLines: DEFAULT_TAIL_LINES`,
 * `sinceSeconds: null`. Unmount NEVER stops the session (the tab may only
 * be hidden or moved — App disposes it when the tab closes).
 *
 * Log text is untrusted: rendered as React text children only (sanitized by
 * the ring), search hits as `<mark>` segments — never `innerHTML`.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { observeElementRect, useVirtualizer } from "@tanstack/react-virtual";
import { refusalText } from "../../lib/safeCluster/refusalCopy";
import { podContainers, type IpcError, type PodContainers } from "../../lib/api";
import {
  LogSessions,
  podOfTarget,
  type LogOptions,
  type LogTarget,
} from "../../lib/logs/sessions";
import { formatShowing, isAtBottom } from "../../lib/logs/text";
import {
  advanceSearch,
  compileLogQuery,
  highlightSegments,
  stepMatch,
  type MatchSet,
  type SearchState,
} from "../../lib/logs/search";

const NO_MATCHES: MatchSet = { lines: [], capped: false };
/** Shown when a search run exceeds its time budget (security review H1). */
const SEARCH_TOO_SLOW = "search stopped: this pattern is too slow on these lines — simplify it";
import type { Activity } from "../../lib/shell/activity";
import IconButton from "../icons/IconButton";
import { detectLogLevel, LEVEL_CLASS, LEVEL_TAG } from "../../lib/logs/level";
import { formatLogTs } from "../../lib/logs/timestamp";

/** Default `tailLines` of a new logs tab. */
export const DEFAULT_TAIL_LINES = 500;
/** Tail choices of the `Tail lines` select (`null` = "All"). */
export const TAIL_CHOICES: readonly (number | null)[] = [100, 500, 1000, 5000, null];
/** Since choices of the `Since` select, seconds (`null` = "All time"). */
export const SINCE_CHOICES: readonly (number | null)[] = [null, 300, 900, 3600, 21_600, 86_400];
/** Default virtualizer viewport (jsdom seam, like PodsTable). */
export const LOGS_VIEWPORT_HEIGHT = 400;

/** Fixed row height (px) of the virtualized log region. */
const ROW_HEIGHT = 20;
/** Rust's hard tail cap (`MAX_TAIL_LINES`) — Load older never exceeds it. */
const MAX_TAIL_LINES = 50_000;

/** Human labels of the `Since` presets (values are frozen seconds). */
const SINCE_LABELS: Record<string, string> = {
  all: "All time",
  "300": "5 minutes",
  "900": "15 minutes",
  "3600": "1 hour",
  "21600": "6 hours",
  "86400": "24 hours",
};

export type LogsViewProps = {
  /** A `logs` activity; `target` = `pod/<name>`. */
  activity: Activity;
  sessions: LogSessions;
  /** Injected for tests; defaults to `api.podContainers`. */
  loadContainers?: (clusterId: string, namespace: string, pod: string) => Promise<PodContainers>;
  /** Scroll viewport height (px) — also the virtualizer `initialRect`. */
  viewportHeight?: number;
  /**
   * CS-34-6 (cs-34-inspector-ux design.md §34-6, additive): requested
   * container; `seq` changes on each request. Boot uses it when listed (else
   * the default); a new `seq` after boot restarts on that container.
   */
  containerRequest?: { name: string; seq: number };
};

/** Container option label: `name` / `name (init)` / `name (ephemeral)`. */
function containerLabel(name: string, kind: string): string {
  return kind === "main" ? name : `${name} (${kind})`;
}

export default function LogsView({
  activity,
  sessions,
  loadContainers = podContainers,
  viewportHeight = LOGS_VIEWPORT_HEIGHT,
  containerRequest,
}: LogsViewProps) {
  const pod = podOfTarget(activity.target) ?? "";
  const target = useMemo<LogTarget>(
    () => ({ clusterId: activity.clusterId, namespace: activity.namespace, pod }),
    [activity.clusterId, activity.namespace, pod],
  );

  // The store owns the session; the view only observes it (UXR-14: a hidden
  // or moved tab keeps streaming, a remount keeps the buffer).
  const subscribeStore = useCallback(
    (listener: () => void) => sessions.subscribe(listener),
    [sessions],
  );
  const getSnapshot = useCallback(() => sessions.get(activity.id), [sessions, activity.id]);
  const snap = useSyncExternalStore(subscribeStore, getSnapshot);

  const [containers, setContainers] = useState<PodContainers | null>(null);
  const [containerError, setContainerError] = useState<IpcError | null>(null);
  const [loadingContainers, setLoadingContainers] = useState(false);
  // View-only state (never restarts the stream): follow/wrap/timestamps/search.
  const [follow, setFollow] = useState(true);
  const [wrap, setWrap] = useState(false);
  const [showTs, setShowTs] = useState(false);
  const [search, setSearch] = useState("");
  const [regexMode, setRegexMode] = useState(false);
  const [currentMatch, setCurrentMatch] = useState<number | null>(null);
  const [newLines, setNewLines] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  /** Boot runs once per instance (StrictMode-safe); remounts skip it. */
  const bootRef = useRef(false);
  const prevTotalRef = useRef(0);
  /** Latest `containerRequest` (read by boot) and the last `seq` acted on. */
  const requestRef = useRef(containerRequest);
  requestRef.current = containerRequest;
  const handledSeqRef = useRef<number | null>(null);

  /** Load the picker data, then start the session (store-owned, survives unmount). */
  const boot = useCallback(() => {
    setLoadingContainers(true);
    loadContainers(activity.clusterId, activity.namespace, pod)
      .then((pc) => {
        setContainers(pc);
        setContainerError(null);
        setLoadingContainers(false);
        const req = requestRef.current;
        const listed = req !== undefined && pc.containers.some((c) => c.name === req.name);
        if (req !== undefined) handledSeqRef.current = req.seq;
        return sessions.start(activity.id, target, {
          container: listed && req !== undefined ? req.name : (pc.defaultContainer ?? pc.containers[0]?.name ?? ""),
          previous: false,
          tailLines: DEFAULT_TAIL_LINES,
          sinceSeconds: null,
        });
      })
      .catch((err: unknown) => {
        setLoadingContainers(false);
        setContainerError(err as IpcError);
      });
  }, [loadContainers, activity.clusterId, activity.namespace, activity.id, pod, sessions, target]);

  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;
    if (sessions.get(activity.id) !== undefined) return; // remount: buffer kept
    boot();
  }, [boot, sessions, activity.id]);

  /** Restart with changed options (container/previous/tail/since/Load older). */
  const restart = useCallback(
    (overrides: Partial<LogOptions>) => {
      const base: LogOptions = snap?.options ?? {
        container: containers?.defaultContainer ?? "",
        previous: false,
        tailLines: DEFAULT_TAIL_LINES,
        sinceSeconds: null,
      };
      setNewLines(0);
      setCurrentMatch(null);
      void sessions.start(activity.id, target, { ...base, ...overrides });
    },
    [snap, containers, sessions, activity.id, target],
  );

  // A new request `seq` after boot restarts the session on that container
  // (same as picking it). While boot is in flight it consumes the request.
  const hasSession = snap !== undefined;
  const reqName = containerRequest?.name;
  const reqSeq = containerRequest?.seq;
  useEffect(() => {
    if (reqName === undefined || reqSeq === undefined || !hasSession) return;
    if (handledSeqRef.current === reqSeq) return;
    handledSeqRef.current = reqSeq;
    if (snap?.options.container !== reqName) restart({ container: reqName });
  }, [reqName, reqSeq, hasSession]);

  // ---- search (compiled once per query; matched on the sanitized text) -----
  const queryResult = useMemo(
    () => compileLogQuery(search, regexMode ? "regex" : "literal"),
    [search, regexMode],
  );
  const query = queryResult !== null && queryResult.ok ? queryResult.query : null;
  // Incremental + time-budgeted (security review H1/L1): a new batch only
  // scans the appended lines; a run over budget stops that query for good.
  const searchStateRef = useRef<SearchState | null>(null);
  const searchState = useMemo(() => {
    const buffer = snap?.buffer;
    if (query === null || buffer === undefined) {
      searchStateRef.current = null;
      return null;
    }
    const next = advanceSearch(searchStateRef.current, buffer, query);
    searchStateRef.current = next;
    return next;
  }, [query, snap]);
  const matchSet = searchState?.set ?? NO_MATCHES;
  const searchError =
    queryResult !== null && !queryResult.ok
      ? queryResult.message
      : searchState?.timedOut === true
        ? SEARCH_TOO_SLOW
        : null;
  const matchIndex = currentMatch === null ? -1 : matchSet.lines.indexOf(currentMatch);

  const scrollToIndex = useCallback((index: number): void => {
    const el = scrollRef.current;
    if (el) el.scrollTop = index * ROW_HEIGHT;
  }, []);

  const scrollToBottom = useCallback((): void => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  /** Typing / mode switch: compile, jump to the first hit (pauses follow). */
  const applySearch = (value: string, regex: boolean): void => {
    setSearch(value);
    setRegexMode(regex);
    const result = compileLogQuery(value, regex ? "regex" : "literal");
    const q = result !== null && result.ok ? result.query : null;
    const buffer = snap?.buffer;
    const first =
      q !== null && buffer !== undefined ? (advanceSearch(null, buffer, q).set.lines[0] ?? null) : null;
    setCurrentMatch(first);
    if (first !== null) {
      setFollow(false);
      scrollToIndex(first);
    }
  };

  /** Enter / Shift+Enter / Prev / Next: wrap-around step (pauses follow). */
  const step = (direction: 1 | -1): void => {
    const next = stepMatch(matchSet.lines, currentMatch, direction);
    if (next === null) return;
    setCurrentMatch(next);
    setFollow(false);
    scrollToIndex(next);
  };

  const resumeFollow = useCallback((): void => {
    setFollow(true);
    setNewLines(0);
    scrollToBottom();
  }, [scrollToBottom]);

  // ---- follow / pause -------------------------------------------------------
  const version = snap?.version ?? 0;
  useEffect(() => {
    if (follow) scrollToBottom();
  }, [version, follow, scrollToBottom]);

  const total = snap?.buffer.total ?? 0;
  useEffect(() => {
    const prev = prevTotalRef.current;
    prevTotalRef.current = total;
    if (total > prev && !follow) setNewLines((n) => n + (total - prev));
  }, [total, follow]);

  const onScroll = (): void => {
    const el = scrollRef.current;
    if (!el) return;
    if (isAtBottom(el.scrollTop, el.scrollHeight, el.clientHeight)) {
      if (!follow) resumeFollow();
    } else if (follow) {
      setFollow(false); // scrolled up ⇒ pause (UXR-6)
    }
  };

  const onRegionKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "/") {
      e.preventDefault();
      searchRef.current?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      resumeFollow();
    }
  };

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Enter") {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      applySearch("", regexMode);
    }
  };

  // ---- virtualization (jsdom seam identical to PodsTable) -------------------
  const virtualizer = useVirtualizer({
    count: snap?.buffer.size ?? 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
    initialRect: { width: 1024, height: viewportHeight },
    observeElementRect: (instance, cb) =>
      observeElementRect(instance, (rect) =>
        cb(rect.height > 0 ? rect : { width: rect.width || 1024, height: viewportHeight }),
      ),
  });

  // ---- derived toolbar / state values ---------------------------------------
  const options = snap?.options ?? null;
  const tail = options !== null ? options.tailLines : DEFAULT_TAIL_LINES;
  const since = options?.sinceSeconds ?? null;
  const previous = options?.previous ?? false;
  // After a remount the picker data is not refetched (frozen): fall back to
  // the session's current container so the select stays usable.
  const containerRows =
    containers?.containers ??
    (options !== null ? [{ name: options.container, kind: "main", restartCount: 0 }] : []);
  const selectedRow = containerRows.find((c) => c.name === options?.container);
  const previousDisabled = (selectedRow?.restartCount ?? 0) === 0;

  const phase = snap?.phase ?? null;
  const error: IpcError | null =
    containerError ?? (phase?.state === "failed" ? phase.error : null);
  const showSkeleton =
    error === null &&
    (loadingContainers ||
      snap === undefined ||
      (phase?.state === "starting" && snap.buffer.size === 0));
  const showing = formatShowing({
    count: snap?.buffer.size ?? 0,
    firstTs: snap?.buffer.at(0)?.ts ?? null,
    dropped: snap?.buffer.dropped ?? 0,
  });

  const selectClass = "rounded border border-border bg-panel px-1 py-0.5 text-fg";

  return (
    <div data-testid="logs-view" className="flex min-h-0 flex-1 flex-col text-xs">
      {/* Target header — what these logs belong to, at body size. */}
      <div
        data-testid="logs-target"
        className="flex items-center gap-2 border-b border-border px-3 py-1 text-xs"
      >
        <span className="mono text-muted">{activity.target}</span>
        <span className="text-faint">{`· ${activity.namespace}`}</span>
      </div>

      {/* Toolbar — stream options (restart) + display toggles (no restart). */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-bg2/50 px-3 py-1.5">
        <select
          aria-label="Container"
          className={selectClass}
          value={options?.container ?? ""}
          disabled={containers === null && options === null}
          onChange={(e) => restart({ container: e.target.value, previous: false })}
        >
          {containerRows.map((c) => (
            <option key={c.name} value={c.name}>
              {containerLabel(c.name, c.kind)}
            </option>
          ))}
        </select>
        <IconButton
          icon="history"
          label="Previous container"
          aria-pressed={previous}
          disabled={previousDisabled}
          title={previousDisabled ? "Container has not restarted — no previous instance" : undefined}
          onClick={() => restart({ previous: !previous })}
        />
        <select
          aria-label="Tail lines"
          className={selectClass}
          value={tail === null ? "all" : String(tail)}
          onChange={(e) =>
            restart({ tailLines: e.target.value === "all" ? null : Number(e.target.value) })
          }
        >
          {TAIL_CHOICES.map((choice) => (
            <option key={String(choice)} value={choice === null ? "all" : String(choice)}>
              {choice === null ? "All" : String(choice)}
            </option>
          ))}
          {/* After Load older the tail is off-preset: one extra selected option. */}
          {tail !== null && !TAIL_CHOICES.includes(tail) && (
            <option value={String(tail)}>{String(tail)}</option>
          )}
        </select>
        <select
          aria-label="Since"
          className={selectClass}
          value={since === null ? "all" : String(since)}
          onChange={(e) =>
            restart({ sinceSeconds: e.target.value === "all" ? null : Number(e.target.value) })
          }
        >
          {SINCE_CHOICES.map((choice) => {
            const value = choice === null ? "all" : String(choice);
            return (
              <option key={value} value={value}>
                {SINCE_LABELS[value]}
              </option>
            );
          })}
        </select>
        {tail !== null && (
          <IconButton
            icon="load-older"
            label="Load older lines"
            data-testid="logs-load-older"
            onClick={() => restart({ tailLines: Math.min(tail * 4, MAX_TAIL_LINES) })}
          />
        )}
        <span className="mx-1 text-border2" aria-hidden="true">
          |
        </span>
        <IconButton
          icon="follow"
          label="Follow"
          data-testid="logs-follow"
          aria-pressed={follow}
          onClick={() => (follow ? setFollow(false) : resumeFollow())}
        />
        <IconButton
          icon="wrap"
          label="Wrap lines"
          aria-pressed={wrap}
          onClick={() => setWrap((w) => !w)}
        />
        <IconButton
          icon="clock"
          label="Show timestamps"
          aria-pressed={showTs}
          onClick={() => setShowTs((t) => !t)}
        />
      </div>

      {previous && (
        <div
          role="status"
          data-testid="logs-previous-banner"
          className="border-b border-border bg-panel px-3 py-1 text-xs text-muted"
        >
          Previous instance of {options?.container ?? ""} · restarted{" "}
          {selectedRow?.restartCount ?? 0} times
        </div>
      )}

      {/* Search row — literal default, regex through the CS-06 ReDoS guard. */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
        <input
          ref={searchRef}
          type="search"
          aria-label="Search logs"
          placeholder="Search logs (/)"
          className="w-64 rounded border border-border bg-panel px-2 py-0.5 text-fg"
          value={search}
          onChange={(e) => applySearch(e.target.value, regexMode)}
          onKeyDown={onSearchKeyDown}
        />
        <IconButton
          icon="regex"
          label="Regular expression"
          aria-pressed={regexMode}
          onClick={() => applySearch(search, !regexMode)}
        />
        <IconButton icon="arrow-up" label="Previous match" onClick={() => step(-1)} />
        <IconButton icon="arrow-down" label="Next match" onClick={() => step(1)} />
        {query !== null && (
          <span data-testid="logs-match-count" className="tabular-nums text-muted">
            {`${matchIndex + 1}/${matchSet.lines.length}`}
          </span>
        )}
        {searchError !== null && (
          <span data-testid="logs-search-error" role="alert" className="text-err">
            {searchError}
          </span>
        )}
      </div>

      {/* Error / ended banners — the lines already received stay visible. */}
      {error !== null && (
        <div
          data-testid="logs-error"
          role="alert"
          className="m-2 rounded border border-err/40 bg-err/10 px-3 py-2"
        >
          {error.kind === "k8s" ? (
            <>
              <p className="font-medium text-err">{error.reason}</p>
              <p className="mt-1 text-muted">{error.hint}</p>
            </>
          ) : error.kind === "safeCluster" ? (
            <p className="font-medium text-err">{refusalText(error.contextName, error.reason)}</p>
          ) : (
            <p className="font-medium text-err">{error.message}</p>
          )}
          <div className="mt-2">
            <IconButton
              icon="restart"
              label="Restart"
              data-testid="logs-restart"
              onClick={() => (containerError !== null ? boot() : restart({}))}
            />
          </div>
        </div>
      )}
      {phase?.state === "ended" && (
        <div
          data-testid="logs-ended"
          role="status"
          className="m-2 rounded border border-border bg-panel px-3 py-2"
        >
          <p className="font-medium text-fg">
            {phase.reason === "eof" ? "Stream ended" : "Stream stopped"}
          </p>
          <div className="mt-2">
            <IconButton
              icon="restart"
              label="Restart"
              data-testid="logs-restart"
              onClick={() => restart({})}
            />
          </div>
        </div>
      )}

      {/* Log region — always rendered from mount; virtualized; inert text. */}
      <div
        data-testid="logs-lines"
        role="log"
        tabIndex={0}
        data-wrap={wrap ? "true" : "false"}
        ref={scrollRef}
        onKeyDown={onRegionKeyDown}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-auto outline-none focus-visible:border-accent"
        style={{ height: viewportHeight }}
      >
        {showSkeleton ? (
          <div data-testid="logs-skeleton" className="space-y-2 p-3" aria-label="Loading logs">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="h-3 animate-pulse rounded bg-panel2" />
            ))}
          </div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((v) => {
              const line = snap?.buffer.at(v.index);
              if (!line) return null;
              const segments =
                query !== null
                  ? highlightSegments(line.text, query)
                  : [{ text: line.text, hit: false }];
              const level = detectLogLevel(line.text);
              return (
                <div
                  key={line.n}
                  data-testid="log-line"
                  data-level={level ?? undefined}
                  className="flex items-start gap-2 px-2"
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: ROW_HEIGHT,
                    transform: `translateY(${v.start}px)`,
                  }}
                >
                  {showTs && line.ts !== null && (
                    <span
                      data-testid="log-ts"
                      className="mono shrink-0 text-faint"
                      title={formatLogTs(line.ts).full}
                    >
                      {formatLogTs(line.ts).short}
                    </span>
                  )}
                  <span className="mono shrink-0 font-semibold" style={{ width: "4ch" }}>
                    {level !== null && (
                      <span data-testid="log-level" className={LEVEL_CLASS[level]}>
                        {LEVEL_TAG[level]}
                      </span>
                    )}
                  </span>
                  <span
                    data-testid="log-msg"
                    className={`mono min-w-0 flex-1 ${level === "error" ? "text-err " : ""}${wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"}`}
                  >
                    {segments.map((seg, i) =>
                      seg.hit ? (
                        <mark key={i}>{seg.text}</mark>
                      ) : (
                        <span key={i}>{seg.text}</span>
                      ),
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Statusline (UXR-6: never cut silently) + paused new-lines indicator. */}
      <div className="flex items-center gap-3 border-t border-border bg-bg2/50 px-3 py-1">
        <span data-testid="logs-showing" className="text-muted">
          {showing}
        </span>
        {!follow && newLines > 0 && (
          <button
            type="button"
            data-testid="logs-new-lines"
            className="ml-auto rounded border border-accent/40 bg-accent/10 px-2 py-0.5 text-accent"
            onClick={resumeFollow}
          >
            {`${newLines} new line${newLines === 1 ? "" : "s"}`}
          </button>
        )}
      </div>
    </div>
  );
}