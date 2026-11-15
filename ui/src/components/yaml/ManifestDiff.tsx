/**
 * CS-09-2 (Zone C): the server dry-run diff, live → result (ui-ux §4.6).
 * Pure TS `lineDiff` — no dependency. Add/del carry a `+`/`-` TEXT prefix,
 * `data-op` and a per-line aria-label, never colour alone (§6); colours
 * reuse the existing `--color-ok`/`--color-err` tokens. Over the line cap
 * the R2 copy replaces the list; Apply still writes exactly what the
 * server checked. Text nodes only — cluster content is untrusted (§7).
 */
import { useMemo } from "react";
import { lineDiff, MAX_DIFF_LINES } from "../../lib/manifest/manifest";

export type ManifestDiffProps = { live: string; result: string };

export function ManifestDiff({ live, result }: ManifestDiffProps) {
  const diff = useMemo(() => lineDiff(live, result), [live, result]);
  if (diff.truncated) {
    return (
      <p
        data-testid="manifest-diff-truncated"
        className="break-words rounded border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn"
      >
        Diff too large to show (over {MAX_DIFF_LINES} input lines). Apply still writes exactly what the server checked.
      </p>
    );
  }
  return (
    <div
      data-testid="manifest-diff"
      className="mono max-h-72 overflow-auto rounded border border-border bg-panel2 px-3 py-2 text-xs"
    >
      {diff.lines.map((line, i) => (
        <div
          key={i}
          data-testid="manifest-diff-line"
          data-op={line.op}
          aria-label={
            line.op === "add" ? `added line: ${line.text}` : line.op === "del" ? `removed line: ${line.text}` : undefined
          }
          className={`whitespace-pre-wrap break-words ${
            line.op === "add" ? "text-ok" : line.op === "del" ? "text-err" : "text-muted"
          }`}
        >
          {line.op === "add" ? "+ " : line.op === "del" ? "- " : "  "}
          {line.text}
        </div>
      ))}
    </div>
  );
}
