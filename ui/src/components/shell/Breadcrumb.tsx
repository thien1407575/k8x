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

// Stub (CS-16b [red]) — the implementer replaces the body.
export default function Breadcrumb({ crumbs, onRun }: BreadcrumbProps) {
  void crumbs;
  void onRun;
  return null;
}
