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
 * CS-H8 (Zone C, replaces the CS-30 chip): the typed text of a detected
 * navigation command is a link (pin-gated, capped at 200, never on the
 * alternate screen). Click → `onNavigate`; hover → a text-only explanation.
 * Finished `get` output gets cache-gated name links (Ctrl/Cmd+click →
 * Inspector). `focusChipToken` opens the newest command link's target.
 * Links never write to the PTY.
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Terminal, type ILink, type IMarker, type ITheme } from "@xterm/xterm";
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
import {
  chipFor,
  commandTooltip,
  stripControlChars,
  type ChipTarget,
  type TerminalChip,
} from "../../lib/terminal/detect";
import { findLinks, LINKIFY_MAX_ROWS } from "../../lib/terminal/linkify";
import { refusalText, terminalClosedNotice, type SafeRefusalReason } from "../../lib/safeCluster/refusalCopy";
import { cleanContextName, unavailableCopy } from "../../lib/terminal/unavailableCopy";
import Icon from "../icons/Icon";

export type TerminalViewProps = {
  activity: Activity;
  visible: boolean;
  onSession: (activityId: string, sessionId: string | null) => void;
  /** CS-H8: command-link click — navigation, never a PTY write. */
  onNavigate?: (target: ChipTarget) => void;
  /** CS-30: Ctrl/Cmd+click on a linked name → Inspector. `resource` is the intent token, verbatim. */
  onOpenObject?: (ref: { resource: string; namespace: string | null; name: string }) => void;
  /** CS-30: live-cache names as `ns/name`; absent ⇒ no links (D6). */
  knownNames?: ReadonlySet<string>;
  /** CS-30: the window's namespace for an unspecified `-n` (see tasks.md Q21). */
  pinnedNamespace?: string | null;
  /** CS-H8 D4: bump to open the newest command link's target (no-op when there is none). */
  focusChipToken?: number;
  /** CS-37 (37-3b): this window's cluster is safe ⇒ a closed session shows the terminal-closed notice. */
  safeCluster?: boolean;
  /** CS-37: the window's context name, named in the notice. */
  safeContext?: string | null;
  /** CS-37: opens Settings › Clusters (notice link). */
  onOpenClusters?: () => void;
};

/** CS-30: at most this many live command links per terminal (design §8 S2). */
const CHIP_MAX = 200;

/** CS-H8 D1: a command span longer than this many rows gets no link. */
const CMD_MAX_ROWS = 8;

/** A live command link: from the prompt end (OSC 133;B) to the command's last row. */
type LiveLink = { chip: TerminalChip; start: IMarker; startX: number; end: IMarker };

/** The hover explanation, at the pointer (viewport coordinates). */
type CommandTip = { text: string; x: number; y: number };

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

/** CS-37: a typed `safeCluster` refusal → static refusal copy (never `.message`); else null. */
function safeRefusalMessage(err: unknown): string | null {
  if (typeof err !== "object" || err === null || err instanceof Error) return null;
  const e = err as { kind?: unknown; contextName?: unknown; reason?: unknown };
  if (e.kind !== "safeCluster" || typeof e.contextName !== "string") return null;
  const reason: SafeRefusalReason =
    e.reason === "configInvalid" || e.reason === "unavailable" ? e.reason : "flagged";
  return refusalText(e.contextName, reason);
}

/** CS-51: the context named by a typed `safeCluster` refusal (data); else null. */
function safeRefusalContext(err: unknown): string | null {
  if (typeof err !== "object" || err === null || err instanceof Error) return null;
  const e = err as { kind?: unknown; contextName?: unknown };
  return e.kind === "safeCluster" && typeof e.contextName === "string" ? e.contextName : null;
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
  safeCluster = false,
  safeContext = null,
  onOpenClusters,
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
  /** CS-H8 D2: the hover explanation of a command link (`null` = hidden). */
  const [tip, setTip] = useState<CommandTip | null>(null);
  /** CS-H8 D4: live command links of the current session (newest last). */
  const liveLinksRef = useRef<LiveLink[]>([]);
  const lastFocusTokenRef = useRef<number | undefined>(focusChipToken);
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
  // CS-51: the unavailable card. `gated` = the effect skipped the open IPC for a
  // safe window (#55); `refusedContext` = the backend refused with a typed
  // `safeCluster` error (it stays authoritative).
  const [gated, setGated] = useState(false);
  const [refusedContext, setRefusedContext] = useState<string | null>(null);
  const safeBlocked = safeCluster && safeContext !== null;
  const safeBlockedRef = useRef(safeBlocked);
  safeBlockedRef.current = safeBlocked;
  const [pinOpen, setPinOpen] = useState(false);
  const chipRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const popoverCloseRef = useRef<HTMLButtonElement | null>(null);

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
      // CS-H7: proposed APIs (e.g. `registerDecoration`) throw without this.
      // CS-H8 uses no proposed API; kept (harmless) for the CS-H7 guard.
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
    // CS-51 #55: a safe window never calls the open IPC (the session is not open
    // yet here — a window that turns safe later keeps its running shell).
    const skipOpen = safeBlockedRef.current;
    setGated(skipOpen);
    setRefusedContext(null);
    pendingAckRef.current = 0;
    setTip(null);

    // CS-H8 command links + CS-30 name links (design D1/D2, §8 S1–S3).
    // Feature-detect the xterm APIs so hosts without them keep working.
    const markerCapable = typeof term.registerMarker === "function" && "buffer" in term;
    const linkCapable = typeof term.registerLinkProvider === "function" && "buffer" in term;
    const liveLinks: LiveLink[] = [];
    liveLinksRef.current = liveLinks;
    /** Detected intents by event id (for CommandFinished); bounded. */
    const detectedIntents = new Map<number, DetectedIntent>();
    /** The latest finished `get` whose output may be linkified (D6). */
    let linkIntent: DetectedIntent | null = null;
    /** Hooks for the most recent queued write (marker lands on its row). */
    let latestWriteHooks: Array<() => void> | null = null;
    /** D1: where the last prompt ended (OSC 133;B) — the next command's start. */
    let pendingB: { marker: IMarker; x: number } | null = null;

    // D1: record the prompt end. Never consumes the sequence (returns false).
    // A forged B only moves where a link starts — links still need a
    // backend-verified `detected` event (cosmetic only).
    const oscHandle =
      markerCapable && typeof term.parser?.registerOscHandler === "function"
        ? term.parser.registerOscHandler(133, (data) => {
            try {
              if (!disposed && data.startsWith("B")) {
                pendingB?.marker.dispose();
                pendingB = { marker: term.registerMarker(0), x: term.buffer.active.cursorX };
              }
            } catch {
              pendingB = null; // no anchor — the next command gets no link
            }
            return false;
          })
        : null;

    const removeLink = (entry: LiveLink): void => {
      const i = liveLinks.indexOf(entry);
      if (i < 0) return;
      liveLinks.splice(i, 1);
      entry.start.dispose();
      entry.end.dispose();
    };

    /** Register a command link for a detected command (fail closed, D1). */
    const registerCommandLink = (id: number, intent: DetectedIntent): void => {
      if (disposed || !markerCapable) return;
      const chip = chipFor(intent, stateRef.current.pin, chipPropsRef.current.pinnedNamespace ?? null, id);
      if (chip === null) return; // pin not applied (D5)
      if (term.buffer.active.type !== "normal") return; // S3: never in vim/k9s/less
      const b = pendingB;
      pendingB = null; // one prompt end, one command
      if (b === null) return;
      if (b.marker.isDisposed) return;
      const end = term.registerMarker(-1);
      const startRow = b.marker.line;
      if (end.line < 0 || startRow < 0 || startRow > end.line || end.line - startRow >= CMD_MAX_ROWS) {
        b.marker.dispose();
        end.dispose();
        return;
      }
      const entry: LiveLink = { chip, start: b.marker, startX: b.x, end };
      liveLinks.push(entry);
      b.marker.onDispose(() => {
        removeLink(entry);
      });
      end.onDispose(() => {
        removeLink(entry);
      });
      if (liveLinks.length > CHIP_MAX) removeLink(liveLinks[0]); // oldest first (S2)
    };

    /** D2: command links touching row `y` (1-based). */
    const commandLinksAt = (y: number): ILink[] => {
      const out: ILink[] = [];
      const buffer = term.buffer.active;
      for (const entry of liveLinks) {
        const startRow = entry.start.line;
        const endRow = entry.end.line;
        if (startRow < 0 || endRow < startRow || y - 1 < startRow || y - 1 > endRow) continue;
        const endX = buffer.getLine(endRow)?.translateToString(true).length ?? 0;
        if (endX === 0 || (startRow === endRow && endX <= entry.startX)) continue; // empty span
        const { chip } = entry;
        out.push({
          range: { start: { x: entry.startX + 1, y: startRow + 1 }, end: { x: endX, y: endRow + 1 } },
          text: stripControlChars(chip.label),
          decorations: { pointerCursor: true, underline: true },
          activate: () => {
            try {
              setTip(null);
              chipPropsRef.current.onNavigate?.(chip.target);
            } catch {
              // navigation failed — never break xterm's event loop
            }
          },
          hover: (event) => {
            try {
              setTip({ text: commandTooltip(chip), x: event.clientX, y: event.clientY });
            } catch {
              setTip(null);
            }
          },
          leave: () => {
            setTip(null);
          },
        });
      }
      return out;
    };

    /** D6: cache-gated name links in finished `get` output (Ctrl/Cmd+click). */
    const nameLinksAt = (y: number): ILink[] => {
      const intent = linkIntent;
      const known = chipPropsRef.current.knownNames;
      if (intent === null || known === undefined) return [];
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
      return links;
    };

    // Links (D2/D6): name links dropped on resize/reflow (S5, accepted);
    // command links follow their markers.
    const provideLinks = (y: number, callback: (links: ILink[] | undefined) => void): void => {
      let links: ILink[] = [];
      try {
        if (term.buffer.active.type === "normal") links = [...nameLinksAt(y), ...commandLinksAt(y)];
      } catch {
        links = []; // never throw into xterm
      }
      callback(links.length > 0 ? links : undefined);
    };
    const linkProviderHandle = linkCapable ? term.registerLinkProvider({ provideLinks }) : null;
    const resizeHandler = term.onResize(() => {
      linkIntent = null; // reflow invalidates the scanned ranges (S5)
      setTip(null);
    });
    const scrollHandler = typeof term.onScroll === "function" ? term.onScroll(() => setTip(null)) : null;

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
          registerCommandLink(e.id, e.intent);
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
    const opening: Promise<TerminalSession | PodExecSession> | null = skipOpen
      ? null
      : execTarget !== null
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
      ?.then((session) => {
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
        const refused = safeRefusalContext(err);
        if (refused !== null) setRefusedContext(refused);
        const message =
          safeRefusalMessage(err) ?? (execTarget !== null ? execOpenErrorText(err) : openErrorMessage(err));
        stateRef.current = { ...stateRef.current, phase: "failed", error: message };
        setState(stateRef.current);
      });

    return () => {
      disposed = true;
      dataHandler.dispose();
      resizeHandler.dispose();
      linkProviderHandle?.dispose();
      scrollHandler?.dispose();
      oscHandle?.dispose();
      for (const entry of [...liveLinks]) removeLink(entry);
      pendingB?.marker.dispose();
      pendingB = null;
      if (liveLinksRef.current === liveLinks) liveLinksRef.current = [];
      setTip(null);
      const session = sessionRef.current;
      sessionRef.current = null;
      if (session !== null) void session.close().catch(() => undefined);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [activity.id, activity.clusterId, activity.namespace, activity.target, reopenToken, execShell]);

  // CS-H8 D4: a `focusChipToken` bump opens the NEWEST command link's target
  // (no-op when there is none). Navigation only — never a PTY write.
  useEffect(() => {
    if (focusChipToken === undefined || focusChipToken === lastFocusTokenRef.current) return;
    lastFocusTokenRef.current = focusChipToken;
    const links = liveLinksRef.current;
    const last = links[links.length - 1];
    if (last === undefined) return;
    chipPropsRef.current.onNavigate?.(last.chip.target);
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

  // CS-51: the window stopped being safe while the open was skipped ⇒ open now.
  useEffect(() => {
    if (!safeBlocked && gated) setReopenToken((t) => t + 1);
  }, [safeBlocked, gated]);

  // CS-51: pin popover — outside mousedown closes it; focus moves in on open.
  useEffect(() => {
    if (!pinOpen) return;
    popoverCloseRef.current?.focus();
    const onDown = (e: MouseEvent): void => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (popoverRef.current?.contains(target) === true || chipRef.current?.contains(target) === true) return;
      setPinOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [pinOpen]);

  const closePopover = (): void => {
    setPinOpen(false);
    chipRef.current?.focus();
  };

  const banner = pinBanner(state.pin);
  const unavailable: { reason: "browser" } | { reason: "safe"; context: string } | null =
    refusedContext !== null
      ? { reason: "safe", context: refusedContext }
      : gated && safeContext !== null
        ? { reason: "safe", context: safeContext }
        : state.phase === "failed" &&
            (state.error === TERMINAL_NEEDS_DESKTOP || state.error === POD_EXEC_NEEDS_DESKTOP)
          ? { reason: "browser" }
          : null;
  const copy = unavailable !== null ? unavailableCopy(unavailable.reason) : null;
  const pinLost = state.pin !== null && state.pin.state !== "applied";
  const nsLabel = activity.namespace === ALL_NAMESPACES ? "all namespaces" : cleanContextName(activity.namespace);
  // CS-10b: how a pod shell ended (null for local shells / a plain exit).
  const execExitText = execExit !== null ? execExitMessage(execExit.exit, execExit.shell) : null;
  const execOfferSh =
    execExit !== null && execExit.exit.kind === "shellNotFound" && execExit.shell === "bash";
  return (
    <section className="terminal-view" data-testid="terminal-view">
      {unavailable === null && banner !== null && (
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
      {unavailable === null && state.error !== null && (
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
      {state.phase === "exited" && safeCluster && safeContext !== null && (
        <div
          data-testid="terminal-safe-notice"
          role="status"
          className="flex items-center justify-between gap-2 border-b border-info/40 bg-panel px-3 py-2 text-xs"
        >
          <p className="break-words text-fg">{terminalClosedNotice(safeContext)}</p>
          {onOpenClusters !== undefined && (
            <button
              type="button"
              data-testid="terminal-safe-notice-link"
              onClick={onOpenClusters}
              className="shrink-0 text-accent underline hover:text-fg"
            >
              Open settings
            </button>
          )}
        </div>
      )}
      {state.phase === "exited" && !(safeCluster && safeContext !== null) && (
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
      {unavailable === null && (
        <div
          data-testid="terminal-header"
          className="relative flex items-center gap-2 border-b border-border bg-panel px-3 py-1 text-xs"
        >
          <p className="min-w-0 truncate text-fg">
            {execTarget === null
              ? `Local shell · namespace ${nsLabel}`
              : `exec · ${cleanContextName(execTarget.pod)}/${cleanContextName(execTarget.container)}`}
          </p>
          <span className="flex-1" />
          {execTarget === null && (
            <button
              ref={chipRef}
              type="button"
              data-testid="terminal-pin-chip"
              data-state={pinLost ? "lost" : "applied"}
              aria-label={pinLost ? "Pin lost — details" : `Pinned to namespace ${nsLabel} — details`}
              aria-haspopup="dialog"
              aria-expanded={pinOpen}
              onClick={() => setPinOpen((open) => !open)}
              className={`inline-flex min-h-6 items-center gap-1 rounded border px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                pinLost ? "border-warn/40 bg-warn/10 text-warn" : "border-border bg-bg text-muted hover:text-fg"
              }`}
            >
              <Icon name="pin" />
              <span>{pinLost ? "Pin lost" : `Pinned: ${nsLabel}`}</span>
            </button>
          )}
          {execTarget === null && pinOpen && (
            <div
              ref={popoverRef}
              role="dialog"
              aria-label="About the context pin"
              data-testid="terminal-pin-popover"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  closePopover();
                }
              }}
              className="absolute right-3 top-full z-40 mt-1 flex w-96 max-w-[90vw] flex-col gap-2 rounded border border-border bg-panel p-3 text-xs text-fg shadow"
            >
              <div className="flex items-start justify-between gap-2">
                <dl className="min-w-0 break-words">
                  <div>
                    <dt className="inline text-muted">Context: </dt>
                    <dd className="inline">{cleanContextName(activity.clusterId)}</dd>
                  </div>
                  <div>
                    <dt className="inline text-muted">Namespace: </dt>
                    <dd className="inline">{nsLabel}</dd>
                  </div>
                  <div>
                    <dt className="inline text-muted">Status: </dt>
                    <dd className="inline">{pinLost ? "Lost" : "Applied"}</dd>
                  </div>
                </dl>
                <button
                  ref={popoverCloseRef}
                  type="button"
                  aria-label="Close"
                  title="Close"
                  onClick={closePopover}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <Icon name="close" />
                </button>
              </div>
              <p>{PIN_BEST_EFFORT_NOTE}</p>
              <details>
                <summary className="cursor-pointer text-muted hover:text-fg">
                  kubectl config commands that still edit your kubeconfig file
                </summary>
                <ul className="mt-1 list-disc pl-5">
                  {PIN_USER_FILE_COMMANDS.map((command) => (
                    <li key={command} className="mono break-words">
                      {command}
                    </li>
                  ))}
                </ul>
              </details>
              <p>{PIN_TOOLS_NOTE}</p>
            </div>
          )}
        </div>
      )}
      {unavailable !== null && copy !== null && (
        <div
          data-testid="terminal-unavailable"
          data-reason={unavailable.reason}
          role="status"
          className="terminal-unavailable"
        >
          <div className="flex max-w-md flex-col items-center gap-2 px-6 text-center text-xs">
            <Icon
              name={unavailable.reason === "browser" ? "no-desktop" : "lock"}
              className="text-muted"
            />
            <p data-testid="terminal-unavailable-title" className="text-sm font-medium text-fg">
              {copy.title}
            </p>
            {unavailable.reason === "safe" && (
              <p className="break-words text-fg">{cleanContextName(unavailable.context)}</p>
            )}
            <p className="text-fg">{copy.body}</p>
            <p className="text-muted">{copy.hint}</p>
            {unavailable.reason === "safe" && onOpenClusters !== undefined && copy.action !== null && (
              <button
                type="button"
                data-testid="terminal-unavailable-action"
                onClick={onOpenClusters}
                className="mt-1 rounded border border-border bg-panel px-3 py-1 text-fg outline-none hover:border-border2 focus-visible:ring-2 focus-visible:ring-accent"
              >
                {copy.action}
              </button>
            )}
          </div>
        </div>
      )}
      <div
        ref={hostRef}
        data-testid="terminal-host"
        className="terminal-host"
        hidden={unavailable !== null}
      />
      {tip !== null && (
        <div
          role="tooltip"
          data-testid="terminal-command-tip"
          className="pointer-events-none fixed z-50 max-w-md rounded border border-border bg-panel px-2 py-1 text-xs text-fg shadow"
          style={{ left: tip.x + 12, top: tip.y + 16 }}
        >
          {tip.text}
        </div>
      )}
    </section>
  );
}

export default TerminalView;
