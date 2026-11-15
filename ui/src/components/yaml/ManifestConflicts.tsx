/**
 * CS-09-2 (Zone C): SSA field-manager conflicts (ui-ux §4.10). The list
 * shows `conflictText` items (field + manager token only — the backend
 * never returns cause messages); overriding owners goes through its own
 * confirm (the editor renders `manifest-force-confirm`), then a forced
 * dry-run, then the normal Apply confirm — two explicit confirms (D9).
 */
import type { Ref } from "react";
import { conflictText, type FieldConflict } from "../../lib/manifest/manifest";

export type ManifestConflictsProps = {
  conflicts: readonly FieldConflict[];
  onForce: () => void;
  /** Focus returns here when the override confirm closes (R1). */
  forceRef?: Ref<HTMLButtonElement>;
};

export function ManifestConflicts({ conflicts, onForce, forceRef }: ManifestConflictsProps) {
  return (
    <div className="flex flex-col gap-2 text-xs">
      <p className="text-fg">Another field manager owns fields you changed:</p>
      <ul data-testid="manifest-conflicts" className="mono flex flex-col gap-1 rounded border border-warn/40 bg-warn/10 px-3 py-2">
        {conflicts.map((c, i) => (
          <li key={i} className="break-words text-warn">
            {conflictText(c)}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          ref={forceRef}
          data-testid="manifest-force"
          onClick={onForce}
          className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
        >
          Override field owners…
        </button>
        <span className="text-muted">Or edit the text and review again.</span>
      </div>
    </div>
  );
}
