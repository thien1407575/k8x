/**
 * TerminalView (CS-10a, Zone C) — body of a `terminal` activity: an xterm.js
 * terminal attached to a local shell pinned (best-effort) to the activity's
 * context + namespace. Frozen contract: openspec/changes/cs-10a-local-shell/
 * design.md §4 + §4.2 (test ids, copy, lifecycle).
 *
 * CS-10b-2 (Zone C): when `activity.target` is an exec key
 * (`exec/<ns>/<pod>/<container>/<shell>` — `parseExecTarget`), the same view
 * hosts a POD shell via `openPodExec`; events map onto the same reducer via
 * `toTerminalEvent`. Exec shows NO pin banner and NO About details (there is
 * no overlay for pod exec), and its exit banner adds `execExitMessage` +
 * `Open with /bin/sh` for a missing bash (design-review R1/R2/R6).
 *
 * Lifecycle:
 *   - mount ⇒ `openTerminal({ contextName: activity.clusterId, namespace:
 *     activity.namespace === "*" ? null : activity.namespace, cols, rows })`
 *     (size from the fit addon; 80×24 when unknown) ⇒ `onSession(id, sid)`;
 *   - events go through `reduceTerminalEvent`; `write` ⇒ `term.write`,
 *     `ack > 0` ⇒ `session.ack(ack)`; exit ⇒ `onSession(id, null)` + exit
 *     banner `Shell exited (code N)` + Reopen (`terminal-reopen`);
 *   - xterm `onData` ⇒ `session.write`; fit on resize/visible ⇒
 *     `session.resize`;
 *   - unmount ⇒ `session.close()` (closing/moving the tab ends the shell —
 *     design §8 Q8) and `term.dispose()`;
 *   - open failure ⇒ error banner (`terminal-error`) with the message as
 *     text; mock mode shows `TERMINAL_NEEDS_DESKTOP` / `POD_EXEC_NEEDS_DESKTOP`.
 * Banner/copy is rendered as React text only — never HTML; terminal output
 * goes only through xterm. Theme from CSS tokens (both themes); no WebGL.
 *
 * CS-30 30-3 (Zone C): detected navigation commands get a chip (a button
 * portaled into an xterm decoration on the command row; pin-gated, capped at
 * 200, never on the alternate screen) and finished `get` output gets
 * cache-gated name links (Ctrl/Cmd+click → Inspector). `focusChipToken`
 * focuses the last chip (Q23); Esc on a chip returns focus to the terminal.
 * Neither chips nor links ever write to the PTY.
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { Terminal, type IDecoration, type ILink, type IMarker, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { ALL_NAMESPACES, type Activity } from "../../lib/shell/activity";
import {
  openTerminal,
  TERMINAL_NEEDS_DESKTOP,
  type TerminalEvent,
  type TerminalSession,
} from "../../lib/terminal/ipc";
import {
  DEFAULT_EXEC_SHELL,
  execExitMessage,
  execOpenErrorText,
  openPodExec,
  parseExecTarget,
  POD_EXEC_NEEDS_DESKTOP,
  toTerminalEvent,
  type PodExecExit,
  type PodExecSession,
} from "../../lib/terminal/podExec";
import type { DetectedIntent_Serialize as DetectedIntent, ExecShell } from "../../lib/bindings";
import {
  INITIAL_TERMINAL_STATE,
  reduceTerminalEvent,
  type TerminalState,
} from "../../lib/terminal/session";
import {
  PIN_BEST_EFFORT_NOTE,
  PIN_TOOLS_NOTE,
  PIN_USER_FILE_COMMANDS,
  pinBanner,
} from "../../lib/terminal/pin";
import { chipFor, type ChipTarget, type TerminalChip } from "../../lib/terminal/detect";
import { findLinks, LINKIFY_MAX_ROWS } from "../../lib/terminal/linkify";
import { ChipDecoration } from "./ChipDecoration";
import Icon from "../icons/Icon";

export type TerminalViewProps = {
  activity: Activity;
  visible: boolean;
  onSession: (activityId: string, sessionId: string | null) => void;
  /** CS-30: chip click / Enter / Space — navigation, never a PTY write. */
  onNavigate?: (target: ChipTarget) => void;
  /** CS-30: Ctrl/Cmd+click on a linked name → Inspector. `resource` is the intent token, verbatim. */
  onOpenObject?: (ref: { resource: string; namespace: string | null; name: string }) => void;
  /** CS-30: live-cache names as `ns/name`; absent ⇒ no links (D6). */
  knownNames?: ReadonlySet<string>;
  /** CS-30: the window's namespace for an unspecified `-n` (see tasks.md Q21). */
  pinnedNamespace?: string | null;
  /** CS-30 Q23: bump to focus the last chip (no-op when there is none). */
  focusChipToken?: number;
};

/** CS-30: at most this many live chips per terminal (design §8 S2). */
const CHIP_MAX = 200;

/** A chip as rendered: the pure chip + its untrusted label + xterm's element. */
type RenderChip = { chip: TerminalChip; intentLabel: string; element: HTMLElement | null };

/** A live chip inside the session effect (marker + decoration ownership). */
type LiveChip = {
  chip: TerminalChip;
  intentLabel: string;
  marker: IMarker;
  decoration: IDecoration | null;
  element: HTMLElement | null;
};

/** Read one `--color-*` token; `undefined` when unset (jsdom / early load). */
function tokenValue(styles: CSSStyleDeclaration, name: string): string | undefined {
  const value = styles.getPropertyValue(name).trim();
  return value === "" ? undefined : value;
}

/** The xterm theme slots we fill from tokens (all plain colour strings). */
type ColorKey =
  | "background"
  | "foreground"
  | "cursor"
  | "cursorAccent"
  | "selectionBackground"
  | "black"
  | "red"
  | "green"
  | "yellow"
  | "blue"
  | "magenta"
  | "cyan"
  | "white"
  | "brightBlack"
  | "brightRed"
  | "brightGreen"
  | "brightYellow"
  | "brightBlue"
  | "brightMagenta"
  | "brightCyan"
  | "brightWhite";

/**
 * xterm theme built ONLY from CSS tokens (`--color-*`, both themes). The
 * 16 ANSI slots map onto the semantic palette; unset tokens fall back to
 * xterm defaults (never a hard-coded colour).
 */
function themeFromTokens(): ITheme {
  const styles = getComputedStyle(document.documentElement);
  const theme: ITheme = {};
  const set = (key: ColorKey, token: string): void => {
    const value = tokenValue(styles, token);
    if (value !== undefined) theme[key] = value;
  };
  set("background", "--color-bg");
  set("foreground", "--color-fg");
  set("cursor", "--color-accent");
  set("cursorAccent", "--color-bg");
  set("selectionBackground", "--color-panel2");
  set("black", "--color-bg2");
  set("red", "--color-err");
  set("green", "--color-ok");
  set("yellow", "--color-warn");
  set("blue", "--color-accent");
  set("magenta", "--color-ai");
  set("cyan", "--color-info");
  set("white", "--color-fg");
  set("brightBlack", "--color-faint");
  set("brightRed", "--color-prod");
  set("brightGreen", "--color-ok");
  set("brightYellow", "--color-warn");
  set("brightBlue", "--color-accent");
  set("brightMagenta", "--color-ai");
  set("brightCyan", "--color-info");
  set("brightWhite", "--color-fg");
  return theme;
}

/** The existing mono token (`.mono` in index.css) — probed, never hard-coded. */
function monoFont(host: HTMLElement): { fontFamily?: string; fontSize?: number } {
  const probe = document.createElement("span");
  probe.className = "mono";
  host.appendChild(probe);
  const styles = getComputedStyle(probe);
  const fontFamily = styles.fontFamily.trim();
  const fontSize = Number.parseFloat(styles.fontSize);
  probe.remove();
  return {
    fontFamily: fontFamily === "" ? undefined : fontFamily,
    fontSize: Number.isFinite(fontSize) && fontSize > 0 ? fontSize : undefined,
  };
}

/** Error text of a failed open: IpcError message / Error message, as text. */
function openErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message !== "") return err.message;
  if (typeof err === "object" && err !== null) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === "string" && message !== "") return message;
  }
  return "The terminal could not be opened.";
}

export function TerminalView({
  activity,
  visible,
  onSession,
  onNavigate,
  onOpenObject,
  knownNames,
  pinnedNamespace,
  focusChipToken,
}: TerminalViewProps): ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionRef = useRef<TerminalSession | PodExecSession | null>(null);
  const stateRef = useRef<TerminalState>(INITIAL_TERMINAL_STATE);
  /** Output consumed before the open resolved — acked once the id is known. */
  const pendingAckRef = useRef(0);
  const onSessionRef = useRef(onSession);
  onSessionRef.current = onSession;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  // CS-30: latest chip/link props for the session-effect closures (no re-open
  // when only the cache or the handlers change).
  const chipPropsRef = useRef({ onNavigate, onOpenObject, knownNames, pinnedNamespace });
  chipPropsRef.current = { onNavigate, onOpenObject, knownNames, pinnedNamespace };
  const [state, setState] = useState<TerminalState>(INITIAL_TERMINAL_STATE);
  /** CS-30: chips to render (portals into xterm decoration elements). */
  const [renderChips, setRenderChips] = useState<RenderChip[]>([]);
  const renderChipsRef = useRef<RenderChip[]>([]);
  /** Chip button nodes by chip id — `focusChipToken` focuses the last one. */
  const chipButtonsRef = useRef(new Map<number, HTMLButtonElement>());
  const lastFocusTokenRef = useRef<number | undefined>(focusChipToken);
  // CS-30: stable chip callbacks — ChipDecoration is memoized, so fresh
  // closures per render would re-render every chip portal on each `detect`.
  const handleChipNavigate = useCallback((target: ChipTarget) => {
    chipPropsRef.current.onNavigate?.(target);
  }, []);
  const handleChipEscape = useCallback(() => {
    termRef.current?.focus();
  }, []);
  const registerChipButton = useCallback((id: number, el: HTMLButtonElement | null) => {
    if (el === null) chipButtonsRef.current.delete(id);
    else chipButtonsRef.current.set(id, el);
  }, []);
  /** Reopen bumps this token: cleanup closes the old shell, a new one opens. */
  const [reopenToken, setReopenToken] = useState(0);
  // CS-10b: an exec target in `activity.target` ⇒ a pod shell, not a local
  // one (design-review R6 — the `terminal` kind is reused).
  const execTarget = parseExecTarget(activity.target);
  /** `Open with /bin/sh` overrides the target's shell for later reopens. */
  const [execShellChoice, setExecShellChoice] = useState<ExecShell | null>(null);
  const execShell: ExecShell =
    execTarget === null ? DEFAULT_EXEC_SHELL : (execShellChoice ?? execTarget.shell);
  /** How the exec session ended (exit-banner text); `null` for local shells. */
  const [execExit, setExecExit] = useState<{ exit: PodExecExit; shell: ExecShell } | null>(null);

  // Session lifecycle — one shell per mount (Reopen = a fresh mount cycle).
  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    let disposed = false;

    const term = new Terminal({
      cursorBlink: true,
      theme: themeFromTokens(),
      // OSC 8 hyperlinks from untrusted output are never opened in 10a.
      linkHandler: { activate: () => undefined },
      // CS-H7: `registerDecoration` (chips) is a proposed API in xterm 6 and
      // throws without this. It only unlocks APIs for our own code.
      allowProposedApi: true,
      ...monoFont(host),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    try {
      fit.fit();
    } catch {
      // Hidden/zero-size host — keep the 80×24 default until it is shown.
    }
    const cols = term.cols > 0 ? term.cols : 80;
    const rows = term.rows > 0 ? term.rows : 24;
    termRef.current = term;
    fitRef.current = fit;
    stateRef.current = INITIAL_TERMINAL_STATE;
    setState(INITIAL_TERMINAL_STATE);
    setExecExit(null);
    pendingAckRef.current = 0;
    renderChipsRef.current = [];
    setRenderChips([]);

    // CS-30 chip/link layer (design D4/D5/D6, §8 S1–S3). Feature-detect the
    // xterm APIs so hosts without them (older fakes/tests) keep working.
    const chipCapable =
      typeof term.registerMarker === "function" &&
      typeof term.registerDecoration === "function" &&
      "buffer" in term;
    const linkCapable = typeof term.registerLinkProvider === "function" && "buffer" in term;
    const liveChips: LiveChip[] = [];
    /** Detected intents by event id (for CommandFinished); bounded. */
    const detectedIntents = new Map<number, DetectedIntent>();
    /** The latest finished `get` whose output may be linkified (D6). */
    let linkIntent: DetectedIntent | null = null;
    /** Hooks for the most recent queued write (marker lands on its row). */
    let latestWriteHooks: Array<() => void> | null = null;

    const syncChips = (): void => {
      const next = liveChips.map((entry) => ({
        chip: entry.chip,
        intentLabel: entry.intentLabel,
        element: entry.element,
      }));
      renderChipsRef.current = next;
      setRenderChips(next);
    };

    const removeChip = (entry: LiveChip): void => {
      const i = liveChips.indexOf(entry);
      if (i >= 0) liveChips.splice(i, 1);
      entry.decoration?.dispose();
      syncChips();
    };

    /** Register a chip for a detected command — on the command's own row. */
    const registerChip = (id: number, intent: DetectedIntent): void => {
      if (disposed || !chipCapable) return;
      const chip = chipFor(intent, stateRef.current.pin, chipPropsRef.current.pinnedNamespace ?? null, id);
      if (chip === null) return; // pin not applied (D5)
      if (term.buffer.active.type !== "normal") return; // S3: never in vim/k9s/less
      const marker = term.registerMarker(-1);
      if (marker.line < 0) return; // above the buffer top — nothing to anchor
      const entry: LiveChip = { chip, intentLabel: intent.label, marker, decoration: null, element: null };
      liveChips.push(entry);
      marker.onDispose(() => {
        removeChip(entry);
      });
      if (liveChips.length > CHIP_MAX) {
        // Oldest first (S2): disposing its marker removes chip + decoration.
        liveChips[0].marker.dispose();
      }
      const decoration = term.registerDecoration({
        marker,
        anchor: "right",
        width: chip.label.length + 2,
        height: 1,
      });
      if (decoration === undefined) return;
      entry.decoration = decoration;
      decoration.onRender((el) => {
        entry.element = el;
        syncChips();
      });
      decoration.onDispose(() => {
        entry.element = null;
        syncChips();
      });
    };

    // Links (D6): whole-buffer scan of the last LINKIFY_MAX_ROWS rows, gated
    // by the live cache; dropped on resize/reflow (S5, accepted).
    const provideLinks = (y: number, callback: (links: ILink[] | undefined) => void): void => {
      const intent = linkIntent;
      const known = chipPropsRef.current.knownNames;
      if (intent === null || known === undefined || term.buffer.active.type !== "normal") {
        callback(undefined);
        return;
      }
      const buffer = term.buffer.active;
      const start = Math.max(0, buffer.length - LINKIFY_MAX_ROWS);
      const rows: string[] = [];
      for (let i = start; i < buffer.length; i += 1) {
        rows.push(buffer.getLine(i)?.translateToString(true) ?? "");
      }
      const ranges = findLinks(rows, intent, known, chipPropsRef.current.pinnedNamespace ?? null);
      const links: ILink[] = [];
      for (const range of ranges) {
        if (start + range.row !== y - 1) continue; // xterm lines are 1-based
        const { name, namespace, startCol, endCol } = range;
        links.push({
          range: { start: { x: startCol + 1, y }, end: { x: endCol, y } },
          text: name,
          activate: (event) => {
            // Plain click keeps normal text selection; only Ctrl/Cmd opens.
            if (!event.ctrlKey && !event.metaKey) return;
            chipPropsRef.current.onOpenObject?.({ resource: intent.resource, namespace, name });
          },
        });
      }
      callback(links.length > 0 ? links : undefined);
    };
    const linkProviderHandle = linkCapable ? term.registerLinkProvider({ provideLinks }) : null;
    const resizeHandler = term.onResize(() => {
      linkIntent = null; // reflow invalidates the scanned ranges (S5)
    });

    // Keystrokes → shell (write failures are dropped — the session may be gone).
    const dataHandler = term.onData((data) => {
      void sessionRef.current?.write(data).catch(() => undefined);
    });

    /** Return credit (or hold it until the session id is known). */
    const sendAck = (bytes: number): void => {
      if (disposed) return;
      const session = sessionRef.current;
      if (session !== null) void session.ack(bytes).catch(() => undefined);
      else pendingAckRef.current += bytes;
    };

    /** A chip/link hook must never break output or credit (CS-H7). */
    const runHook = (hook: () => void): void => {
      try {
        hook();
      } catch {
        // chip not shown — the terminal keeps working
      }
    };

    const handleEvent = (e: TerminalEvent): void => {
      if (disposed) return;
      const r = reduceTerminalEvent(stateRef.current, e);
      if (r.state === stateRef.current) return; // duplicate/stale/after-exit
      stateRef.current = r.state;
      setState(r.state);
      if (r.write !== "") {
        // xterm only — never HTML. Credit is returned once xterm has PARSED
        // the bytes (writes are processed in order), so the backend window
        // bounds webview memory. A throwing write drops that ack.
        const ack = r.ack;
        const hooks: Array<() => void> = [];
        latestWriteHooks = hooks;
        try {
          term.write(r.write, () => {
            // CS-H7: this runs inside xterm's write loop, which stops for good
            // if a callback throws (every later write stays queued). Hooks
            // are best-effort; the ack is always returned.
            try {
              if (latestWriteHooks === hooks) latestWriteHooks = null;
              for (const hook of hooks) runHook(hook);
            } finally {
              if (ack > 0) sendAck(ack);
            }
          });
        } catch {
          // write discarded — the credit is not returned
          if (latestWriteHooks === hooks) latestWriteHooks = null;
        }
      } else if (r.ack > 0) {
        sendAck(r.ack);
      }
      if (e.type === "detected") {
        linkIntent = null; // CS-H3 H3-10: a new command invalidates the old links
        // CS-30 D10: Output(prefix) → Detected → Output(rest). Anchor the
        // chip in the prefix write's callback so the marker lands on the
        // command row; register now when no write is pending.
        detectedIntents.set(e.id, e.intent);
        if (detectedIntents.size > CHIP_MAX) {
          const oldest = detectedIntents.keys().next().value;
          if (oldest !== undefined) detectedIntents.delete(oldest);
        }
        const hook = () => {
          registerChip(e.id, e.intent);
        };
        if (latestWriteHooks !== null) latestWriteHooks.push(hook);
        else runHook(hook);
      } else if (e.type === "commandFinished") {
        const intent = detectedIntents.get(e.id);
        if (intent !== undefined && intent.verb === "get" && !intent.touchesSecrets) {
          linkIntent = intent; // output complete — names may be linked (D6)
        } else {
          linkIntent = null; // CS-H3 H3-10: not a linkable get
        }
      }
      if (r.state.phase === "exited") onSessionRef.current(activity.id, null);
    };

    // CS-10b: an exec target opens a pod shell (same reducer contract via
    // `toTerminalEvent`); otherwise the CS-10a local shell.
    const opening: Promise<TerminalSession | PodExecSession> =
      execTarget !== null
        ? openPodExec(
            {
              clusterId: activity.clusterId,
              namespace: execTarget.namespace,
              pod: execTarget.pod,
              container: execTarget.container,
              shell: execShell,
              cols,
              rows,
            },
            (e) => {
              if (disposed) return; // stale event from a previous cycle (Reopen)
              if (e.type === "exit") setExecExit({ exit: e.exit, shell: execShell });
              handleEvent(toTerminalEvent(e));
            },
          )
        : openTerminal(
            {
              contextName: activity.clusterId,
              namespace: activity.namespace === ALL_NAMESPACES ? null : activity.namespace,
              cols,
              rows,
            },
            handleEvent,
          );

    void opening
      .then((session) => {
        if (disposed) {
          // Unmounted while the open was in flight — release the shell.
          void session.close().catch(() => undefined);
          return;
        }
        sessionRef.current = session;
        // Local shells carry a pin; exec sessions have none (no overlay).
        if ("pin" in session && stateRef.current.pin === null) {
          stateRef.current = { ...stateRef.current, pin: session.pin };
          setState(stateRef.current);
        }
        onSessionRef.current(activity.id, session.sessionId);
        if (pendingAckRef.current > 0) {
          void session.ack(pendingAckRef.current).catch(() => undefined);
          pendingAckRef.current = 0;
        }
        if (visibleRef.current) term.focus();
      })
      .catch((err: unknown) => {
        if (disposed) return;
        const message = execTarget !== null ? execOpenErrorText(err) : openErrorMessage(err);
        stateRef.current = { ...stateRef.current, phase: "failed", error: message };
        setState(stateRef.current);
      });

    return () => {
      disposed = true;
      dataHandler.dispose();
      resizeHandler.dispose();
      linkProviderHandle?.dispose();
      // CS-30: disposing each marker removes its decoration + chip node.
      for (const entry of [...liveChips]) entry.marker.dispose();
      liveChips.length = 0;
      const session = sessionRef.current;
      sessionRef.current = null;
      if (session !== null) void session.close().catch(() => undefined);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [activity.id, activity.clusterId, activity.namespace, activity.target, reopenToken, execShell]);

  // CS-30 Q23: a `focusChipToken` bump focuses the LAST chip (no-op when
  // none). Esc on the chip itself returns focus to the terminal.
  useEffect(() => {
    if (focusChipToken === undefined || focusChipToken === lastFocusTokenRef.current) return;
    lastFocusTokenRef.current = focusChipToken;
    const chips = renderChipsRef.current;
    const last = chips[chips.length - 1];
    if (last === undefined) return;
    chipButtonsRef.current.get(last.chip.id)?.focus();
  }, [focusChipToken]);

  // Showing the terminal again ⇒ refit + resize (never close/dispose).
  useEffect(() => {
    if (!visible) return;
    const term = termRef.current;
    const fit = fitRef.current;
    if (term === null || fit === null) return;
    try {
      fit.fit();
    } catch {
      return;
    }
    const session = sessionRef.current;
    if (session !== null && term.cols > 0 && term.rows > 0) {
      void session.resize(term.cols, term.rows).catch(() => undefined);
    }
    term.focus();
  }, [visible]);

  // Host resize ⇒ refit + resize (guarded: jsdom has no ResizeObserver).
  useEffect(() => {
    const host = hostRef.current;
    if (host === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!visibleRef.current) return;
      const term = termRef.current;
      const fit = fitRef.current;
      if (term === null || fit === null) return;
      try {
        fit.fit();
      } catch {
        return;
      }
      const session = sessionRef.current;
      if (session !== null && term.cols > 0 && term.rows > 0) {
        void session.resize(term.cols, term.rows).catch(() => undefined);
      }
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  // Theme flip while open ⇒ rebuild the xterm theme from the tokens.
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      const term = termRef.current;
      if (term !== null && term.options !== undefined) term.options.theme = themeFromTokens();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  const banner = pinBanner(state.pin);
  // CS-10b: how a pod shell ended (null for local shells / a plain exit).
  const execExitText = execExit !== null ? execExitMessage(execExit.exit, execExit.shell) : null;
  const execOfferSh =
    execExit !== null && execExit.exit.kind === "shellNotFound" && execExit.shell === "bash";
  return (
    <section className="terminal-view" data-testid="terminal-view">
      {banner !== null && (
        <div
          role="status"
          data-testid="terminal-pin-banner"
          className={`flex items-start gap-2 border-b px-3 py-2 text-xs ${
            banner.tone === "warning" ? "border-warn/40 bg-warn/10" : "border-info/40 bg-info/10"
          }`}
        >
          <Icon
            name={banner.tone === "warning" ? "warning" : "info"}
            className={`mt-0.5 shrink-0 ${banner.tone === "warning" ? "text-warn" : "text-info"}`}
          />
          <div className="min-w-0">
            <p className={`font-medium ${banner.tone === "warning" ? "text-warn" : "text-info"}`}>
              {banner.title}
            </p>
            <p className="break-words text-fg">{banner.detail}</p>
          </div>
        </div>
      )}
      {state.error !== null && (
        <div
          role="alert"
          data-testid="terminal-error"
          className="flex items-start gap-2 border-b border-err/40 bg-err/10 px-3 py-2 text-xs"
        >
          <Icon name="warning" className="mt-0.5 shrink-0 text-err" />
          <div className="min-w-0">
            <p className="break-words text-fg">{state.error}</p>
            {state.error !== TERMINAL_NEEDS_DESKTOP && state.error !== POD_EXEC_NEEDS_DESKTOP && (
              <p className="text-muted">Close and reopen the tab to try again.</p>
            )}
          </div>
        </div>
      )}
      {state.phase === "exited" && (
        <div
          data-testid="terminal-exit-banner"
          role={execExitText !== null ? "status" : undefined}
          className={`flex items-center justify-between gap-2 border-b px-3 py-2 text-xs ${
            execExitText !== null ? "border-warn/40 bg-warn/10" : "border-border bg-panel"
          }`}
        >
          {execExitText !== null ? (
            <div className="flex min-w-0 items-start gap-2">
              <Icon name="warning" className="mt-0.5 shrink-0 text-warn" />
              <p className="break-words text-fg">{execExitText}</p>
            </div>
          ) : (
            <p className="text-fg">
              {state.exitCode === null ? "Shell exited" : `Shell exited (code ${state.exitCode})`}
            </p>
          )}
          <div className="flex shrink-0 items-center gap-2">
            {execOfferSh && (
              <button
                type="button"
                data-testid="terminal-open-sh"
                className="rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg"
                onClick={() => {
                  setExecShellChoice("sh");
                  setReopenToken((t) => t + 1);
                }}
              >
                Open with /bin/sh
              </button>
            )}
            <button
              type="button"
              data-testid="terminal-reopen"
              className="rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg"
              onClick={() => setReopenToken((t) => t + 1)}
            >
              Reopen
            </button>
          </div>
        </div>
      )}
      {execTarget === null && (
        <details data-testid="terminal-about" className="border-b border-border bg-panel px-3 py-1 text-xs">
          <summary className="cursor-pointer text-muted hover:text-fg">About terminal pinning</summary>
          <div className="flex flex-col gap-2 py-2 text-fg">
            <p>{PIN_BEST_EFFORT_NOTE}</p>
            <div>
              <p className="text-muted">kubectl config commands that still edit your kubeconfig file:</p>
              <ul className="mt-1 list-disc pl-5">
                {PIN_USER_FILE_COMMANDS.map((command) => (
                  <li key={command} className="mono break-words">
                    {command}
                  </li>
                ))}
              </ul>
            </div>
            <p>{PIN_TOOLS_NOTE}</p>
          </div>
        </details>
      )}
      <div ref={hostRef} data-testid="terminal-host" className="terminal-host" />
      {renderChips.map((entry) =>
        entry.element === null ? null : (
          <ChipDecoration
            key={entry.chip.id}
            chip={entry.chip}
            intentLabel={entry.intentLabel}
            container={entry.element}
            onNavigate={handleChipNavigate}
            onEscape={handleChipEscape}
            registerButton={registerChipButton}
          />
        ),
      )}
    </section>
  );
}

export default TerminalView;
