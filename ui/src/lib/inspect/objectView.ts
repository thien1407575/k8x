/**
 * CS-21-2c pure model of `ObjectView` (openspec/changes/cs-21-nav-inspector,
 * tasks.md "21-2c kickoff"). Frozen signatures + types by `objectView.test.ts`.
 * CS-21-2d adds `meta.uid` / `meta.ownerReferences` (stripped of control/bidi)
 * and the kind `sections` + generic spec/status trees (`objectSections.ts`).
 *
 * Every cluster string returned here is already sanitized (`sanitizeLogText`)
 * and length-capped; components render them as React text nodes only.
 */
import type { KubeEvent, ObjectView, ResourceEvents } from "../api";
import { sanitizeLogText } from "../logs/text";
import { genericSections, kindSections, sanitizeStripped, type ObjectSection, type TreeResult } from "./objectSections";

/** Max chars of one label/annotation key or value chip (ui-ux §5.2: chip 128). */
export const CHIP_MAX = 128;
/** Max events shown (feature.md 21-2c, matches backend `MAX_OBJECT_EVENTS`). */
export const OBJECT_EVENTS_MAX = 200;

export type ObjectMeta = {
  name: string;
  /** `null` for a cluster-scoped object (no `metadata.namespace`). */
  namespace: string | null;
  /** `metadata.creationTimestamp` as given, `null` when absent. */
  createdAt: string | null;
  /** `metadata.deletionTimestamp`, `null` unless terminating. */
  deletedAt: string | null;
  labels: ReadonlyArray<{ key: string; value: string }>;
  annotations: ReadonlyArray<{ key: string; value: string }>;
  finalizers: readonly string[];
  /** CS-21-2d: `metadata.uid`, `null` when absent. */
  uid: string | null;
  /** CS-21-2d: sanitized + capped `metadata.ownerReferences` (non-objects skipped). */
  ownerReferences: ReadonlyArray<{ apiVersion: string; kind: string; name: string; controller: boolean }>;
};

export type ParsedObjectView =
  | { state: "ok"; kind: string; apiVersion: string; masked: boolean; meta: ObjectMeta;
      jsonText: string;
      /** CS-21-2d kind sections (`[]` for generic kinds). */
      sections: readonly ObjectSection[];
      /** CS-21-2d conditions + spec/status trees (generic kinds only). */
      generic: { conditions: readonly string[]; spec: TreeResult | null; status: TreeResult | null };
    }
  /** `truncated === true`: `json` is empty by contract; the UI says "too large". */
  | { state: "tooLarge"; kind: string; apiVersion: string }
  /** Not truncated but `json` is not a JSON object. */
  | { state: "invalid" };

/** Max chars of a name / namespace / finalizer string (DNS subdomain bound). */
const NAME_MAX = 253;
/** Max chars of a timestamp string (RFC 3339 is far shorter). */
const TIMESTAMP_MAX = 64;

/** Sanitized + capped chip text (ui-ux §5.2: chip 128, ellipsis is CSS). */
function chipText(raw: string): string {
  const text = sanitizeLogText(raw);
  return text.length > CHIP_MAX ? text.slice(0, CHIP_MAX) : text;
}

/** Sanitized + capped plain string. */
function cappedText(raw: string, max: number): string {
  const text = sanitizeLogText(raw);
  return text.length > max ? text.slice(0, max) : text;
}

/** `metadata.labels` / `metadata.annotations` → chips; non-string values and
 *  non-record inputs are skipped. `Object.entries` only reads OWN enumerable
 *  keys, so a `__proto__` entry stays data (never a prototype write). */
function chipsOf(raw: unknown): { key: string; value: string }[] {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return [];
  const out: { key: string; value: string }[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string") continue;
    out.push({ key: chipText(key), value: chipText(value) });
  }
  return out;
}

/** CS-21-2d: `metadata.ownerReferences` → sanitized `{apiVersion, kind, name,
 *  controller}` entries. Non-object entries and entries without a string
 *  kind + name are skipped; `controller` is true only when the wire says so.
 *  Text is STRIPPED of control/bidi (not U+FFFD-replaced) so a hostile kind
 *  cannot visually reorder; `uid` of the owner is not carried (not shown). */
function ownersOf(raw: unknown): { apiVersion: string; kind: string; name: string; controller: boolean }[] {
  const out: { apiVersion: string; kind: string; name: string; controller: boolean }[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const o = entry as Record<string, unknown>;
    if (typeof o.kind !== "string" || typeof o.name !== "string" || o.kind === "" || o.name === "") continue;
    const strip = (s: string): string => {
      const t = sanitizeStripped(s);
      return t.length > NAME_MAX ? t.slice(0, NAME_MAX) : t;
    };
    out.push({
      apiVersion: typeof o.apiVersion === "string" ? strip(o.apiVersion) : "",
      kind: strip(o.kind),
      name: strip(o.name),
      controller: o.controller === true,
    });
  }
  return out;
}

export function parseObjectView(view: ObjectView): ParsedObjectView {
  // Truncated wins even if `json` is (wrongly) non-empty — by the 21-2b
  // contract (OQ4) `json` is "" then; never parse it.
  if (view.truncated) return { state: "tooLarge", kind: view.kind, apiVersion: view.apiVersion };
  let doc: unknown;
  let jsonText: string;
  try {
    doc = JSON.parse(view.json);
    // Pretty text for the <pre>; re-serialization of a deep document can
    // throw just like the parse — both mean "invalid", never a crash.
    jsonText = JSON.stringify(doc, null, 2);
  } catch {
    return { state: "invalid" };
  }
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) return { state: "invalid" };
  const record = doc as Record<string, unknown>;
  const rawMeta = record.metadata;
  if (typeof rawMeta !== "object" || rawMeta === null || Array.isArray(rawMeta)) return { state: "invalid" };
  const meta = rawMeta as Record<string, unknown>;
  // No name → nothing to show (the panel header needs it).
  if (typeof meta.name !== "string") return { state: "invalid" };
  const rawFinalizers = Array.isArray(meta.finalizers) ? meta.finalizers : [];
  return {
    state: "ok",
    kind: view.kind,
    apiVersion: view.apiVersion,
    masked: view.masked,
    meta: {
      name: cappedText(meta.name, NAME_MAX),
      namespace: typeof meta.namespace === "string" ? cappedText(meta.namespace, NAME_MAX) : null,
      createdAt: typeof meta.creationTimestamp === "string" ? cappedText(meta.creationTimestamp, TIMESTAMP_MAX) : null,
      deletedAt: typeof meta.deletionTimestamp === "string" ? cappedText(meta.deletionTimestamp, TIMESTAMP_MAX) : null,
      labels: chipsOf(meta.labels),
      annotations: chipsOf(meta.annotations),
      uid: typeof meta.uid === "string" ? cappedText(sanitizeStripped(meta.uid), NAME_MAX) : null,
      ownerReferences: ownersOf(meta.ownerReferences),
      finalizers: rawFinalizers.filter((f): f is string => typeof f === "string").map((f) => cappedText(f, NAME_MAX)),
    },
    jsonText,
    sections: kindSections(view.kind, view.apiVersion, record),
    generic: genericSections(view.kind, view.apiVersion, record),
  };
}

/** At most `OBJECT_EVENTS_MAX` events, wire order kept (newest first). */
export function capObjectEvents(r: ResourceEvents): { events: KubeEvent[]; truncated: boolean } {
  return {
    events: r.events.slice(0, OBJECT_EVENTS_MAX),
    truncated: r.truncated || r.events.length > OBJECT_EVENTS_MAX,
  };
}
