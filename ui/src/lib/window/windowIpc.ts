/**
 * CS-23-4 stub (planner): the ONLY UI module that calls `window_open` /
 * `window_take_intent`. App.tsx imports these (tests `vi.mock` this module).
 * The implementer wires them to `commands.windowOpen` / `commands.windowTakeIntent`
 * (unwrap `typedError`, rethrow `IpcError` as-is; fixture mode: `openWindow`
 * resolves `{ focusedExisting: false }` without IPC, `takeWindowIntent` -> null).
 * No label argument or return value, ever (design.md invariant 1).
 */
import type { WindowOpened } from "../bindings";

export async function openWindow(cluster: string | null): Promise<WindowOpened> {
  void cluster;
  throw new Error("CS-23-4: openWindow not implemented");
}

export async function takeWindowIntent(): Promise<string | null> {
  throw new Error("CS-23-4: takeWindowIntent not implemented");
}
