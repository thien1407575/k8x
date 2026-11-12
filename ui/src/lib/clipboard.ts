/**
 * Clipboard write (CS-06b-1 "Copy as kubectl") — thin wrapper over the web
 * `navigator.clipboard.writeText` (no Tauri plugin, no capability change).
 *
 * Contract (design.md §Clipboard — frozen): resolves when the text was
 * written; rejects (never throws synchronously) when `navigator.clipboard`
 * is missing or the write is refused. Never logs the text.
 */
export function copyText(text: string): Promise<void> {
  void text;
  return Promise.reject(new Error("clipboard is not implemented yet (CS-06b-1 stub)"));
}
