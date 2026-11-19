/**
 * Schema status chip of the manifest editor (CS-13, slice 13-6; ui-ux §4).
 * STUB — the body lands in 13-6: `role="status"`, `data-testid="schema-chip"`,
 * `data-state`, text + `title` + `aria-label` all equal `schemaChip(wire).label`
 * (text, icon and tone — never colour alone).
 */
import type { ReactElement } from "react";
import type { KindSchemaWire } from "../../lib/schema/schemaEntry";

export type SchemaChipProps = {
  /** `null` ⇒ loading. */
  wire: KindSchemaWire | null;
};

export function SchemaChip(props: SchemaChipProps): ReactElement {
  return <span data-testid="schema-chip-stub" data-loading={props.wire === null} />;
}
