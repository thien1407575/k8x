/**
 * CS-49 [red] — MutationDialog: scrim, Restart Review step, number stepper, no Retry on a
 * non-retryable error (openspec/changes/cs-49-dialogs-interactions/design.md §2).
 * #40 stays: Scale and Restart are Confirm-only after the dry-run (no typed phrase).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import MutationDialog from "./MutationDialog";
import type { MutationPlan, ResourceRef } from "../../lib/mutation/mutation";

const DEPLOY: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "shop", name: "api" };

function plan(action: MutationPlan["action"]): MutationPlan {
  return {
    confirmId: "c-1",
    action,
    kind: "Deployment",
    namespace: "shop",
    name: "api",
    controller: null,
    currentReplicas: 3,
    terminating: false,
    expiresInSecs: 120,
  };
}

function fakes(rejectPrepare?: unknown) {
  const prepare = vi.fn(async (args: { action: MutationPlan["action"] }) => {
    if (rejectPrepare !== undefined) throw rejectPrepare;
    return plan(args.action);
  });
  const execute = vi.fn(async () => ({ action: { type: "restart" } as const, namespace: "shop", name: "api" }));
  return { prepare, execute };
}

const mount = (kind: "scale" | "restart" | "delete", f = fakes()) =>
  render(
    <MutationDialog clusterId="c1" contextName="kiri-dev" target={DEPLOY} kind={kind} {...f} onClose={() => undefined} />,
  );

describe("MutationDialog — scrim", () => {
  it("has a backdrop element that uses the scrim token (not the page colour)", () => {
    mount("restart");
    const backdrop = screen.getByTestId("mutation-backdrop");
    expect(backdrop.className).toMatch(/\bbg-scrim\b/);
    expect(backdrop.className).not.toMatch(/\bbg-bg\b|bg-bg\//);
  });
});

describe("MutationDialog — Restart has a Review step like Scale", () => {
  it("does not prepare on mount; Review runs the dry-run; Confirm-only after it", async () => {
    const f = fakes();
    mount("restart", f);
    expect(f.prepare).not.toHaveBeenCalled();
    expect(screen.queryByTestId("mutation-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("mutation-review"));
    await waitFor(() => expect(f.prepare).toHaveBeenCalledTimes(1));
    expect(f.prepare).toHaveBeenCalledWith({ clusterId: "c1", target: DEPLOY, action: { type: "restart" } });
    await screen.findByTestId("mutation-summary");
    expect(screen.queryByTestId("mutation-confirm-phrase")).toBeNull(); // #40: Confirm only
    const confirm = screen.getByTestId("mutation-confirm") as HTMLButtonElement;
    expect(confirm.textContent).toBe("Restart");
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(f.execute).toHaveBeenCalledTimes(1));
  });

  it("step 1 has Cancel and an enabled Review, and no Confirm", () => {
    mount("restart");
    expect(screen.getByRole("heading").textContent).toBe("Restart Workload");
    expect(screen.getByTestId("mutation-cancel")).toBeTruthy();
    expect((screen.getByTestId("mutation-review") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("MutationDialog — Scale replicas input", () => {
  it("is a number input with min/max and a stepper", () => {
    mount("scale");
    const input = screen.getByTestId("mutation-replicas") as HTMLInputElement;
    expect(input.type).toBe("number");
    expect(input.min).toBe("0");
    expect(input.max).toBe("1000");
    expect(screen.getByRole("button", { name: "Increase replicas" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Decrease replicas" })).toBeTruthy();
  });

  it("stepper moves by 1 and never goes below 0; Review enables once a value exists", () => {
    mount("scale");
    const input = screen.getByTestId("mutation-replicas") as HTMLInputElement;
    const review = screen.getByTestId("mutation-review") as HTMLButtonElement;
    expect(review.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Increase replicas" }));
    fireEvent.click(screen.getByRole("button", { name: "Increase replicas" }));
    expect(input.value).toBe("2");
    expect(review.disabled).toBe(false);
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole("button", { name: "Decrease replicas" }));
    expect(input.value).toBe("0");
  });

  it("the subtitle names the kind in singular title case, not the lowercase plural resource", () => {
    mount("scale");
    const text = screen.getByTestId("mutation-dialog").textContent ?? "";
    expect(text).toContain("Deployment");
    expect(text).not.toContain("deployments api");
  });
});

describe("MutationDialog — error actions", () => {
  it("a non-retryable error (desktop-only) shows Close and no Retry", async () => {
    const f = fakes({ kind: "invalid", message: "Changing cluster objects needs the k8x desktop app." });
    mount("delete", f);
    await screen.findByTestId("mutation-error");
    expect(screen.queryByTestId("mutation-retry")).toBeNull();
    expect(screen.getByTestId("mutation-close")).toBeTruthy();
  });

  it("a retryable error (409 Conflict) keeps Retry", async () => {
    const f = fakes({ kind: "k8s", code: 409, reason: "Conflict", hint: "object was modified" });
    mount("delete", f);
    await screen.findByTestId("mutation-error");
    expect(screen.getByTestId("mutation-retry")).toBeTruthy();
  });
});
