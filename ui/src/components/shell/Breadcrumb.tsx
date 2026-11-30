/**
 * Titlebar breadcrumb `namespace ▸ kind ▸ name` (CS-16b, ui-shell §2.2
 * titlebar, §5.1 UXR-27; CS-27 R-27-b: the cluster appears once, as the
 * ClusterBanner button — never a crumb). Model: `breadcrumbOf` (lib/commands/
 * breadcrumb.ts). Frozen contract: openspec/changes/cs-16b-resource-goto/
 * design.md §Breadcrumb, amended by cs-27-ns-sticky-breadcrumb design.md;
 * tests `Breadcrumb.test.tsx`, `App.goto.test.tsx`.
 *
 * DOM contract:
 * - `crumbs.length === 0` → renders nothing (`null`).
 * - root `<nav aria-label="Breadcrumb" data-testid="breadcrumb">` → `<ol>`
 *   → one `<li>` per crumb, in order. Each `<li>` holds ONE `<button
 *   type="button">` with `data-testid="breadcrumb-<level>"`, `aria-label`
 *   = `Change <level>: <text>` and the crumb text as its only text child.
 *   Between two crumbs: a separator `<Icon name="chevron-right">`
 *   (aria-hidden SVG, cs-ui-q1) inside the later `<li>` before its button.
 * - Click / Enter / Space on a button (native button) → `onRun(crumb.request)`
 *   (App dispatches it with source `menu`). No other keys handled.
 * - Crumb texts are cluster data → TEXT ONLY (ui-shell §9); colors via
 *   tokens only.
 */
import type { Crumb } from "../../lib/commands/breadcrumb";
import type { PaletteRequest } from "../../lib/commands/palette";
import Icon from "../icons/Icon";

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
            {index > 0 && <Icon name="chevron-right" className="shrink-0 text-faint" />}
            <button
              type="button"
              data-testid={`breadcrumb-${crumb.level}`}
              aria-label={`Change ${crumb.level}: ${crumb.text}`}
              title={crumb.text}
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
