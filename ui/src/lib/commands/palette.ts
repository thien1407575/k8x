/**
 * Command palette model — pure (CS-16a, ui-shell §5.1 "Palette = one
 * input", §6.3, §13.11).
 *
 * Modes by the first non-space character of the input:
 *   `>` → command mode (registry commands)
 *   `:` → jump mode (`jump.ts`: `:po`, `:<kind>`, `:ctx`, `:ns`)
 *   else → kinds mode (`workbench.quickOpen`, Ctrl+P): resource TYPES from
 *          discovery (`searchKinds`, CS-13a-1). Object hits (go-to resource,
 *          pasted `kind/name -n ns`) are CS-16b.
 *
 * Items are data only; the component renders them as text (ui-shell §9 —
 * context / namespace / kind names are untrusted cluster data).
 * Frozen contract: openspec/changes/cs-16a-palette-registry/design.md.
 */
import type { KindIndex } from "../discovery/kinds";
import type { Keybinding } from "./keybindings";
import type { CommandDescriptor, CommandId } from "./registry";
import type { CommandArgs } from "./schema";

export const MAX_PALETTE_ITEMS = 50;
/** Typed pod aliases that open Pods without waiting for discovery. */
export const POD_ALIASES: readonly string[] = ["po", "pod", "pods"];

export type PaletteMode = "command" | "jump" | "kinds";

export type NamespaceList =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ok"; names: readonly string[]; truncated: boolean }
  | { state: "error"; reason: string };

export type KindsState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ok"; index: KindIndex }
  | { state: "error"; reason: string };

export type PaletteRequest = { id: CommandId; args: CommandArgs };

export type PaletteItem = {
  /** Unique within one list. */
  key: string;
  label: string;
  detail: string;
  keybinding: string | null;
  /** Run on Enter/click (dispatched with source `palette`). */
  request: PaletteRequest | null;
  /** Replace the input text on Enter/click (hint items). */
  fill: string | null;
};

export type PaletteInput = {
  text: string;
  commands: readonly CommandDescriptor[];
  /** `registry.isEnabled(id, ctx)` captured when the palette opened. */
  isEnabled: (id: CommandId) => boolean;
  keybindings: readonly Keybinding[];
  isMac: boolean;
  /** Kubeconfig context names (from `listContexts`, in that order). */
  contexts: readonly string[];
  currentContext: string | null;
  currentNamespace: string | null;
  namespaces: NamespaceList;
  kinds: KindsState;
};

/** Mode of `text` (leading whitespace ignored). */
export function paletteMode(text: string): PaletteMode {
  void text;
  return "kinds";
}

/**
 * Which lazy loaders the current text needs: `namespaces` in `:ns` jump
 * mode; `kinds` in kinds mode and in `:<resource>` jump mode (including
 * pod aliases). Loaders run at most once per palette opening (component).
 */
export function paletteNeeds(text: string): { namespaces: boolean; kinds: boolean } {
  void text;
  return { namespaces: false, kinds: false };
}

/**
 * Case-insensitive fuzzy score; `null` = no match. `query` `""` → `0`.
 * Ranking classes (strictly ordered): equal > prefix > substring >
 * subsequence; `null` when `query` is not a subsequence of `candidate`.
 */
export function fuzzyScore(query: string, candidate: string): number | null {
  void query;
  void candidate;
  return null;
}

/**
 * Items for `input.text` (≤ `MAX_PALETTE_ITEMS`; see design.md §Palette
 * items for the full table). Summary:
 *  - command: enabled commands with no required args, except
 *    `workbench.showPalette` / `workbench.quickOpen`, fuzzy on title or id,
 *    score desc then catalog order; key `cmd:<id>`, args `{}`;
 *    none → one inert `No matching commands`.
 *  - jump `empty`: hints `:po` / `:ctx` / `:ns` with `fill` `:po` / `:ctx ` / `:ns `.
 *  - jump `error`: one inert item, label = the parser message.
 *  - jump `context`: contexts fuzzy-filtered by the name, `detail`
 *    `current` for `currentContext`; request `workbench.switchContext {context}`.
 *  - jump `namespace` (needs `workbench.switchNamespace` enabled, else one
 *    inert `Connect to a cluster first`): `All namespaces` (`*`) when the
 *    name is empty or `*`; listed names fuzzy-filtered; manual
 *    `Use namespace <q>` when q is a DNS-1123 label not in the list
 *    (UXR-3: works when listing is forbidden); invalid q → inert
 *    `Not a valid namespace name`; then a status item for
 *    loading / error / truncated.
 *  - jump `resource` / kinds mode (needs `view.showResource` enabled, else
 *    `Connect to a cluster first`): pod aliases first → `view.showWorkloads {}`;
 *    then `searchKinds` hits → `v1/pods` ⇒ `view.showWorkloads {}`, others
 *    ⇒ `view.showResource {gvr}` (+ `namespace: "*"` for cluster-scoped);
 *    label = entry label, detail `<group/version | version> · namespaced|cluster`;
 *    status item for loading / error / no match.
 */
export function paletteItems(input: PaletteInput): PaletteItem[] {
  void input;
  return [];
}
