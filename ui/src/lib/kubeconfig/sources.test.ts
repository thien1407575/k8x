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
  PASTE_NAME_MAX_CHARS,
  PASTE_NAME_REASON,
  PATH_CHECK_REASONS,
  PROGRAM_DETAILS_BUTTON,
  PROGRAM_DETAILS_EMPTY,
  PROGRAM_DETAILS_TRUNCATED,
  TRUST_NEEDS_DETAILS,
  UNAVAILABLE_COPY,
  baseName,
  checkSourcePath,
  contextAvailability,
  contextOptionLabel,
  contextOptionSuffix,
  countContextsBySource,
  extraFilePaths,
  flagLabel,
  isFirstRun,
  pasteNameCheck,
  programLine,
  programWarning,
  revokeAnnouncement,
  revokeKey,
  shadowedHeadline,
  shadowedLine,
  sourceHealth,
  sourceLabels,
  statusCopy,
  terminalNote,
  trustBlock,
  trustConfirmCopy,
  trustEnabled,
  unavailableCopy,
  withUnavailable,
  type FileReport,
  type ProgramInfo,
  type SourceContext,
  type SourceReport,
  type SourceStatus,
  type UnavailableReason,
} from "./sources";

const file = (path: string, status: SourceStatus, contexts = 1, over: Partial<FileReport> = {}): FileReport => ({
  path,
  status,
  contexts,
  digest: null,
  runsPrograms: [],
  flags: [],
  needsTrust: false,
  trusted: false,
  inTerminal: true,
  programs: [],
  trustKey: null,
  ...over,
});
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
  // lazy: the stub throws, and a throw at collection time would hide the per-test red state
  const labelsOf = () => sourceLabels(["/h/.kube/config", "/h/kube/prod.yaml"]);

  it("keeps the CS-05 text for base contexts", () => {
    const labels = labelsOf();
    expect(contextOptionLabel(ctx("dev", "/h/.kube/config"), labels, extra)).toBe("dev");
    expect(contextOptionLabel(ctx("dev", "/h/.kube/config", true), labels, extra)).toBe("dev (current)");
  });

  it("adds the source label only for contexts of an extra source", () => {
    const labels = labelsOf();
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
        files: [file("/h/kube/dir/a.yaml", "ok", 1), file("/h/kube/dir/b.yaml", "invalid", 0)],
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
    const files = (...s: SourceStatus[]) => s.map((status, i) => file(`/d/${i}.yaml`, status));
    const folder = (over: Partial<SourceReport>) => report({ kind: "folder", path: "/d", ...over });
    expect(sourceHealth(folder({ files: files("ok", "ok") }))).toBe("ok");
    expect(sourceHealth(folder({ files: files("ok", "invalid") }))).toBe("partial");
    expect(sourceHealth(folder({ files: [] }))).toBe("empty");
    expect(sourceHealth(folder({ status: "missing" }))).toBe("unavailable");
  });

  it("the G1 statuses count as unavailable (file) or partial (folder child)", () => {
    expect(sourceHealth(report({ path: "/a", status: "notAllowed" }))).toBe("unavailable");
    expect(sourceHealth(report({ path: "/a", status: "overLimit" }))).toBe("unavailable");
    const folder = report({
      kind: "folder",
      path: "/d",
      files: [file("/d/0.yaml", "ok"), file("/d/1.yaml", "overLimit", 0)],
    });
    expect(sourceHealth(folder)).toBe("partial");
  });

  it("every non-ok status has distinct, content-free, actionable copy", () => {
    const all: SourceStatus[] = [
      "missing",
      "notRegularFile",
      "notADirectory",
      "tooLarge",
      "unreadable",
      "invalid",
      "notAllowed",
      "overLimit",
    ];
    const copies = all.map(statusCopy);
    expect(new Set(copies).size).toBe(all.length);
    for (const c of copies) {
      expect(c.length).toBeGreaterThan(20);
      expect(c.endsWith(".")).toBe(true);
    }
    expect(statusCopy("tooLarge")).toContain("1 MiB");
    expect(statusCopy("notAllowed")).toBe(
      "This location is not allowed. Choose a file outside protected folders such as .ssh.",
    );
    expect(statusCopy("overLimit")).toBe("Skipped: too many files or too slow. Remove a source, then reload.");
  });
});

describe("shadowed warning copy", () => {
  const labelsOf = () => sourceLabels(["/h/.kube/config", "/h/kube/b.yaml", "/h/kube/c.yaml"]);
  it("is null when nothing is shadowed, singular/plural otherwise", () => {
    expect(shadowedHeadline([])).toBeNull();
    const one = [{ name: "prod", source: "/h/kube/b.yaml", winner: "/h/.kube/config" }];
    expect(shadowedHeadline(one)).toBe("1 context is hidden because an earlier source defines the same name.");
    const two = [...one, { name: "dev", source: "/h/kube/c.yaml", winner: "/h/.kube/config" }];
    expect(shadowedHeadline(two)).toBe("2 contexts are hidden because earlier sources define the same name.");
  });

  it("names the context, the hidden source and the winner by label", () => {
    const labels = labelsOf();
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
        files: [file("/d/k.yaml", "invalid", 0)],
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

describe("context availability (G1 H1/H2/M1)", () => {
  const meta = (needsTrust: boolean, unavailable: UnavailableReason | null) => ({
    name: "c",
    needsTrust,
    unavailable,
  });

  it("a refused context stays unavailable even when it also needs trust", () => {
    expect(contextAvailability(meta(false, null))).toBe("available");
    expect(contextAvailability(meta(true, null))).toBe("needsTrust");
    expect(contextAvailability(meta(false, "crossFileReference"))).toBe("unavailable");
    expect(contextAvailability(meta(true, "programPathNotAllowed"))).toBe("unavailable");
  });

  it("picker suffix: none, (needs trust), (unavailable)", () => {
    expect(contextOptionSuffix("available")).toBe("");
    expect(contextOptionSuffix("needsTrust")).toBe(" (needs trust)");
    expect(contextOptionSuffix("unavailable")).toBe(" (unavailable)");
  });

  it("every refusal reason has its own static sentence", () => {
    const reasons: UnavailableReason[] = ["crossFileReference", "fileReferenceNotAllowed", "programPathNotAllowed"];
    const copies = reasons.map(unavailableCopy);
    expect(new Set(copies).size).toBe(3);
    expect(copies).toEqual(reasons.map((r) => UNAVAILABLE_COPY[r]));
    expect(unavailableCopy("programPathNotAllowed")).toBe(
      "This file points to a program next to it, so k8x will not run it.",
    );
    for (const c of copies) expect(c.endsWith(".")).toBe(true);
  });
});

describe("trust block (G1 H1)", () => {
  const digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

  it("labels the flags and keeps the order TLS first, proxy second", () => {
    expect(flagLabel("insecureSkipTlsVerify")).toBe("Skips TLS verification");
    expect(flagLabel("proxyUrl")).toBe("Uses a proxy");
  });

  it("needs trust: shows the program basename and the flags, carries the digest to send back", () => {
    const f = file("/h/kube/eks.yaml", "ok", 1, {
      needsTrust: true,
      runsPrograms: ["aws"],
      flags: ["proxyUrl", "insecureSkipTlsVerify"],
      digest,
    });
    expect(trustBlock(f)).toEqual({
      state: "needsTrust",
      programs: ["aws"],
      flags: ["Skips TLS verification", "Uses a proxy"],
      digest,
    });
  });

  it("trusted wins over needs-trust; plain and base files have no block", () => {
    const trusted = file("/h/kube/eks.yaml", "ok", 1, { trusted: true, runsPrograms: ["aws"], digest });
    expect(trustBlock(trusted)?.state).toBe("trusted");
    expect(trustBlock(file("/h/kube/plain.yaml", "ok"))).toBeNull();
    // a base file that runs a program (user's own kubectl config) needs no decision
    expect(trustBlock(file("/h/.kube/config", "ok", 2, { runsPrograms: ["aws"] }))).toBeNull();
  });

  it("the confirmation names every program and says trust ends when the file changes", () => {
    const one = trustConfirmCopy(["aws"]);
    expect(one).toContain("aws");
    expect(one).toContain("Trust ends if the file changes.");
    const two = trustConfirmCopy(["aws", "gke-gcloud-auth-plugin"]);
    expect(two).toContain("aws");
    expect(two).toContain("gke-gcloud-auth-plugin");
    const none = trustConfirmCopy([]);
    expect(none.length).toBeGreaterThan(20);
    expect(none).toContain("Trust ends if the file changes.");
  });
});

describe("terminal note (G1 L3, H1)", () => {
  it("is null when every file is in the terminal and nothing was dropped", () => {
    expect(terminalNote([file("/a", "ok"), file("/b", "ok")], 0)).toBeNull();
  });

  it("says how many files the 16 KiB cap dropped, singular and plural", () => {
    expect(terminalNote([], 1)).toBe("1 file is not in the terminal because the list is too long.");
    expect(terminalNote([], 3)).toBe("3 files are not in the terminal because the list is too long.");
  });

  it("a file kept out for trust or name reasons alone does not raise the global note", () => {
    expect(terminalNote([file("/a", "ok", 1, { inTerminal: false })], 0)).toBeNull();
  });
});

describe("pasteNameCheck (G1 M4; Rust re-validates)", () => {
  it("caps and reason are pinned", () => {
    expect(PASTE_NAME_MAX_CHARS).toBe(64);
    expect(PASTE_NAME_REASON).toBe("Use a name like prod.yaml: letters, digits, - and _, ending in .yaml or .yml.");
  });

  it("accepts a single yaml/yml component and trims whitespace", () => {
    expect(pasteNameCheck(" prod.yaml ")).toEqual({ ok: true, name: "prod.yaml" });
    expect(pasteNameCheck("my-cluster_1.YML")).toEqual({ ok: true, name: "my-cluster_1.YML" });
  });

  it("rejects separators, streams, traversal, wrong extensions, hidden and reserved names", () => {
    const bad = [
      "",
      "prod",
      "prod.txt",
      ".hidden.yaml",
      "a/b.yaml",
      "a\\b.yaml",
      "../x.yaml",
      "..\\x.yaml",
      "a:b.yaml",
      "a.yaml:stream",
      "a.yaml.",
      "a b.yaml",
      "é.yaml",
      "con.yaml",
      "NUL.yml",
      "Com1.yaml",
      `${"a".repeat(PASTE_NAME_MAX_CHARS)}.yaml`,
    ];
    for (const t of bad) {
      const r = pasteNameCheck(t);
      expect(r.ok, `should reject ${JSON.stringify(t)}`).toBe(false);
      if (!r.ok) expect(r.reason).toBe(PASTE_NAME_REASON);
    }
  });
});

// G1 fix round 2 (security-design-review-r2.md C1, C2, C4)
describe("program indicators (G1 round 2 C2)", () => {
  const prog = (over: Partial<ProgramInfo> = {}): ProgramInfo => ({
    name: "aws",
    absolute: false,
    argCount: 1,
    envNames: ["AWS_PROFILE"],
    interpreter: false,
    ...over,
  });

  it("formats PATH lookup, argument count and env names", () => {
    expect(programLine(prog())).toBe("Runs a program: aws · found on PATH · 1 argument · sets AWS_PROFILE");
    expect(programLine(prog({ argCount: 3, envNames: ["AWS_PROFILE", "AWS_REGION"] }))).toBe(
      "Runs a program: aws · found on PATH · 3 arguments · sets AWS_PROFILE, AWS_REGION",
    );
  });

  it("formats a fixed path with no arguments and no env", () => {
    expect(programLine(prog({ name: "my-plugin.exe", absolute: true, argCount: 0, envNames: [] }))).toBe(
      "Runs a program: my-plugin.exe · at a fixed path · no arguments",
    );
  });

  it("warns about a shell or interpreter, and only then", () => {
    expect(programWarning(prog({ name: "powershell", argCount: 3, interpreter: true }))).toBe(
      "powershell is a shell or script interpreter. Its arguments can run anything; only trust this file if you wrote it.",
    );
    expect(programWarning(prog())).toBeNull();
  });
});

describe("revoke by the trust key (G1 round 2 C4)", () => {
  const key = "\\\\?\\C:\\h\\kube\\eks.yaml";

  it("sends the canonical key, never the display path", () => {
    const f = file("C:\\h\\kube\\eks.yaml", "ok", 1, { trusted: true, trustKey: key });
    expect(revokeKey(f)).toBe(key);
    expect(revokeKey(f)).not.toBe(f.path);
  });

  it("is null (Revoke disabled) without a key or when not trusted", () => {
    expect(revokeKey(file("C:\\h\\kube\\eks.yaml", "ok", 1, { trusted: true, trustKey: null }))).toBeNull();
    expect(revokeKey(file("C:\\h\\kube\\eks.yaml", "ok", 1, { trusted: false, trustKey: key }))).toBeNull();
  });

  it("announces the result, including when nothing was removed", () => {
    expect(revokeAnnouncement("eks.yaml", true)).toBe("Revoked trust for eks.yaml.");
    expect(revokeAnnouncement("eks.yaml", false)).toBe(
      "Nothing to revoke for eks.yaml. Reload to see the current state.",
    );
  });
});

describe("program environment refusal (G1 round 2 C1)", () => {
  it("has its own static sentence, distinct from the other refusals", () => {
    const reasons: UnavailableReason[] = [
      "crossFileReference",
      "fileReferenceNotAllowed",
      "programPathNotAllowed",
      "programEnvNotAllowed",
    ];
    const copies = reasons.map(unavailableCopy);
    expect(new Set(copies).size).toBe(4);
    expect(unavailableCopy("programEnvNotAllowed")).toBe(
      "This file changes how its program starts, so k8x will not run it.",
    );
    expect(UNAVAILABLE_COPY.programEnvNotAllowed).toBe(unavailableCopy("programEnvNotAllowed"));
  });
});

describe("conflicting sign-in refusal (Fable C1 re-check F4)", () => {
  it("has its own static sentence, distinct from the other refusals", () => {
    const reasons: UnavailableReason[] = [
      "crossFileReference",
      "fileReferenceNotAllowed",
      "conflictingAuth",
      "programPathNotAllowed",
      "programEnvNotAllowed",
    ];
    const copies = reasons.map(unavailableCopy);
    expect(new Set(copies).size).toBe(5);
    expect(unavailableCopy("conflictingAuth")).toBe(
      "This file gives one user two sign-in methods, so k8x will not use it.",
    );
    expect(UNAVAILABLE_COPY.conflictingAuth).toBe(unavailableCopy("conflictingAuth"));
  });
});

describe("program details before trust (OQ-13)", () => {
  const digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  const other = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  const needs = (over: Partial<FileReport> = {}) =>
    file("C:\\h\\kube\\eks.yaml", "ok", 1, { digest, needsTrust: true, trusted: false, inTerminal: false, ...over });

  it("keeps Trust disabled until the detail for the shown digest is loaded", () => {
    expect(trustEnabled(needs(), null)).toBe(false);
    expect(trustEnabled(needs(), other)).toBe(false);
    expect(trustEnabled(needs(), digest)).toBe(true);
  });

  it("is required for a flags-only file too", () => {
    const flagsOnly = needs({ flags: ["insecureSkipTlsVerify"], runsPrograms: [], programs: [] });
    expect(trustEnabled(flagsOnly, null)).toBe(false);
    expect(trustEnabled(flagsOnly, digest)).toBe(true);
  });

  it("never enables Trust for a trusted file, a file that needs no trust, or a file without a digest", () => {
    expect(trustEnabled(needs({ trusted: true, inTerminal: true }), digest)).toBe(false);
    expect(trustEnabled(needs({ needsTrust: false }), digest)).toBe(false);
    expect(trustEnabled(needs({ digest: null }), digest)).toBe(false);
    expect(trustEnabled(needs({ digest: null }), null)).toBe(false);
  });

  it("uses the static copy of ui-ux.md §8", () => {
    expect(PROGRAM_DETAILS_BUTTON).toBe("Show program details");
    expect(PROGRAM_DETAILS_TRUNCATED).toBe("Some details were cut or cleaned for display.");
    expect(PROGRAM_DETAILS_EMPTY).toBe("No programs.");
    expect(TRUST_NEEDS_DETAILS).toBe("Show the program details first.");
  });
});
