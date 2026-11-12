/**
 * Kind index + search over cluster discovery (CS-13a-1 — pure, no I/O).
 * openspec/changes/cs-13a-discovery-generic-table/design.md §UI lib (frozen;
 * tests `kinds.test.ts`). Consumers: CS-13a-2 (resources view / nav),
 * CS-16 (palette `:po`, unified resource search — UXR-26/27/28).
 *
 * Contract:
 * - `gvrKey`: core → `"<version>/<resource>"` (`"v1/pods"`, same as
 *   `WatchBatch.gvr`); others → `"<group>/<version>/<resource>"`.
 * - `parseGvrKey`: inverse; 2 segments = core, 3 = grouped; group must be a
 *   DNS-1123 subdomain, version a DNS-1035 label, resource a DNS-1123 label
 *   (same rules as Rust); anything else (empty, 1 or ≥ 4 segments, empty
 *   segment, uppercase, `?`, …) → `null`.
 * - `isBuiltInGroup`: `""`, a group without `.` (`apps`, `batch`…) or ending
 *   in `.k8s.io`.
 * - `buildKindIndex`: `entries` = **preferred and listable** (`verbs` has
 *   `list`) resources, ordered by the tie order below; `byKey` = every
 *   listable resource (all versions) by `gvrKey`. `label` = `kind` when no
 *   other entry has the same kind (case-insensitive), else
 *   `"<kind> (<group or core>)"`. `builtIn` = `isBuiltInGroup(group)`.
 * - `searchKinds(index, query, limit = KIND_SEARCH_LIMIT)` — `query` trimmed +
 *   lowercased; empty → the first `limit` entries in tie order; `limit <= 0`
 *   → `[]`. Score per entry (best wins, lower is better):
 *   0 = equals plural, singular, lowercased kind, a short name,
 *       `"<plural>.<group>"` or the gvr key;
 *   1 = plural / singular / lowercased kind / a short name starts with it;
 *   2 = group starts with it, or one of its `.`-segments does;
 *   3 = lowercased kind, plural or group contains it;
 *   no match → excluded. Order: score, then tie order = built-in first,
 *   lowercased kind ascending, group ascending. At most `limit` results.
 *   Budget (UXR-28 #5): < 50 ms per query over ≥ 300 kinds after the index
 *   is built (tested with 3 000). Implementation rule (keeps the budget and
 *   makes the tie order deterministic): `buildKindIndex` precomputes the
 *   lowercased match keys and stores `entries` already sorted in tie order;
 *   comparisons use plain code-unit `<` on lowercased strings, never
 *   `localeCompare`; a query only buckets entries by score (stable, tie
 *   order preserved) — no per-query sort of thousands of entries.
 * - `resolveResource(index, token)` — kubectl resource grammar,
 *   case-insensitive, trimmed; `[]` when nothing matches:
 *   1. token with `/` → exact `byKey` lookup;
 *   2. token equal to plural / singular / lowercased kind / short name of
 *      preferred entries → all of them (built-in first, then group asc);
 *   3. `"<name>.<version>.<group>"` (version = first segment after the name,
 *      a DNS-1035 label, and that exact version exists) → that listable entry
 *      of any version; else `"<name>.<group>"` → the preferred entry of that
 *      group. `<name>` is matched like step 2.
 *   Non-listable resources never resolve.
 */
import type { ApiResourceInfo, ClusterDiscovery } from "../api";

export const KIND_SEARCH_LIMIT = 50;

export type Gvr = { group: string; version: string; resource: string };

export type KindEntry = {
  /** `gvrKey(info)` */
  key: string;
  info: ApiResourceInfo;
  /** `Kind` or `Kind (group)` when the kind name is ambiguous. */
  label: string;
  builtIn: boolean;
};

export type KindIndex = {
  /** Preferred + listable, tie-ordered. */
  entries: readonly KindEntry[];
  /** Every listable resource (all versions) by gvr key. */
  byKey: ReadonlyMap<string, KindEntry>;
};

export function gvrKey(r: Gvr): string {
  // STUB (CS-13a-1 [red]).
  void r;
  return "";
}

export function parseGvrKey(key: string): Gvr | null {
  // STUB (CS-13a-1 [red]).
  void key;
  return null;
}

export function isBuiltInGroup(group: string): boolean {
  // STUB (CS-13a-1 [red]).
  void group;
  return false;
}

export function buildKindIndex(discovery: ClusterDiscovery): KindIndex {
  // STUB (CS-13a-1 [red]).
  void discovery;
  return { entries: [], byKey: new Map() };
}

export function searchKinds(index: KindIndex, query: string, limit: number = KIND_SEARCH_LIMIT): KindEntry[] {
  // STUB (CS-13a-1 [red]).
  void index;
  void query;
  void limit;
  return [];
}

export function resolveResource(index: KindIndex, token: string): KindEntry[] {
  // STUB (CS-13a-1 [red]).
  void index;
  void token;
  return [];
}
