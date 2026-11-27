/**
 * CS-34-1a — open/closed state of inspector sections
 * (cs-34-inspector-ux design.md §34-1a; `inspector.rememberCollapsed`, ui-ux §8).
 * Memory is in-process only (no Storage) and keyed by kind + section id,
 * never object names.
 */
import { useCallback, useState } from "react";

export type SectionDef = { id: string; title: string; defaultOpen: boolean };

export type SectionMemory = {
  get(kind: string, id: string): boolean | undefined;
  set(kind: string, id: string, open: boolean): void;
  clear(): void;
};

export function createSectionMemory(): SectionMemory {
  const map = new Map<string, boolean>();
  const key = (kind: string, id: string): string => `${kind}\u0000${id}`;
  return {
    get: (kind, id) => map.get(key(kind, id)),
    set: (kind, id, open) => {
      map.set(key(kind, id), open);
    },
    clear: () => {
      map.clear();
    },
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
  const memory = opts.memory ?? sectionMemory;
  const { remember } = opts;
  const [local, setLocal] = useState<Readonly<Record<string, boolean>>>({});
  const localKey = (id: string): string => `${kind}\u0000${id}`;

  const isOpen = (id: string): boolean => {
    const own = local[localKey(id)];
    if (own !== undefined) return own;
    if (remember) {
      const remembered = memory.get(kind, id);
      if (remembered !== undefined) return remembered;
    }
    return sections.find((s) => s.id === id)?.defaultOpen ?? false;
  };

  const setOpen = useCallback(
    (id: string, open: boolean): void => {
      setLocal((prev) => ({ ...prev, [`${kind}\u0000${id}`]: open }));
      if (remember) memory.set(kind, id, open);
    },
    [kind, remember, memory],
  );

  return { isOpen, setOpen };
}
