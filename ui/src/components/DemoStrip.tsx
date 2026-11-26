/**
 * CS-54-3 — "Demo data" strip. Text-only status (no action button), shown
 * only under the demo flag so a simulated "Applied" is never mistaken for a
 * real change. Colours come from the @theme tokens only.
 */
import { isDemoMode } from "../lib/api";

export default function DemoStrip() {
  if (!isDemoMode()) return null;
  return (
    <span
      role="status"
      data-testid="demo-strip"
      className="shrink-0 rounded border border-border2 bg-panel2 px-2 text-xs text-muted"
    >
      Demo data — changes are simulated
    </span>
  );
}
