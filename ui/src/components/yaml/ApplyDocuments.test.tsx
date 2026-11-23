/**
 * CS-33 slice 33-3c acceptance - `components/yaml/ApplyDocuments.tsx` (ui-ux.md sections 2/4/5).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export default function ApplyDocuments(p: {
 *     clusterId: string; context: string; namespace: string;
 *     initialText?: string;               // e.g. from ManifestDocs "Open in editor"
 *     api?: BatchApi;                     // default defaultBatchApi
 *     onClose?: () => void;
 *   }): JSX.Element
 * v1 editor is a plain `<textarea data-testid="apply-docs-text">` (user's own text; Monaco is a later
 * enhancement and must keep this test id contract).
 * Test ids: apply-docs, apply-docs-banner (context + namespace), apply-docs-text, apply-docs-dryrun,
 * apply-docs-apply (label "Apply all (N)", disabled unless canApply), apply-docs-empty
 * ("Paste one or more YAML documents separated by `---`." while the text is blank), apply-docs-stale
 * ("Text changed — dry-run again"), apply-docs-gate (why Apply is disabled), apply-docs-force (only when
 * a document conflicts; "Dry-run again overriding field owners"), apply-docs-loading, apply-docs-error
 * (+ message), plus DocumentList / DocumentResult ids.
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ApplyDocuments from "./ApplyDocuments";
import applySource from "./ApplyDocuments.tsx?raw";
import { APPLY_ALL_OK, APPLY_PARTIAL, DRY_BLOCKED, DRY_CONFLICT, DRY_OK, TEXT, deferred } from "../../lib/multidoc/fixtures";
import type { BatchApply, BatchDryRun } from "../../lib/bindings";

function makeApi(over: { dry?: BatchDryRun; apply?: BatchApply } = {}) {
  return {
    dryRun: vi.fn(async () => over.dry ?? DRY_OK),
    apply: vi.fn(async () => over.apply ?? APPLY_ALL_OK),
  };
}
function mount(api = makeApi(), initialText: string | undefined = TEXT) {
  render(<ApplyDocuments clusterId="c1" context="prod-eu" namespace="shop" initialText={initialText} api={api} />);
  return api;
}
const text = () => screen.getByTestId("apply-docs-text") as HTMLTextAreaElement;
const applyBtn = () => screen.getByTestId("apply-docs-apply") as HTMLButtonElement;

describe("ApplyDocuments - empty and editing", () => {
  it("blank: empty copy, Dry-run and Apply disabled, nothing called", () => {
    const api = mount(makeApi(), "");
    expect(screen.getByTestId("apply-docs-empty").textContent).toContain("Paste one or more YAML documents separated by `---`.");
    expect((screen.getByTestId("apply-docs-dryrun") as HTMLButtonElement).disabled).toBe(true);
    expect(applyBtn().disabled).toBe(true);
    expect(api.dryRun).not.toHaveBeenCalled();
  });

  it("banner shows the context and the default namespace", () => {
    mount();
    const b = screen.getByTestId("apply-docs-banner").textContent ?? "";
    expect(b).toContain("prod-eu");
    expect(b).toContain("shop");
  });

  it("initialText fills the editor; typing hides the empty copy", () => {
    mount(makeApi(), "");
    fireEvent.change(text(), { target: { value: TEXT } });
    expect(screen.queryByTestId("apply-docs-empty")).toBeNull();
    expect((screen.getByTestId("apply-docs-dryrun") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("ApplyDocuments - dry-run states", () => {
  it("loading: indicator while the dry-run is in flight, buttons locked", async () => {
    const d = deferred<BatchDryRun>();
    const api = makeApi();
    api.dryRun.mockImplementationOnce(() => d.promise);
    mount(api);
    fireEvent.click(screen.getByTestId("apply-docs-dryrun"));
    expect(screen.getByTestId("apply-docs-loading")).toBeTruthy();
    expect((screen.getByTestId("apply-docs-dryrun") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => d.resolve(DRY_OK));
    expect(screen.queryByTestId("apply-docs-loading")).toBeNull();
  });

  it("ready: per-document list, Apply enabled with the count", async () => {
    const api = mount();
    fireEvent.click(screen.getByTestId("apply-docs-dryrun"));
    await screen.findByTestId("doc-list");
    expect(api.dryRun).toHaveBeenCalledWith({ clusterId: "c1", text: TEXT, defaultNamespace: "shop", force: false });
    expect(applyBtn().disabled).toBe(false);
    expect(applyBtn().textContent).toBe("Apply all (3)");
    expect(screen.queryByTestId("apply-docs-gate")).toBeNull();
  });

  it("blocked: Apply disabled and the reason is shown", async () => {
    mount(makeApi({ dry: DRY_BLOCKED }));
    fireEvent.click(screen.getByTestId("apply-docs-dryrun"));
    await screen.findByTestId("doc-list");
    expect(applyBtn().disabled).toBe(true);
    expect(screen.getByTestId("apply-docs-gate").textContent).toContain("2");
    expect(screen.queryByTestId("apply-docs-force")).toBeNull();
  });

  it("conflict: offers an explicit force dry-run; force is sent only on that click", async () => {
    const api = makeApi({ dry: DRY_CONFLICT });
    mount(api);
    fireEvent.click(screen.getByTestId("apply-docs-dryrun"));
    await screen.findByTestId("apply-docs-force");
    expect(api.dryRun).toHaveBeenLastCalledWith(expect.objectContaining({ force: false }));
    expect(screen.getByTestId("apply-docs-force").textContent).toContain("overriding field owners");
    fireEvent.click(screen.getByTestId("apply-docs-force"));
    await waitFor(() => expect(api.dryRun).toHaveBeenCalledTimes(2));
    expect(api.dryRun).toHaveBeenLastCalledWith(expect.objectContaining({ force: true }));
  });

  it("error: shows the message; Apply stays disabled", async () => {
    const api = makeApi();
    api.dryRun.mockRejectedValueOnce({ kind: "invalidArgument", message: "text too large" });
    mount(api);
    fireEvent.click(screen.getByTestId("apply-docs-dryrun"));
    expect((await screen.findByTestId("apply-docs-error")).textContent).toContain("Request failed.");
    expect(screen.getByTestId("apply-docs-error").textContent).not.toContain("text too large");
    expect(applyBtn().disabled).toBe(true);
  });

  it("editing after a dry-run: stale notice, list gone, Apply disabled", async () => {
    mount();
    fireEvent.click(screen.getByTestId("apply-docs-dryrun"));
    await screen.findByTestId("doc-list");
    fireEvent.change(text(), { target: { value: TEXT + "# edit" } });
    expect(screen.getByTestId("apply-docs-stale").textContent).toContain("Text changed — dry-run again");
    expect(screen.queryByTestId("doc-list")).toBeNull();
    expect(applyBtn().disabled).toBe(true);
  });
});

describe("ApplyDocuments - apply", () => {
  it("applies exactly once with the ticket and shows the result", async () => {
    const api = mount();
    fireEvent.click(screen.getByTestId("apply-docs-dryrun"));
    await screen.findByTestId("doc-list");
    fireEvent.click(applyBtn());
    fireEvent.click(applyBtn());
    await screen.findByTestId("doc-result");
    expect(api.apply).toHaveBeenCalledTimes(1);
    expect(api.apply).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "b-1" });
    expect(screen.getByTestId("doc-result-summary").textContent).toContain("3 applied");
    expect(applyBtn().disabled).toBe(true);
  });

  it("partial failure is shown, with the no-rollback note", async () => {
    mount(makeApi({ apply: APPLY_PARTIAL }));
    fireEvent.click(screen.getByTestId("apply-docs-dryrun"));
    await screen.findByTestId("doc-list");
    fireEvent.click(applyBtn());
    await screen.findByTestId("doc-result-partial");
    expect(screen.getByTestId("doc-result-summary").textContent).toContain("1 applied, 3 failed");
  });

  it("a rejected apply shows an error and cannot be retried without a new dry-run", async () => {
    const api = makeApi();
    api.apply.mockRejectedValueOnce({ kind: "invalidArgument", message: "confirmation expired" });
    mount(api);
    fireEvent.click(screen.getByTestId("apply-docs-dryrun"));
    await screen.findByTestId("doc-list");
    fireEvent.click(applyBtn());
    expect((await screen.findByTestId("apply-docs-error")).textContent).toContain("Request failed.");
    expect(screen.getByTestId("apply-docs-error").textContent).not.toContain("confirmation expired");
    expect(applyBtn().disabled).toBe(true);
    fireEvent.click(applyBtn());
    expect(api.apply).toHaveBeenCalledTimes(1);
  });
});

describe("ApplyDocuments - source hygiene", () => {
  it("no HTML injection, no Storage", () => {
    for (const banned of ["dangerouslySetInnerHTML", "innerHTML", "localStorage", "sessionStorage"]) expect(applySource, banned).not.toContain(banned);
  });
});
