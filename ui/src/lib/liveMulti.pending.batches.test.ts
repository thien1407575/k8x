/**
 * CS-06b-2c-2 acceptance tests — the pending buffer also caps the NUMBER of
 * buffered batches (cs-06b-2c-1 security review LOW-2: delete-only / empty
 * batches bypassed the upsert cap). ADDITIVE: `rows` still counts upserts
 * (design.md §LOW-2).
 */
import { describe, expect, it } from "vitest";
import type { PodDelta, WatchBatch } from "./api";
import { MOCK_PODS } from "./mock-data";
import { EMPTY_PENDING, MAX_PENDING_BATCHES, MERGED_HARD_MAX_ROWS, bufferPending } from "./liveMulti";

let seq = 0;
const batch = (deltas: PodDelta[]): WatchBatch => {
  seq += 1;
  return { clusterId: "kind-k8x-test", subscriptionId: "w-1", gvr: "v1/pods", seq, deltas, status: null };
};
const del = (n: number): PodDelta => ({ op: "delete", uid: `uid-${n}`, resourceVersion: "1" }) as PodDelta;
const up = (n: number): PodDelta => ({
  op: "upsert",
  uid: `uid-${n}`,
  resourceVersion: "1",
  createdAt: null,
  row: { ...MOCK_PODS[1], name: `p${n}` },
});

describe("bufferPending — batch-count cap (LOW-2)", () => {
  it("the default cap is 10 000 batches", () => {
    expect(MAX_PENDING_BATCHES).toBe(10_000);
  });

  it("delete-only and empty batches count; the batch over the cap overflows and drops the buffer", () => {
    let buf = EMPTY_PENDING;
    for (let i = 0; i < 3; i += 1) buf = bufferPending(buf, batch(i % 2 === 0 ? [del(i)] : []), 10, 3);
    expect(buf).toMatchObject({ overflow: false, rows: 0 });
    expect(buf.batches).toHaveLength(3);
    buf = bufferPending(buf, batch([del(9)]), 10, 3);
    expect(buf.overflow).toBe(true);
    expect(buf.batches).toEqual([]);
    // the warning count must exceed the limit even though no upsert was seen
    expect(buf.rows).toBe(11);
  });

  it("an overflowed buffer is returned as is for every later batch (frozen, never stored)", () => {
    let buf = EMPTY_PENDING;
    for (let i = 0; i < 4; i += 1) buf = bufferPending(buf, batch([]), 10, 3);
    expect(buf.overflow).toBe(true);
    expect(bufferPending(buf, batch([up(1)]), 10, 3)).toBe(buf);
  });

  it("the upsert cap behaves as before and keeps its larger count (guard)", () => {
    let buf = bufferPending(EMPTY_PENDING, batch([up(1), up(2), up(3)]), 2, 10);
    expect(buf).toMatchObject({ overflow: true, rows: 3, batches: [] });
    buf = bufferPending(EMPTY_PENDING, batch([up(1), up(2)]), 2, 10);
    expect(buf).toMatchObject({ overflow: false, rows: 2 });
    expect(MERGED_HARD_MAX_ROWS).toBe(50_000);
  });

  it("with the defaults, 10 000 empty batches fit and the 10 001st overflows", () => {
    let buf = EMPTY_PENDING;
    for (let i = 0; i < MAX_PENDING_BATCHES; i += 1) buf = bufferPending(buf, batch([]));
    expect(buf.overflow).toBe(false);
    expect(buf.batches).toHaveLength(MAX_PENDING_BATCHES);
    buf = bufferPending(buf, batch([]));
    expect(buf).toMatchObject({ overflow: true, batches: [], rows: MERGED_HARD_MAX_ROWS + 1 });
  });
});
