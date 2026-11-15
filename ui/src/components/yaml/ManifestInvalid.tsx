/**
 * CS-09-2 (Zone C): 422 invalid causes (ui-ux §4.11). Field path + reason
 * token only (`invalidText`) — server messages are never shown (B33/D10).
 * No Apply; the user edits the text and reviews again.
 */
import { invalidText, type InvalidCause } from "../../lib/manifest/manifest";

export type ManifestInvalidProps = { causes: readonly InvalidCause[] };

export function ManifestInvalid({ causes }: ManifestInvalidProps) {
  return (
    <div className="flex flex-col gap-2 text-xs">
      <p className="text-fg">The server rejected the document:</p>
      <ul data-testid="manifest-invalid" className="mono flex flex-col gap-1 rounded border border-err/40 bg-err/10 px-3 py-2">
        {causes.map((c, i) => (
          <li key={i} className="break-words text-err">
            {invalidText(c)}
          </li>
        ))}
      </ul>
    </div>
  );
}
