/**
 * Settings search index (CS-52, slice 52-1) — STUB. The signatures are frozen
 * by `openspec/changes/cs-52-settings-ia/design.md` §D4; the body is replaced
 * by the implementer. Pure module: no React, no IPC, no storage, no logging.
 */
import type { SettingKey } from "../bindings";

export type SectionId = "appearance" | "safety" | "inspector" | "table" | "terminal" | "window" | "clusters";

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

export const SETTINGS_SECTIONS: readonly { id: SectionId; label: string }[] = [];

export const SETTINGS_INDEX: readonly IndexRow[] = [];

const NOT_IMPLEMENTED = "settingsIndex: not implemented (CS-52 52-1)";

/** Row ids matching `query` (case-insensitive substring of label + hint); empty/whitespace ⇒ all rows. */
export function matchRows(_query: string, _rows: readonly IndexRow[] = SETTINGS_INDEX): ReadonlySet<string> {
  throw new Error(NOT_IMPLEMENTED);
}

/** Split `text` around every case-insensitive occurrence of `query`; never builds a regex from it. */
export function splitHighlight(_text: string, _query: string): readonly { text: string; match: boolean }[] {
  throw new Error(NOT_IMPLEMENTED);
}
