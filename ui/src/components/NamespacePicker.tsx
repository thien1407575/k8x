/**
 * Titlebar namespace multi-select picker (CS-06b-2c-2, UXR-12 GUI half,
 * UXR-3 manual entry). Contract: openspec/changes/cs-06b-2c-2-autocomplete-
 * views/design.md §Namespace picker (frozen DOM + test ids; tests
 * `NamespacePicker.test.tsx`, `App.nspicker.test.tsx`). Names are cluster
 * data → text only. No icon, no glyph, no request: `available` is cache-only.
 *
 * Planner stub — renders nothing; implemented in the green commit.
 */
export type NamespacePickerProps = {
  /** Cache-only names (`collectNamespaces`), shown at most MAX_NAMESPACE_SOURCES. */
  available: readonly string[];
  /** Initial checked set each time the panel opens (the filter's `-n`, or the pin). */
  selected: readonly string[];
  /** Apply with 1..6 names in the order they were checked. */
  onApply: (namespaces: readonly string[]) => void;
  /** Non-null → the trigger is disabled and this reason is shown as text. */
  disabledReason?: string | null;
};

export default function NamespacePicker(props: NamespacePickerProps) {
  void props;
  return null;
}
