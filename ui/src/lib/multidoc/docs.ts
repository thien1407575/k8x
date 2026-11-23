/**
 * CS-33 slice 33-3c - pure helpers for the apply-documents view (ui-ux.md
 * section 4). Chips are icon + text (never colour alone); reasons are STATIC
 * copy keyed by the Rust token, never server text.
 */
import type { IconName } from "../../components/icons/Icon";
import type { BatchDryRun, DocApplyOutcome, DocDryRun, DocFailReason, DocInvalidReason } from "../bindings";

/** At most this many documents are listed (ui-ux section 4). */
export const MAX_DOCS_SHOWN = 50;

export type ChipTone = "ok" | "warn" | "bad" | "muted";
export interface Chip {
  tone: ChipTone;
  icon: IconName;
  text: string;
}

const REASONS: Record<DocInvalidReason | DocFailReason, string> = {
  parse: "not valid YAML",
  missingApiVersion: "apiVersion missing",
  missingKind: "kind missing",
  missingName: "metadata.name missing",
  generateName: "generateName without name",
  invalidName: "invalid name",
  invalidNamespace: "invalid namespace",
  secret: "view-only",
  unknownKind: "unknown kind",
  clusterScopedHasNamespace: "cluster-scoped kind has a namespace",
  verbNotAllowed: "operation not allowed",
  duplicate: "duplicate document",
  unresolved: "kind no longer resolvable",
  forbidden: "forbidden",
  notFound: "not found",
  timeout: "timed out",
  tooLarge: "too large",
  server: "server error",
  unknown: "unknown error",
};

export function reasonText(r: DocInvalidReason | DocFailReason): string {
  return REASONS[r] ?? "unknown error";
}

const ICON_OK: IconName = "check";
const ICON_MUTED: IconName = "pending";
const ICON_BAD: IconName = "error";
const ICON_WARN: IconName = "warning";

const conflictText = (n: number): string => `conflict (${n} ${n === 1 ? "field" : "fields"})`;

export function chipOf(o: DocDryRun | DocApplyOutcome): Chip {
  switch (o.state) {
    case "ready":
      return { tone: "ok", icon: ICON_OK, text: `ready · ${o.created ? "created" : o.changed ? "changed" : "unchanged"}` };
    case "deferred":
      return { tone: "muted", icon: ICON_MUTED, text: "deferred" };
    case "invalid":
      return { tone: "bad", icon: ICON_BAD, text: `invalid (${reasonText(o.reason)})` };
    case "refused":
      return { tone: "bad", icon: ICON_BAD, text: `refused (${reasonText(o.reason)})` };
    case "conflict":
      return { tone: "warn", icon: ICON_WARN, text: conflictText(o.conflicts) };
    case "applied":
      return { tone: "ok", icon: ICON_OK, text: "applied" };
    case "failed":
      return { tone: "bad", icon: ICON_BAD, text: `failed (${reasonText(o.reason)})` };
  }
}

export function docLabel(d: { index: number; kind?: string | null; name?: string | null; namespace?: string | null }): string {
  const n = d.index + 1;
  const kind = d.kind ?? null;
  const name = d.name ?? null;
  if (kind === null && name === null) return `${n} (unparsed)`;
  const ns = d.namespace ?? null;
  return `${n} ${kind ?? "?"}/${name ?? "?"}${ns !== null && ns !== "" ? ` (ns ${ns})` : ""}`;
}

/** Documents that are neither ready nor deferred (they block the apply, A8). */
export function blockingCount(b: BatchDryRun): number {
  return b.documents.filter((d) => d.outcome.state !== "ready" && d.outcome.state !== "deferred").length;
}

/** Why Apply is disabled; `null` iff the batch can be applied. */
export function gateReason(b: BatchDryRun): string | null {
  if (b.canApply) return null;
  const n = blockingCount(b);
  if (n > 0) return `${n} ${n === 1 ? "document" : "documents"} must be fixed before applying`;
  if (b.documents.length === 0) return "No documents to apply";
  return "Nothing can be applied";
}

export function applyLabel(b: BatchDryRun): string {
  return `Apply all (${b.documents.length})`;
}
