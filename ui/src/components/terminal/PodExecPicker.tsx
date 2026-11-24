/**
 * PodExecPicker (CS-10b-2, Zone C) — the container + shell picker popover
 * (ui-ux.md §2.1/§3/§5/§6; design-review R5). Pure UI: containers come in
 * as props (`api.podContainers` → `resource_pod_containers`), the choice
 * goes out through `onConfirm` — the picker never calls IPC itself.
 *
 * - non-modal `role="dialog"` (App renders it through a portal, anchored to
 *   the trigger); focus lands on the first checked container radio;
 * - container radios: MAIN containers only, spec order, default preselected
 *   (`execContainers`); init/ephemeral are never listed (DECISIONS #37);
 * - shell radios: `/bin/sh` default, `/bin/bash` only when explicitly picked
 *   (no automatic fallback chain — design §2);
 * - `Enter` = Open shell, `Esc` = Cancel; no main container ⇒ the R5 notice
 *   and a disabled Open shell;
 * - pod/container names are cluster data → React text nodes only, never
 *   HTML; the heading truncates with the full name in `title`/`aria-label`
 *   (checklist 1, design-review R4).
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
import type { PodContainers } from "../../lib/api";
import type { ExecShell } from "../../lib/bindings";
import { DEFAULT_EXEC_SHELL, execContainers } from "../../lib/terminal/podExec";
import { SAFE_DISABLED_CLASS, SafeReason, useSafeNudge } from "../mutation/ResourceActions";

export type PodExecChoice = { container: string; shell: ExecShell };

export type PodExecPickerProps = {
  namespace: string;
  pod: string;
  containers: PodContainers;
  onConfirm: (choice: PodExecChoice) => void;
  onCancel: () => void;
  /** CS-37 (37-3b): safe cluster ⇒ Open shell disabled with the reason; no shell can be opened. */
  safeCluster?: boolean;
  /** CS-37: opens Settings › Clusters (reason line link). */
  onOpenClusters?: () => void;
};

/** R5 (design-review): the exact empty notice — names the next action. */
const NO_CONTAINER_NOTICE =
  "This pod has no container you can open a shell in. Init and ephemeral containers can't be opened — choose another pod.";

/** ui-ux §2.1 (proposal): static hint under the shell group. */
const SHELL_HINT = "bash is not installed in every image; if it is missing you can reopen with /bin/sh.";

const RADIO_LABEL = "flex min-w-0 items-center gap-2 text-fg";
const NEUTRAL_BUTTON = "rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg";

export default function PodExecPicker({
  namespace,
  pod,
  containers,
  onConfirm,
  onCancel,
  safeCluster = false,
  onOpenClusters,
}: PodExecPickerProps): ReactElement {
  const { nudge, live } = useSafeNudge();
  const { names, defaultName } = useMemo(() => execContainers(containers), [containers]);
  const [container, setContainer] = useState<string | null>(defaultName);
  const [shell, setShell] = useState<ExecShell>(DEFAULT_EXEC_SHELL);
  const defaultRadioRef = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  // Focus target (ui-ux §5/§6): the first checked container radio; with no
  // main container there is nothing to pick — focus Cancel instead.
  useEffect(() => {
    if (defaultRadioRef.current !== null) defaultRadioRef.current.focus();
    else cancelRef.current?.focus();
  }, []);

  const confirm = (): void => {
    if (safeCluster) {
      nudge();
      return;
    }
    if (container === null || !names.includes(container)) return;
    onConfirm({ container, shell });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
      return;
    }
    // Enter = Open shell — except on a button (its native click owns Enter).
    if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      confirm();
    }
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    confirm();
  };

  return (
    <div
      role="dialog"
      aria-label={`Shell in ${pod}`}
      data-testid="pod-exec-picker"
      onKeyDown={onKeyDown}
      className="w-80 rounded border border-border bg-panel p-3 text-xs shadow-lg"
    >
      <h2 className="mono truncate text-sm font-semibold text-fg" title={pod}>
        Shell in {pod}
      </h2>
      <p className="mono truncate text-muted" title={namespace}>
        {namespace}
      </p>
      <form onSubmit={onSubmit} className="mt-2 flex flex-col gap-3">
        {names.length === 0 ? (
          <p role="status" className="break-words text-warn">
            {NO_CONTAINER_NOTICE}
          </p>
        ) : (
          <div className="flex flex-col gap-1">
            <p id="pod-exec-container-label" className="font-medium text-muted">
              Container
            </p>
            <div
              role="radiogroup"
              aria-labelledby="pod-exec-container-label"
              className="flex flex-col gap-1"
            >
              {names.map((name) => (
                <label key={name} className={RADIO_LABEL}>
                  <input
                    type="radio"
                    name="pod-exec-container"
                    value={name}
                    checked={container === name}
                    onChange={() => setContainer(name)}
                    ref={name === defaultName ? defaultRadioRef : undefined}
                  />
                  <span className="mono min-w-0 break-words">{name}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <p id="pod-exec-shell-label" className="font-medium text-muted">
            Shell
          </p>
          <div
            role="radiogroup"
            aria-labelledby="pod-exec-shell-label"
            aria-describedby="pod-exec-shell-hint"
            className="flex flex-col gap-1"
          >
            <label className={RADIO_LABEL}>
              <input
                type="radio"
                name="pod-exec-shell"
                value="sh"
                checked={shell === "sh"}
                onChange={() => setShell("sh")}
              />
              <span className="mono">/bin/sh</span>
              <span className="text-muted">(default)</span>
            </label>
            <label className={RADIO_LABEL}>
              <input
                type="radio"
                name="pod-exec-shell"
                value="bash"
                checked={shell === "bash"}
                onChange={() => setShell("bash")}
              />
              <span className="mono">/bin/bash</span>
            </label>
          </div>
          <p id="pod-exec-shell-hint" className="break-words text-muted">
            {SHELL_HINT}
          </p>
        </div>
        {safeCluster && (
          <div>
            <SafeReason id="pod-exec-safe-reason" onOpenClusters={onOpenClusters} />
            {live}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" ref={cancelRef} onClick={onCancel} className={NEUTRAL_BUTTON}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={names.length === 0}
            aria-disabled={safeCluster ? true : undefined}
            aria-describedby={safeCluster ? "pod-exec-safe-reason" : undefined}
            className={`rounded border border-accent/40 bg-accent/10 px-3 py-1 text-accent hover:bg-accent/20 disabled:opacity-50 ${
              safeCluster ? SAFE_DISABLED_CLASS : ""
            }`}
          >
            Open shell
          </button>
        </div>
      </form>
    </div>
  );
}
