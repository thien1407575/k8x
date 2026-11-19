/**
 * Schema status chip of the manifest editor (CS-13, slice 13-6; ui-ux §4).
 * `role="status"`, `data-testid="schema-chip"`, `data-state`; text, `title`
 * and `aria-label` all equal `schemaChip(wire).label` (frozen by
 * `ManifestEditor.schema.test.tsx`). Text + icon + tone — never colour alone.
 *
 * Icons come from the frozen `Icon` set (no spinner/puzzle glyph exists):
 * loading → "pending", loaded → "check", crd → "context", unavailable →
 * "info", tooLarge → "warning" (deviation from the ui-ux table's spinner /
 * puzzle, recorded in the slice evidence).
 */
import type { ReactElement } from "react";
import Icon, { type IconName } from "../icons/Icon";
import { schemaChip, type KindSchemaWire, type SchemaChipState } from "../../lib/schema/schemaEntry";

export type SchemaChipProps = {
  /** `null` ⇒ loading. */
  wire: KindSchemaWire | null;
};

const CHIP_ICONS: Record<SchemaChipState, IconName> = {
  loading: "pending",
  loaded: "check",
  crd: "context",
  unavailable: "info",
  tooLarge: "warning",
};

const CHIP_TONES: Record<SchemaChipState, string> = {
  loading: "text-muted",
  loaded: "text-fg",
  crd: "text-fg",
  unavailable: "text-muted",
  tooLarge: "text-warn",
};

export function SchemaChip(props: SchemaChipProps): ReactElement {
  const { state, label } = schemaChip(props.wire);
  return (
    <span
      role="status"
      data-testid="schema-chip"
      data-state={state}
      title={label}
      aria-label={label}
      className={`flex items-center gap-1 text-xs ${CHIP_TONES[state]}`}
    >
      <Icon name={CHIP_ICONS[state]} className="shrink-0" />
      <span>{label}</span>
    </span>
  );
}