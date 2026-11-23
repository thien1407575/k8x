/**
 * ContextPicker (CS-05) — titlebar `<select>` over kubeconfig contexts
 * (ui-ux §3; UXR-3: native keyboard semantics, ≤2 operations).
 *
 * Option label = `<name>` plus a ` (current)` suffix for the kubeconfig
 * current-context (B17 — k8x never writes it, DECISIONS #29). Placeholder
 * `Select context…` while nothing is connected. Wiring (connect → pods)
 * lives in App; no ns pill / disconnect button in CS-05 (ui-ux §1.1/§3).
 */
import type { ContextInfo } from "../lib/api";

type ContextPickerProps = {
  contexts: ContextInfo[];
  /** Connected/selected context name, or `""` for the placeholder. */
  value: string;
  onChange: (contextName: string) => void;
  /** CS-37: safe contexts get a " (safe)" text suffix (native options hold no icon). */
  safeContexts?: ReadonlySet<string>;
};

export default function ContextPicker({ contexts, value, onChange, safeContexts }: ContextPickerProps) {
  return (
    <select
      data-testid="context-picker"
      aria-label="Kubernetes context"
      className="rounded border border-border bg-panel px-2 py-1 text-xs text-fg outline-none focus:border-accent"
      value={value}
      onChange={(event) => {
        const name = event.target.value;
        if (name) onChange(name);
      }}
    >
      <option value="" disabled>
        Select context…
      </option>
      {contexts.map((ctx) => (
        <option key={ctx.name} value={ctx.name}>
          {ctx.name}
          {ctx.current ? " (current)" : ""}
          {safeContexts?.has(ctx.name) === true ? " (safe)" : ""}
        </option>
      ))}
    </select>
  );
}
