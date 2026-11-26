/**
 * CS-50 acceptance — log level detection (openspec/changes/cs-50-logs-ux
 * design.md §2). Pure function; RED until `./level` exists.
 */
import { describe, expect, it } from "vitest";
import { LEVEL_CLASS, LEVEL_TAG, detectLogLevel, type LogLevel } from "./level";

describe("detectLogLevel — structured keys", () => {
  it.each([
    ['time=2026-11-12T09:00:00Z level=error msg="boom"', "error"],
    ['level=warning msg="slow"', "warn"],
    ["ts=1 lvl=info caller=main.go:12", "info"],
    ["level=debug x=1", "debug"],
    ["level=trace x=1", "debug"],
    ['{"level":"error","msg":"boom"}', "error"],
    ['{"ts":1,"level":"WARN","msg":"slow"}', "warn"],
    ['{"severity":"ERROR","message":"boom"}', "error"],
    ['{"level":"critical","msg":"x"}', "error"],
  ] as Array<[string, LogLevel]>)("%s → %s", (text, level) => {
    expect(detectLogLevel(text)).toBe(level);
  });
});

describe("detectLogLevel — leading tokens", () => {
  it.each([
    ["[ERROR] boom", "error"],
    ["[warn] slow", "warn"],
    ["2026-11-12T09:00:00Z ERROR boom", "error"],
    ["2026-11-12 09:00:00,123 WARN slow", "warn"],
    ["INFO starting", "info"],
    ["DEBUG probe ok", "debug"],
    ["FATAL cannot start", "error"],
    ["panic: nil map", "error"],
    ["E1112 09:00:00.123456       1 main.go:10] boom", "error"],
    ["W1112 09:00:00.123456       1 main.go:10] slow", "warn"],
    ["I1112 09:00:00.123456       1 main.go:10] up", "info"],
    ["F1112 09:00:00.123456       1 main.go:10] dead", "error"],
  ] as Array<[string, LogLevel]>)("%s → %s", (text, level) => {
    expect(detectLogLevel(text)).toBe(level);
  });
});

describe("detectLogLevel — no false positives", () => {
  it.each([
    "plain line",
    "",
    "the error was handled",
    "request failed with error 500",
    "errors were handled earlier",
    "information about the pod",
    "Eviction of pod started",
    "listening on :8443",
  ])("%j → null", (text) => {
    expect(detectLogLevel(text)).toBeNull();
  });

  it("looks only at the first 256 characters (bounded, no ReDoS)", () => {
    expect(detectLogLevel(`${"x".repeat(300)} level=error`)).toBeNull();
    expect(detectLogLevel(`level=error ${"x".repeat(5000)}`)).toBe("error");
  });
});

describe("level presentation tokens", () => {
  it("every level has a text tag (never colour alone) and a token class", () => {
    expect(LEVEL_TAG).toEqual({ error: "ERR", warn: "WARN", info: "INFO", debug: "DBG" });
    expect(LEVEL_CLASS).toEqual({
      error: "text-err",
      warn: "text-warn",
      info: "text-info",
      debug: "text-faint",
    });
  });
});
