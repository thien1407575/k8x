/**
 * CS-33 slice 33-3a — masked Helm values (DECISIONS A2: a single `structure`
 * detail, no Redacted / raw toggle; NIT-5 text-only keys; NIT-7 the UI
 * pretty-prints the compact JSON Rust ships). Never unmasks anything.
 */
import type { ReactElement } from "react";
import { prettyValues } from "../../lib/helm/mask";
import type { Slot } from "../../lib/helm/useReleaseDetail";
import { ErrorBox, LoadingBlock, UnavailableBox } from "./ReleasesTable";

export type ValuesViewProps = {
  /** `data` = the compact masked json string. */
  slot: Slot<string>;
  onRetry: () => void;
};

export default function ValuesView({ slot, onRetry }: ValuesViewProps): ReactElement | null {
  switch (slot.state) {
    case "idle":
      return null;
    case "loading":
      return <LoadingBlock />;
    case "unavailable":
      return <UnavailableBox reason={slot.reason} hint={slot.hint} onRetry={onRetry} />;
    case "error":
      return <ErrorBox message={slot.message} onRetry={onRetry} />;
    case "available": {
      const pretty = prettyValues(slot.data);
      if (!pretty.ok) {
        return (
          <p data-testid="helm-values-unparsed" className="p-3 text-sm text-muted">
            The values could not be displayed (unreadable format).
          </p>
        );
      }
      if (pretty.text === "{}") {
        return (
          <p data-testid="helm-values-empty" className="p-3 text-sm text-muted">
            This release has no user-supplied values.
          </p>
        );
      }
      return (
        <div className="space-y-1 p-2">
          <p data-testid="helm-values-note" className="text-xs text-muted">
            Structure only: every leaf value is masked as &lt;masked&gt;; keys, booleans and null stay visible.
          </p>
          <pre data-testid="helm-values-text" className="overflow-auto rounded border border-border bg-bg2 p-2 text-xs text-fg">
            {pretty.text}
          </pre>
        </div>
      );
    }
  }
}
