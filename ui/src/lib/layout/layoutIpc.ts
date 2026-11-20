/**
 * CS-31 (31-3 red stub) — the ONLY UI module that calls the `layout_*` commands
 * and listens to `k8x://layout-seed`. Frozen surface: design.md §5 plus the
 * additive `onLayoutSeed` (tasks.md OQ-20). The implementer replaces every body
 * (fixture mode: no IPC); the signatures stay.
 */
import type { LayoutView, SaveOutcome, WireLayout, WireSeed } from "../bindings";

const NOT_IMPLEMENTED = "CS-31 31-3: layoutIpc is not implemented yet";

export async function layoutGet(): Promise<LayoutView> {
  throw new Error(NOT_IMPLEMENTED);
}

export async function layoutSave(layout: WireLayout): Promise<SaveOutcome> {
  void layout;
  throw new Error(NOT_IMPLEMENTED);
}

export async function layoutReload(): Promise<LayoutView> {
  throw new Error(NOT_IMPLEMENTED);
}

export async function layoutReset(): Promise<LayoutView> {
  throw new Error(NOT_IMPLEMENTED);
}

export async function layoutPopOut(seed: WireSeed): Promise<void> {
  void seed;
  throw new Error(NOT_IMPLEMENTED);
}

export async function layoutRedock(seed: WireSeed): Promise<void> {
  void seed;
  throw new Error(NOT_IMPLEMENTED);
}

export async function layoutTakeSeed(): Promise<WireSeed | null> {
  throw new Error(NOT_IMPLEMENTED);
}

/**
 * Listen (never emit) to the empty-payload `k8x://layout-seed` event; resolves
 * the unlisten function. Fixture mode: resolves a no-op.
 */
export async function onLayoutSeed(handler: () => void): Promise<() => void> {
  void handler;
  throw new Error(NOT_IMPLEMENTED);
}
