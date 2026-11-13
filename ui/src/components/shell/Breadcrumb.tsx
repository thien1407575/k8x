/**
 * Titlebar breadcrumb `cluster ▸ namespace ▸ kind ▸ name` (CS-16b,
 * ui-shell §2.2 titlebar, §5.1 UXR-27). Model: `breadcrumbOf` (lib/commands/
 * breadcrumb.ts). Frozen contract: openspec/changes/cs-16b-resource-goto/
 * design.md §Breadcrumb; tests `Breadcrumb.test.tsx`, `App.goto.test.tsx`.
 *
 * DOM contract:
 * - `crumbs.length === 0` → renders nothing (`null`).
 * - root `<nav aria-label="Breadcrumb" data-testid="breadcrumb">` → `<ol>`
 *   → one `<li>` per crumb, in order. Each `<li>` holds ONE `<button
 *   type="button">` with `data-testid="breadcrumb-<level>"`, `aria-label`
 *   = `Change <level>: <text>` and the crumb text as its only text child.
 *   Between two crumbs: a separator `<span aria-hidden="true">▸</span>`
 *   inside the later `<li>` before its button.
 * - Click / Enter / Space on a button (native button) → `onRun(crumb.request)`
 *   (App dispatches it with source `menu`). No other keys handled.
 * - Crumb texts are cluster data → TEXT ONLY (ui-shell §9); colors via
 *   tokens only.
 */
import type { Crumb } from "../../lib/commands/breadcrumb";
import type { PaletteRequest } from "../../lib/commands/palette";

export type BreadcrumbProps = {
  crumbs: readonly Crumb[];
  onRun: (request: PaletteRequest) => void;
};

export default function Breadcrumb({ crumbs, onRun }: BreadcrumbProps) {
  if (crumbs.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" data-testid="breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1 text-xs">
        {crumbs.map((crumb, index) => (
          <li key={crumb.level} className="flex min-w-0 items-center gap-1">
            {index > 0 && (
              <span aria-hidden="true" className="shrink-0 text-faint">
                ▸
              </span>
            )}
            <button
              type="button"
              data-testid={`breadcrumb-${crumb.level}`}
              aria-label={`Change ${crumb.level}: ${crumb.text}`}
              onClick={() => onRun(crumb.request)}
              className="max-w-40 truncate rounded px-1 py-0.5 text-muted transition-colors hover:bg-panel2 hover:text-fg"
            >
              {crumb.text}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
