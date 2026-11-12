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
  return r.group === "" ? `${r.version}/${r.resource}` : `${r.group}/${r.version}/${r.resource}`;
}

export function parseGvrKey(key: string): Gvr | null {
  const parts = key.split("/");
  if (parts.length !== 2 && parts.length !== 3) return null;
  const group = parts.length === 3 ? parts[0] : "";
  const version = parts.length === 3 ? parts[1] : parts[0];
  const resource = parts.length === 3 ? parts[2] : parts[1];
  if (parts.length === 3 && !isDns1123Subdomain(group)) return null;
  if (!isDns1035Label(version) || !isDns1123Label(resource)) return null;
  return { group, version, resource };
}

export function isBuiltInGroup(group: string): boolean {
  return group === "" || !group.includes(".") || group.endsWith(".k8s.io");
}

export function buildKindIndex(discovery: ClusterDiscovery): KindIndex {
  const byKey = new Map<string, KindEntry>();
  const entries: KindEntry[] = [];
  const kindCounts = new Map<string, number>();
  for (const info of discovery.resources) {
    if (!info.verbs.includes("list")) continue;
    const entry: KindEntry = {
      key: gvrKey(info),
      info,
      label: info.kind,
      builtIn: isBuiltInGroup(info.group),
    };
    byKey.set(entry.key, entry);
    if (info.preferred) {
      entries.push(entry);
      const kind = info.kind.toLowerCase();
      kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + 1);
    }
  }
  for (const entry of entries) {
    if ((kindCounts.get(entry.info.kind.toLowerCase()) ?? 0) > 1) {
      const group = entry.info.group === "" ? "core" : entry.info.group;
      entry.label = `${entry.info.kind} (${group})`;
    }
  }
  entries.sort(tieOrder);
  const index: KindIndex = { entries, byKey };
  // Precomputed once per index: queries only bucket, never re-lowercase.
  matchKeysCache.set(
    index,
    entries.map((e) => matchKeysOf(e.info, e.key)),
  );
  return index;
}

export function searchKinds(index: KindIndex, query: string, limit: number = KIND_SEARCH_LIMIT): KindEntry[] {
  if (limit <= 0) return [];
  const q = query.trim().toLowerCase();
  if (q === "") return index.entries.slice(0, limit);
  const keys = matchKeysFor(index);
  // Stable buckets: entries are already tie-ordered, so concatenating the
  // score buckets yields score → tie order without a per-query sort.
  const buckets: KindEntry[][] = [[], [], [], []];
  for (let i = 0; i < index.entries.length; i += 1) {
    const score = scoreEntry(keys[i], q);
    if (score >= 0) buckets[score].push(index.entries[i]);
  }
  const out: KindEntry[] = [];
  for (const bucket of buckets) {
    for (const entry of bucket) {
      out.push(entry);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function resolveResource(index: KindIndex, token: string): KindEntry[] {
  const t = token.trim().toLowerCase();
  if (t === "") return [];
  // 1. gvr key → exact lookup (byKey holds listable resources only).
  if (t.includes("/")) {
    const entry = index.byKey.get(t);
    return entry ? [entry] : [];
  }
  const parts = t.split(".");
  // 3a. name.version.group → the listable entry of that exact version.
  if (parts.length >= 3 && isDns1035Label(parts[1])) {
    const group = parts.slice(2).join(".");
    const matches: KindEntry[] = [];
    for (const entry of index.byKey.values()) {
      if (entry.info.group === group && entry.info.version === parts[1] && nameMatches(entry.info, parts[0])) {
        matches.push(entry);
      }
    }
    if (matches.length > 0) return matches;
  }
  // 3b. name.group → the preferred entries of that group.
  if (parts.length >= 2) {
    const group = parts.slice(1).join(".");
    return index.entries.filter((e) => e.info.group === group && nameMatches(e.info, parts[0]));
  }
  // 2. plain name → every preferred entry it matches (tie order).
  return index.entries.filter((e) => nameMatches(e.info, t));
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/** DNS-1123 label: ≤63 chars, `[a-z0-9-]`, first/last char alphanumeric. */
function isDns1123Label(s: string): boolean {
  return s.length > 0 && s.length <= 63 && /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(s);
}

/** DNS-1035 label: like DNS-1123 but must start with a letter (versions). */
function isDns1035Label(s: string): boolean {
  return s.length > 0 && s.length <= 63 && /^[a-z]([-a-z0-9]*[a-z0-9])?$/.test(s);
}

/** DNS-1123 subdomain: ≤253 chars, dot-separated DNS-1123 labels. */
function isDns1123Subdomain(s: string): boolean {
  return s.length > 0 && s.length <= 253 && s.split(".").every(isDns1123Label);
}

/** Tie order: built-in first, lowercased kind asc, group asc (code units). */
function tieOrder(a: KindEntry, b: KindEntry): number {
  if (a.builtIn !== b.builtIn) return a.builtIn ? -1 : 1;
  const ak = a.info.kind.toLowerCase();
  const bk = b.info.kind.toLowerCase();
  if (ak !== bk) return ak < bk ? -1 : 1;
  if (a.info.group !== b.info.group) return a.info.group < b.info.group ? -1 : 1;
  return 0;
}

/** Step-2 name matching: plural / singular / lowercased kind / short name. */
function nameMatches(info: ApiResourceInfo, name: string): boolean {
  return (
    info.resource.toLowerCase() === name ||
    info.singular.toLowerCase() === name ||
    info.kind.toLowerCase() === name ||
    info.shortNames.some((s) => s.toLowerCase() === name)
  );
}

/** Lowercased match keys, precomputed per index (never per query). */
type MatchKeys = {
  plural: string;
  singular: string;
  kind: string;
  shorts: string[];
  group: string;
  segments: string[];
  qualified: string;
  key: string;
};

const matchKeysCache = new WeakMap<KindIndex, MatchKeys[]>();

function matchKeysOf(info: ApiResourceInfo, key: string): MatchKeys {
  const plural = info.resource.toLowerCase();
  const group = info.group.toLowerCase();
  return {
    plural,
    singular: info.singular.toLowerCase(),
    kind: info.kind.toLowerCase(),
    shorts: info.shortNames.map((s) => s.toLowerCase()),
    group,
    segments: group.split("."),
    qualified: `${plural}.${group}`,
    key,
  };
}

function matchKeysFor(index: KindIndex): MatchKeys[] {
  let keys = matchKeysCache.get(index);
  if (!keys) {
    keys = index.entries.map((e) => matchKeysOf(e.info, e.key));
    matchKeysCache.set(index, keys);
  }
  return keys;
}

/** Best (lowest) score of one entry for a lowercased query; -1 = no match. */
function scoreEntry(k: MatchKeys, q: string): number {
  if (
    k.plural === q ||
    k.singular === q ||
    k.kind === q ||
    k.key === q ||
    k.qualified === q ||
    k.shorts.includes(q)
  ) {
    return 0;
  }
  if (
    k.plural.startsWith(q) ||
    k.singular.startsWith(q) ||
    k.kind.startsWith(q) ||
    k.shorts.some((s) => s.startsWith(q))
  ) {
    return 1;
  }
  if (k.group.startsWith(q) || k.segments.some((s) => s.startsWith(q))) return 2;
  if (k.kind.includes(q) || k.plural.includes(q) || k.group.includes(q)) return 3;
  return -1;
}
