/**
 * CS-09-2 acceptance — YAML activity body: view, edit, dry-run diff, confirm,
 * apply, conflicts + force (openspec/changes/cs-09-yaml-apply/design.md §4.3).
 * Planner-owned — READ-ONLY for implementers. Loaders are injected fakes (no
 * IPC); ids and pinned strings are frozen, everything else is `ui-ux.md`.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ManifestEditor } from "./ManifestEditor";
import type {
  ApplyArgs,
  ApplyOutcome,
  DryRunArgs,
  DryRunOutcome,
  ManifestView,
  ResourceRef,
} from "../../lib/manifest/manifest";
import { MAX_MANIFEST_TEXT_BYTES } from "../../lib/manifest/manifest";

const REF: ResourceRef = { group: "", version: "v1", resource: "configmaps", namespace: "shop", name: "app-config" };
const LIVE = '{\n  "data": {\n    "mode": "blue"\n  }\n}';
const EDITED = '{\n  "data": {\n    "mode": "green"\n  }\n}';
const VIEW: ManifestView = { text: LIVE, format: "json", masked: false, editable: true, kind: "ConfigMap", apiVersion: "v1" };

const ready = (ticketId: string, force = false, changed = true): DryRunOutcome => ({
  type: "ready",
  ticketId,
  live: LIVE,
  result: EDITED,
  format: "json",
  changed,
  force,
});

function setup(opts: {
  view?: ManifestView;
  dry?: Array<DryRunOutcome | { reject: unknown }>;
  applied?: ApplyOutcome;
}) {
  const dryCalls: DryRunArgs[] = [];
  const applyCalls: ApplyArgs[] = [];
  const queue = [...(opts.dry ?? [])];
  const loadManifest = vi.fn(async () => structuredClone(opts.view ?? VIEW));
  const dryRun = vi.fn(async (args: DryRunArgs) => {
    dryCalls.push(args);
    const next = queue.shift();
    if (next === undefined) throw new Error("unexpected dry-run");
    if ("reject" in next) throw next.reject;
    return next;
  });
  const apply = vi.fn(async (args: ApplyArgs) => {
    applyCalls.push(args);
    return opts.applied ?? ({ type: "applied", text: EDITED, format: "json" } as ApplyOutcome);
  });
  render(<ManifestEditor clusterId="kind" target={REF} loadManifest={loadManifest} dryRun={dryRun} apply={apply} />);
  return { loadManifest, dryRun, apply, dryCalls, applyCalls };
}

const textarea = () => screen.getByTestId("manifest-text") as HTMLTextAreaElement;
const edit = (text: string) => fireEvent.change(textarea(), { target: { value: text } });

async function loaded() {
  await waitFor(() => expect(textarea().value).toBe(LIVE));
}

describe("ManifestEditor (CS-09-2)", () => {
  it("shows loading, then the object in an editable textarea; Review needs an edit", async () => {
    const { loadManifest } = setup({});
    expect(screen.getByTestId("manifest-loading")).toBeTruthy();
    await loaded();
    expect(loadManifest).toHaveBeenCalledWith("kind", REF);
    expect(textarea().readOnly).toBe(false);
    const review = screen.getByTestId("manifest-review") as HTMLButtonElement;
    expect(review.textContent).toBe("Review changes");
    expect(review.disabled).toBe(true);
    edit(EDITED);
    expect(review.disabled).toBe(false);
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
  });

  it("a masked Secret is read-only: no Review, a masked note", async () => {
    setup({ view: { ...VIEW, masked: true, editable: false, kind: "Secret" } });
    await loaded();
    expect(textarea().readOnly).toBe(true);
    expect(screen.getByTestId("manifest-readonly").textContent).toMatch(/masked/i);
    expect(screen.queryByTestId("manifest-review")).toBeNull();
  });

  it("Review sends one dry-run of the edited text and shows the diff; a new edit drops diff and Apply", async () => {
    const { dryCalls, apply } = setup({ dry: [ready("m-1")] });
    await loaded();
    edit(EDITED);
    fireEvent.click(screen.getByTestId("manifest-review"));
    const diff = await screen.findByTestId("manifest-diff");
    expect(dryCalls).toEqual([{ clusterId: "kind", target: REF, text: EDITED, force: false }]);
    const ops = within(diff)
      .getAllByTestId("manifest-diff-line")
      .map((l) => [l.getAttribute("data-op"), l.textContent?.includes("mode")]);
    expect(ops).toContainEqual(["del", true]);
    expect(ops).toContainEqual(["add", true]);
    expect(screen.getByTestId("manifest-apply").textContent).toBe("Apply");
    edit(`${EDITED}\n`);
    expect(screen.queryByTestId("manifest-diff")).toBeNull();
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  it("Apply needs an explicit confirm and sends only the ticket", async () => {
    const { applyCalls } = setup({ dry: [ready("m-1")] });
    await loaded();
    edit(EDITED);
    fireEvent.click(screen.getByTestId("manifest-review"));
    fireEvent.click(await screen.findByTestId("manifest-apply"));
    const dialog = screen.getByTestId("manifest-apply-confirm");
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.textContent).toContain("app-config");
    fireEvent.click(within(dialog).getByTestId("manifest-apply-confirm-cancel"));
    expect(screen.queryByTestId("manifest-apply-confirm")).toBeNull();
    expect(applyCalls).toEqual([]);
    fireEvent.click(screen.getByTestId("manifest-apply"));
    fireEvent.click(within(screen.getByTestId("manifest-apply-confirm")).getByTestId("manifest-apply-confirm-ok"));
    await waitFor(() => expect(screen.getByTestId("manifest-status").textContent).toContain("Applied"));
    expect(applyCalls).toEqual([{ clusterId: "kind", ticketId: "m-1" }]);
    expect(textarea().value).toBe(EDITED);
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
  });

  it("conflicts list the owners; overriding needs a confirm, a forced dry-run and a second confirm", async () => {
    const { dryCalls, applyCalls } = setup({
      dry: [
        { type: "conflict", conflicts: [{ manager: "helm", field: ".data.mode" }] },
        ready("m-2", true),
      ],
    });
    await loaded();
    edit(EDITED);
    fireEvent.click(screen.getByTestId("manifest-review"));
    const list = await screen.findByTestId("manifest-conflicts");
    expect(list.textContent).toContain(".data.mode — managed by helm");
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
    fireEvent.click(screen.getByTestId("manifest-force"));
    const confirm = screen.getByTestId("manifest-force-confirm");
    expect(confirm.getAttribute("role")).toBe("dialog");
    expect(dryCalls).toHaveLength(1);
    fireEvent.click(within(confirm).getByTestId("manifest-force-confirm-ok"));
    await screen.findByTestId("manifest-diff");
    expect(dryCalls[1]).toEqual({ clusterId: "kind", target: REF, text: EDITED, force: true });
    expect(applyCalls).toEqual([]);
    fireEvent.click(screen.getByTestId("manifest-apply"));
    fireEvent.click(within(screen.getByTestId("manifest-apply-confirm")).getByTestId("manifest-apply-confirm-ok"));
    await waitFor(() => expect(applyCalls).toEqual([{ clusterId: "kind", ticketId: "m-2" }]));
  });

  it("invalid causes and unchanged results are shown and offer no Apply", async () => {
    setup({
      dry: [{ type: "invalid", causes: [{ field: "data.mode", reason: "FieldValueInvalid" }] }, ready("m-3", false, false)],
    });
    await loaded();
    edit(EDITED);
    fireEvent.click(screen.getByTestId("manifest-review"));
    expect((await screen.findByTestId("manifest-invalid")).textContent).toContain("data.mode: FieldValueInvalid");
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
    edit(`${EDITED} `);
    fireEvent.click(screen.getByTestId("manifest-review"));
    await screen.findByTestId("manifest-no-changes");
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
  });

  it("over-cap text cannot be reviewed; IPC errors are shown as alerts", async () => {
    const err = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: patch configmaps" };
    const { dryRun } = setup({ dry: [{ reject: err }] });
    await loaded();
    edit("x".repeat(MAX_MANIFEST_TEXT_BYTES + 1));
    expect((screen.getByTestId("manifest-review") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("manifest-too-large")).toBeTruthy();
    expect(dryRun).not.toHaveBeenCalled();
    edit(EDITED);
    fireEvent.click(screen.getByTestId("manifest-review"));
    const alert = await screen.findByTestId("manifest-error");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("Forbidden — check RBAC: patch configmaps");
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
  });
});
