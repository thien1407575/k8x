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
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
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
import type { ExecShell } from "../../lib/bindings";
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
import type { ChipTarget } from "../../lib/terminal/detect";
import Icon from "../icons/Icon";

export type TerminalViewProps = {
  activity: Activity;
  visible: boolean;
  onSession: (activityId: string, sessionId: string | null) => void;
  /** CS-30 (type only until 30-3 pass 2): chip click / Enter / Space — navigation, never a PTY write. */
  onNavigate?: (target: ChipTarget) => void;
  /** CS-30 (type only): Ctrl/Cmd+click on a linked name → Inspector. `resource` is the intent token, verbatim. */
  onOpenObject?: (ref: { resource: string; namespace: string | null; name: string }) => void;
  /** CS-30 (type only): live-cache names as `ns/name`; absent ⇒ no links (D6). */
  knownNames?: ReadonlySet<string>;
  /** CS-30 (type only): the window's namespace for an unspecified `-n` (see tasks.md Q21). */
  pinnedNamespace?: string | null;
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

export function TerminalView({ activity, visible, onSession }: TerminalViewProps): ReactElement {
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
  const [state, setState] = useState<TerminalState>(INITIAL_TERMINAL_STATE);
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
        try {
          term.write(r.write, () => {
            if (ack > 0) sendAck(ack);
          });
        } catch {
          // write discarded — the credit is not returned
        }
      } else if (r.ack > 0) {
        sendAck(r.ack);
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
      const session = sessionRef.current;
      sessionRef.current = null;
      if (session !== null) void session.close().catch(() => undefined);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [activity.id, activity.clusterId, activity.namespace, activity.target, reopenToken, execShell]);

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
    </section>
  );
}

export default TerminalView;
