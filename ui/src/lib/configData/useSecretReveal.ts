/**
 * CS-24 24-2 kickoff STUB — the worker implements this hook (design.md
 * "24-2 (Zone C)"; frozen by `useSecretReveal.test.tsx`).
 */
import type { ResourceRef } from "../bindings";
import type { RevealSecret } from "./types";

/** Re-mask delay after each reveal. */
export const REVEAL_TTL_MS = 30_000;

export type RevealState = { key: string; status: "masked" | "revealing" | "revealed" | "error"; value?: string };

export type SecretRevealApi = {
  state: Record<string, RevealState>;
  reveal(key: string): Promise<void>;
  mask(key: string): void;
  maskAll(): void;
};

export function useSecretReveal(
  _target: ResourceRef,
  _opts: { clusterId: string; revealSecret?: RevealSecret },
): SecretRevealApi {
  throw new Error("useSecretReveal: not implemented (CS-24 24-2)");
}
