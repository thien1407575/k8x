/**
 * CS-22-4 implementer tests — RolloutPanel (docked status + history panel,
 * ui-ux.md §2) and the Rollout… toolbar button. `loadStatus` / `loadHistory` /
 * `checkAccess` are injected fakes; nothing reaches IPC. Polling uses a short
 * `pollMs` with real timers; `document.hidden` pauses it (feature.md §4.1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import RolloutPanel, { RolloutButton } from "./RolloutPanel";
import {
  WORKLOAD_NEEDS_DESKTOP,
  type OpsAccess,
  type ResourceRef,
  type RolloutHistory,
  type RolloutRevision,
  type RolloutStatus,
} from "../../lib/workload/workload";

const DEPLOY: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "shop", name: "shop-api" };
const ACCESS_OK: OpsAccess = { undo: "allowed", cordon: "notApplicable", drain: "notApplicable" };

function status(over: Partial<RolloutStatus> = {}): RolloutStatus {
  return {
    phase: "complete",
    message: "successfully rolled out",
    generation: 4,
    observedGeneration: 4,
    desired: 3,
    updated: 3,
    ready: 3,
    available: 3,
    ...over,
  };
}

function rev(n: number, over: Partial<RolloutRevision> = {}): RolloutRevision {
  return { revision: n, created: "2026-11-12T14:03:00Z", images: [`api:1.8.${n}`], changeCause: null, current: false, ...over };
}

function history(revisions: RolloutRevision[], truncated = false): RolloutHistory {
  return { revisions, truncated };
}

const REVS = [rev(4, { current: true, changeCause: "bump api" }), rev(3), rev(2, { images: ["api:1.8.2", "mesh/envoy:1.31"] })];

function panelProps(over: Record<string, unknown> = {}) {
  return {
    clusterId: "c1",
    target: DEPLOY,
    onClose: vi.fn(),
    onUndo: vi.fn(),
    loadStatus: vi.fn(async () => status()),
    loadHistory: vi.fn(async () => history(REVS)),
    checkAccess: vi.fn(async () => ACCESS_OK),
    ...over,
  };
}

beforeEach(() => {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
});
afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
});

describe("RolloutPanel", () => {
  it("shows the badge, the history table (newest first) and Undo to buttons; the current row has no button", async () => {
    const props = panelProps();
    render(<RolloutPanel {...props} />);
    expect(screen.getByTestId("rollout-panel").textContent).toContain("shop-api");
    await waitFor(() => expect(screen.getByTestId("rollout-badge").textContent).toBe("Rolled out"));
    await waitFor(() => expect(screen.getByTestId("rollout-undo-3")).toBeTruthy());
    expect(props.loadStatus).toHaveBeenCalledWith("c1", DEPLOY);
    expect(props.loadHistory).toHaveBeenCalledWith("c1", DEPLOY);
    // Column headers, exact (ui-ux §2).
    const headers = Array.from(screen.getByTestId("rollout-history").querySelectorAll("th")).map((th) => th.textContent);
    expect(headers).toEqual(["Rev", "Created", "Images", "Change cause", "Action"]);
    const rows = Array.from(screen.getByTestId("rollout-history").querySelectorAll("tbody tr"));
    expect(rows.length).toBe(3);
    expect(rows[0].textContent).toContain("#4");
    expect(rows[0].textContent).toContain("Current");
    expect(screen.queryByTestId("rollout-undo-4")).toBeNull();
    expect(screen.getByTestId("rollout-current-4").textContent).toBe("Current");
    expect(rows[1].textContent).toContain("2026-11-12 14:03");
    expect(rows[1].textContent).toContain("api:1.8.3");
    expect(rows[1].textContent).toContain("—"); // no change cause
    // Images one per line.
    const imageCells = rows[2].querySelectorAll("td")[2].querySelectorAll("div");
    expect(Array.from(imageCells).map((d) => d.textContent)).toEqual(["api:1.8.2", "mesh/envoy:1.31"]);
    expect((screen.getByTestId("rollout-undo-3") as HTMLButtonElement).getAttribute("aria-label")).toBe("Undo to revision 3");
    expect(screen.getByTestId("rollout-footnote").textContent).toBe(
      "Newest first, up to 50 revisions. Updates every 2 s while this panel is open.",
    );
    expect(screen.queryByTestId("rollout-truncated")).toBeNull();
    fireEvent.click(screen.getByTestId("rollout-undo-3"));
    expect(props.onUndo).toHaveBeenCalledWith(REVS[1]);
  });

  it("denied undo: the reason line shows, buttons disable, history stays readable", async () => {
    const access: OpsAccess = { undo: "denied", cordon: "notApplicable", drain: "notApplicable" };
    render(<RolloutPanel {...panelProps({ checkAccess: vi.fn(async () => access) })} />);
    await waitFor(() => expect(screen.getByTestId("rollout-undo-denied").textContent).toBe(
      "Not allowed: RBAC denies patch deployments in namespace shop",
    ));
    const undo = screen.getByTestId("rollout-undo-3") as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
    expect(undo.getAttribute("aria-describedby")).toBe("rollout-undo-denied");
    expect(screen.getByTestId("rollout-badge").textContent).toBe("Rolled out");
    expect(screen.getByTestId("rollout-undo-2")).toBeTruthy();
  });

  it("paused Deployment: the exact note, disabled Undo to with the paused aria-label suffix", async () => {
    render(<RolloutPanel {...panelProps({ loadStatus: vi.fn(async () => status({ phase: "paused", message: "Deployment is paused" })) })} />);
    await waitFor(() => expect(screen.getByTestId("rollout-paused-note").textContent).toBe(
      "Deployment is paused. Resume it outside k8x before undoing (pause and resume are not part of k8x yet).",
    ));
    expect(screen.getByTestId("rollout-badge").textContent).toBe("Paused");
    const undo = screen.getByTestId("rollout-undo-3") as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
    expect(undo.getAttribute("aria-label")).toBe("Undo to revision 3 (Deployment is paused)");
  });

  it("history loading: aria-busy + 3 skeleton rows; error: alert + Retry re-fetches; empty and truncated lines", async () => {
    let fail = true;
    const loadHistory = vi.fn(async () => {
      if (fail) throw { kind: "k8s", code: "timeout", message: "timeout" };
      return history([], false);
    });
    render(<RolloutPanel {...panelProps({ loadHistory })} />);
    expect(screen.getByTestId("rollout-history").getAttribute("aria-busy")).toBe("true");
    expect(screen.getByTestId("rollout-history-skeleton").children.length).toBe(3);
    await waitFor(() => expect(screen.getByTestId("rollout-history-error")).toBeTruthy());
    expect(screen.getByTestId("rollout-history-error").getAttribute("role")).toBe("alert");
    expect(screen.getByTestId("rollout-history-error").textContent).toContain("Could not load the revision history.");
    fail = false;
    fireEvent.click(screen.getByTestId("rollout-history-retry"));
    await waitFor(() => expect(screen.getByTestId("rollout-history-empty").textContent).toBe("No revisions found."));
    expect(loadHistory).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("rollout-history").getAttribute("aria-busy")).toBe("false");
  });

  it("truncated history adds the newest-50 line", async () => {
    render(<RolloutPanel {...panelProps({ loadHistory: vi.fn(async () => history(REVS, true)) })} />);
    await waitFor(() => expect(screen.getByTestId("rollout-truncated").textContent).toBe("Showing the newest 50 revisions."));
  });

  it("polls the status every pollMs while visible; pauses while document.hidden", async () => {
    const loadStatus = vi.fn(async () => status());
    render(<RolloutPanel {...panelProps({ loadStatus, pollMs: 30 })} />);
    await waitFor(() => expect(loadStatus).toHaveBeenCalledTimes(2), { timeout: 1000 });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    const before = loadStatus.mock.calls.length;
    await new Promise((r) => setTimeout(r, 120));
    expect(loadStatus.mock.calls.length).toBe(before);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    await waitFor(() => expect(loadStatus.mock.calls.length).toBeGreaterThan(before), { timeout: 1000 });
  });

  it("a failed status poll keeps the last badge and appends the faint retry note (no alert)", async () => {
    let first = true;
    const loadStatus = vi.fn(async () => {
      if (first) {
        first = false;
        return status();
      }
      throw { kind: "k8s", code: "timeout", message: "timeout" };
    });
    render(<RolloutPanel {...panelProps({ loadStatus, pollMs: 30 })} />);
    await waitFor(() => expect(screen.getByTestId("rollout-status-failed").textContent).toBe("(update failed, retrying)"), {
      timeout: 1000,
    });
    expect(screen.getByTestId("rollout-badge").textContent).toBe("Rolled out");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Esc and the X button close the panel", async () => {
    const props = panelProps();
    render(<RolloutPanel {...props} />);
    fireEvent.keyDown(screen.getByTestId("rollout-panel"), { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("rollout-close"));
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it("retargeting to another workload re-fetches status and history", async () => {
    const props = panelProps();
    const { rerender } = render(<RolloutPanel {...props} />);
    await waitFor(() => expect(props.loadHistory).toHaveBeenCalledTimes(1));
    const other = { ...DEPLOY, name: "shop-web" };
    rerender(<RolloutPanel {...props} target={other} />);
    await waitFor(() => expect(props.loadStatus).toHaveBeenCalledWith("c1", other));
    expect(props.loadHistory).toHaveBeenCalledWith("c1", other);
  });

  it("a reloadToken bump refreshes the history (after a successful undo)", async () => {
    const props = panelProps();
    const { rerender } = render(<RolloutPanel {...props} />);
    await waitFor(() => expect(props.loadHistory).toHaveBeenCalledTimes(1));
    rerender(<RolloutPanel {...props} reloadToken={1} />);
    await waitFor(() => expect(props.loadHistory).toHaveBeenCalledTimes(2));
  });
});

describe("RolloutButton", () => {
  it("desktop: enabled Rollout… button reporting the click", () => {
    const onClick = vi.fn();
    render(<RolloutButton onClick={onClick} />);
    const b = screen.getByTestId("rollout-open") as HTMLButtonElement;
    expect(b.textContent).toBe("Rollout…");
    expect(b.disabled).toBe(false);
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("mock mode: disabled with the desktop note", () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    render(<RolloutButton onClick={() => undefined} />);
    expect((screen.getByTestId("rollout-open") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("rollout-open-mock").textContent).toBe(WORKLOAD_NEEDS_DESKTOP);
  });
});
