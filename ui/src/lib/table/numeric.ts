/**
 * Numeric-column rule for tables (cs-ui-q2 folded into CS-06b-2c-2; ui-quality
 * §2, checklist item 8). A server column is numeric (right-aligned header +
 * cells, tabular numerals) when its OpenAPI `type` is exactly `integer` or
 * `number` (the Kubernetes table `type` field; `""`/unknown/`string`/`date`
 * → false). Pods table: see `NUMERIC_POD_COLUMNS` in `podColumns.ts`.
 *
 * Planner stub — body implemented in the green commit.
 */
export function isNumericColumnType(type: string): boolean {
  void type;
  return false;
}
