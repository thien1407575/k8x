/**
 * CS-H4 H4-13 - static copy for IPC errors. Maps the `kind` (and the numeric
 * `code` of `k8s`) to a fixed string. It never reads `.message`, `.path`,
 * `reason` or `hint`: all of those can carry server or child-process text.
 */
import { refusalText, type SafeRefusalReason } from "./safeCluster/refusalCopy";

export type IpcErrorScope = "topology" | "batch" | "helm";

const GENERIC = "Request failed.";
const HELM_GENERIC = "Helm request failed.";

/**
 * CS-35 (35-1, ui-ux section 8): list-level 403 copy. Static; `what` is the kind label
 * (never server text). A forbidden list has no Retry: retrying cannot grant access (P18).
 */
export function forbiddenListCopy(what: string): string {
  return `You cannot list ${what}. Ask an admin for the list permission or choose other namespaces.`;
}

function fallback(scope: IpcErrorScope): string {
  return scope === "helm" ? HELM_GENERIC : GENERIC;
}

function k8sCopy(code: unknown, scope: IpcErrorScope): string {
  if (typeof code !== "number" || !Number.isFinite(code)) return fallback(scope);
  if (code === 401 || code === 403) return "Access denied — check your permissions.";
  if (code === 404) return "Not found.";
  if (code === 408 || code === 504) return "The request timed out.";
  if (code === 429) return "Too many requests — retry shortly.";
  if (code >= 500) return "The cluster API returned an error.";
  return fallback(scope);
}

function invalidCopy(scope: IpcErrorScope): string {
  switch (scope) {
    case "batch":
      return "The request was rejected as invalid — run the dry-run again.";
    case "topology":
      return "The topology request was rejected.";
    case "helm":
      return "The Helm request was rejected — review the change again.";
  }
}

/** CS-37: `safeCluster` -> static refusal copy from `contextName` + `reason` only (never `.message`). */
function safeCopy(e: { contextName?: unknown; reason?: unknown }): string {
  if (typeof e.contextName !== "string") return GENERIC;
  const reason: SafeRefusalReason =
    e.reason === "configInvalid" || e.reason === "unavailable" ? e.reason : "flagged";
  return refusalText(e.contextName, reason);
}

export function ipcErrorCopy(err: unknown, scope: IpcErrorScope): string {
  if (typeof err !== "object" || err === null || err instanceof Error) return fallback(scope);
  const e = err as { kind?: unknown; code?: unknown };
  switch (e.kind) {
    case "k8s":
      return k8sCopy(e.code, scope);
    case "invalid":
      return invalidCopy(scope);
    case "notFound":
      return "The cluster is not connected.";
    case "auth":
      return "Authentication failed — reconnect to the cluster.";
    case "cancelled":
      return "The request was cancelled.";
    case "safeCluster":
      return safeCopy(e as { contextName?: unknown; reason?: unknown });
    default:
      return fallback(scope);
  }
}
