/**
 * CS-33 G2-33-3 fix round (MED-1, LOW-2) - NEW tests; existing tests untouched.
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import ApplyDocuments from "./ApplyDocuments";
import appSource from "../../App.tsx?raw";
import { APPLY_ALL_OK, DRY_OK, TEXT, deferred } from "../../lib/multidoc/fixtures";
import type { BatchApply } from "../../lib/bindings";

const text = () => screen.getByTestId("apply-docs-text") as HTMLTextAreaElement;

describe("MED-1: no edits while a batch is in flight", () => {
  it("textarea is readOnly while applying and edits are ignored; the result survives", async () => {
    const d = deferred<BatchApply>();
    const api = {
      dryRun: vi.fn(async () => DRY_OK),
      apply: vi.fn(() => d.promise),
    };
    const onApplyingChange = vi.fn();
    render(
      <ApplyDocuments clusterId="c1" context="prod" namespace="shop" initialText={TEXT} api={api} onApplyingChange={onApplyingChange} />,
    );
    fireEvent.click(screen.getByTestId("apply-docs-dryrun"));
    await screen.findByTestId("doc-list");
    expect(text().readOnly).toBe(false);
    fireEvent.click(screen.getByTestId("apply-docs-apply"));
    expect(text().readOnly).toBe(true);
    expect(onApplyingChange).toHaveBeenLastCalledWith(true);
    fireEvent.change(text(), { target: { value: "edited" } });
    expect(text().value).toBe(TEXT);
    expect(screen.queryByTestId("apply-docs-stale")).toBeNull();
    await act(async () => d.resolve(APPLY_ALL_OK));
    expect(screen.queryByTestId("apply-docs-stale")).toBeNull();
    expect(screen.queryByTestId("apply-docs-loading")).toBeNull();
    expect(onApplyingChange).toHaveBeenLastCalledWith(false);
    expect(text().readOnly).toBe(false);
  });

  it("textarea is readOnly while the dry-run is in flight", async () => {
    const d = deferred<typeof DRY_OK>();
    const api = { dryRun: vi.fn(() => d.promise), apply: vi.fn(async () => APPLY_ALL_OK) };
    render(<ApplyDocuments clusterId="c1" context="prod" namespace="shop" initialText={TEXT} api={api} />);
    fireEvent.click(screen.getByTestId("apply-docs-dryrun"));
    expect(text().readOnly).toBe(true);
    await act(async () => d.resolve(DRY_OK));
    expect(text().readOnly).toBe(false);
  });

  it("App: Back is disabled while applying", () => {
    expect(appSource).toContain("disabled={applyBusy}");
    expect(appSource).toContain("onApplyingChange={setApplyBusy}");
  });
});

describe("LOW-2: panels are keyed by the pinned cluster id", () => {
  it("ApplyDocuments, TopologyPanel and HelmPanel remount on a context switch", () => {
    expect(appSource).toContain("key={`${pinned.id}:${applyDocs.seq}`}");
    expect(appSource).toMatch(/<TopologyPanel\s+key=\{pinned\.id\}/);
    expect(appSource).toMatch(/<HelmPanel\s+key=\{pinned\.id\}/);
  });
});
