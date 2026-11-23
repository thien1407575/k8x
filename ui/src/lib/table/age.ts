/**
 * CS-35 S2 (35-2): one age formatter for every list (P2), two units at most.
 * Frozen interface: design.md section 2. STUB; tests: age.test.ts.
 * The existing `formatAge` in components/PodsTable.tsx stays until 35-2
 * re-points it here (its tests are listed as superseded in tasks.md).
 */

/** Seconds to "42s", "14m", "4h12m", "3d4h", "2y40d" (365-day years). null/NaN = em dash; negative = "0s". */
export function formatAgeShort(_secs: number | null | undefined): string {
  throw new Error("cs-35: not implemented");
}

/** ISO timestamp to age at `nowMs`; null or unparsable = em dash; future = "0s". */
export function formatAgeFromIso(_iso: string | null | undefined, _nowMs: number): string {
  throw new Error("cs-35: not implemented");
}
