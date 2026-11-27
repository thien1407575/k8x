/** CS-35 S8 acceptance: BulkBar + confirm dialog over the injected access/ops. RED until 35-8. */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import BulkBar from "./BulkBar";
import type { BulkItem, BulkOps } from "../../lib/mutation/bulk";
import type { Access } from "../../lib/bindings";
import type { AccessVerb, RowAccess } from "../../lib/mutation/rowAccess";
import type { MutationAction, MutationDone, MutationPlan, ResourceRef } from "../../lib/mutation/mutation";

const pod = (n: string, ns = "default"): ResourceRef => ({ group: "", version: "v1", resource: "pods", namespace: ns, name: n });
const dep = (n: string): ResourceRef => ({ group: "apps", version: "v1", resource: "deployments", namespace: "default", name: n });
const node = (n: string): ResourceRef => ({ group: "", version: "v1", resource: "nodes", namespace: null, name: n });
const items = (refs: ResourceRef[]): BulkItem[] => refs.map((t) => ({ key: `${t.namespace ?? ""}/${t.name}`, target: t }));

function setup(
  refs: ResourceRef[],
  opts: { deny?: string[]; threshold?: number; isProduction?: boolean } = {},
) {
  const get = vi.fn<RowAccess["get"]>(async (_c, _verb: AccessVerb, t): Promise<Access> =>
    opts.deny?.includes(t.name) ? "denied" : "allowed",
  );
  const access: RowAccess = { get, clear: vi.fn() };
  const calls: string[] = [];
  const ops: BulkOps = {
    prepare: vi.fn(async (a) => {
      calls.push(`prepare:${a.target.name}:${a.action.type}`);
      return { confirmId: `t-${a.target.name}` } as unknown as MutationPlan;
    }),
    execute: vi.fn(async (a) => {
      calls.push(`execute:${a.confirmId}`);
      return { action: { type: "delete" } as MutationAction, namespace: "default", name: a.confirmId } as MutationDone;
    }),
  };
  const onClear = vi.fn();
  const onDone = vi.fn();
  render(
    <BulkBar
      clusterId="c1"
      items={items(refs)}
      access={access}
      ops={ops}
      threshold={opts.threshold ?? 10}
      isProduction={opts.isProduction ?? false}
      onClear={onClear}
      onDone={onDone}
    />,
  );
  return { calls, onClear, onDone, ops };
}

const enabled = (id: string) => screen.getByTestId(id).getAttribute("aria-disabled") !== "true";

describe("BulkBar", () => {
  it("shows the count, Delete and Clear; Clear calls onClear", () => {
    const { onClear } = setup([pod("a"), pod("b")]);
    expect(screen.getByTestId("bulk-count").textContent).toMatch(/2 selected/);
    expect(screen.getByTestId("bulk-delete")).toBeTruthy();
    fireEvent.click(screen.getByTestId("bulk-clear"));
    expect(onClear).toHaveBeenCalled();
  });

  it("offers Restart for workloads and Cordon for nodes only; never Scale or Force", () => {
    setup([dep("a"), dep("b")]);
    expect(screen.getByTestId("bulk-restart")).toBeTruthy();
    expect(screen.queryByTestId("bulk-cordon")).toBeNull();
    expect(screen.queryByTestId("bulk-scale")).toBeNull();
    expect(screen.queryByTestId("bulk-force-delete")).toBeNull();
  });

  it("offers Cordon for nodes and no Delete", () => {
    setup([node("n1")]);
    expect(screen.getByTestId("bulk-cordon")).toBeTruthy();
    expect(screen.queryByTestId("bulk-delete")).toBeNull();
  });

  it("RBAC: 'Delete 2 of 3' with a visible reason; only allowed items are deleted", async () => {
    const { calls, onDone } = setup([pod("a"), pod("b"), pod("c")], { deny: ["b"] });
    await waitFor(() => expect(screen.getByTestId("bulk-delete").textContent).toMatch(/Delete 2 of 3/));
    expect(screen.getByTestId("bulk-denied").textContent).toMatch(/1 not allowed/);
    expect(screen.getByTestId("bulk-denied").textContent).toMatch(/default\/b/);
    fireEvent.click(screen.getByTestId("bulk-delete"));
    fireEvent.click(screen.getByTestId("bulk-confirm"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls).toEqual(["prepare:a:delete", "execute:t-a", "prepare:c:delete", "execute:t-c"]);
  });

  it("all denied: Delete disabled and the reason is visible text", async () => {
    setup([pod("a")], { deny: ["a"] });
    await waitFor(() => expect(screen.getByTestId("bulk-delete").getAttribute("aria-disabled")).toBe("true"));
    expect(screen.getByTestId("bulk-denied").textContent).toMatch(/RBAC/);
  });
});

describe("Bulk confirm dialog", () => {
  it("is a modal; focus lands on Cancel; names at most 5 then 'and N more'", async () => {
    setup([pod("a"), pod("b"), pod("c"), pod("d"), pod("e"), pod("f"), pod("g")]);
    await waitFor(() => expect(enabled("bulk-delete")).toBe(true));
    fireEvent.click(screen.getByTestId("bulk-delete"));
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.textContent).toMatch(/Delete 7 pods\?/);
    expect(dialog.textContent).toMatch(/and 2 more/);
    expect(dialog.textContent).not.toContain("default/f");
    expect(document.activeElement).toBe(screen.getByTestId("bulk-cancel"));
  });

  it("Cancel and Esc close without calling ops", async () => {
    const { ops } = setup([pod("a")]);
    await waitFor(() => expect(enabled("bulk-delete")).toBe(true));
    fireEvent.click(screen.getByTestId("bulk-delete"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByTestId("bulk-delete"));
    fireEvent.click(screen.getByTestId("bulk-cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(ops.prepare).not.toHaveBeenCalled();
  });

  it("count above the threshold needs the typed count; the button stays disabled until it matches", async () => {
    const refs = Array.from({ length: 6 }, (_, i) => pod(`p${i}`));
    const { ops } = setup(refs, { threshold: 5 });
    await waitFor(() => expect(enabled("bulk-delete")).toBe(true));
    fireEvent.click(screen.getByTestId("bulk-delete"));
    const confirm = screen.getByTestId("bulk-confirm");
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(confirm);
    expect(ops.prepare).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("bulk-phrase"), { target: { value: "5" } });
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    fireEvent.change(screen.getByTestId("bulk-phrase"), { target: { value: "6" } });
    expect(confirm.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("threshold 0 = off: no typed phrase for a large count", async () => {
    const refs = Array.from({ length: 12 }, (_, i) => pod(`p${i}`));
    setup(refs, { threshold: 0 });
    await waitFor(() => expect(enabled("bulk-delete")).toBe(true));
    fireEvent.click(screen.getByTestId("bulk-delete"));
    expect(screen.queryByTestId("bulk-phrase")).toBeNull();
  });

  it("production context requires the typed count at any size", async () => {
    setup([pod("a"), pod("b")], { threshold: 0, isProduction: true });
    await waitFor(() => expect(enabled("bulk-delete")).toBe(true));
    fireEvent.click(screen.getByTestId("bulk-delete"));
    expect(screen.getByTestId("bulk-phrase")).toBeTruthy();
    expect(screen.getByTestId("bulk-confirm").getAttribute("aria-disabled")).toBe("true");
  });

  it("restart needs no typed phrase and runs through prepare/execute", async () => {
    const { calls, onDone } = setup([dep("a"), dep("b")], { threshold: 1, isProduction: true });
    await waitFor(() => expect(enabled("bulk-restart")).toBe(true));
    fireEvent.click(screen.getByTestId("bulk-restart"));
    expect(screen.queryByTestId("bulk-phrase")).toBeNull();
    fireEvent.click(screen.getByTestId("bulk-confirm"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls.filter((c) => c.startsWith("prepare"))).toEqual(["prepare:a:restart", "prepare:b:restart"]);
  });

  it("shows a result summary with per-item failures as text", async () => {
    const { ops, onDone } = setup([pod("a"), pod("b")]);
    (ops.prepare as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => {
      throw { kind: "forbidden", message: "nope <b>x</b>" };
    });
    await waitFor(() => expect(enabled("bulk-delete")).toBe(true));
    fireEvent.click(screen.getByTestId("bulk-delete"));
    fireEvent.click(screen.getByTestId("bulk-confirm"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const result = screen.getByTestId("bulk-result");
    expect(result.textContent).toMatch(/1 done/);
    expect(result.textContent).toMatch(/1 failed/);
    expect(result.textContent).toContain("nope <b>x</b>");
    expect(result.querySelector("b")).toBeNull();
  });
});
