/**
 * CS-09-2 implementer tests — ManifestEditor states with NO acceptance pin
 * (tasks.md "Allowed files — 09-2": implementer tests under components/yaml).
 * Covers ui-ux.md §4.5 (reviewing + late-result discard), §4.6 + design-review
 * R2 (diff-cap copy "over 20000 input lines"), §4.7 + R1 (confirm focus, Esc,
 * Tab cycle), §4.7b (applying), §4.10b (forced notice in BOTH confirms),
 * §4.12 (load error), §4.15 (stale lock), §6 (a11y labels) and the dirty
 * reporting that backs design-review R4 (App-level tests: App.yaml.test.tsx).
 * Loaders are injected fakes — no IPC.
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ManifestEditor } from "./ManifestEditor";
import type {
  ApplyArgs,
  ApplyOutcome,
  DryRunArgs,
  DryRunOutcome,
  ManifestView,
  ResourceRef,
} from "../../lib/manifest/manifest";

const REF: ResourceRef = { group: "", version: "v1", resource: "configmaps", namespace: "shop", name: "app-config" };
const LIVE = '{\n  "data": {\n    "mode": "blue"\n  }\n}';
const EDITED = '{\n  "data": {\n    "mode": "green"\n  }\n}';
const VIEW: ManifestView = { text: LIVE, format: "json", masked: false, editable: true, kind: "ConfigMap", apiVersion: "v1" };
const FORCED_NOTICE = "Forced: other managers' fields will be taken over.";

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
  dry?: Array<DryRunOutcome | { reject: unknown }>;
  applied?: ApplyOutcome;
  locked?: string | null;
  onDirtyChange?: (dirty: boolean) => void;
  onClose?: () => void;
  loadManifest?: () => Promise<ManifestView>;
  dryRun?: (args: DryRunArgs) => Promise<DryRunOutcome>;
  apply?: (args: ApplyArgs) => Promise<ApplyOutcome>;
}) {
  const dryCalls: DryRunArgs[] = [];
  const applyCalls: ApplyArgs[] = [];
  const queue = [...(opts.dry ?? [])];
  const loadManifest = vi.fn(opts.loadManifest ?? (async () => structuredClone(VIEW)));
  const dryRun = vi.fn(
    opts.dryRun ??
      (async (args: DryRunArgs) => {
        dryCalls.push(args);
        const next = queue.shift();
        if (next === undefined) throw new Error("unexpected dry-run");
        if ("reject" in next) throw next.reject;
        return next;
      }),
  );
  const apply = vi.fn(
    opts.apply ??
      (async (args: ApplyArgs) => {
        applyCalls.push(args);
        return opts.applied ?? ({ type: "applied", text: EDITED, format: "json" } as ApplyOutcome);
      }),
  );
  const utils = render(
    <ManifestEditor
      clusterId="kind"
      target={REF}
      loadManifest={loadManifest}
      dryRun={dryRun}
      apply={apply}
      locked={opts.locked ?? null}
      onDirtyChange={opts.onDirtyChange}
      onClose={opts.onClose}
    />,
  );
  return { ...utils, loadManifest, dryRun, apply, dryCalls, applyCalls };
}

const textarea = () => screen.getByTestId("manifest-text") as HTMLTextAreaElement;
const edit = (text: string) => fireEvent.change(textarea(), { target: { value: text } });
const loaded = () => waitFor(() => expect(textarea().value).toBe(LIVE));
const review = () => fireEvent.click(screen.getByTestId("manifest-review"));
const diffReady = async () => {
  edit(EDITED);
  review();
  return screen.findByTestId("manifest-diff");
};

describe("ManifestEditor — implementer states (CS-09-2)", () => {
  it("reviewing shows a status; a dry-run result that lands after an edit is discarded (§4.5)", async () => {
    let settle: ((v: DryRunOutcome) => void) | null = null;
    const { dryRun } = setup({
      dryRun: () =>
        new Promise<DryRunOutcome>((res) => {
          settle = res;
        }),
    });
    await loaded();
    edit(EDITED);
    review();
    expect(await screen.findByText("Checking with the server…")).toBeTruthy();
    expect((screen.getByTestId("manifest-review") as HTMLButtonElement).disabled).toBe(true);
    expect(textarea().readOnly).toBe(false); // the textarea stays editable
    // The user keeps typing before the server answers.
    edit(`${EDITED} `);
    await act(async () => {
      settle?.(ready("m-1"));
    });
    expect(screen.queryByTestId("manifest-diff")).toBeNull();
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
    expect(screen.queryByText("Checking with the server…")).toBeNull();
    // A fresh review of the CURRENT text works and sends that text.
    review();
    await act(async () => {
      settle?.(ready("m-2"));
    });
    expect(await screen.findByTestId("manifest-diff")).toBeTruthy();
    expect(dryRun).toHaveBeenCalledTimes(2);
  });

  it("a diff over the line cap shows the R2 copy and still offers Apply (§4.6, R2)", async () => {
    const lines = (tag: string) => Array.from({ length: 10001 }, (_, i) => `${tag}${i}`).join("\n");
    const big: DryRunOutcome = {
      type: "ready",
      ticketId: "m-big",
      live: lines("a"),
      result: lines("b"),
      format: "json",
      changed: true,
      force: false,
    };
    const { applyCalls } = setup({ dry: [big] });
    await loaded();
    edit(EDITED);
    review();
    const note = await screen.findByTestId("manifest-diff-truncated");
    expect(note.textContent).toContain("over 20000 input lines");
    expect(note.textContent).toContain("Apply still writes exactly what the server checked.");
    expect(screen.queryByTestId("manifest-diff")).toBeNull(); // no lines rendered
    fireEvent.click(screen.getByTestId("manifest-apply"));
    fireEvent.click(within(screen.getByTestId("manifest-apply-confirm")).getByTestId("manifest-apply-confirm-ok"));
    await waitFor(() => expect(applyCalls).toEqual([{ clusterId: "kind", ticketId: "m-big" }]));
  });

  it("the forced notice appears above the diff AND repeats in the Apply confirm (§4.10b)", async () => {
    const { applyCalls } = setup({
      dry: [{ type: "conflict", conflicts: [{ manager: "helm", field: ".data.mode" }] }, ready("m-2", true)],
    });
    await loaded();
    edit(EDITED);
    review();
    await screen.findByTestId("manifest-conflicts");
    fireEvent.click(screen.getByTestId("manifest-force"));
    fireEvent.click(within(screen.getByTestId("manifest-force-confirm")).getByTestId("manifest-force-confirm-ok"));
    await screen.findByTestId("manifest-diff");
    expect(screen.getByTestId("manifest-forced-note").textContent).toContain(FORCED_NOTICE);
    fireEvent.click(screen.getByTestId("manifest-apply"));
    const dialog = screen.getByTestId("manifest-apply-confirm");
    expect(dialog.textContent).toContain(FORCED_NOTICE); // second explicit confirm
    fireEvent.click(within(dialog).getByTestId("manifest-apply-confirm-ok"));
    await waitFor(() => expect(applyCalls).toEqual([{ clusterId: "kind", ticketId: "m-2" }]));
  });

  it("confirm focuses Cancel; Esc cancels back to Apply; Tab cycles inside (R1, §4.7)", async () => {
    setup({ dry: [ready("m-1")] });
    await loaded();
    await diffReady();
    fireEvent.click(screen.getByTestId("manifest-apply"));
    const dialog = screen.getByTestId("manifest-apply-confirm");
    const cancel = within(dialog).getByTestId("manifest-apply-confirm-cancel");
    expect(document.activeElement).toBe(cancel); // safe default
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByTestId("manifest-apply-confirm")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("manifest-apply"));
    // Reopen: Cancel first again; Tab cycles Cancel → OK → Cancel.
    fireEvent.click(screen.getByTestId("manifest-apply"));
    const dialog2 = screen.getByTestId("manifest-apply-confirm");
    const cancel2 = within(dialog2).getByTestId("manifest-apply-confirm-cancel");
    const ok2 = within(dialog2).getByTestId("manifest-apply-confirm-ok");
    expect(document.activeElement).toBe(cancel2);
    fireEvent.keyDown(cancel2, { key: "Tab" });
    expect(document.activeElement).toBe(ok2);
    fireEvent.keyDown(ok2, { key: "Tab" });
    expect(document.activeElement).toBe(cancel2);
    fireEvent.keyDown(cancel2, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(ok2); // backwards wraps too
  });

  it("applying disables the panel, shows Applying…, locks the textarea; Esc is ignored (§4.7b)", async () => {
    let settleApply: ((v: ApplyOutcome) => void) | null = null;
    setup({
      dry: [ready("m-1")],
      apply: () =>
        new Promise<ApplyOutcome>((res) => {
          settleApply = res;
        }),
    });
    await loaded();
    await diffReady();
    fireEvent.click(screen.getByTestId("manifest-apply"));
    fireEvent.click(within(screen.getByTestId("manifest-apply-confirm")).getByTestId("manifest-apply-confirm-ok"));
    const dialog = screen.getByTestId("manifest-apply-confirm");
    expect(dialog.getAttribute("aria-busy")).toBe("true");
    const ok = within(dialog).getByTestId("manifest-apply-confirm-ok") as HTMLButtonElement;
    const cancel = within(dialog).getByTestId("manifest-apply-confirm-cancel") as HTMLButtonElement;
    expect(ok.textContent).toBe("Applying…");
    expect(ok.disabled).toBe(true);
    expect(cancel.disabled).toBe(true);
    expect(textarea().readOnly).toBe(true);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByTestId("manifest-apply-confirm")).toBeTruthy(); // Esc ignored while applying
    await act(async () => {
      settleApply?.({ type: "applied", text: EDITED, format: "json" });
    });
    await waitFor(() => expect(screen.getByTestId("manifest-status").textContent).toContain("Applied"));
    expect(textarea().value).toBe(EDITED);
    expect(textarea().readOnly).toBe(false);
    expect(screen.queryByTestId("manifest-apply-confirm")).toBeNull();
  });

  it("labels the textarea, turns spelling helpers off, and marks diff lines for SR (§6)", async () => {
    setup({ dry: [ready("m-1")] });
    await loaded();
    const ta = textarea();
    expect(ta.getAttribute("aria-label")).toBe("Manifest of configmaps/app-config");
    expect(ta.getAttribute("spellcheck")).toBe("false");
    expect(ta.getAttribute("autocorrect")).toBe("off");
    expect(ta.getAttribute("autocapitalize")).toBe("off");
    const diff = await diffReady();
    const lines = within(diff).getAllByTestId("manifest-diff-line");
    const del = lines.find((l) => l.getAttribute("data-op") === "del");
    const add = lines.find((l) => l.getAttribute("data-op") === "add");
    expect(del?.getAttribute("aria-label")).toContain("removed line");
    expect(add?.getAttribute("aria-label")).toContain("added line");
    expect(del?.textContent?.startsWith("-")).toBe(true); // text marker, not colour only
    expect(add?.textContent?.startsWith("+")).toBe(true);
    fireEvent.click(screen.getByTestId("manifest-apply"));
    const dialog = screen.getByTestId("manifest-apply-confirm");
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
  });

  it("a locked tab never loads, shows the stale note read-only, and offers Close (§4.15, R6)", async () => {
    const onClose = vi.fn();
    const stale = "stale — pinned kind ≠ window prod";
    const { loadManifest, rerender } = setup({ locked: stale, onClose });
    expect(loadManifest).not.toHaveBeenCalled(); // no IPC while locked
    expect(screen.getByTestId("manifest-stale").textContent).toContain(stale);
    expect(textarea().readOnly).toBe(true);
    expect(screen.queryByTestId("manifest-review")).toBeNull();
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
    fireEvent.click(screen.getByTestId("manifest-close-tab"));
    expect(onClose).toHaveBeenCalledTimes(1);
    // Unlocked: loads once; locking AFTER load keeps the text, drops Review.
    const props = {
      clusterId: "kind",
      target: REF,
      loadManifest,
      dryRun: vi.fn(),
      apply: vi.fn(),
      onClose,
    };
    rerender(<ManifestEditor {...props} locked={null} />);
    await loaded();
    edit(EDITED);
    expect(screen.getByTestId("manifest-review")).toBeTruthy();
    rerender(<ManifestEditor {...props} locked={stale} />);
    expect(textarea().value).toBe(EDITED);
    expect(textarea().readOnly).toBe(true);
    expect(screen.queryByTestId("manifest-review")).toBeNull();
    expect(loadManifest).toHaveBeenCalledTimes(1);
  });

  it("a load failure shows the alert with the load next-step and no editor (§4.12)", async () => {
    setup({
      loadManifest: async () => {
        throw { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: get configmaps" };
      },
    });
    const alert = await screen.findByTestId("manifest-error");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("Forbidden — check RBAC: get configmaps");
    expect(alert.textContent).toContain("Close and reopen the tab to retry.");
    expect(screen.queryByTestId("manifest-review")).toBeNull();
    expect(screen.queryByTestId("manifest-text")).toBeNull();
  });

  it("reports dirty on edit and clean again on revert or apply (backs R4)", async () => {
    const onDirtyChange = vi.fn();
    setup({ dry: [ready("m-1")], onDirtyChange });
    await loaded();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    edit(EDITED);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    edit(LIVE); // reverted to the loaded text
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    edit(EDITED);
    review();
    fireEvent.click(await screen.findByTestId("manifest-apply"));
    fireEvent.click(within(screen.getByTestId("manifest-apply-confirm")).getByTestId("manifest-apply-confirm-ok"));
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false)); // applied text = new base
  });

  const STALE = "stale — pinned kind ≠ window prod";

  it("locking with a ready diff and open confirm removes Apply/confirm; nothing is written (M, R6)", async () => {
    const { loadManifest, dryRun, apply, rerender } = setup({ dry: [ready("m-1")] });
    await loaded();
    await diffReady();
    fireEvent.click(screen.getByTestId("manifest-apply"));
    expect(screen.getByTestId("manifest-apply-confirm")).toBeTruthy();
    rerender(
      <ManifestEditor clusterId="kind" target={REF} loadManifest={loadManifest} dryRun={dryRun} apply={apply} locked={STALE} />,
    );
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
    expect(screen.queryByTestId("manifest-apply-confirm")).toBeNull();
    expect(screen.queryByTestId("manifest-diff")).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  it("locking with a conflict shown removes the Override action (M, R6)", async () => {
    const { loadManifest, dryRun, apply, rerender } = setup({
      dry: [{ type: "conflict", conflicts: [{ manager: "helm", field: ".data.mode" }] }],
    });
    await loaded();
    edit(EDITED);
    review();
    await screen.findByTestId("manifest-conflicts");
    fireEvent.click(screen.getByTestId("manifest-force"));
    rerender(
      <ManifestEditor clusterId="kind" target={REF} loadManifest={loadManifest} dryRun={dryRun} apply={apply} locked={STALE} />,
    );
    expect(screen.queryByTestId("manifest-force")).toBeNull();
    expect(screen.queryByTestId("manifest-force-confirm")).toBeNull();
    expect(dryRun).toHaveBeenCalledTimes(1); // no forced dry-run from a stale tab
  });

  it("a dry-run that settles after the tab was locked is dropped (M, R6)", async () => {
    let settle: ((v: DryRunOutcome) => void) | null = null;
    const { loadManifest, dryRun, apply, rerender } = setup({
      dryRun: () =>
        new Promise<DryRunOutcome>((res) => {
          settle = res;
        }),
    });
    await loaded();
    edit(EDITED);
    review();
    await screen.findByText("Checking with the server…");
    rerender(
      <ManifestEditor clusterId="kind" target={REF} loadManifest={loadManifest} dryRun={dryRun} apply={apply} locked={STALE} />,
    );
    await act(async () => {
      settle?.(ready("m-late"));
    });
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
    expect(screen.queryByTestId("manifest-diff")).toBeNull();
    expect(screen.queryByText("Checking with the server…")).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  it("unsent edits stay dirty when the tab is locked, so closing still prompts (L2, R4)", async () => {
    const onDirtyChange = vi.fn();
    const { loadManifest, dryRun, apply, rerender } = setup({ onDirtyChange });
    await loaded();
    edit(EDITED);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    rerender(
      <ManifestEditor
        clusterId="kind"
        target={REF}
        loadManifest={loadManifest}
        dryRun={dryRun}
        apply={apply}
        locked={STALE}
        onDirtyChange={onDirtyChange}
      />,
    );
    expect(textarea().value).toBe(EDITED);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it("after an apply failure Apply is hidden until a new review; the error stays (L3)", async () => {
    const applyCalls: ApplyArgs[] = [];
    setup({
      dry: [ready("m-1"), ready("m-2")],
      apply: async (args) => {
        applyCalls.push(args);
        throw { kind: "k8s", code: 409, reason: "Conflict", hint: "ticket expired" };
      },
    });
    await loaded();
    await diffReady();
    fireEvent.click(screen.getByTestId("manifest-apply"));
    fireEvent.click(within(screen.getByTestId("manifest-apply-confirm")).getByTestId("manifest-apply-confirm-ok"));
    const alert = await screen.findByTestId("manifest-error");
    expect(alert.textContent).toContain("Conflict");
    expect(screen.queryByTestId("manifest-apply")).toBeNull();
    expect(screen.queryByTestId("manifest-apply-confirm")).toBeNull();
    expect(applyCalls).toHaveLength(1);
    review(); // the consumed ticket is gone — a new review is required
    await screen.findByTestId("manifest-apply");
    expect(screen.queryByTestId("manifest-error")).toBeNull();
  });
});
