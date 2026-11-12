/**
 * CS-06b-1 acceptance tests — column filters: duration parsing, per-column
 * matching through `applyLocalFilter`
 * (openspec/changes/cs-06b-1-filter-kubectl/design.md §Column filters).
 */
import { describe, expect, it } from "vitest";
import { MOCK_PODS } from "../mock-data";
import { applyLocalFilter } from "./apply";
import {
  COLUMN_NAMES,
  MAX_DURATION_LENGTH,
  columnTermLabel,
  parseColumnTerm,
  parseDuration,
  type ColumnOp,
  type ColumnName,
  type ColumnTerm,
} from "./columns";
import type { FilterTerm } from "./parse";

const col = (column: ColumnName, op: ColumnOp, value: string, negate = false): ColumnTerm => ({
  kind: "column",
  column,
  op,
  value,
  negate,
});
const names = (rows: { name: string }[]) => rows.map((r) => r.name);
const run = (...terms: FilterTerm[]) => names(applyLocalFilter(MOCK_PODS, terms));

// MOCK_PODS (input order) — see lib/mock-data.ts
const P = MOCK_PODS.map((p) => p.name);
const [CRASH, API_OK, WORKER, CANARY, PAY_NEW, PAY_BACKOFF, CART_TERM, CART_OK, DB_MIGRATE, INDEXER] = P;

describe("parseDuration", () => {
  it("parses unit groups to seconds", () => {
    expect(parseDuration("45s")).toBe(45);
    expect(parseDuration("10m")).toBe(600);
    expect(parseDuration("1h30m")).toBe(5400);
    expect(parseDuration("2d")).toBe(172_800);
    expect(parseDuration("1d2h3m4s")).toBe(86_400 + 7_200 + 180 + 4);
  });

  it("rejects malformed, unit-less, signed and oversized input", () => {
    for (const bad of ["", "10", "m", "10x", "-5m", "1.5h", "10 m", "1h 2m", "1234567890s"]) {
      expect(parseDuration(bad)).toBeNull();
    }
    expect(MAX_DURATION_LENGTH).toBe(32);
    expect(parseDuration("1s".repeat(17))).toBeNull(); // 34 chars > cap
  });
});

describe("parseColumnTerm", () => {
  it("recognises known columns, the ns alias and every operator", () => {
    expect(COLUMN_NAMES).toEqual(["status", "name", "namespace", "ready", "restarts", "node", "ip", "age"]);
    expect(parseColumnTerm("restarts>3", false)).toEqual({ ok: true, term: col("restarts", ">", "3") });
    expect(parseColumnTerm("restarts>=3", false)).toEqual({ ok: true, term: col("restarts", ">=", "3") });
    expect(parseColumnTerm("ns:web", true)).toEqual({ ok: true, term: col("namespace", ":", "web", true) });
    expect(parseColumnTerm("ready!=n/n", false)).toEqual({ ok: true, term: col("ready", "!=", "n/n") });
    expect(parseColumnTerm("age<10m", false)).toEqual({ ok: true, term: col("age", "<", "10m") });
    expect(parseColumnTerm("name=a=b", false)).toEqual({ ok: true, term: col("name", "=", "a=b") });
  });

  it("unknown names with : = != are not column terms (stay free text)", () => {
    expect(parseColumnTerm("nginx:1.25", false)).toBeNull();
    expect(parseColumnTerm("app=web", false)).toBeNull();
    expect(parseColumnTerm("10.0.0.1:8080", false)).toBeNull();
  });

  it("errors name the problem", () => {
    const e = (body: string) => {
      const r = parseColumnTerm(body, false);
      if (r === null || r.ok) throw new Error(`expected error for ${body}`);
      return r.message;
    };
    expect(e("restart>3")).toContain("restart");
    expect(e("restart>3")).toContain("restarts"); // lists the valid columns
    expect(e("status>3")).toContain(">");
    expect(e("restarts>abc")).toContain("restarts");
    expect(e("restarts>1234567890").length).toBeGreaterThan(0);
    expect(e("age<10x")).toContain("age");
    expect(e("age:10m")).toContain("age");
    expect(e("ready=abc")).toContain("ready");
    expect(e("ready>1/1")).toContain("ready");
    expect(e("status:")).toContain("status");
    expect(e(`name:${"x".repeat(254)}`)).toContain("253");
  });

  it("labels use the canonical column name and keep the negation", () => {
    expect(columnTermLabel(col("namespace", ":", "web"))).toBe("namespace:web");
    expect(columnTermLabel(col("status", ":", "Running", true))).toBe("!status:Running");
    expect(columnTermLabel(col("restarts", ">=", "2"))).toBe("restarts>=2");
  });
});

describe("applyLocalFilter — column terms", () => {
  it("restarts compares numerically", () => {
    expect(run(col("restarts", ">", "3"))).toEqual([CRASH, PAY_BACKOFF]);
    expect(run(col("restarts", ">=", "5"))).toEqual([CRASH, PAY_BACKOFF]);
    expect(run(col("restarts", ":", "7"))).toEqual([CRASH]);
    expect(run(col("restarts", "<", "1")).length).toBe(8);
    expect(run(col("restarts", "!=", "0"))).toEqual([CRASH, PAY_BACKOFF]);
  });

  it("string columns: ':' substring, '=' exact, '!=' not-exact — all case-insensitive", () => {
    expect(run(col("status", ":", "crash"))).toEqual([CRASH]);
    expect(run(col("status", "=", "running"))).toEqual([API_OK, WORKER, CART_OK]);
    expect(run(col("status", "=", "Runn"))).toEqual([]);
    expect(run(col("name", ":", "cart"))).toEqual([CART_TERM, CART_OK]);
    expect(run(col("ip", "=", "10.244.1.7"))).toEqual([PAY_NEW]);
    expect(run(col("ip", ":", "10.244.3"))).toEqual([CRASH, API_OK, CART_TERM, CART_OK]);
    expect(run(col("namespace", ":", "checkout")).length).toBe(10);
  });

  it("null node / ip behave as empty strings", () => {
    expect(run(col("node", ":", "eu-1b"))).toEqual([CRASH, PAY_BACKOFF, DB_MIGRATE]);
    // canary has no node → included by !=
    expect(run(col("node", "!=", "node-eu-1a-1"))).toEqual([
      CRASH,
      WORKER,
      CANARY,
      PAY_NEW,
      PAY_BACKOFF,
      CART_OK,
      DB_MIGRATE,
      INDEXER,
    ]);
  });

  it("ready: n/n means all containers ready; exact fractions too", () => {
    expect(run(col("ready", "!=", "n/n"))).toEqual([CRASH, CANARY, PAY_NEW, PAY_BACKOFF, DB_MIGRATE, INDEXER]);
    expect(run(col("ready", "=", "n/n"))).toEqual([API_OK, WORKER, CART_TERM, CART_OK]);
    expect(run(col("ready", ":", "1/2"))).toEqual([PAY_BACKOFF]);
  });

  it("age compares durations against ageSecs; null age never matches", () => {
    expect(run(col("age", "<", "10m"))).toEqual([CANARY, PAY_NEW]);
    expect(run(col("age", ">=", "1h"))).toEqual([API_OK, WORKER, CART_TERM, CART_OK, INDEXER]);
    expect(run(col("age", ">", "1h"))).toEqual([API_OK, WORKER, CART_TERM, CART_OK]);
    const unknownAge = { ...MOCK_PODS[0], name: "no-age", ageSecs: null };
    expect(names(applyLocalFilter([unknownAge], [col("age", "<", "10m")]))).toEqual([]);
    expect(names(applyLocalFilter([unknownAge], [col("age", ">", "10m")]))).toEqual([]);
    expect(names(applyLocalFilter([unknownAge], [col("age", "<", "10m", true)]))).toEqual(["no-age"]);
  });

  it("negation composes and column terms AND with text terms", () => {
    expect(run(col("status", ":", "Running", true))).toEqual([
      CRASH,
      CANARY,
      PAY_NEW,
      PAY_BACKOFF,
      CART_TERM,
      DB_MIGRATE,
      INDEXER,
    ]);
    expect(run(col("restarts", ">", "3"), { kind: "text", value: "payments", negate: false })).toEqual([
      PAY_BACKOFF,
    ]);
  });
});
