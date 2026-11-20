/**
 * CS-31 — the ONLY UI module that calls the `layout_*` commands and listens to
 * the seed event (design.md §5; security-design LOW-4). `typedError` results
 * are unwrapped and the `IpcError` is rethrown as-is (the App's wording
 * catalog, feature §6, switches on `kind`). Fixture mode: no IPC at all —
 * answers like an unbound primary window. Pop-out / re-dock send ONLY
 * kind/namespace/target (T6): never a cluster, label or activity id.
 */
import { listen } from "@tauri-apps/api/event";
import { isMockMode } from "../api";
import { commands } from "../bindings";
import type { IpcError, LayoutView, SaveOutcome, WireLayout, WireSeed } from "../bindings";

async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: IpcError }>,
): Promise<T> {
  const settled = await result;
  if (settled.status === "error") throw settled.error;
  return settled.data;
}

/** T6: strip everything but the three seed fields, even if a caller passes more. */
function seedFields(seed: WireSeed): WireSeed {
  return { kind: seed.kind, namespace: seed.namespace, target: seed.target };
}

export async function layoutGet(): Promise<LayoutView> {
  if (isMockMode()) return { role: "primary", status: "ok", layout: null, dropped: 0, generation: 0 };
  return unwrap(commands.layoutGet());
}

export async function layoutSave(layout: WireLayout): Promise<SaveOutcome> {
  if (isMockMode()) return { saved: false, reason: "unbound" };
  return unwrap(commands.layoutSave(layout));
}

export async function layoutReload(): Promise<LayoutView> {
  if (isMockMode()) return { role: "primary", status: "ok", layout: null, dropped: 0, generation: 0 };
  return unwrap(commands.layoutReload());
}

export async function layoutReset(): Promise<LayoutView> {
  if (isMockMode()) return { role: "primary", status: "ok", layout: null, dropped: 0, generation: 0 };
  return unwrap(commands.layoutReset());
}

export async function layoutPopOut(seed: WireSeed): Promise<void> {
  if (isMockMode()) return;
  await unwrap(commands.layoutPopOut(seedFields(seed)));
}

export async function layoutRedock(seed: WireSeed): Promise<void> {
  if (isMockMode()) return;
  await unwrap(commands.layoutRedock(seedFields(seed)));
}

export async function layoutTakeSeed(): Promise<WireSeed | null> {
  if (isMockMode()) return null;
  return unwrap(commands.layoutTakeSeed());
}

/**
 * Listen (never emit) to the empty-payload seed event; resolves the unlisten
 * function and forwards NO payload to the handler. Fixture mode: a no-op.
 */
export async function onLayoutSeed(handler: () => void): Promise<() => void> {
  if (isMockMode()) return () => undefined;
  return listen("k8x://layout-seed", () => handler());
}