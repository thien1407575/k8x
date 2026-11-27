/**
 * CS-51 (51-2): copy for the terminal "unavailable" card (design.md section 3,
 * frozen by TerminalView.cs51.test.tsx). Pure strings; the cluster name is
 * data and is rendered by the caller as a separate text node.
 */

export type UnavailableReason = "browser" | "safe";

export type UnavailableCopy = {
  title: string;
  body: string;
  hint: string;
  /** Primary action label (safe only). */
  action: string | null;
};

export const BROWSER_UNAVAILABLE_TITLE = "Terminal needs the k8x desktop app";
export const BROWSER_UNAVAILABLE_BODY =
  "This browser demo cannot start a shell on your machine. Nothing was started.";
export const BROWSER_UNAVAILABLE_HINT = "You can still browse resources, read logs and view YAML here.";

export const SAFE_UNAVAILABLE_TITLE = "Terminal is blocked on this cluster";
export const SAFE_UNAVAILABLE_BODY =
  "Shells and terminals can run any command, so k8x does not open them on a safe cluster. Nothing was started.";
export const SAFE_UNAVAILABLE_HINT =
  "Browsing, logs and YAML view still work. To allow a terminal, remove this cluster from the safe list in settings.";
export const SAFE_UNAVAILABLE_ACTION = "Open safe cluster settings";

const MAX_NAME_CHARS = 120;

function isControl(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return c <= 0x1f || (c >= 0x7f && c <= 0x9f);
}

/** Context names are data: drop control characters, trim, cap at 120 chars. */
export function cleanContextName(name: string): string {
  const stripped = Array.from(name)
    .filter((ch) => !isControl(ch))
    .join("")
    .trim();
  const chars = Array.from(stripped);
  return chars.length > MAX_NAME_CHARS ? `${chars.slice(0, MAX_NAME_CHARS).join("")}…` : stripped;
}

export function unavailableCopy(reason: UnavailableReason): UnavailableCopy {
  if (reason === "browser") {
    return {
      title: BROWSER_UNAVAILABLE_TITLE,
      body: BROWSER_UNAVAILABLE_BODY,
      hint: BROWSER_UNAVAILABLE_HINT,
      action: null,
    };
  }
  return {
    title: SAFE_UNAVAILABLE_TITLE,
    body: SAFE_UNAVAILABLE_BODY,
    hint: SAFE_UNAVAILABLE_HINT,
    action: SAFE_UNAVAILABLE_ACTION,
  };
}
