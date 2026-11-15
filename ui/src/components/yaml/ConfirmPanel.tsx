/**
 * CS-09-2 (Zone C): the inline, NON-MODAL confirm panel of the YAML editor
 * (design-review R1 — same pattern as cs-06b-2c-1 R2 / cs-11 R2; no portal).
 * Used for Apply (`manifest-apply-confirm`) and Override (`manifest-force-confirm`).
 *
 * Focus contract (ui-ux §4.7, pinned by ManifestEditor.states.test.tsx):
 *   - on open, focus moves to Cancel (the safe default);
 *   - Esc cancels — ignored while `busy` (the apply call is in flight);
 *   - Tab / Shift+Tab cycle between the panel's buttons only;
 *   - on close, focus returns to `returnFocusRef` (the opening button).
 * `busy` disables both buttons and sets `aria-busy` (ui-ux §4.7b).
 */
import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";

export type ConfirmPanelProps = {
  /** Root test id; buttons are `<testId>-cancel` / `<testId>-ok`. */
  testId: string;
  title: ReactNode;
  body: ReactNode;
  okLabel: string;
  /** True while the guarded call is in flight: Esc ignored, buttons disabled. */
  busy?: boolean;
  onOk: () => void;
  onCancel: () => void;
  /** Focus returns here when the panel closes (R1). */
  returnFocusRef: RefObject<HTMLElement | null>;
};

export function ConfirmPanel({ testId, title, body, okLabel, busy = false, onOk, onCancel, returnFocusRef }: ConfirmPanelProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const okRef = useRef<HTMLButtonElement | null>(null);

  // Safe default on open; focus returns to the opening button on close.
  useEffect(() => {
    cancelRef.current?.focus();
    return () => {
      const back = returnFocusRef.current;
      if (back !== null && back.isConnected) back.focus();
    };
    // Mount-only: the panel remounts per open (the editor renders it
    // conditionally), so the empty dep list is the whole contract.
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Escape") {
      if (busy) return; // §4.7b: the apply call cannot be cancelled mid-flight
      e.preventDefault();
      onCancel();
      return;
    }
    if (e.key !== "Tab") return;
    const buttons = [cancelRef.current, okRef.current].filter(
      (b): b is HTMLButtonElement => b !== null && !b.disabled,
    );
    e.preventDefault(); // trap: focus never leaves the panel
    if (buttons.length === 0) return;
    const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.shiftKey
      ? idx <= 0
        ? buttons.length - 1
        : idx - 1
      : idx === -1 || idx === buttons.length - 1
        ? 0
        : idx + 1;
    buttons[next]?.focus();
  };

  return (
    <div
      data-testid={testId}
      role="dialog"
      aria-labelledby={`${testId}-title`}
      aria-describedby={`${testId}-body`}
      aria-busy={busy ? "true" : undefined}
      onKeyDown={onKeyDown}
      className="rounded border border-border bg-panel2 p-3 text-xs"
    >
      <p id={`${testId}-title`} className="font-medium text-fg">
        {title}
      </p>
      <div id={`${testId}-body`} className="mt-1 flex flex-col gap-1 text-muted">
        {body}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          ref={cancelRef}
          data-testid={`${testId}-cancel`}
          disabled={busy}
          onClick={onCancel}
          className="rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          ref={okRef}
          data-testid={`${testId}-ok`}
          disabled={busy}
          onClick={onOk}
          className="rounded border border-accent/40 bg-accent/10 px-3 py-1 text-accent hover:text-fg disabled:opacity-50"
        >
          {okLabel}
        </button>
      </div>
    </div>
  );
}