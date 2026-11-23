/**
 * CS-34-1a — open/closed state of inspector sections
 * (cs-34-inspector-ux design.md §34-1a; `inspector.rememberCollapsed`, ui-ux §8).
 * Memory is in-process only and keyed by kind + section id, never object names.
 *
 * STUB (planner, [red]): bodies are the implementer's.
 */
export type SectionDef = { id: string; title: string; defaultOpen: boolean };

export type SectionMemory = {
  get(kind: string, id: string): boolean | undefined;
  set(kind: string, id: string, open: boolean): void;
  clear(): void;
};

export function createSectionMemory(): SectionMemory {
  return {
    get: () => undefined,
    set: () => undefined,
    clear: () => undefined,
  };
}

/** App-wide instance used by the inspectors (34-3 "Reset remembered sections" clears it). */
export const sectionMemory: SectionMemory = createSectionMemory();

export type SectionState = {
  isOpen(id: string): boolean;
  setOpen(id: string, open: boolean): void;
};

/** remember=false: defaults only, toggles are not written to `memory`. */
export function useSectionState(
  kind: string,
  sections: readonly SectionDef[],
  opts: { remember: boolean; memory?: SectionMemory },
): SectionState {
  void kind;
  void sections;
  void opts;
  return { isOpen: () => false, setOpen: () => undefined };
}
