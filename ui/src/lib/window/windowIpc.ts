/**
 * CS-23-4 — the ONLY UI module that calls `window_open` / `window_take_intent`.
 * `typedError` results are unwrapped and the `IpcError` is rethrown as-is.
 * Fixture mode: no IPC (`openWindow` resolves `{ focusedExisting: false }`,
 * `takeWindowIntent` resolves null). No label argument or return value, ever
 * (design.md invariant 1).
 */
import { isMockMode } from "../api";
import { commands } from "../bindings";
import type { IpcError, WindowOpened } from "../bindings";

async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: IpcError }>,
): Promise<T> {
  const settled = await result;
  if (settled.status === "error") throw settled.error;
  return settled.data;
}

export async function openWindow(cluster: string | null): Promise<WindowOpened> {
  if (isMockMode()) return { focusedExisting: false };
  return unwrap(commands.windowOpen(cluster));
}

export async function takeWindowIntent(): Promise<string | null> {
  if (isMockMode()) return null;
  return unwrap(commands.windowTakeIntent());
}
