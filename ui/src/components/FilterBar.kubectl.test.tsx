/**
 * CS-06b-1 acceptance tests — FilterBar: pasted-command notice, column/sort
 * chips, "Copy as kubectl"
 * (openspec/changes/cs-06b-1-filter-kubectl/design.md §FilterBar v2).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import FilterBar from "./FilterBar";
import type { KubectlTarget } from "../lib/filter/kubectl";

const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
});
afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

const TARGET: KubectlTarget = { context: "prod-eu-west", namespace: "checkout" };

function setup(appliedText: string, kubectlTarget?: KubectlTarget | null) {
  const onApply = vi.fn();
  const onClear = vi.fn();
  render(
    <FilterBar appliedText={appliedText} onApply={onApply} onClear={onClear} kubectlTarget={kubectlTarget} />,
  );
  return { onApply, onClear };
}

describe("FilterBar — CS-06b-1", () => {
  it("applies a pasted kubectl command (paste = type + Enter)", () => {
    const { onApply } = setup("");
    const input = screen.getByTestId("filter-input");
    fireEvent.change(input, { target: { value: "kubectl get pods -n web -l app=api -w" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onApply).toHaveBeenCalledTimes(1);
    const [ast] = onApply.mock.calls[0];
    expect(ast.scope).toEqual({ kind: "namespace", namespace: "web" });
    expect(ast.labelSelector).toBe("app=api");
    expect(ast.ignored).toEqual(["-w"]);
  });

  it("shows which pasted flags were ignored — names only, never values", () => {
    setup("kubectl get pods -w --context prod-secret-ctx --token=s3cr3t -A");
    const note = screen.getByTestId("filter-ignored");
    expect(note.textContent).toContain("-w");
    expect(note.textContent).toContain("--context");
    expect(note.textContent).toContain("--token");
    expect(note.textContent).not.toContain("prod-secret-ctx");
    expect(note.textContent).not.toContain("s3cr3t");
  });

  it("no ignored notice for a typed filter", () => {
    setup("-n web nginx");
    expect(screen.queryByTestId("filter-ignored")).toBeNull();
  });

  it("column and sort chips are local", () => {
    setup("restarts>3 --sort-by=.metadata.name");
    const chips = screen.getAllByTestId("filter-chip").map((c) => c.textContent ?? "");
    expect(chips).toHaveLength(2);
    expect(chips[0]).toContain("restarts>3");
    expect(chips[1]).toContain("--sort-by=.metadata.name");
    expect(chips.every((c) => c.includes("local"))).toBe(true);
  });

  it("no Copy-as-kubectl button without a target", () => {
    setup("-l app=web");
    expect(screen.queryByTestId("copy-kubectl")).toBeNull();
  });

  it("Copy as kubectl writes the command and reports omitted local conditions", async () => {
    setup("-l app=web restarts>3", TARGET);
    const button = screen.getByTestId("copy-kubectl");
    expect(button.tagName).toBe("BUTTON");
    await act(async () => {
      fireEvent.click(button);
    });
    expect(writeText).toHaveBeenCalledWith("kubectl get pods --context prod-eu-west -n checkout -l app=web");
    const status = await screen.findByTestId("copy-kubectl-status");
    expect(status.textContent).toMatch(/copied/i);
    expect(status.textContent).toContain("restarts>3");
  });

  it("works with no filter applied (pinned scope only)", async () => {
    setup("", { context: "kind-k8x-test", namespace: "*" });
    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-kubectl"));
    });
    expect(writeText).toHaveBeenCalledWith("kubectl get pods --context kind-k8x-test -A");
  });

  it("a refused clipboard write is reported, not thrown", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    setup("-l app=web", TARGET);
    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-kubectl"));
    });
    await waitFor(() => expect(screen.getByTestId("copy-kubectl-status").textContent).toMatch(/fail/i));
  });

  it("an unsafe context never reaches the clipboard", async () => {
    setup("", { context: "ctx\nrm -rf ~", namespace: "checkout" });
    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-kubectl"));
    });
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByTestId("copy-kubectl-status").textContent?.length).toBeGreaterThan(0);
  });
});
