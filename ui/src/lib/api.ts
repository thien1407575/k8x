/**
 * IPC adapter — STUB (red commit, CS-05).
 *
 * The real adapter (single place allowed to touch Tauri invoke — DECISIONS #14,
 * with fixture/mock mode for plain-browser dev) lands in the green commit.
 */

/** True when running inside the Tauri webview. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function listContexts(): Promise<Record<string, unknown>[]> {
  return [];
}

export async function connect(context?: string): Promise<Record<string, unknown>> {
  return { stub: true, context: context ?? null };
}

export async function disconnect(clusterId: string): Promise<void> {
  void clusterId;
}

export async function listPods(
  clusterId: string,
  namespace?: string,
  labelSelector?: string,
): Promise<Record<string, unknown>[]> {
  void clusterId;
  void namespace;
  void labelSelector;
  return [];
}
