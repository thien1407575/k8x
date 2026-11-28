/**
 * CS-36 36-3 — component tests for Settings > Kubeconfig sources, written from
 * the states of `openspec/changes/cs-36-kubeconfig-import/ui-ux.md` (§2, §4,
 * §6). All data is fake (example.com / fake paths, no real digests of secrets).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import KubeconfigSources, { type KubeconfigSourcesProps } from "./KubeconfigSources";
import type { KubeconfigSourcesView } from "../../lib/api";
import {
  PROGRAM_DETAILS_EMPTY,
  PROGRAM_DETAILS_TRUNCATED,
  TRUST_NEEDS_DETAILS,
  UNAVAILABLE_COPY,
} from "../../lib/kubeconfig/sources";

afterEach(cleanup);

type Report = KubeconfigSourcesView["reports"][number];
type FileRep = Report["files"][number];

const DIGEST = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const file = (path: string, over: Partial<FileRep> = {}): FileRep => ({
  path,
  status: "ok",
  contexts: 1,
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
const source = (path: string, over: Partial<Report> = {}): Report => ({
  origin: "extra",
  kind: "file",
  path,
  status: "ok",
  files: [file(path, { contexts: 2 })],
  truncated: false,
  ...over,
});
const view = (reports: Report[], over: Partial<KubeconfigSourcesView> = {}): KubeconfigSourcesView => ({
  sources: reports.filter((r) => r.origin === "extra").map((r) => ({ kind: r.kind, path: r.path })),
  reports,
  contextMeta: [],
  shadowed: [],
  writable: true,
  terminalDropped: 0,
  ...over,
});
const meta = (name: string, filePath: string, unavailable: KubeconfigSourcesView["contextMeta"][number]["unavailable"]) => ({
  name,
  origin: "extra" as const,
  file: filePath,
  runsProgram: null,
  flags: [],
  needsTrust: false,
  unavailable,
});

const EKS = "/h/kube/eks.yaml";
const program = { name: "aws", absolute: false, argCount: 1, envNames: ["AWS_PROFILE"], interpreter: false };
const needsTrustFile = (over: Partial<FileRep> = {}) =>
  file(EKS, {
    digest: DIGEST,
    needsTrust: true,
    inTerminal: false,
    runsPrograms: ["aws"],
    programs: [program],
    trustKey: "/h/kube/eks.yaml",
    ...over,
  });

function setup(v: KubeconfigSourcesView | null, over: Partial<KubeconfigSourcesProps> = {}) {
  const props: KubeconfigSourcesProps = {
    view: v,
    loading: false,
    loadFailed: false,
    onReload: vi.fn(),
    onAdd: vi.fn(async () => view([source("/h/kube/prod.yaml")])),
    onRemove: vi.fn(async () => view([])),
    onTrust: vi.fn(async () => view([source(EKS, { files: [needsTrustFile({ needsTrust: false, trusted: true })] })])),
    onUntrust: vi.fn(async () => ({ view: view([]), removed: true })),
    onProgramDetail: vi.fn(async () => ({
      digest: DIGEST,
      programs: [{ name: "aws", path: "/usr/bin/aws", args: ["eks", "<b>get-token</b>"], truncated: false }],
      truncated: false,
    })),
    ...over,
  };
  render(<KubeconfigSources {...props} />);
  return props;
}

const live = () => screen.getByTestId("kubeconfig-live");
const pathField = () => screen.getByLabelText("Path of a kubeconfig file or folder") as HTMLInputElement;
const type = (text: string) => fireEvent.change(pathField(), { target: { value: text } });

describe("loading and failure (§6)", () => {
  it("shows two skeleton rows and no list while the first load runs", () => {
    setup(null, { loading: true });
    expect(screen.getAllByTestId("kubeconfig-skeleton")).toHaveLength(2);
    expect(screen.queryByRole("list", { name: "Sources" })).toBeNull();
  });

  it("a failed load shows an alert with Reload, never content", () => {
    const p = setup(null, { loadFailed: true });
    expect(screen.getByRole("alert").textContent).toContain("Could not read the sources. Reload to try again.");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(p.onReload).toHaveBeenCalledTimes(1);
  });

  it("Reload keeps its label while loading (aria-busy) and ignores a click", () => {
    const p = setup(view([]), { loading: true });
    const btn = screen.getByRole("button", { name: "Reload" });
    expect(btn.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(btn);
    expect(p.onReload).not.toHaveBeenCalled();
  });
});

describe("source rows (§2.1)", () => {
  it("ok: label, kind as text, context count, full path", () => {
    setup(view([source("/h/kube/prod.yaml")]));
    const row = screen.getByTestId("kubeconfig-source-/h/kube/prod.yaml");
    expect(row.textContent).toContain("prod.yaml");
    expect(row.textContent).toContain("File");
    expect(row.textContent).toContain("2 contexts");
    expect(within(row).getByText("/h/kube/prod.yaml")).toBeTruthy();
    expect(screen.getByText("1 of 64")).toBeTruthy();
  });

  it("partial folder: counts, the failing file with its copy, and the 100-file cap line", () => {
    const r = source("/h/kube/clusters", {
      kind: "folder",
      truncated: true,
      files: [file("/h/kube/clusters/a.yaml", { contexts: 5 }), file("/h/kube/clusters/old.yaml", { status: "invalid", contexts: 0 })],
    });
    setup(view([r]));
    const row = screen.getByTestId("kubeconfig-source-/h/kube/clusters");
    expect(row.textContent).toContain("5 contexts · 1 file skipped");
    expect(row.textContent).toContain("old.yaml — Not a valid kubeconfig. Fix the YAML, then reload.");
    expect(row.textContent).toContain("first 100 files read");
  });

  it("unavailable: the status copy replaces the count, and the header chip counts it", () => {
    setup(view([source("/h/kube/gone.yaml", { status: "missing", files: [] })]));
    const row = screen.getByTestId("kubeconfig-source-/h/kube/gone.yaml");
    expect(row.textContent).toContain("Not found. Restore it or remove this source.");
    expect(screen.getByText("1 needs attention")).toBeTruthy();
  });

  it("an empty folder says so", () => {
    setup(view([source("/h/kube/none", { kind: "folder", files: [] })]));
    expect(screen.getByText("No contexts in this folder")).toBeTruthy();
  });

  it("lists the failing files of a folder (max 5, then 'and K more')", () => {
    const bad = Array.from({ length: 7 }, (_, i) => file(`/d/bad${i}.yaml`, { status: "invalid", contexts: 0 }));
    setup(view([source("/d", { kind: "folder", files: bad })]));
    expect(screen.getByText("and 2 more")).toBeTruthy();
  });

  it("Remove acts at once, is named after the row, and announces that the file is unchanged", async () => {
    const p = setup(view([source("/h/kube/prod.yaml")]));
    fireEvent.click(screen.getByRole("button", { name: "Remove prod.yaml" }));
    expect(p.onRemove).toHaveBeenCalledWith("file", "/h/kube/prod.yaml");
    await waitFor(() => expect(live().textContent).toBe("Removed prod.yaml. The file was not changed."));
  });
});

describe("add flow (§2.2)", () => {
  it("Add is disabled until the path passes, with the reason shown", () => {
    setup(view([]));
    const add = screen.getByRole("button", { name: "Add" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(screen.getByTestId("kubeconfig-path-reason").textContent).toContain("Enter the full path");
    type("kube/prod.yaml");
    expect(add.disabled).toBe(true);
    expect(screen.getByTestId("kubeconfig-path-reason").textContent).toContain("Use a full path");
    type('"/h/kube/prod.yaml"');
    expect(add.disabled).toBe(false);
  });

  it("sends the chosen kind and the cleaned path, clears the field and announces the result", async () => {
    const p = setup(view([]));
    fireEvent.click(screen.getByRole("radio", { name: "Folder" }));
    type('  "/h/kube/prod.yaml"  ');
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(p.onAdd).toHaveBeenCalledWith("folder", "/h/kube/prod.yaml");
    await waitFor(() => expect(live().textContent).toBe("Added prod.yaml. 2 contexts."));
    expect(pathField().value).toBe("");
  });

  it("shows a refusal inline (role=alert) and keeps the text", async () => {
    const onAdd = vi.fn(async () => {
      throw { kind: "invalid", message: "Already added." };
    });
    setup(view([]), { onAdd });
    type("/h/kube/prod.yaml");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const alert = await screen.findByTestId("kubeconfig-add-error");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toBe("Already added.");
    expect(pathField().value).toBe("/h/kube/prod.yaml");
  });

  it("paste import is a disabled disclosure with its reason (before 36-4)", () => {
    setup(view([]));
    const btn = screen.getByRole("button", { name: /Paste a kubeconfig instead/ }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByText("Paste import arrives in the next update")).toBeTruthy();
  });
});

describe("read-only settings (§6)", () => {
  it("disables every control, keeps the list, and points to the read-only reason", () => {
    setup(view([source("/h/kube/prod.yaml")]), { readOnly: true, readOnlyId: "ro" });
    expect((pathField()).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
    const remove = screen.getByRole("button", { name: "Remove prod.yaml" }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    expect(remove.getAttribute("aria-describedby")).toBe("ro");
    expect(screen.getByTestId("kubeconfig-source-/h/kube/prod.yaml")).toBeTruthy();
  });
});

describe("shadowed and terminal notes (§4, §2.4)", () => {
  it("shows the shadowed headline and lines as a status, not dismissible", () => {
    setup(
      view([source("/h/.kube/config", { origin: "base" }), source("/h/kube/prod.yaml")], {
        shadowed: [{ name: "prod", source: "/h/kube/prod.yaml", winner: "/h/.kube/config" }],
      }),
    );
    const box = screen.getByTestId("kubeconfig-shadowed");
    expect(box.getAttribute("role")).toBe("status");
    expect(box.textContent).toContain("1 context is hidden because an earlier source defines the same name.");
    expect(box.textContent).toContain("prod in prod.yaml is hidden by config");
  });

  it("warns when files were dropped from the terminal list", () => {
    setup(view([source("/h/kube/prod.yaml")], { terminalDropped: 2 }));
    expect(screen.getByText("2 files are not in the terminal because the list is too long.")).toBeTruthy();
  });

  it("marks a file kept out of the terminal with a chip and the hint", () => {
    setup(view([source("/h/kube/prod.yaml", { files: [file("/h/kube/prod.yaml", { inTerminal: false })] })]));
    expect(screen.getByText("Not in terminal")).toBeTruthy();
    expect(screen.getByText("A terminal opens only trusted files without cross-file names.")).toBeTruthy();
  });
});

describe("trust block (§2.4, OQ-13)", () => {
  const needs = () => view([source(EKS, { files: [needsTrustFile()] })]);

  it("needs trust: headline, program line, contexts-disabled copy, and Trust disabled with the hint", () => {
    setup(needs());
    const block = screen.getByTestId(`kubeconfig-trust-${EKS}`);
    expect(block.textContent).toContain("This file can run a program on your computer");
    expect(block.textContent).toContain("Runs a program: aws · found on PATH · 1 argument · sets AWS_PROFILE");
    expect(block.textContent).toContain("Trust it to enable its contexts.");
    const trust = screen.getByRole("button", { name: "Trust this file…" }) as HTMLButtonElement;
    expect(trust.disabled).toBe(true);
    expect(block.textContent).toContain(TRUST_NEEDS_DETAILS);
  });

  it("an interpreter gets the stronger warning line", () => {
    const f = needsTrustFile({
      runsPrograms: ["bash"],
      programs: [{ ...program, name: "bash", interpreter: true }],
    });
    setup(view([source(EKS, { files: [f] })]));
    expect(
      screen.getByText("bash is a shell or script interpreter. Its arguments can run anything; only trust this file if you wrote it."),
    ).toBeTruthy();
  });

  it("flags-only: its own headline, flags, and no program line", () => {
    const f = needsTrustFile({ runsPrograms: [], programs: [], flags: ["proxyUrl", "insecureSkipTlsVerify"] });
    setup(view([source(EKS, { files: [f] })]));
    const block = screen.getByTestId(`kubeconfig-trust-${EKS}`);
    expect(block.textContent).toContain("This file turns off TLS checks or uses a proxy");
    expect(block.textContent).toContain("Skips TLS verification");
    expect(block.textContent).toContain("Uses a proxy");
    expect(block.textContent).not.toContain("Runs a program");
  });

  it("Show program details loads for the shown digest and renders plain text only", async () => {
    const p = setup(needs());
    fireEvent.click(screen.getByRole("button", { name: "Show program details" }));
    expect(p.onProgramDetail).toHaveBeenCalledWith(EKS, DIGEST);
    const detail = await screen.findByTestId("kubeconfig-program-detail");
    expect(detail.textContent).toContain("/usr/bin/aws");
    expect(detail.textContent).toContain("<b>get-token</b>");
    expect(detail.querySelector("b")).toBeNull();
    expect(screen.queryByRole("button", { name: "Show program details" })).toBeNull();
    expect((screen.getByRole("button", { name: "Trust this file…" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows the truncated note and 'No programs.' for an empty flags-only detail", async () => {
    const onProgramDetail = vi.fn(async () => ({ digest: DIGEST, programs: [], truncated: true }));
    const f = needsTrustFile({ runsPrograms: [], programs: [], flags: ["proxyUrl"] });
    setup(view([source(EKS, { files: [f] })]), { onProgramDetail });
    fireEvent.click(screen.getByRole("button", { name: "Show program details" }));
    const detail = await screen.findByTestId("kubeconfig-program-detail");
    expect(detail.textContent).toContain(PROGRAM_DETAILS_EMPTY);
    expect(detail.textContent).toContain(PROGRAM_DETAILS_TRUNCATED);
  });

  it("a detail for another digest is ignored (Trust stays disabled)", async () => {
    const onProgramDetail = vi.fn(async () => ({ digest: "e".repeat(64), programs: [], truncated: false }));
    setup(needs(), { onProgramDetail });
    fireEvent.click(screen.getByRole("button", { name: "Show program details" }));
    await waitFor(() => expect(onProgramDetail).toHaveBeenCalled());
    expect((screen.getByRole("button", { name: "Trust this file…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("the detail is dropped when the digest changes", async () => {
    const p = setup(needs());
    fireEvent.click(screen.getByRole("button", { name: "Show program details" }));
    await screen.findByTestId("kubeconfig-program-detail");
    cleanup();
    const changed = view([source(EKS, { files: [needsTrustFile({ digest: "f".repeat(64) })] })]);
    render(<KubeconfigSources {...p} view={changed} />);
    expect(screen.queryByTestId("kubeconfig-program-detail")).toBeNull();
  });

  it("a detail error says the file changed and offers Reload", async () => {
    const onProgramDetail = vi.fn(async () => {
      throw { kind: "invalid", message: "The file changed. Review it again." };
    });
    const p = setup(needs(), { onProgramDetail });
    fireEvent.click(screen.getByRole("button", { name: "Show program details" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The file changed. Review it again.");
    await waitFor(() => expect(p.onReload).toHaveBeenCalled());
  });

  it("confirmation: Cancel has the initial focus, Escape cancels, Trust file sends the shown digest", async () => {
    const p = setup(needs());
    fireEvent.click(screen.getByRole("button", { name: "Show program details" }));
    await screen.findByTestId("kubeconfig-program-detail");
    fireEvent.click(screen.getByRole("button", { name: "Trust this file…" }));
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancel);
    expect(screen.getByTestId(`kubeconfig-trust-${EKS}`).textContent).toContain("k8x will run aws with your user rights");
    fireEvent.keyDown(cancel, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Trust file" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Trust this file…" }));
    fireEvent.click(screen.getByRole("button", { name: "Trust file" }));
    expect(p.onTrust).toHaveBeenCalledWith(EKS, DIGEST);
    await waitFor(() => expect(live().textContent).toBe("Trusted eks.yaml."));
  });

  it("a digest mismatch on Trust shows the error and refreshes", async () => {
    const onTrust = vi.fn(async () => {
      throw { kind: "invalid", message: "The file changed. Review it again." };
    });
    const p = setup(needs(), { onTrust });
    fireEvent.click(screen.getByRole("button", { name: "Show program details" }));
    await screen.findByTestId("kubeconfig-program-detail");
    fireEvent.click(screen.getByRole("button", { name: "Trust this file…" }));
    fireEvent.click(screen.getByRole("button", { name: "Trust file" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The file changed. Review it again.");
    await waitFor(() => expect(p.onReload).toHaveBeenCalled());
  });

  it("trusted: ok line and Revoke sends the trust key; nothing removed is announced as such", async () => {
    const f = needsTrustFile({ needsTrust: false, trusted: true, inTerminal: true });
    const onUntrust = vi.fn(async () => ({ view: view([]), removed: false }));
    setup(view([source(EKS, { files: [f] })]), { onUntrust });
    const block = screen.getByTestId(`kubeconfig-trust-${EKS}`);
    expect(block.textContent).toContain("Trusted. Trust ends if the file changes.");
    fireEvent.click(screen.getByRole("button", { name: "Revoke trust" }));
    expect(onUntrust).toHaveBeenCalledWith("/h/kube/eks.yaml");
    await waitFor(() =>
      expect(live().textContent).toBe("Nothing to revoke for eks.yaml. Reload to see the current state."),
    );
  });

  it("Revoke announces success when the command removed the trust", async () => {
    const f = needsTrustFile({ needsTrust: false, trusted: true, inTerminal: true });
    setup(view([source(EKS, { files: [f] })]));
    fireEvent.click(screen.getByRole("button", { name: "Revoke trust" }));
    await waitFor(() => expect(live().textContent).toBe("Revoked trust for eks.yaml."));
  });

  it("Revoke is disabled without a trust key", () => {
    const f = needsTrustFile({ needsTrust: false, trusted: true, trustKey: null, inTerminal: true });
    setup(view([source(EKS, { files: [f] })]));
    expect((screen.getByRole("button", { name: "Revoke trust" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("read-only settings disable both trust buttons", () => {
    setup(needs(), { readOnly: true, readOnlyId: "ro" });
    expect((screen.getByRole("button", { name: "Trust this file…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("refused contexts have no Trust button (§2.4)", () => {
  it.each(Object.entries(UNAVAILABLE_COPY))("%s shows its sentence only", (reason, copy) => {
    const f = file(EKS, { digest: DIGEST, needsTrust: true, runsPrograms: ["aws"], programs: [program] });
    setup(
      view([source(EKS, { files: [f] })], {
        contextMeta: [meta("eks", EKS, reason as KubeconfigSourcesView["contextMeta"][number]["unavailable"])],
      }),
    );
    expect(screen.getByTestId(`kubeconfig-source-${EKS}`).textContent).toContain(copy);
    expect(screen.queryByRole("button", { name: "Trust this file…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Show program details" })).toBeNull();
  });
});
