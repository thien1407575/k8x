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
import { resolveResource, searchKinds, type KindIndex } from "../discovery/kinds";
import {
  GOTO_KIND_HITS,
  GOTO_MAX_KIND_MATCHES,
  GOTO_MAX_OBJECT_ITEMS,
  GOTO_MIN_QUERY,
  objectListKey,
  objectRequests,
  parseGoto,
  type ObjectEntry,
  type ObjectListRequest,
  type ObjectLoads,
  type ObjectQuery,
} from "./goto";
import { parseJump } from "./jump";
import type { RecentView } from "./recent";
import { keybindingLabel, type Keybinding } from "./keybindings";
import type { CommandDescriptor, CommandId } from "./registry";
import {
  DNS1123_LABEL_PATTERN,
  DNS1123_SUBDOMAIN_PATTERN,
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
    if (ast !== null && ast.kind === "object") return { namespaces: false, kinds: true };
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
  const mode = paletteMode(text);
  if (mode === "jump") {
    const ast = parseJump(text);
    return ast !== null && ast.kind === "object" ? ast.query : null;
  }
  if (mode === "kinds") {
    const parsed = parseGoto(text, "plain");
    return parsed !== null && parsed.ok ? parsed.query : null;
  }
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
  const raw = objectQueryOf(input.text);
  if (raw === null) return [];
  const index = input.kinds.state === "ok" ? input.kinds.index : null;
  const query = refineObjectQuery(raw, index);
  const namespace = input.scope?.namespace ?? input.currentNamespace;
  return objectRequests(query, index, namespace);
}

/**
 * A flagged single word that RESOLVES to a kind is a kind query with no name
 * (B44: `deploy -n checkout` lists the deployments of `checkout`). Bare words
 * keep the dual kind + name search; without discovery nothing is refined.
 */
function refineObjectQuery(query: ObjectQuery, index: KindIndex | null): ObjectQuery {
  if (query.kindToken !== null || query.bare || query.exact || query.name === "" || index === null) {
    return query;
  }
  if (resolveResource(index, query.name).length === 0) return query;
  return { ...query, kindToken: query.name.toLowerCase(), name: "" };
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
    items = kindsModeItems(input);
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
  if (ast.kind === "object") return objectItems(input, ast.query);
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
  // CS-16b scope: a breadcrumb `:ns ` on a resources tab reopens THE SAME
  // KIND in the chosen namespace (never the Pods tab — design deviation 6).
  const scopeGvr = input.scope?.gvr ?? null;
  const nsRequest = (namespace: string): PaletteRequest =>
    scopeGvr !== null && scopeGvr !== "v1/pods"
      ? { id: "view.showResource", args: { gvr: scopeGvr, namespace } }
      : { id: "workbench.switchNamespace", args: { namespace } };
  const items: PaletteItem[] = [];
  const list = input.namespaces;
  if (query === "" || query === "*") {
    items.push({
      key: "ns:*",
      label: "All namespaces",
      detail: "*",
      keybinding: null,
      request: nsRequest("*"),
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
        request: nsRequest(name),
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
        request: nsRequest(query),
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
  const { hits, status } = kindHits(input, token, MAX_PALETTE_ITEMS);
  const items = [...hits];
  if (status !== null) {
    items.push(status);
  } else if (input.kinds.state === "ok" && items.length === 0) {
    items.push(inert("kinds:none", "No resource type matches"));
  }
  return items;
}

/** Kind hits (no status row) + the kinds status row, if any (CS-16b scope aware). */
function kindHits(
  input: PaletteInput,
  token: string,
  limit: number,
): { hits: PaletteItem[]; status: PaletteItem | null } {
  const hits: PaletteItem[] = [];
  const seen = new Set<string>();
  const scopeNs = input.scope?.namespace ?? null;
  const pushKind = (gvr: string, label: string, detail: string, request: PaletteRequest): void => {
    if (seen.has(gvr)) return;
    seen.add(gvr);
    hits.push({ key: `kind:${gvr}`, label, detail, keybinding: null, request, fill: null });
  };
  const pushPods = (): void => {
    pushKind("v1/pods", "Pod", "v1 · namespaced", {
      id: "view.showWorkloads",
      args: scopeNs !== null ? { namespace: scopeNs } : {},
    });
  };
  // Pod aliases resolve without waiting for discovery.
  if (POD_ALIASES.includes(token)) pushPods();
  const state = input.kinds;
  if (state.state === "ok") {
    for (const entry of searchKinds(state.index, token, limit)) {
      if (entry.key === "v1/pods") {
        pushPods();
        continue;
      }
      const version =
        entry.info.group === "" ? entry.info.version : `${entry.info.group}/${entry.info.version}`;
      const detail = `${version} · ${entry.info.namespaced ? "namespaced" : "cluster"}`;
      const args: CommandArgs = entry.info.namespaced
        ? scopeNs !== null
          ? { gvr: entry.key, namespace: scopeNs }
          : { gvr: entry.key }
        : { gvr: entry.key, namespace: "*" };
      pushKind(entry.key, entry.label, detail, { id: "view.showResource", args });
    }
  }
  let status: PaletteItem | null = null;
  if (state.state === "idle" || state.state === "loading") {
    status = inert("kinds:loading", "Loading resource types…");
  } else if (state.state === "error") {
    status = inert("kinds:error", `Can't load resource types — ${state.reason}`);
  }
  return { hits, status };
}

// ---------------------------------------------------------------------------
// CS-16b — go-to objects, pasted paths, recent + pinned.
// ---------------------------------------------------------------------------

/** Kinds mode: grammar errors, recent on empty, object queries, CS-16a kinds. */
function kindsModeItems(input: PaletteInput): PaletteItem[] {
  const text = input.text.trim();
  const parsed = parseGoto(text, "plain");
  if (parsed !== null && !parsed.ok) return [inert("error", parsed.message)];
  if (parsed === null) {
    // Empty text or a resource-type search (gvr key) → CS-16a kinds list.
    if (text === "" && input.recent !== undefined && input.isEnabled("view.showResource")) {
      return [...recentItems(input.recent), ...kindItems(input, "")];
    }
    return kindItems(input, text);
  }
  return objectItems(input, parsed.query);
}

function recentItems(view: RecentView): PaletteItem[] {
  const items: PaletteItem[] = [];
  for (const entry of view.pinned) {
    items.push({
      key: `pin:${entry.key}`,
      label: entry.label,
      detail: entry.detail === "" ? "pinned" : `pinned · ${entry.detail}`,
      keybinding: null,
      request: entry.request,
      fill: null,
    });
  }
  for (const entry of view.recent) {
    items.push({
      key: `recent:${entry.key}`,
      label: entry.label,
      detail: entry.detail,
      keybinding: null,
      request: entry.request,
      fill: null,
    });
  }
  return items;
}

/** Non-exact and exact object queries (kinds mode and `object` jumps). */
function objectItems(input: PaletteInput, rawQuery: ObjectQuery): PaletteItem[] {
  const index = input.kinds.state === "ok" ? input.kinds.index : null;
  const query = refineObjectQuery(rawQuery, index);
  if (query.exact) {
    if (!input.isEnabled("view.showResource")) {
      return [inert("connect", "Connect to a cluster first")];
    }
    return exactItems(input, query);
  }
  // A bare word without object search (or too short) is exactly CS-16a.
  if (query.bare && (input.objects === undefined || query.name.length < GOTO_MIN_QUERY)) {
    return kindItems(input, query.name);
  }
  if (input.objects === undefined) {
    return [inert("objects:off", "Object search is not available")];
  }
  if (!input.isEnabled("view.showResource")) {
    return [inert("connect", "Connect to a cluster first")];
  }
  const wanted = objectWanted(input);
  if (query.bare) {
    // ≤ GOTO_KIND_HITS kind hits first, then object hits, then status rows
    // (kinds loading/error before object status). `kinds:none` is dropped —
    // objects may still match.
    const { hits, status } = kindHits(input, query.name, GOTO_KIND_HITS);
    const objHits = objectHitItems(input, query, wanted);
    const items = [...hits.slice(0, GOTO_KIND_HITS), ...objHits];
    if (status !== null) items.push(status);
    items.push(...objectStatusRows(input, query, wanted, objHits.length));
    return items;
  }
  // Kind-qualified or flagged query.
  if (query.kindToken !== null && !POD_ALIASES.includes(query.kindToken)) {
    const state = input.kinds;
    if (state.state === "idle" || state.state === "loading") {
      return [inert("kinds:loading", "Loading resource types…")];
    }
    if (state.state === "error") {
      return [inert("kinds:error", `Can't load resource types — ${state.reason}`)];
    }
    if (resolveResource(state.index, query.kindToken).length === 0) {
      return [inert("kinds:none", "No resource type matches")];
    }
  }
  const objHits = objectHitItems(input, query, wanted);
  const items = [...objHits];
  if (query.kindToken === null) {
    // Flagged query without a kind while discovery is not ready: pod hits
    // plus the kinds status row (design-review ruling 1).
    const state = input.kinds;
    if (state.state === "idle" || state.state === "loading") {
      items.push(inert("kinds:loading", "Loading resource types…"));
    } else if (state.state === "error") {
      items.push(inert("kinds:error", `Can't load resource types — ${state.reason}`));
    }
  }
  items.push(...objectStatusRows(input, query, wanted, objHits.length));
  return items;
}

/** Pasted `kind/name` / `ctx/ns/kind/name` — open directly, no list. */
function exactItems(input: PaletteInput, query: ObjectQuery): PaletteItem[] {
  const context = query.context;
  if (context !== null && context !== input.currentContext) {
    // DECISIONS #34: only the USER's context switch — never a chained open.
    if (input.contexts.includes(context)) {
      return [
        {
          key: `ctx:${context}`,
          label: `Switch to context ${context}`,
          detail: "then paste again",
          keybinding: null,
          request: { id: "workbench.switchContext", args: { context } },
          fill: null,
        },
      ];
    }
    return [inert("goto:context", "Unknown context")];
  }
  const ns = query.namespace ?? input.scope?.namespace ?? input.currentNamespace;
  const kindToken = query.kindToken ?? "";
  if (POD_ALIASES.includes(kindToken)) {
    // Pods open the inspector — no discovery needed.
    if (ns === null || ns === "*") {
      return [inert("goto:ns", "Add -n <namespace> to open a pod")];
    }
    if (!isPodName(query.name)) {
      return [inert("goto:invalid", "Not a valid pod name")];
    }
    return [
      {
        key: "goto:v1/pods",
        label: query.name,
        detail: `Pod · ${ns}`,
        keybinding: null,
        request: { id: "resource.openInspector", args: { namespace: ns, name: query.name } },
        fill: null,
      },
    ];
  }
  const state = input.kinds;
  if (state.state === "idle" || state.state === "loading") {
    return [inert("kinds:loading", "Loading resource types…")];
  }
  if (state.state === "error") {
    return [inert("kinds:error", `Can't load resource types — ${state.reason}`)];
  }
  const matches = resolveResource(state.index, kindToken).slice(0, GOTO_MAX_KIND_MATCHES);
  if (matches.length === 0) return [inert("kinds:none", "No resource type matches")];
  return matches.map((entry): PaletteItem => {
    if (!entry.info.namespaced) {
      return {
        key: `goto:${entry.key}`,
        label: query.name,
        detail: `${entry.label} · cluster`,
        keybinding: null,
        request: { id: "view.showResource", args: { gvr: entry.key, namespace: "*", select: query.name } },
        fill: null,
      };
    }
    if (ns === null) return inert("goto:ns", "Add -n <namespace>");
    const nsText = ns === "*" ? "all namespaces" : ns;
    return {
      key: `goto:${entry.key}`,
      label: query.name,
      detail: `${entry.label} · ${nsText}`,
      keybinding: null,
      request: { id: "view.showResource", args: { gvr: entry.key, namespace: ns, select: query.name } },
      fill: null,
    };
  });
}

/** Object hits from the settled `ok` lists of `wanted` (≤ GOTO_MAX_OBJECT_ITEMS). */
function objectHitItems(
  input: PaletteInput,
  query: ObjectQuery,
  wanted: readonly ObjectListRequest[],
): PaletteItem[] {
  const loads = input.objects;
  if (loads === undefined) return [];
  const index = input.kinds.state === "ok" ? input.kinds.index : null;
  const rows: { score: number; order: number; entry: ObjectEntry }[] = [];
  const seen = new Set<string>();
  wanted.forEach((request, order) => {
    const load = loads.get(objectListKey(request));
    if (load === undefined || load.state !== "ok") return;
    for (const entry of load.list.entries) {
      const score = query.name === "" ? 0 : fuzzyScore(query.name, entry.name);
      if (score === null) continue;
      const dedupe = JSON.stringify([entry.gvr, entry.namespace, entry.name]);
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      rows.push({ score, order, entry });
    }
  });
  // Score desc → wanted order → namespace → name (code units, no locale).
  rows.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    if (a.order !== b.order) return a.order - b.order;
    const ans = a.entry.namespace ?? "";
    const bns = b.entry.namespace ?? "";
    if (ans !== bns) return ans < bns ? -1 : 1;
    if (a.entry.name !== b.entry.name) return a.entry.name < b.entry.name ? -1 : 1;
    return 0;
  });
  return rows.slice(0, GOTO_MAX_OBJECT_ITEMS).map(({ entry }): PaletteItem => {
    const kindLabel =
      entry.gvr === "v1/pods"
        ? "Pod"
        : (index?.byKey.get(entry.gvr)?.label ?? resourceSegmentOf(entry.gvr));
    const parts = [kindLabel];
    if (entry.namespace !== null) parts.push(entry.namespace);
    if (entry.status !== "") parts.push(entry.status);
    const request: PaletteRequest =
      entry.gvr === "v1/pods"
        ? { id: "resource.openInspector", args: { namespace: entry.namespace ?? "", name: entry.name } }
        : {
            id: "view.showResource",
            args: { gvr: entry.gvr, namespace: entry.namespace ?? "*", select: entry.name },
          };
    return {
      key: `obj:${JSON.stringify([entry.gvr, entry.namespace, entry.name])}`,
      label: entry.name,
      detail: parts.join(" · "),
      keybinding: null,
      request,
      fill: null,
    };
  });
}

/** Status rows after the hits: loading/capped → per-kind errors → truncated → none. */
function objectStatusRows(
  input: PaletteInput,
  query: ObjectQuery,
  wanted: readonly ObjectListRequest[],
  hitCount: number,
): PaletteItem[] {
  if (wanted.length === 0) {
    const ns = query.namespace ?? input.scope?.namespace ?? input.currentNamespace;
    return [ns === null ? inert("objects:ns", "Add -n <namespace>") : inert("objects:none", "No object matches")];
  }
  const loads = input.objects;
  let pending = false;
  let truncated = false;
  let settled = true;
  const errors: PaletteItem[] = [];
  const erroredGvrs = new Set<string>();
  for (const request of wanted) {
    const load = loads?.get(objectListKey(request));
    if (load === undefined || load.state === "loading") {
      pending = true;
      settled = false;
      continue;
    }
    if (load.state === "error") {
      if (!erroredGvrs.has(request.gvr)) {
        erroredGvrs.add(request.gvr);
        errors.push(
          inert(`objects:error:${request.gvr}`, `Can't list ${resourceSegmentOf(request.gvr)} — ${load.reason}`),
        );
      }
      continue;
    }
    if (load.list.truncated) truncated = true;
  }
  const rows: PaletteItem[] = [];
  if (pending) {
    rows.push(
      input.objectsCapped === true
        ? inert("objects:capped", "Search limit reached — reopen the palette to search more")
        : inert("objects:loading", "Searching objects…"),
    );
  }
  rows.push(...errors);
  if (truncated) {
    rows.push(inert("objects:truncated", "Some lists are cut at 200 rows — narrow with -n or a kind"));
  }
  if (settled && hitCount === 0) rows.push(inert("objects:none", "No object matches"));
  return rows;
}

/** Last segment of a gvr key (`apps/v1/deployments` → `deployments`). */
function resourceSegmentOf(gvr: string): string {
  return gvr.split("/").pop() ?? gvr;
}

/** DNS-1123 subdomain check reusing the frozen validator + pattern. */
const POD_NAME_SCHEMA: ArgsSchema = {
  type: "object",
  properties: {
    name: { type: "string", minLength: 1, maxLength: 253, pattern: DNS1123_SUBDOMAIN_PATTERN },
  },
  required: ["name"],
  additionalProperties: false,
};

function isPodName(value: string): boolean {
  return validateArgs(POD_NAME_SCHEMA, { name: value }).ok;
}