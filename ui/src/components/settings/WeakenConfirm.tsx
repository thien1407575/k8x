/**
 * Inline confirm shown before turning typed delete OFF (CS-07-2, design
 * D11; approved `ui-ux.md` §2.3/§3). Internal to the Settings panel; owns
 * the `settings-weaken-*` test ids. Focus lands on "Keep on" (the safe
 * default) when the card appears; the panel returns focus to the checkbox
 * after either choice. Warn-tinted, never accent — it weakens safety.
 * Tokens only; every string is a text node.
 */
import { useEffect, useId, useRef } from "react";
import Icon from "../icons/Icon";

export type WeakenConfirmProps = {
  onKeep: () => void;
  onTurnOff: () => void;
};

export default function WeakenConfirm({ onKeep, onTurnOff }: WeakenConfirmProps) {
  const headingId = useId();
  const keepRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    keepRef.current?.focus();
  }, []);

  return (
    <div
      data-testid="settings-weaken-confirm"
      role="group"
      aria-labelledby={headingId}
      className="basis-full rounded border border-warn/40 bg-warn/10 p-3"
    >
      <p id={headingId} className="flex items-center gap-2 text-sm font-medium text-fg">
        <Icon name="warning" className="shrink-0 text-warn" />
        Turn off typed confirmation?
      </p>
      <p className="mt-1 text-xs text-muted">
        Deleting a resource will then need only Confirm after the dry-run. Force delete still requires typing "force
        delete".
      </p>
      <div className="mt-2 flex justify-end gap-2">
        <button
          ref={keepRef}
          type="button"
          data-testid="settings-weaken-cancel"
          onClick={onKeep}
          className="rounded border border-border px-3 py-1 text-xs text-fg outline-none hover:border-border2 focus-visible:ring-1 focus-visible:ring-accent"
        >
          Keep on
        </button>
        <button
          type="button"
          data-testid="settings-weaken-ok"
          onClick={onTurnOff}
          className="rounded border border-warn/40 px-3 py-1 text-xs text-warn outline-none hover:text-fg focus-visible:ring-1 focus-visible:ring-accent"
        >
          Turn off
        </button>
      </div>
    </div>
  );
}
