/**
 * CS-21-2d pure models for the kind-specific sections and the generic
 * spec/status tree of the object panel (openspec/changes/cs-21-nav-inspector,
 * tasks.md "21-2d kickoff"; ui-ux.md section 5.2). Signatures + constants are
 * frozen by `objectSections.test.ts`. Every returned string is sanitized +
 * capped and is rendered as a React text node only (no raw HTML, no auto-link).
 *
 * Scope (OQ-i/OQ-j rulings): built-in sections for Deployment (apps/v1),
 * Service / ConfigMap / Secret / Node (core v1) ONLY — gated on kind AND
 * apiVersion, so a CRD merely named "Service" gets none. Pods keep their own
 * `pod/<name>` + InspectorView path (no Pod section here). Extra loads
 * (Deployment conditions/ReplicaSets/Pods links, Service endpoints, printer
 * columns) are deferred to a later slice.
 */
import { sanitizeLogText } from "../logs/text";

export const TREE_MAX_DEPTH = 6;
export const TREE_MAX_NODES = 200;
export const TREE_STRING_MAX = 512;

/** Chip cap (ui-ux §5.2) — same value as `objectView.CHIP_MAX`, kept local so
 *  this module stays dependency-free of `objectView` (which imports it). */
const CHIP_MAX = 128;

/**
 * Sanitize for sections/trees/owner refs: control, bidi and invisible
 * characters are REMOVED, not replaced. `sanitizeLogText` neutralises ANSI
 * escapes and maps the control/bidi/invisible set to U+FFFD; those markers are
 * then dropped so hostile text cannot visually reorder ("k‮e" → "ke").
 * A literal U+FFFD arriving in cluster data is dropped too — inert, never
 * meaningful display text. Emoji and other astral characters survive.
 */
export function sanitizeStripped(raw: string): string {
  return sanitizeLogText(raw).replaceAll("\ufffd", "");
}

/** One row of a kind section: `value` (plain text) or `chips`. */
export type SectionRow = { label: string; value?: string; chips?: readonly string[] };

export type ObjectSection = {
  id: "deployment" | "service" | "configmap" | "secret" | "node";
  title: string;
  rows: readonly SectionRow[];
  /** Static notice text (Secret / ConfigMap), `undefined` otherwise. */
  notice?: string;
};

// ---------------------------------------------------------------------------
// Safe readers — cluster JSON is untrusted DATA; every accessor tolerates
// missing/hostile shapes (never throws, never reads prototypes).
// ---------------------------------------------------------------------------

function rec(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

/** Replica counts: a missing/non-finite count reads as 0 (kickoff pin). */
function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** Sanitized + capped plain value (row text). */
function text(raw: string): string {
  const s = sanitizeStripped(raw);
  return s.length > TREE_STRING_MAX ? s.slice(0, TREE_STRING_MAX) : s;
}

/** Sanitized + capped chip text. */
function chip(raw: string): string {
  const s = sanitizeStripped(raw);
  return s.length > CHIP_MAX ? s.slice(0, CHIP_MAX) : s;
}

/** `k=v, k=v` from a string-valued record (labels/selector); keys sorted for
 *  a deterministic display. Non-string values are skipped. */
function selectorText(v: unknown): string | null {
  const r = rec(v);
  if (r === null) return null;
  const parts: string[] = [];
  for (const key of Object.keys(r).sort()) {
    const value = str(r[key]);
    if (value !== null) parts.push(`${key}=${value}`);
  }
  return parts.length > 0 ? text(parts.join(", ")) : null;
}

/** `Type=Status` chips from a `conditions` array (Node + generic kinds). */
function conditionChips(v: unknown): string[] {
  const out: string[] = [];
  for (const c of arr(v)) {
    const r = rec(c);
    if (r === null) continue;
    const type = str(r.type);
    const status = str(r.status);
    if (type !== null && status !== null) out.push(chip(`${type}=${status}`));
  }
  return out;
}

/** Sorted, sanitized KEY NAMES of the given records — values are never read
 *  (ConfigMap/Secret show keys only; a Secret value must not appear even if
 *  the backend ever sent one unmasked). */
function keyChips(records: ReadonlyArray<Record<string, unknown> | null>): string[] {
  const keys = new Set<string>();
  for (const r of records) {
    if (r === null) continue;
    for (const key of Object.keys(r)) keys.add(chip(key));
  }
  return [...keys].sort();
}

// ---------------------------------------------------------------------------
// Kind sections
// ---------------------------------------------------------------------------

function deploymentSection(doc: Record<string, unknown>): ObjectSection {
  const spec = rec(doc.spec) ?? {};
  const status = rec(doc.status) ?? {};
  const rows: SectionRow[] = [
    {
      label: "Replicas",
      value: `${num(spec.replicas)} desired, ${num(status.updatedReplicas)} updated, ${num(status.readyReplicas)} ready, ${num(status.unavailableReplicas)} unavailable`,
    },
  ];
  const strategy = str(rec(spec.strategy)?.type);
  if (strategy !== null) rows.push({ label: "Strategy", value: text(strategy) });
  const selector = selectorText(rec(spec.selector)?.matchLabels);
  if (selector !== null) rows.push({ label: "Selector", value: selector });
  return { id: "deployment", title: "Deployment", rows };
}

function serviceSection(doc: Record<string, unknown>): ObjectSection {
  const spec = rec(doc.spec) ?? {};
  const rows: SectionRow[] = [];
  const type = str(spec.type);
  if (type !== null) rows.push({ label: "Type", value: text(type) });
  const clusterIP = str(spec.clusterIP);
  if (clusterIP !== null) rows.push({ label: "Cluster IP", value: text(clusterIP) });
  for (const p of arr(spec.ports)) {
    const port = rec(p);
    if (port === null) continue;
    const name = str(port.name);
    const protocol = str(port.protocol) ?? "TCP";
    const target = port.targetPort;
    const targetText = typeof target === "string" || typeof target === "number" ? ` → ${String(target)}` : "";
    rows.push({
      label: "Port",
      value: text(`${name !== null ? `${name} ` : ""}${num(port.port)}/${protocol}${targetText}`),
    });
  }
  const selector = selectorText(spec.selector);
  if (selector !== null) rows.push({ label: "Selector", value: selector });
  const affinity = str(spec.sessionAffinity);
  if (affinity !== null) rows.push({ label: "Session affinity", value: text(affinity) });
  return { id: "service", title: "Service", rows };
}

function configMapSection(doc: Record<string, unknown>): ObjectSection {
  return {
    id: "configmap",
    title: "ConfigMap",
    rows: [{ label: "Keys", chips: keyChips([rec(doc.data), rec(doc.binaryData)]) }],
    notice: "Read-only. Open YAML to see values.",
  };
}

function secretSection(doc: Record<string, unknown>): ObjectSection {
  const rows: SectionRow[] = [];
  const type = str(doc.type);
  if (type !== null) rows.push({ label: "Type", value: text(type) });
  rows.push({ label: "Keys", chips: keyChips([rec(doc.data), rec(doc.stringData)]) });
  return {
    id: "secret",
    title: "Secret",
    rows,
    notice: "Secret values are hidden. Only key names are shown.",
  };
}

function nodeSection(doc: Record<string, unknown>): ObjectSection {
  const spec = rec(doc.spec) ?? {};
  const status = rec(doc.status) ?? {};
  const rows: SectionRow[] = [];
  const conditions = conditionChips(status.conditions);
  if (conditions.length > 0) rows.push({ label: "Conditions", chips: conditions });
  const taints: string[] = [];
  for (const t of arr(spec.taints)) {
    const r = rec(t);
    if (r === null) continue;
    const key = str(r.key);
    const effect = str(r.effect);
    if (key === null || effect === null) continue;
    const value = str(r.value);
    taints.push(chip(value !== null ? `${key}=${value}:${effect}` : `${key}:${effect}`));
  }
  if (taints.length > 0) rows.push({ label: "Taints", chips: taints });
  const addresses: string[] = [];
  for (const a of arr(status.addresses)) {
    const r = rec(a);
    if (r === null) continue;
    const type = str(r.type);
    const address = str(r.address);
    if (type !== null && address !== null) addresses.push(`${type} ${address}`);
  }
  if (addresses.length > 0) rows.push({ label: "Addresses", value: text(addresses.join(", ")) });
  const info = rec(status.nodeInfo);
  if (info !== null) {
    const os = str(info.osImage);
    if (os !== null) rows.push({ label: "OS", value: text(os) });
    const kubelet = str(info.kubeletVersion);
    if (kubelet !== null) rows.push({ label: "Kubelet", value: text(kubelet) });
    const runtime = str(info.containerRuntimeVersion);
    if (runtime !== null) rows.push({ label: "Runtime", value: text(runtime) });
  }
  for (const [label, raw] of [
    ["Capacity", status.capacity],
    ["Allocatable", status.allocatable],
  ] as const) {
    const r = rec(raw);
    if (r === null) continue;
    const parts: string[] = [];
    for (const [key, value] of Object.entries(r)) {
      if (typeof value === "string" || typeof value === "number") parts.push(`${key} ${String(value)}`);
    }
    if (parts.length > 0) rows.push({ label, value: text(parts.join(", ")) });
  }
  return { id: "node", title: "Node", rows };
}

/** Kind section for a built-in kind of the CORE/`apps` group only; `[]` for
 *  every other kind (incl. a CRD whose kind merely equals a built-in name). */
export function kindSections(kind: string, apiVersion: string, doc: Record<string, unknown>): ObjectSection[] {
  if (apiVersion === "apps/v1" && kind === "Deployment") return [deploymentSection(doc)];
  if (apiVersion !== "v1") return [];
  switch (kind) {
    case "Service":
      return [serviceSection(doc)];
    case "ConfigMap":
      return [configMapSection(doc)];
    case "Secret":
      return [secretSection(doc)];
    case "Node":
      return [nodeSection(doc)];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Generic spec/status tree
// ---------------------------------------------------------------------------

export type TreeNode = {
  key: string;
  kind: "leaf" | "object" | "array";
  /** Leaf: sanitized, capped (512) string form. Branch: `undefined`. */
  value?: string;
  /** Branch: number of direct entries (`{n}` / `[n]`). */
  count?: number;
  /** Branch: children kept after the depth/node caps. */
  children?: TreeNode[];
};

export type TreeResult = {
  nodes: TreeNode[];
  /** Nodes dropped by the 200-node cap (`"... N more"`). */
  more: number;
};

function isContainer(v: unknown): v is object {
  return typeof v === "object" && v !== null;
}

/** Own enumerable entries; `managedFields` excluded at EVERY depth. Arrays
 *  keep all indices. `Object.entries` never touches the prototype chain, so a
 *  `__proto__` key stays plain data (no prototype write anywhere here). */
function entriesOf(v: object): [string, unknown][] {
  if (Array.isArray(v)) return v.map((x, i) => [String(i), x]);
  return Object.entries(v).filter(([k]) => k !== "managedFields");
}

/** Nodes an entry WOULD emit (itself + descendants) under the same rules —
 *  used to count what the 200-node budget drops. Depth-limited, so the
 *  recursion is bounded by TREE_MAX_DEPTH regardless of input nesting. */
function potentialNodes(v: unknown, depth: number): number {
  let n = 1;
  if (depth < TREE_MAX_DEPTH && isContainer(v)) {
    for (const [, child] of entriesOf(v)) n += potentialNodes(child, depth + 1);
  }
  return n;
}

type TreeBudget = { left: number; more: number };

/** Preorder emission with a shared node budget: a branch consumes one node
 *  BEFORE its children, so the cap counts descendants in preorder (kickoff
 *  pin). Once the budget is spent, every remaining entry adds its potential
 *  node count to `more` instead of emitting. */
function buildEntries(value: object, depth: number, budget: TreeBudget): TreeNode[] {
  const out: TreeNode[] = [];
  for (const [key, v] of entriesOf(value)) {
    if (budget.left <= 0) {
      budget.more += potentialNodes(v, depth);
      continue;
    }
    budget.left -= 1;
    if (isContainer(v)) {
      const node: TreeNode = {
        key,
        kind: Array.isArray(v) ? "array" : "object",
        count: entriesOf(v).length,
        // Depth cap: level-6 branches emit no children (depth drops are NOT
        // node-cap drops, so they do not count into `more`).
        children: depth < TREE_MAX_DEPTH ? buildEntries(v, depth + 1, budget) : [],
      };
      out.push(node);
    } else {
      out.push({ key, kind: "leaf", value: text(String(v)) });
    }
  }
  return out;
}

/** Tree of an object/array value; `null` when `value` is not an object/array
 *  or has no entries. `managedFields` keys are excluded at every depth. */
export function buildTree(value: unknown): TreeResult | null {
  if (!isContainer(value)) return null;
  if (entriesOf(value).length === 0) return null;
  const budget: TreeBudget = { left: TREE_MAX_NODES, more: 0 };
  return { nodes: buildEntries(value, 1, budget), more: budget.more };
}

/** Trees + conditions for a kind WITHOUT a kind section (generic / CRD). */
export function genericSections(
  kind: string,
  apiVersion: string,
  doc: Record<string, unknown>,
): { conditions: readonly string[]; spec: TreeResult | null; status: TreeResult | null } {
  if (kindSections(kind, apiVersion, doc).length > 0) return { conditions: [], spec: null, status: null };
  return {
    conditions: conditionChips(rec(doc.status)?.conditions),
    spec: buildTree(doc.spec),
    status: buildTree(doc.status),
  };
}
