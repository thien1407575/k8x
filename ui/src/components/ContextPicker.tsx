/**
 * ContextPicker (CS-05) — titlebar `<select>` over kubeconfig contexts
 * (ui-ux §3; UXR-3: native keyboard semantics, ≤2 operations).
 *
 * Option label = `<name>` plus a ` (current)` suffix for the kubeconfig
 * current-context (B17 — k8x never writes it, DECISIONS #29). Placeholder
 * `Select context…` while nothing is connected. Wiring (connect → pods)
 * lives in App; no ns pill / disconnect button in CS-05 (ui-ux §1.1/§3).
 */
import { useId } from "react";
import type { ContextInfo } from "../lib/api";
import {
  contextOptionLabel,
  contextOptionSuffix,
  type ContextAvailability,
} from "../lib/kubeconfig/sources";

/** CS-36 36-3: facts that label contexts of extra kubeconfig sources (ui-ux §3). */
export type ContextPickerSources = {
  labels: ReadonlyMap<string, string>;
  extraFiles: ReadonlySet<string>;
  /** By context name; absent = available. */
  availability: ReadonlyMap<string, ContextAvailability>;
};

export const UNAVAILABLE_NOTE = "Some contexts are unavailable. Open Settings > Kubeconfig sources.";

type ContextPickerProps = {
  contexts: ContextInfo[];
  /** Connected/selected context name, or `""` for the placeholder. */
  value: string;
  onChange: (contextName: string) => void;
  /** CS-37: safe contexts get a " (safe)" text suffix (native options hold no icon). */
  safeContexts?: ReadonlySet<string>;
  /** CS-36 36-3: source labels and trust/availability; absent = CS-05 behaviour. */
  sources?: ContextPickerSources;
};

export default function ContextPicker({ contexts, value, onChange, safeContexts, sources }: ContextPickerProps) {
  const noteId = useId();
  const availabilityOf = (name: string): ContextAvailability => sources?.availability.get(name) ?? "available";
  const anyBlocked = sources !== undefined && contexts.some((c) => availabilityOf(c.name) !== "available");
  return (
    <>
      <select
        data-testid="context-picker"
        aria-label="Kubernetes context"
        aria-describedby={anyBlocked ? noteId : undefined}
        className="min-h-hit max-w-48 rounded px-2 py-1 text-xs text-fg outline-none hover:bg-panel focus-visible:ring-2 focus-visible:ring-accent"
        value={value}
        onChange={(event) => {
          const name = event.target.value;
          if (name) onChange(name);
        }}
      >
        <option value="" disabled>
          Select context…
        </option>
        {contexts.map((ctx) => {
          const availability = availabilityOf(ctx.name);
          const text =
            sources === undefined
              ? `${ctx.name}${ctx.current ? " (current)" : ""}`
              : contextOptionLabel(
                  { name: ctx.name, current: ctx.current, source: ctx.source ?? null },
                  sources.labels,
                  sources.extraFiles,
                ) + contextOptionSuffix(availability);
          const full = `${text}${safeContexts?.has(ctx.name) === true ? " (safe)" : ""}`;
          return (
            <option key={ctx.name} value={ctx.name} disabled={availability !== "available"} title={full}>
              {full}
            </option>
          );
        })}
      </select>
      {anyBlocked && (
        <span id={noteId} className="sr-only">
          {UNAVAILABLE_NOTE}
        </span>
      )}
    </>
  );
}
