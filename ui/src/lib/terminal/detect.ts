/**
 * CS-30 30-3 — pure chip derivation (design.md §4, D4/D5; ui-ux.md §4/§5).
 * `chipFor` maps a detected navigation intent onto a names-only navigation
 * target. It is pure: no IO, no mutation, no throw on untrusted fields.
 *
 * Gates and wording (tasks.md Q9/Q10/Q20/Q21/Q22):
 *   - a chip exists ONLY while the terminal pin is `applied` (D5);
 *   - `logs` → Logs; `get`/`describe`/`exec` with a name → the object's
 *     Inspector (never an exec session, Q9); anything else → a list;
 *   - pod lists say "Open in Workloads", other lists "Open in Resources" (Q22);
 *   - an unspecified `-n` takes the window's pinned namespace, falling back to
 *     kubectl's own default `"default"` when nothing is pinned (Q21);
 *   - `get secrets` still yields a names-only list chip (Q10) — linkify, not
 *     the chip, is what never touches secret output;
 *   - the resource token is passed through verbatim for the app to resolve.
 */
import type { DetectedIntent_Serialize as DetectedIntent } from "../bindings";
import type { TerminalPin } from "./ipc";

export type ChipTarget =
  | { kind: "list"; resource: string; namespace: string | null /* null = all */; selector: string | null }
  | { kind: "object"; resource: string; namespace: string | null; name: string }
  | {
      kind: "logs";
      resource: string;
      namespace: string | null;
      name: string | null;
      selector: string | null;
      container: string | null;
    };

/** `label` = the visible chip text (`Open in Workloads|Inspector|Logs`). */
export type TerminalChip = { id: number; label: string; target: ChipTarget };

/** Resource tokens that mean pods (kubectl short forms included). */
const POD_TOKENS = new Set(["po", "pod", "pods"]);

/** The namespace a chip navigates in: named → itself, all → null, else the pin. */
function chipNamespace(intent: DetectedIntent, pinnedNamespace: string | null): string | null {
  if (intent.namespace.kind === "named") return intent.namespace.name;
  if (intent.namespace.kind === "all") return null;
  // Unspecified: the window's namespace, or kubectl's own fallback (Q21).
  return pinnedNamespace ?? "default";
}

/** `null` unless `pin?.state === "applied"` (see tasks.md Q20 for the `id` parameter). */
export const chipFor: (
  intent: DetectedIntent,
  pin: TerminalPin | null,
  pinnedNamespace: string | null,
  id: number,
) => TerminalChip | null = (intent, pin, pinnedNamespace, id) => {
  if (pin?.state !== "applied") return null;
  const namespace = chipNamespace(intent, pinnedNamespace);
  const resource = intent.resource;
  if (intent.verb === "logs") {
    return {
      id,
      label: "Open in Logs",
      target: {
        kind: "logs",
        resource,
        namespace,
        name: intent.name,
        selector: intent.selector,
        container: intent.container,
      },
    };
  }
  if (intent.name !== null) {
    // get/describe/exec with a name → the object's Inspector (Q9 for exec).
    return {
      id,
      label: "Open in Inspector",
      target: { kind: "object", resource, namespace, name: intent.name },
    };
  }
  return {
    id,
    label: POD_TOKENS.has(resource) ? "Open in Workloads" : "Open in Resources",
    target: { kind: "list", resource, namespace, selector: intent.selector },
  };
};

/** Strip C0 (0–31), DEL (127) and C1 (128–159) control characters. */
export function stripControlChars(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 31) continue;
    if (code >= 127 && code <= 159) continue;
    out += ch;
  }
  return out;
}

const TOOLTIP_MAX = 200;

/**
 * CS-H8 D3: hover text for a command link — what the command shows plus where a
 * click goes. Pure; every untrusted field has control characters stripped and the
 * whole text is capped, so it is safe to render as React text.
 */
export function commandTooltip(chip: TerminalChip): string {
  const t = chip.target;
  const s = stripControlChars;
  const nsPart =
    t.namespace === null ? " across all namespaces" : ` in namespace ${s(t.namespace)}`;
  let what: string;
  if (t.kind === "list") {
    const sel = t.selector !== null && t.selector !== "" ? ` matching ${s(t.selector)}` : "";
    what = `List ${s(t.resource)}${sel}${nsPart}`;
  } else if (t.kind === "object") {
    what = `Inspect ${s(t.resource)}/${s(t.name)}${nsPart}`;
  } else {
    const subject =
      t.name !== null ? s(t.name) : `${s(t.resource)} matching ${s(t.selector ?? "")}`;
    const container = t.container !== null ? ` (container ${s(t.container)})` : "";
    what = `Logs of ${subject}${container}${nsPart}`;
  }
  const text = `${what} — click to ${s(chip.label).replace(/^Open/, "open")}`;
  return text.length > TOOLTIP_MAX ? `${text.slice(0, TOOLTIP_MAX - 1)}…` : text;
}
