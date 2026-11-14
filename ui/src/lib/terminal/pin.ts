/**
 * Pin banner + "About terminal pinning" copy (CS-10a, Zone C, pure; MUST
 * 8/10). Frozen copy: openspec/changes/cs-10a-local-shell/design.md §4
 * (banner table). The pin is BEST-EFFORT — copy never says the terminal
 * is isolated/sandboxed. The switched context is untrusted read-back data:
 * it goes into `detail` as plain text and is rendered by React as text.
 */
import type { TerminalPin } from "./ipc";

export type PinBanner = { tone: "warning" | "info"; title: string; detail: string };

/** About copy: what the pin does and does not guarantee (MUST 10). */
export const PIN_BEST_EFFORT_NOTE =
  "The context pin is best-effort: k8x points this shell's KUBECONFIG at a temporary overlay file so kubectl starts on the tab's pinned context and namespace. Commands you run in this terminal never change the window's context, and the pin can be lost — the banner above tells you when that happens.";

/**
 * `kubectl config` commands that still edit the user's kubeconfig file when
 * they name an entry defined there (verified table, feature.md §3).
 * `unset current-context` writes nothing new but DROPS the pin (design
 * review ruling 3) — it is listed with the file-editing commands.
 */
export const PIN_USER_FILE_COMMANDS: readonly string[] = [
  "kubectl config set-context (on a context defined in your file)",
  "kubectl config set-credentials (on a user defined in your file)",
  "kubectl config rename-context",
  "kubectl config unset current-context — drops the pin",
];

/** Which tools follow the pin; what is verified vs expected vs untested. */
export const PIN_TOOLS_NOTE =
  "kubectl is verified to follow the pin; helm and k9s are expected to work. Other clients (for example the Python client) are untested. kubectx fails closed with multiple kubeconfig files. Credentials you type with set-credentials stay in the temporary overlay until the session ends and may be captured by backups.";

/** `applied` / `null` ⇒ `null` (no banner). Frozen copy: design.md §4. */
export function pinBanner(status: TerminalPin | null): PinBanner | null {
  if (status === null || status.state === "applied") return null;
  if (status.state === "notApplied") {
    // Only WslShell exists in 10a (not reachable from the UI today).
    return {
      tone: "warning",
      title: "Pin not applied",
      detail: "WSL shells do not inherit KUBECONFIG — this terminal uses WSL's own kubeconfig.",
    };
  }
  const reason = status.reason;
  switch (reason.kind) {
    case "overlayRemoved":
      return {
        tone: "warning",
        title: "Pin lost",
        detail: "The pinned kubeconfig overlay was removed — kubectl now uses your default context.",
      };
    case "overlayUnreadable":
      return {
        tone: "warning",
        title: "Pin lost",
        detail: "The pinned kubeconfig overlay was changed and can no longer be read.",
      };
    case "currentContextEmpty":
      return {
        tone: "warning",
        title: "Pin lost",
        detail: "current-context was unset in this terminal — kubectl falls back to your kubeconfig.",
      };
    case "switched":
      // `reason.context` is untrusted text — plain string, React renders it
      // as a text node (never HTML).
      return {
        tone: "info",
        title: "Context changed in terminal",
        detail: `This terminal now uses ${reason.context} (namespace ${reason.namespace ?? "from your kubeconfig"}). The window context is unchanged.`,
      };
  }
}
