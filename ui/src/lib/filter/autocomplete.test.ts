/**
 * CS-06b-2c-3 acceptance tests — cache-only filter autocomplete
 * (openspec/changes/cs-06b-2c-3-autocomplete-views/design.md §Autocomplete).
 * Rules under test: only the TRAILING whitespace token completes (a value flag
 * before an empty token completes its value); ≤ 8 suggestions; every
 * candidate is parser-valid; label keys/values only when labels are enabled.
 */
import { describe, expect, it } from "vitest";
import type { PodLabels } from "../bindings";
import { MAX_FILTER_INPUT_LENGTH } from "./parse";
import {
  MAX_LABEL_SCAN_ROWS,
  MAX_LABEL_SUGGEST_KEYS,
  MAX_LABEL_SUGGEST_VALUES,
  MAX_SUGGESTIONS,
  SUGGEST_FLAGS,
  applySuggestion,
  collectLabelSuggestions,
  suggest,
  type SuggestSources,
} from "./autocomplete";

const NS = ["checkout", "kube-system", "payments"];
const LABELS = collectLabelSuggestions([
  { items: [{ key: "app", value: "checkout" }, { key: "tier", value: "frontend" }], truncated: false },
  { items: [{ key: "app", value: "web" }, { key: "team", value: "a" }], truncated: false },
]);
const src = (labels: SuggestSources["labels"] = LABELS, namespaces: readonly string[] = NS): SuggestSources => ({
  namespaces,
  labels,
});
const labelsOf = (text: string, sources: SuggestSources = src()) => suggest(text, sources).map((s) => s.label);
const pl = (items: [string, string][]): PodLabels => ({ items: items.map(([key, value]) => ({ key, value })), truncated: false });

describe("suggest — columns and flags", () => {
  it("completes a column name to `name:` and applySuggestion replaces only the trailing token", () => {
    const [s, ...rest] = suggest("-l app=a sta", src());
    expect(rest).toEqual([]);
    expect(s).toEqual({ kind: "column", label: "status:", insert: "status:", replaceFrom: 9 });
    expect(applySuggestion("-l app=a sta", s)).toBe("-l app=a status:");
  });

  it("keeps COLUMN_NAMES order and needs at least 2 characters of a plain lowercase word", () => {
    expect(labelsOf("na")).toEqual(["name:", "namespace:"]);
    expect(labelsOf("s")).toEqual([]);
    for (const text of ["!st", "/st", "\"st", "'st", "St", "status:r"]) expect(labelsOf(text), text).toEqual([]);
  });

  it("completes flags: valued long flags get `=`, switches a trailing space; an exact match is not suggested", () => {
    expect(suggest("--sh", src())).toEqual([
      { kind: "flag", label: "--show-labels", insert: "--show-labels ", replaceFrom: 0 },
    ]);
    expect(suggest("--na", src())[0]).toMatchObject({ label: "--namespace", insert: "--namespace=" });
    expect(suggest("x -L", src())).toEqual([]); // `-L` is exact; case-sensitive: `-l` is not a prefix of it
    expect(labelsOf("-l")).toEqual([]);
  });

  it("a bare dash lists the first 8 flags in SUGGEST_FLAGS order", () => {
    expect(MAX_SUGGESTIONS).toBe(8);
    expect(labelsOf("-")).toEqual(SUGGEST_FLAGS.slice(0, MAX_SUGGESTIONS));
  });

  it("returns nothing for empty text, trailing whitespace without a value flag, and oversize / control-char input", () => {
    expect(suggest("", src())).toEqual([]);
    expect(suggest("nginx ", src())).toEqual([]);
    expect(suggest(`${"a".repeat(MAX_FILTER_INPUT_LENGTH)}b`, src())).toEqual([]);
    expect(suggest("-n ch\u202e", src())).toEqual([]);
    expect(suggest("-n ch\u0007", src())).toEqual([]);
  });
});

describe("suggest — namespaces (cache only)", () => {
  it("completes the value after `-n`, `--namespace=` and `ns:`, with the right replaceFrom", () => {
    expect(suggest("-n ch", src())).toEqual([{ kind: "namespace", label: "checkout", insert: "checkout", replaceFrom: 3 }]);
    expect(suggest("--namespace=pa", src())).toEqual([
      { kind: "namespace", label: "payments", insert: "payments", replaceFrom: 12 },
    ]);
    expect(suggest("ns:ku", src())[0]).toMatchObject({ label: "kube-system", replaceFrom: 3 });
    expect(labelsOf("-n ")).toEqual(NS);
  });

  it("completes the last item of a comma list and skips names already listed", () => {
    expect(suggest("-n checkout,pa", src())[0]).toMatchObject({ label: "payments", replaceFrom: 12 });
    expect(labelsOf("-n checkout,")).toEqual(["kube-system", "payments"]);
  });

  it("never offers more than 8, and drops names the parser would reject (control, bidi, markup, case)", () => {
    const many = Array.from({ length: 20 }, (_, i) => `ns-${String(i).padStart(2, "0")}`);
    expect(suggest("-n ", src(null, many))).toHaveLength(MAX_SUGGESTIONS);
    expect(labelsOf("-n ", src(null, ["ok", "Bad_NS", "<b>x</b>", "a\u202eb", "*", "x".repeat(64)]))).toEqual(["ok"]);
  });
});

describe("suggest — label keys and values (only when labels are enabled)", () => {
  it("never suggests label keys or values when labels are not enabled (sources.labels === null)", () => {
    for (const text of ["-l ", "-l ap", "--selector=te", "-l app=", "-l app=ch"]) {
      expect(labelsOf(text, src(null)), text).toEqual([]);
    }
  });

  it("completes keys to `key=` after -l / --selector= and after a comma", () => {
    expect(suggest("-l ap", src())).toEqual([{ kind: "label-key", label: "app", insert: "app=", replaceFrom: 3 }]);
    expect(suggest("--selector=ti", src())[0]).toMatchObject({ label: "tier", replaceFrom: 11 });
    expect(labelsOf("-l ")).toEqual(["app", "team", "tier"]);
    expect(suggest("-l app=web,te", src())[0]).toMatchObject({ label: "team", insert: "team=", replaceFrom: 11 });
  });

  it("completes values of the key before `=` / `!=`; an unknown key has none", () => {
    expect(suggest("-l app=", src())).toEqual([
      { kind: "label-value", label: "checkout", insert: "checkout", replaceFrom: 7 },
      { kind: "label-value", label: "web", insert: "web", replaceFrom: 7 },
    ]);
    expect(suggest("-l app=ch", src())[0]).toMatchObject({ label: "checkout", replaceFrom: 7 });
    expect(suggest("-l tier!=f", src())[0]).toMatchObject({ label: "frontend", replaceFrom: 9 });
    expect(labelsOf("-l nope=")).toEqual([]);
  });

  it("gives up on set-based, quoted or otherwise complex selector fragments", () => {
    for (const text of ["-l app in (ch", "-l 'app=ch", "-l \"app=", "-l app=(ch", "-l !app", "-l app==ch"]) {
      expect(labelsOf(text), text).toEqual([]);
    }
  });
});

describe("collectLabelSuggestions", () => {
  it("keeps only parser-valid, distinct keys/values (sorted); skips redacted, empty, spaced and control values", () => {
    const got = collectLabelSuggestions([
      undefined,
      pl([["app", "web"], ["app", "web"], ["app", "***REDACTED***"], ["app", ""], ["app", "a b"], ["app", "x\u202ey"]]),
      pl([["bad key", "v"], ["app", "api"], ["a/b", "c"]]),
    ]);
    expect(got.keys).toEqual(["a/b", "app"]);
    expect(got.values.get("app")).toEqual(["api", "web"]);
    expect(got.values.has("bad key")).toBe(false);
  });

  it("bounds keys (50), values per key (50) and scanned rows (5000)", () => {
    const keys = collectLabelSuggestions([pl(Array.from({ length: 60 }, (_, i) => [`k${String(i).padStart(2, "0")}`, "v"]))]);
    expect(keys.keys).toHaveLength(MAX_LABEL_SUGGEST_KEYS);
    const values = collectLabelSuggestions(Array.from({ length: 80 }, (_, i) => pl([["app", `v${i}`]])));
    expect(values.values.get("app")).toHaveLength(MAX_LABEL_SUGGEST_VALUES);
    const rows = Array.from({ length: MAX_LABEL_SCAN_ROWS }, () => pl([["app", "same"]]));
    rows.push(pl([["late", "x"]]));
    expect(collectLabelSuggestions(rows).keys).toEqual(["app"]);
  });
});
