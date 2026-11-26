/**
 * CS-48 stub — pure kind blocks for the Inspector Overview (design.md §2).
 * Types are FROZEN by `kindBlocks.test.ts` / `kindBlocks.storage.test.ts`; slices 48-1..48-3 replace the
 * function bodies only. Until then every function throws so the red tests fail for the right reason.
 */

export type BlockTone = "ok" | "warn" | "err" | "info" | "muted";
export type ResourceLink = { gvr: string; namespace: string | null; name: string };
export type BlockChip = { text: string; write?: boolean; tone?: BlockTone };
export type BlockCell = {
  text?: string;
  mono?: boolean;
  tone?: BlockTone;
  chips?: readonly BlockChip[];
  link?: ResourceLink;
};
export type KindBlock = {
  id: string;
  title: string;
  hint?: string;
  banner?: { tone: "warn" | "err"; title: string; text: string };
  kv?: readonly { label: string; cell: BlockCell }[];
  table?: { columns: readonly string[]; rows: readonly (readonly BlockCell[])[]; empty?: string };
  progress?: { percent: number; tone: BlockTone };
};
export type BlockCtx = { namespace: string | null; now: number };

export function kindBlocksOf(
  _kind: string,
  _apiVersion: string,
  _doc: Record<string, unknown>,
  _ctx: BlockCtx,
): KindBlock[] {
  throw new Error("CS-48 kindBlocksOf: not implemented");
}

/** 48-3: Node health badge — Ready ok, Cordoned warn (`spec.unschedulable`), NotReady err. */
export function nodeBadgeOf(_doc: Record<string, unknown>): { tone: BlockTone; text: string } | null {
  throw new Error("CS-48 nodeBadgeOf: not implemented");
}

export function certBadgeOf(
  _doc: Record<string, unknown>,
  _now: number,
): { tone: BlockTone; text: string } | null {
  throw new Error("CS-48 certBadgeOf: not implemented");
}
