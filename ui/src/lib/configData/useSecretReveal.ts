/**
 * CS-24 24-2 — `useSecretReveal` (design.md "24-2 (Zone C)"; feature B10,
 * B28; OQ-24-19; design-gate ruling 2). One audited reveal per key through
 * `secret_reveal`; session-only React state, never persisted.
 *
 * Generation guard: every mask event (mask, maskAll, target change, unmount)
 * bumps a generation; `reveal(key)` captures the generation BEFORE the call
 * and a response resolving under an older generation is dropped — the value
 * is never stored in state and never rendered. Each revealed key gets its
 * own 30 000 ms re-mask timer (`REVEAL_TTL_MS`, fake-timer testable).
 *
 * `binary` / `tooLarge` outcomes are never `revealed` and carry no value —
 * the row shows a static label from `outcome` + `byteLen`. Rejections map to
 * STATIC row text (`revealErrorText`); server text is never kept.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ResourceRef } from "../bindings";
import { secretReveal as apiSecretReveal } from "../api";
import { revealErrorText } from "./errors";
import type { RevealSecret } from "./types";

/** Re-mask delay after each reveal. */
export const REVEAL_TTL_MS = 30_000;

export type RevealState = {
  key: string;
  status: "masked" | "revealing" | "revealed" | "error";
  /** Only while `revealed`; the exact decoded text (Copy copies it verbatim). */
  value?: string;
  /** Static row error text (never server text). */
  error?: string;
  /** Non-text outcome: static label, never `revealed`, no value. */
  outcome?: "binary" | "tooLarge";
  /** Decoded byte length of a non-text outcome (from the reveal response). */
  byteLen?: number;
};

export type SecretRevealApi = {
  state: Record<string, RevealState>;
  reveal(key: string): Promise<void>;
  mask(key: string): void;
  maskAll(): void;
};

/** Value identity of a target: a new object with the same fields is the SAME
 *  target (inline closures / rebuilt refs must not re-mask on every render). */
function targetKeyOf(t: ResourceRef): string {
  return JSON.stringify([t.group, t.version, t.resource, t.namespace ?? null, t.name]);
}

export function useSecretReveal(
  target: ResourceRef,
  opts: { clusterId: string; revealSecret?: RevealSecret },
): SecretRevealApi {
  const { clusterId, revealSecret = apiSecretReveal } = opts;
  const [state, setState] = useState<Record<string, RevealState>>({});

  // Latest props without making them effect/callback dependencies.
  const revealRef = useRef(revealSecret);
  revealRef.current = revealSecret;
  const targetRef = useRef(target);
  targetRef.current = target;
  const clusterRef = useRef(clusterId);
  clusterRef.current = clusterId;

  const aliveRef = useRef(true);
  /** Whole-hook generation: bumped by maskAll, target change and unmount. */
  const epochRef = useRef(0);
  /** Per-key generation: bumped by mask(key) and the key's 30 s timer. */
  const gensRef = useRef(new Map<string, number>());
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  /** In-flight reveal per key, tagged with the generation it started under. */
  const flightRef = useRef(new Map<string, { epoch: number; gen: number }>());

  const clearTimer = (key: string): void => {
    const t = timersRef.current.get(key);
    if (t !== undefined) {
      clearTimeout(t);
      timersRef.current.delete(key);
    }
  };

  const clearAllTimers = (): void => {
    for (const t of timersRef.current.values()) clearTimeout(t);
    timersRef.current.clear();
  };

  const mask = useCallback((key: string): void => {
    gensRef.current.set(key, (gensRef.current.get(key) ?? 0) + 1);
    clearTimer(key);
    setState((s) => ({ ...s, [key]: { key, status: "masked" } }));
  }, []);

  const maskAll = useCallback((): void => {
    epochRef.current += 1;
    clearAllTimers();
    setState({});
  }, []);

  const reveal = useCallback(
    async (key: string): Promise<void> => {
      const epoch = epochRef.current;
      const gen = gensRef.current.get(key) ?? 0;
      // A second press while the SAME generation is in flight is ignored
      // (the row also marks the button aria-disabled). A reveal started
      // after a mask event is a NEW generation and always goes through.
      const f = flightRef.current.get(key);
      if (f !== undefined && f.epoch === epoch && f.gen === gen) return;
      flightRef.current.set(key, { epoch, gen });
      clearTimer(key);
      setState((s) => ({ ...s, [key]: { key, status: "revealing" } }));
      const stale = (): boolean =>
        !aliveRef.current ||
        epochRef.current !== epoch ||
        (gensRef.current.get(key) ?? 0) !== gen;
      const settleFlight = (): void => {
        const cur = flightRef.current.get(key);
        if (cur !== undefined && cur.epoch === epoch && cur.gen === gen) {
          flightRef.current.delete(key);
        }
      };
      try {
        const out = await revealRef.current(clusterRef.current, targetRef.current, key);
        settleFlight();
        if (stale()) return; // masked meanwhile: the value is never stored
        if (out.type === "text") {
          setState((s) => ({ ...s, [key]: { key, status: "revealed", value: out.value } }));
          timersRef.current.set(
            key,
            setTimeout(() => mask(key), REVEAL_TTL_MS),
          );
        } else {
          // binary / tooLarge: static label, no value, never `revealed`.
          setState((s) => ({
            ...s,
            [key]: { key, status: "error", outcome: out.type, byteLen: out.byteLen },
          }));
        }
      } catch (err) {
        settleFlight();
        if (stale()) return;
        setState((s) => ({ ...s, [key]: { key, status: "error", error: revealErrorText(err) } }));
      }
    },
    [mask],
  );

  // Target switch = mask event: re-mask every key at once, drop in-flight
  // responses of the old target. Skipped on MOUNT (state is empty then): a
  // mount-time bump could discard a reveal started before passive effects
  // flush (the row is clickable as soon as it renders).
  const targetKey = targetKeyOf(target);
  const prevTargetKeyRef = useRef(targetKey);
  useEffect(() => {
    if (prevTargetKeyRef.current === targetKey) return;
    prevTargetKeyRef.current = targetKey;
    epochRef.current += 1;
    clearAllTimers();
    setState({});
  }, [targetKey]);

  // Unmount = mask event: no timer may fire afterwards (no state update,
  // no console error) and a late response is dropped.
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      epochRef.current += 1;
      clearAllTimers();
    };
  }, []);

  return { state, reveal, mask, maskAll };
}