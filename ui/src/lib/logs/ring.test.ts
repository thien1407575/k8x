/**
 * CS-15 acceptance tests — bounded log ring
 * (openspec/changes/cs-15-logs-viewer/design.md §TypeScript "ring.ts").
 */
import { describe, expect, it } from "vitest";
import { LogBuffer, MAX_LOG_CHARS, MAX_LOG_LINES } from "./ring";
import type { LogLine } from "../api";

const L = (text: string, ts: string | null = null): LogLine => ({ ts, text });

describe("LogBuffer", () => {
  it("defaults to the 50k-line / 16M-char caps", () => {
    expect(MAX_LOG_LINES).toBe(50_000);
    expect(MAX_LOG_CHARS).toBe(16 * 1024 * 1024);
    const b = new LogBuffer();
    expect(b.maxLines).toBe(MAX_LOG_LINES);
    expect(b.maxChars).toBe(MAX_LOG_CHARS);
    expect(b.size).toBe(0);
  });

  it("appends in order, numbers lines from 1 and sanitizes text once", () => {
    const b = new LogBuffer();
    b.append([L("a", "2026-11-12T09:00:00Z"), L("\u001b[31mred\u001b[0m"), L("c")]);
    expect(b.size).toBe(3);
    expect(b.total).toBe(3);
    expect(b.toArray()).toEqual([
      { n: 1, ts: "2026-11-12T09:00:00Z", text: "a" },
      { n: 2, ts: null, text: "red" },
      { n: 3, ts: null, text: "c" },
    ]);
    expect(b.at(0)?.text).toBe("a");
    expect(b.at(2)?.n).toBe(3);
    expect(b.at(3)).toBeUndefined();
    expect(b.at(-1)).toBeUndefined();
    expect(b.chars).toBe("2026-11-12T09:00:00Z".length + 1 + 3 + 1);
  });

  it("evicts the oldest lines past the line cap and counts them", () => {
    const b = new LogBuffer(3, 1_000);
    b.append([L("1"), L("2")]);
    b.append([L("3"), L("4"), L("5")]);
    expect(b.size).toBe(3);
    expect(b.dropped).toBe(2);
    expect(b.total).toBe(5);
    expect(b.toArray().map((l) => [l.n, l.text])).toEqual([
      [3, "3"],
      [4, "4"],
      [5, "5"],
    ]);
    expect(b.at(0)?.n).toBe(3);
  });

  it("evicts by chars too, but always keeps the newest line", () => {
    const b = new LogBuffer(100, 10);
    b.append([L("aaaa"), L("bbbb")]);
    expect(b.size).toBe(2);
    b.append([L("cccc")]);
    expect(b.toArray().map((l) => l.text)).toEqual(["bbbb", "cccc"]);
    expect(b.dropped).toBe(1);
    b.append([L("x".repeat(50))]);
    expect(b.size).toBe(1);
    expect(b.at(0)?.text).toBe("x".repeat(50));
    expect(b.dropped).toBe(3);
  });

  it("bumps version on append/clear, not on an empty append", () => {
    const b = new LogBuffer();
    const v0 = b.version;
    b.append([L("a")]);
    const v1 = b.version;
    expect(v1).toBeGreaterThan(v0);
    b.append([]);
    expect(b.version).toBe(v1);
    b.clear();
    expect(b.version).toBeGreaterThan(v1);
    expect(b.size).toBe(0);
    expect(b.dropped).toBe(0);
    expect(b.total).toBe(0);
    expect(b.chars).toBe(0);
    b.append([L("again")]);
    expect(b.at(0)?.n).toBe(1);
  });

  it("stays fast at the cap (amortised O(1) append)", () => {
    const b = new LogBuffer(50_000, MAX_LOG_CHARS);
    const batch = Array.from({ length: 500 }, (_, i) => L(`line ${i} ${"x".repeat(80)}`));
    const started = performance.now();
    for (let i = 0; i < 400; i += 1) b.append(batch); // 200k lines through a 50k ring
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(b.size).toBe(50_000);
    expect(b.dropped).toBe(150_000);
    expect(b.at(0)?.n).toBe(150_001);
  });
});
