/**
 * Clipboard write (CS-06b-1 "Copy as kubectl") — thin wrapper over the web
 * `navigator.clipboard.writeText` (no Tauri plugin, no capability change).
 *
 * Contract (design.md §Clipboard — frozen): resolves when the text was
 * written; rejects (never throws synchronously) when `navigator.clipboard`
 * is missing or the write is refused. Never logs the text.
 */
export async function copyText(text: string): Promise<void> {
  // `async` guarantees a rejection (never a synchronous throw) even if the
  // property access or the write itself throws. The text is never logged.
  const clipboard: Clipboard | undefined = navigator.clipboard;
  if (!clipboard || typeof clipboard.writeText !== "function") {
    throw new Error("clipboard unavailable");
  }
  await clipboard.writeText(text);
}
