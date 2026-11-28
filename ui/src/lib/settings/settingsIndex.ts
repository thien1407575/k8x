/**
 * Settings search index (CS-52, slice 52-1). Frozen signatures:
 * `openspec/changes/cs-52-settings-ia/design.md` §D2 (section map), §D4.
 * Pure module: no React, no IPC, no storage, no logging. The query is never
 * turned into a regex — matching is a plain case-insensitive substring test.
 */
import type { SettingKey } from "../bindings";
import { NAV_GROUP_IDS, NAV_GROUP_LABELS } from "../nav/tree";
import { SETTING_LABELS } from "./settings";

export type SectionId = "appearance" | "safety" | "inspector" | "table" | "terminal" | "window" | "clusters" | "kubeconfig";

export type IndexRow = {
  /** Single-key rows: the setting key. Tab colors: `workbench.groupColors`. Clusters: `clusters`. */
  id: string;
  section: SectionId;
  /** Equals `SETTING_LABELS[key]` for single-key rows. */
  label: string;
  /** Visible hint text, searched together with the label. */
  hint?: string;
  keys: readonly SettingKey[];
};

/** Hint under the typed-delete row (also rendered by the panel). */
export const FORCE_DELETE_HINT = 'Force delete always requires typing "force delete".';
/** Hint under the Terminal shell select (also rendered by the panel). */
export const WINDOWS_SHELL_HINT = "Applies to new terminals. cmd has no command links.";

export const SETTINGS_SECTIONS: readonly { id: SectionId; label: string }[] = [
  { id: "appearance", label: "Appearance" },
  { id: "safety", label: "Safety" },
  { id: "inspector", label: "Inspector" },
  { id: "table", label: "Table" },
  { id: "terminal", label: "Terminal" },
  { id: "window", label: "Window" },
  { id: "clusters", label: "Clusters" },
  { id: "kubeconfig", label: "Kubeconfig sources" },
];

function single(section: SectionId, key: SettingKey, hint?: string): IndexRow {
  const row: IndexRow = { id: key, section, label: SETTING_LABELS[key], keys: [key] };
  return hint === undefined ? row : { ...row, hint };
}

export const SETTINGS_INDEX: readonly IndexRow[] = [
  single("appearance", "workbench.theme"),
  single("appearance", "table.density"),
  {
    id: "workbench.groupColors",
    section: "appearance",
    label: SETTING_LABELS["workbench.groupColors"],
    hint: NAV_GROUP_IDS.map((id) => NAV_GROUP_LABELS[id]).join(" "),
    keys: ["workbench.groupColors"],
  },
  single("safety", "confirm.typedDelete", FORCE_DELETE_HINT),
  single("inspector", "inspector.podLayout"),
  single("inspector", "inspector.rememberCollapsed"),
  single("inspector", "inspector.width"),
  single("inspector", "inspector.serviceEndpoints"),
  single("inspector", "inspector.sectionShortcuts"),
  single("inspector", "inspector.podRawJson"),
  single("inspector", "inspector.keepDeletedSnapshot"),
  single("table", "table.sortCycle"),
  single("table", "table.confirmTypeThreshold"),
  single("table", "table.hiddenRowsOnFilter"),
  single("table", "table.rowMenuHover"),
  single("terminal", "terminal.windowsShell", WINDOWS_SHELL_HINT),
  single("window", "window.onClusterSwitch"),
  { id: "clusters", section: "clusters", label: "Clusters", hint: "safe auto-flag", keys: [] },
  { id: "kubeconfig", section: "kubeconfig", label: "Kubeconfig sources", hint: "add kubeconfig file folder trust", keys: [] },
];

const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * Row ids matching `query` (case-insensitive substring of label + hint);
 * empty/whitespace ⇒ all rows. A query with no letter or digit at all
 * (e.g. `(`, `[`, `.*`) matches nothing, so punctuation typed by accident
 * does not light up rows that merely contain a bracket.
 */
export function matchRows(query: string, rows: readonly IndexRow[] = SETTINGS_INDEX): ReadonlySet<string> {
  const q = query.trim().toLowerCase();
  if (q === "") return new Set(rows.map((r) => r.id));
  if (!WORD_CHAR.test(q)) return new Set();
  const out = new Set<string>();
  for (const row of rows) {
    const haystack = `${row.label} ${row.hint ?? ""}`.toLowerCase();
    if (haystack.includes(q)) out.add(row.id);
  }
  return out;
}

/** Split `text` around every case-insensitive occurrence of `query`; never builds a regex from it. */
export function splitHighlight(text: string, query: string): readonly { text: string; match: boolean }[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [{ text, match: false }];
  const lower = text.toLowerCase();
  // Lowercasing can change the length for a few scripts; fall back to unsplit.
  if (lower.length !== text.length) return [{ text, match: false }];
  const parts: { text: string; match: boolean }[] = [];
  let from = 0;
  for (;;) {
    const at = lower.indexOf(q, from);
    if (at < 0) break;
    if (at > from) parts.push({ text: text.slice(from, at), match: false });
    parts.push({ text: text.slice(at, at + q.length), match: true });
    from = at + q.length;
  }
  if (parts.length === 0) return [{ text, match: false }];
  if (from < text.length) parts.push({ text: text.slice(from), match: false });
  return parts;
}
