/**
 * Command palette model — pure (CS-16a, ui-shell §5.1 "Palette = one
 * input", §6.3, §13.11).
 *
 * Modes by the first non-space character of the input:
 *   `>` → command mode (registry commands)
 *   `:` → jump mode (`jump.ts`: `:po`, `:<kind>`, `:ctx`, `:ns`)
 *   else → kinds mode (`workbench.quickOpen`, Ctrl+P): resource TYPES from
 *          discovery (`searchKinds`, CS-13a-1) + (CS-16b) OBJECTS: go-to by
 *          name, `<kind> <name>`, `-n`/`-A`, pasted `kind/name` and
 *          `ctx/ns/kind/name` (grammar: goto.ts); recent + pinned on empty.
 *
 * Items are data only; the component renders them as text (ui-shell §9 —
 * context / namespace / kind / object names are untrusted cluster data).
 * Frozen contract: openspec/changes/cs-16a-palette-registry/design.md;
 * CS-16b additions: openspec/changes/cs-16b-resource-goto/design.md §palette.ts.
 */
import { searchKinds, type KindIndex } from "../discovery/kinds";
import type { ObjectListRequest, ObjectLoads, ObjectQuery } from "./goto";
import { parseJump } from "./jump";
import type { RecentView } from "./recent";
import { keybindingLabel, type Keybinding } from "./keybindings";
import type { CommandDescriptor, CommandId } from "./registry";
import {
  DNS1123_LABEL_PATTERN,
  validateArgs,
  type ArgsSchema,
  type CommandArgs,
} from "./schema";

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

/**
 * CS-16b palette scope (breadcrumb → `workbench.showPalette {namespace?,
 * gvr?}`): `namespace` = where kind items open (and the object-search
 * default namespace); `gvr` = the kind that `:ns` items reopen.
 */
export type PaletteScope = { namespace: string | null; gvr: string | null };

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
  /**
   * CS-16b — object lists loaded so far (CommandPalette). `undefined` =
   * object search OFF: bare words behave exactly as in CS-16a; other
   * object queries show one inert `objects:off` item (exact pasted forms
   * still work — they need no list).
   */
  objects?: ObjectLoads;
  /**
   * CS-16b — `true` once this opening started `GOTO_MAX_LISTS` lists:
   * wanted lists that were never started show `objects:capped` instead of
   * `objects:loading`.
   */
  objectsCapped?: boolean;
  /** CS-16b — pinned + recent of the window cluster, shown on empty text. */
  recent?: RecentView;
  /** CS-16b — breadcrumb scope; absent / null = CS-16a behavior. */
  scope?: PaletteScope | null;
};

/** Mode of `text` (leading whitespace ignored). */
export function paletteMode(text: string): PaletteMode {
  const trimmed = text.trimStart();
  if (trimmed.startsWith(">")) return "command";
  if (trimmed.startsWith(":")) return "jump";
  return "kinds";
}

/**
 * Which lazy loaders the current text needs: `namespaces` in `:ns` jump
 * mode; `kinds` in kinds mode and in `:<resource>` jump mode (including
 * pod aliases) and (CS-16b) in `object` jump mode. Loaders run at most once
 * per palette opening (component). Object lists: see `objectWanted`.
 */
export function paletteNeeds(text: string): { namespaces: boolean; kinds: boolean } {
  const mode = paletteMode(text);
  if (mode === "kinds") return { namespaces: false, kinds: true };
  if (mode === "jump") {
    const ast = parseJump(text);
    if (ast !== null && ast.kind === "namespace") return { namespaces: true, kinds: false };
    if (ast !== null && ast.kind === "resource") return { namespaces: false, kinds: true };
  }
  return { namespaces: false, kinds: false };
}

/**
 * CS-16b — the object query of `text`: jump mode → the `object` variant of
 * `parseJump` (anything else → `null`); kinds mode → `parseGoto(text,
 * "plain")` when ok (`null` / error → `null`; errors are rendered by
 * `paletteItems`); command mode → `null`.
 */
export function objectQueryOf(text: string): ObjectQuery | null {
  void text;
  return null;
}

/**
 * CS-16b — the object lists the text needs; CommandPalette starts them and
 * `paletteItems` reads them back from `objects`. = `objectRequests(query,
 * kinds.state === "ok" ? kinds.index : null, scope?.namespace ??
 * currentNamespace)` for `query = objectQueryOf(text)`; `[]` when the query
 * is `null`.
 */
export function objectWanted(
  input: Pick<PaletteInput, "text" | "kinds" | "currentNamespace" | "scope">,
): ObjectListRequest[] {
  void input;
  return [];
}

/**
 * Case-insensitive fuzzy score; `null` = no match. `query` `""` → `0`.
 * Ranking classes (strictly ordered): equal > prefix > substring >
 * subsequence; `null` when `query` is not a subsequence of `candidate`.
 */
export function fuzzyScore(query: string, candidate: string): number | null {
  const q = query.toLowerCase();
  const c = candidate.toLowerCase();
  if (q === "") return 0;
  // Class bases are 1000 apart; the length bonus (< 256) never crosses a
  // class boundary, so equal > prefix > substring > subsequence always holds.
  const bonus = Math.max(0, 256 - c.length);
  if (q === c) return 4000;
  if (c.startsWith(q)) return 3000 + bonus;
  if (c.includes(q)) return 2000 + bonus;
  let qi = 0;
  for (let ci = 0; ci < c.length && qi < q.length; ci += 1) {
    if (c[ci] === q[qi]) qi += 1;
  }
  if (qi === q.length) return 1000 + bonus;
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
 *
 * CS-16b (full table: design.md §Palette items; tests palette.goto.test.ts):
 *  - kinds mode, empty text, connected, `recent` given → pinned items
 *    (`pin:<entry.key>`, detail `pinned · <detail>`) then recent items
 *    (`recent:<entry.key>`) BEFORE the CS-16a kinds list.
 *  - exact (pasted) object query → direct `goto:<gvr>` items (or the
 *    context-switch item / an inert reason); no kinds list.
 *  - bare word, object search on, name ≥ `GOTO_MIN_QUERY` → ≤
 *    `GOTO_KIND_HITS` kind items, then object hits `obj:<[gvr,ns,name]>`,
 *    then status rows. A bare word otherwise → exactly CS-16a.
 *  - other object queries → object hits + status rows (`objects:off` when
 *    `objects` is undefined).
 *  - `scope.gvr` re-targets `:ns` items to `view.showResource {gvr,
 *    namespace}` (not for `v1/pods`); `scope.namespace` is added to kind
 *    items of namespaced kinds (pods → `view.showWorkloads {namespace}`).
 */
export function paletteItems(input: PaletteInput): PaletteItem[] {
  const mode = paletteMode(input.text);
  let items: PaletteItem[];
  if (mode === "command") {
    items = commandItems(input, input.text.trimStart().slice(1).trim());
  } else if (mode === "jump") {
    items = jumpItems(input);
  } else {
    items = kindItems(input, input.text.trim());
  }
  // Cap every list; keys stay unique even with duplicate cluster names.
  const seen = new Set<string>();
  const out: PaletteItem[] = [];
  for (const item of items) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    out.push(item);
    if (out.length >= MAX_PALETTE_ITEMS) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Private helpers (never exported — the frozen surface is above).
// ---------------------------------------------------------------------------

/** An item that can never run or fill (status / empty / error rows). */
function inert(key: string, label: string, detail = ""): PaletteItem {
  return { key, label, detail, keybinding: null, request: null, fill: null };
}

/** DNS-1123 label check reusing the frozen validator + pattern (no input regex). */
const NS_LABEL_SCHEMA: ArgsSchema = {
  type: "object",
  properties: {
    namespace: { type: "string", minLength: 1, maxLength: 63, pattern: DNS1123_LABEL_PATTERN },
  },
  required: ["namespace"],
  additionalProperties: false,
};

function isNamespaceLabel(value: string): boolean {
  return validateArgs(NS_LABEL_SCHEMA, { namespace: value }).ok;
}

/** Score desc, then the original list order (stable tie-break). */
function byScore<T>(rows: { score: number; order: number; value: T }[]): T[] {
  return rows
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((r) => r.value);
}

function commandItems(input: PaletteInput, query: string): PaletteItem[] {
  const scored: { score: number; order: number; value: CommandDescriptor }[] = [];
  input.commands.forEach((desc, order) => {
    if (desc.id === "workbench.showPalette" || desc.id === "workbench.quickOpen") return;
    if (desc.args.required.length > 0) return;
    if (!input.isEnabled(desc.id)) return;
    const byTitle = fuzzyScore(query, desc.title);
    const byId = fuzzyScore(query, desc.id);
    const score =
      byTitle === null ? byId : byId === null ? byTitle : Math.max(byTitle, byId);
    if (score === null) return;
    scored.push({ score, order, value: desc });
  });
  const items = byScore(scored).map((desc): PaletteItem => {
    return {
      key: `cmd:${desc.id}`,
      label: desc.title,
      detail: desc.category,
      keybinding: keybindingLabel(input.keybindings, desc.id, input.isMac),
      request: { id: desc.id, args: {} },
      fill: null,
    };
  });
  return items.length > 0 ? items : [inert("none", "No matching commands")];
}

function jumpItems(input: PaletteInput): PaletteItem[] {
  const ast = parseJump(input.text);
  if (ast === null || ast.kind === "empty") {
    return [
      { key: "hint:po", label: ":po", detail: "Pods", keybinding: null, request: null, fill: ":po" },
      { key: "hint:ctx", label: ":ctx", detail: "Switch context", keybinding: null, request: null, fill: ":ctx " },
      { key: "hint:ns", label: ":ns", detail: "Switch namespace", keybinding: null, request: null, fill: ":ns " },
    ];
  }
  if (ast.kind === "error") return [inert("error", ast.message)];
  if (ast.kind === "context") return contextItems(input, ast.name ?? "");
  if (ast.kind === "namespace") return namespaceItems(input, ast.name ?? "");
  // CS-16b [red] stub: object jumps render nothing until implemented.
  if (ast.kind === "object") return [];
  return kindItems(input, ast.token);
}

function contextItems(input: PaletteInput, query: string): PaletteItem[] {
  const scored: { score: number; order: number; value: string }[] = [];
  input.contexts.forEach((name, order) => {
    const score = fuzzyScore(query, name);
    if (score !== null) scored.push({ score, order, value: name });
  });
  const items = byScore(scored).map((name): PaletteItem => {
    return {
      key: `ctx:${name}`,
      label: name,
      detail: name === input.currentContext ? "current" : "",
      keybinding: null,
      request: { id: "workbench.switchContext", args: { context: name } },
      fill: null,
    };
  });
  return items.length > 0 ? items : [inert("ctx:none", "No context matches")];
}

function namespaceItems(input: PaletteInput, query: string): PaletteItem[] {
  if (!input.isEnabled("workbench.switchNamespace")) {
    return [inert("connect", "Connect to a cluster first")];
  }
  const items: PaletteItem[] = [];
  const list = input.namespaces;
  if (query === "" || query === "*") {
    items.push({
      key: "ns:*",
      label: "All namespaces",
      detail: "*",
      keybinding: null,
      request: { id: "workbench.switchNamespace", args: { namespace: "*" } },
      fill: null,
    });
  }
  if (list.state === "ok" && query !== "*") {
    const scored: { score: number; order: number; value: string }[] = [];
    list.names.forEach((name, order) => {
      const score = fuzzyScore(query, name);
      if (score !== null) scored.push({ score, order, value: name });
    });
    for (const name of byScore(scored)) {
      items.push({
        key: `ns:${name}`,
        label: name,
        detail: name === input.currentNamespace ? "current" : "",
        keybinding: null,
        request: { id: "workbench.switchNamespace", args: { namespace: name } },
        fill: null,
      });
    }
  }
  // UXR-3: a typed DNS-1123 label works even when listing is forbidden or
  // the name is not on the (truncated) page.
  if (query !== "" && query !== "*" && isNamespaceLabel(query)) {
    if (list.state !== "ok" || !list.names.includes(query)) {
      items.push({
        key: "ns:manual",
        label: `Use namespace ${query}`,
        detail: "",
        keybinding: null,
        request: { id: "workbench.switchNamespace", args: { namespace: query } },
        fill: null,
      });
    }
  } else if (query !== "" && query !== "*") {
    items.push(inert("ns:invalid", "Not a valid namespace name"));
  }
  // Status row always comes last.
  if (list.state === "idle" || list.state === "loading") {
    items.push(inert("ns:loading", "Loading namespaces…"));
  } else if (list.state === "error") {
    items.push(inert("ns:error", `Can't list namespaces — ${list.reason}`, "Type a namespace name"));
  } else if (list.state === "ok" && list.truncated) {
    items.push(inert("ns:truncated", "List truncated — type a name to use any namespace"));
  }
  return items;
}

function kindItems(input: PaletteInput, token: string): PaletteItem[] {
  if (!input.isEnabled("view.showResource")) {
    return [inert("connect", "Connect to a cluster first")];
  }
  const items: PaletteItem[] = [];
  const seen = new Set<string>();
  const pushKind = (gvr: string, label: string, detail: string, request: PaletteRequest): void => {
    if (seen.has(gvr)) return;
    seen.add(gvr);
    items.push({ key: `kind:${gvr}`, label, detail, keybinding: null, request, fill: null });
  };
  const pushPods = (): void => {
    pushKind("v1/pods", "Pod", "v1 · namespaced", { id: "view.showWorkloads", args: {} });
  };
  // Pod aliases resolve without waiting for discovery.
  if (POD_ALIASES.includes(token)) pushPods();
  const state = input.kinds;
  if (state.state === "ok") {
    for (const entry of searchKinds(state.index, token, MAX_PALETTE_ITEMS)) {
      if (entry.key === "v1/pods") {
        pushPods();
        continue;
      }
      const version =
        entry.info.group === "" ? entry.info.version : `${entry.info.group}/${entry.info.version}`;
      const detail = `${version} · ${entry.info.namespaced ? "namespaced" : "cluster"}`;
      const args: CommandArgs = entry.info.namespaced
        ? { gvr: entry.key }
        : { gvr: entry.key, namespace: "*" };
      pushKind(entry.key, entry.label, detail, { id: "view.showResource", args });
    }
  }
  if (state.state === "idle" || state.state === "loading") {
    items.push(inert("kinds:loading", "Loading resource types…"));
  } else if (state.state === "error") {
    items.push(inert("kinds:error", `Can't load resource types — ${state.reason}`));
  } else if (state.state === "ok" && items.length === 0) {
    items.push(inert("kinds:none", "No resource type matches"));
  }
  return items;
}