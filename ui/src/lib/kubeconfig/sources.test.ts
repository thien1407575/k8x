/**
 * CS-36 acceptance (slice 36-3, Zone C) — view-model helpers for the kubeconfig
 * sources UI. Planner-owned — READ-ONLY for the implementer (escalate after 2
 * CI failures). Spec: openspec/changes/cs-36-kubeconfig-import/{design.md §7,
 * ui-ux.md}. All data is fake (example.com).
 */
import { describe, expect, it } from "vitest";
import {
  FOLDER_MAX_FILES,
  MAX_EXTRA_SOURCES,
  PATH_CHECK_REASONS,
  baseName,
  checkSourcePath,
  contextOptionLabel,
  countContextsBySource,
  extraFilePaths,
  isFirstRun,
  shadowedHeadline,
  shadowedLine,
  sourceHealth,
  sourceLabels,
  statusCopy,
  withUnavailable,
  type SourceContext,
  type SourceReport,
  type SourceStatus,
} from "./sources";

const ctx = (name: string, source: string | null, current = false): SourceContext => ({ name, current, source });
const report = (over: Partial<SourceReport> & Pick<SourceReport, "path">): SourceReport => ({
  origin: "extra",
  kind: "file",
  status: "ok",
  files: [],
  truncated: false,
  ...over,
});

describe("caps mirror the Rust contract", () => {
  it("100 files per folder, 64 sources", () => {
    expect(FOLDER_MAX_FILES).toBe(100);
    expect(MAX_EXTRA_SOURCES).toBe(64);
  });
});

describe("baseName / sourceLabels", () => {
  it("handles both separators and a trailing one", () => {
    expect(baseName("/home/u/kube/prod.yaml")).toBe("prod.yaml");
    expect(baseName("C:\\Users\\u\\kube\\prod.yaml")).toBe("prod.yaml");
    expect(baseName("/home/u/kube/")).toBe("kube");
  });

  it("uses the file name when unique and prefixes the parent folder on a clash", () => {
    const labels = sourceLabels(["/a/team-a/config", "/a/team-b/config", "/a/solo/prod.yaml"]);
    expect(labels.get("/a/solo/prod.yaml")).toBe("prod.yaml");
    expect(labels.get("/a/team-a/config")).toBe("team-a/config");
    expect(labels.get("/a/team-b/config")).toBe("team-b/config");
    expect(new Set(labels.values()).size).toBe(3);
  });

  it("goes deeper until labels are unique (and never loops on identical paths)", () => {
    const labels = sourceLabels(["/x/a/shared/config", "/y/a/shared/config"]);
    expect(labels.get("/x/a/shared/config")).not.toBe(labels.get("/y/a/shared/config"));
    expect(sourceLabels(["/same/config", "/same/config"]).size).toBe(1);
  });
});

describe("contextOptionLabel (picker)", () => {
  const extra = new Set(["/h/kube/prod.yaml"]);
  const labels = sourceLabels(["/h/.kube/config", "/h/kube/prod.yaml"]);

  it("keeps the CS-05 text for base contexts", () => {
    expect(contextOptionLabel(ctx("dev", "/h/.kube/config"), labels, extra)).toBe("dev");
    expect(contextOptionLabel(ctx("dev", "/h/.kube/config", true), labels, extra)).toBe("dev (current)");
  });

  it("adds the source label only for contexts of an extra source", () => {
    expect(contextOptionLabel(ctx("prod", "/h/kube/prod.yaml"), labels, extra)).toBe("prod — prod.yaml");
    expect(contextOptionLabel(ctx("prod", "/h/kube/prod.yaml", true), labels, extra)).toBe(
      "prod (current) — prod.yaml",
    );
    expect(contextOptionLabel(ctx("legacy", null), labels, extra)).toBe("legacy");
  });
});

describe("extraFilePaths", () => {
  it("collects extra file sources and the ok files of extra folders, never base files", () => {
    const reports: SourceReport[] = [
      report({ origin: "base", path: "/h/.kube/config" }),
      report({ path: "/h/kube/one.yaml" }),
      report({ path: "/h/kube/missing.yaml", status: "missing" }),
      report({
        kind: "folder",
        path: "/h/kube/dir",
        files: [
          { path: "/h/kube/dir/a.yaml", status: "ok", contexts: 1 },
          { path: "/h/kube/dir/b.yaml", status: "invalid", contexts: 0 },
        ],
      }),
    ];
    expect([...extraFilePaths(reports)].sort()).toEqual(["/h/kube/dir/a.yaml", "/h/kube/one.yaml"]);
  });
});

describe("sourceHealth / statusCopy", () => {
  it("file: ok or unavailable", () => {
    expect(sourceHealth(report({ path: "/a" }))).toBe("ok");
    expect(sourceHealth(report({ path: "/a", status: "missing" }))).toBe("unavailable");
    expect(sourceHealth(report({ path: "/a", status: "invalid" }))).toBe("unavailable");
  });

  it("folder: ok, partial (some files failed), empty, unavailable", () => {
    const files = (...s: SourceStatus[]) =>
      s.map((status, i) => ({ path: `/d/${i}.yaml`, status, contexts: 1 }));
    const folder = (over: Partial<SourceReport>) => report({ kind: "folder", path: "/d", ...over });
    expect(sourceHealth(folder({ files: files("ok", "ok") }))).toBe("ok");
    expect(sourceHealth(folder({ files: files("ok", "invalid") }))).toBe("partial");
    expect(sourceHealth(folder({ files: [] }))).toBe("empty");
    expect(sourceHealth(folder({ status: "missing" }))).toBe("unavailable");
  });

  it("every non-ok status has distinct, content-free, actionable copy", () => {
    const all: SourceStatus[] = [
      "missing",
      "notRegularFile",
      "notADirectory",
      "tooLarge",
      "unreadable",
      "invalid",
    ];
    const copies = all.map(statusCopy);
    expect(new Set(copies).size).toBe(all.length);
    for (const c of copies) {
      expect(c.length).toBeGreaterThan(20);
      expect(c.endsWith(".")).toBe(true);
    }
    expect(statusCopy("tooLarge")).toContain("1 MiB");
  });
});

describe("shadowed warning copy", () => {
  const labels = sourceLabels(["/h/.kube/config", "/h/kube/b.yaml", "/h/kube/c.yaml"]);
  it("is null when nothing is shadowed, singular/plural otherwise", () => {
    expect(shadowedHeadline([])).toBeNull();
    const one = [{ name: "prod", source: "/h/kube/b.yaml", winner: "/h/.kube/config" }];
    expect(shadowedHeadline(one)).toBe("1 context is hidden because an earlier source defines the same name.");
    const two = [...one, { name: "dev", source: "/h/kube/c.yaml", winner: "/h/.kube/config" }];
    expect(shadowedHeadline(two)).toBe("2 contexts are hidden because earlier sources define the same name.");
  });

  it("names the context, the hidden source and the winner by label", () => {
    const line = shadowedLine({ name: "prod", source: "/h/kube/b.yaml", winner: "/h/.kube/config" }, labels);
    expect(line).toBe("prod in b.yaml is hidden by config");
  });
});

describe("isFirstRun", () => {
  const baseMissing = report({ origin: "base", path: "/h/.kube/config", status: "missing" });
  it("true only when nothing is listed, no extra source exists and no base file was read", () => {
    expect(isFirstRun([], [])).toBe(true);
    expect(isFirstRun([], [baseMissing])).toBe(true);
    expect(isFirstRun([ctx("a", "/x")], [baseMissing])).toBe(false);
    expect(isFirstRun([], [baseMissing, report({ path: "/h/kube/a.yaml", status: "missing" })])).toBe(false);
    expect(isFirstRun([], [report({ origin: "base", path: "/h/.kube/config" })])).toBe(false);
  });
});

describe("withUnavailable", () => {
  const prev = [ctx("a", "/h/a.yaml"), ctx("b", "/h/b.yaml"), ctx("c", "/h/c.yaml", true)];

  it("keeps contexts of a source that is no longer readable, marked unavailable, after the live ones", () => {
    const next = [ctx("a", "/h/a.yaml")];
    const reports = [
      report({ path: "/h/a.yaml" }),
      report({ path: "/h/b.yaml", status: "missing" }),
      report({ path: "/h/c.yaml", status: "invalid" }),
    ];
    const out = withUnavailable(prev, next, reports);
    expect(out.map((c) => [c.name, c.unavailable])).toEqual([
      ["a", false],
      ["b", true],
      ["c", true],
    ]);
    expect(out.find((c) => c.name === "c")?.current).toBe(false);
  });

  it("drops a context that was removed from a file that is still readable", () => {
    const out = withUnavailable(prev, [ctx("a", "/h/a.yaml")], [
      report({ path: "/h/a.yaml" }),
      report({ path: "/h/b.yaml" }),
      report({ path: "/h/c.yaml" }),
    ]);
    expect(out.map((c) => c.name)).toEqual(["a"]);
  });

  it("treats a folder file that failed like an unreadable source", () => {
    const out = withUnavailable([ctx("k", "/d/k.yaml")], [], [
      report({
        kind: "folder",
        path: "/d",
        files: [{ path: "/d/k.yaml", status: "invalid", contexts: 0 }],
      }),
    ]);
    expect(out).toEqual([{ name: "k", current: false, source: "/d/k.yaml", unavailable: true }]);
  });

  it("never duplicates a name that is live again", () => {
    const out = withUnavailable([ctx("a", "/h/old.yaml")], [ctx("a", "/h/new.yaml")], [
      report({ path: "/h/old.yaml", status: "missing" }),
      report({ path: "/h/new.yaml" }),
    ]);
    expect(out.map((c) => [c.name, c.source, c.unavailable])).toEqual([["a", "/h/new.yaml", false]]);
  });
});

describe("countContextsBySource", () => {
  it("counts per source path and ignores contexts without one", () => {
    const m = countContextsBySource([ctx("a", "/x"), ctx("b", "/x"), ctx("c", "/y"), ctx("d", null)]);
    expect(m.get("/x")).toBe(2);
    expect(m.get("/y")).toBe(1);
    expect(m.size).toBe(2);
  });
});

describe("checkSourcePath", () => {
  it("accepts absolute paths and strips surrounding quotes and whitespace", () => {
    expect(checkSourcePath("  /home/u/kube/prod.yaml  ")).toEqual({ ok: true, path: "/home/u/kube/prod.yaml" });
    expect(checkSourcePath('"C:\\Users\\u\\My Kube\\prod.yaml"')).toEqual({
      ok: true,
      path: "C:\\Users\\u\\My Kube\\prod.yaml",
    });
    expect(checkSourcePath("C:/Users/u/kube")).toEqual({ ok: true, path: "C:/Users/u/kube" });
  });

  it("rejects with the documented reason", () => {
    const reason = (t: string) => {
      const r = checkSourcePath(t);
      return r.ok ? null : r.reason;
    };
    expect(reason("   ")).toBe(PATH_CHECK_REASONS.empty);
    expect(reason("kube/prod.yaml")).toBe(PATH_CHECK_REASONS.relative);
    expect(reason("~/kube")).toBe(PATH_CHECK_REASONS.relative);
    expect(reason("\\\\server\\share\\k.yaml")).toBe(PATH_CHECK_REASONS.network);
    expect(reason("//server/share/k.yaml")).toBe(PATH_CHECK_REASONS.network);
    expect(reason("\\\\.\\pipe\\x")).toBe(PATH_CHECK_REASONS.network);
    expect(reason("/home/u/../etc")).toBe(PATH_CHECK_REASONS.parent);
    expect(reason("C:\\Users\\u\\..\\x")).toBe(PATH_CHECK_REASONS.parent);
    expect(reason("/home/u/a\nb")).toBe(PATH_CHECK_REASONS.control);
    expect(reason(`/${"a".repeat(1100)}`)).toBe(PATH_CHECK_REASONS.tooLong);
  });
});
