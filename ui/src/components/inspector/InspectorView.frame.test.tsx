/**
 * CS-34-1b [red] — Pod `InspectorView` on the shared frame: header, summary
 * strip, jump bar, overflow menu, Close + Esc
 * (openspec/changes/cs-34-inspector-ux/design.md §34-1b + "Frozen interfaces",
 * ui-ux §2/§4, spec "One inspector frame").
 *
 * Frame part ids come from `InspectorFrame` with `idPrefix="inspector"`:
 * `inspector-header|summary|jump|body|skeleton|refresh|copy-name|close|menu`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { LoadUsage } from "./InspectorUsage";
import type { LoadPodSpec } from "./InspectorPodSpec";
import type { Activity } from "../../lib/shell/activity";
import type { PodDescribe } from "../../lib/api";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";

afterEach(() => vi.restoreAllMocks());

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const FIXTURE = MOCK_POD_DESCRIBE[NAME];

const activity: Activity = {
  id: "a-34b",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

type Props = React.ComponentProps<typeof InspectorView>;

function setup(over: Partial<Props> = {}) {
  const copyName = vi.fn(async () => undefined);
  const utils = render(
    <InspectorView
      activity={activity}
      loadDescribe={vi.fn<LoadDescribe>(async () => structuredClone(FIXTURE))}
      loadEvents={vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }))}
      loadUsage={vi.fn<LoadUsage>(() => new Promise(() => undefined))}
      loadPodSpec={vi.fn<LoadPodSpec>(() => new Promise(() => undefined))}
      copyName={copyName}
      {...over}
    />,
  );
  return { ...utils, copyName };
}

async function ready(over: Partial<Props> = {}) {
  const s = setup(over);
  await screen.findByTestId("inspector-status");
  return s;
}

const topology = { namespace: "checkout", context: "prod-eu-west", onOpenNode: vi.fn() };

describe("InspectorView on the frame — header", () => {
  it("renders the header from the first frame, with the name from the target", async () => {
    const d = deferred<PodDescribe>();
    setup({ loadDescribe: () => d.promise });
    const header = screen.getByTestId("inspector-header");
    expect(within(header).getByRole("heading", { level: 2 }).textContent).toBe(NAME);
    expect(screen.getByTestId("inspector-skeleton")).toBeTruthy();
    await act(async () => d.resolve(structuredClone(FIXTURE)));
    expect(screen.queryByTestId("inspector-skeleton")).toBeNull();
    expect(screen.getByTestId("inspector-header")).toBe(header);
  });

  it("keeps the frozen region label and focus target on the root", async () => {
    await ready();
    const root = screen.getByTestId("inspector-view");
    expect(root.getAttribute("aria-label")).toBe(`Inspector · pod/${NAME}`);
    expect(root.getAttribute("tabindex")).toBe("-1");
    expect(within(root).getByTestId("inspector-body")).toBeTruthy();
  });

  it("copy name and the single Refresh live in the header", async () => {
    const { copyName } = await ready();
    const header = screen.getByTestId("inspector-header");
    fireEvent.click(within(header).getByTestId("inspector-copy-name"));
    expect(copyName).toHaveBeenCalledWith(NAME);
    expect(await screen.findByTestId("inspector-copy-status")).toBeTruthy();
    expect(within(header).getByRole("button", { name: "Refresh" })).toBe(screen.getByTestId("inspector-refresh"));
    expect(screen.getAllByTestId("inspector-refresh")).toHaveLength(1);
  });

  it("row 2 carries the namespace chip and the state chip", async () => {
    await ready();
    const header = screen.getByTestId("inspector-header");
    expect(within(header).getByTestId("inspector-status").textContent).toContain("CrashLoopBackOff");
    expect(header.textContent).toContain("checkout");
  });

  it("Shell is a primary action in the header", async () => {
    const onShell = vi.fn();
    await ready({ onShell });
    const btn = within(screen.getByTestId("inspector-header")).getByTestId("inspector-shell");
    fireEvent.click(btn);
    expect(onShell).toHaveBeenCalledTimes(1);
  });
});

describe("InspectorView on the frame — summary strip", () => {
  it("shows the facts in one strip under the header and keeps their test ids", async () => {
    await ready();
    const strip = screen.getByTestId("inspector-summary");
    expect(within(strip).getByTestId("inspector-qos").textContent).toContain("Burstable");
    expect(within(strip).getByTestId("inspector-node").textContent).toContain("node-eu-1b-3");
    expect(within(strip).getByTestId("inspector-pod-ip").textContent).toContain("10.42.3.17");
    const header = screen.getByTestId("inspector-header");
    expect(header.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

// CS-46 integrity-ack: the "Sections" jump bar is replaced by the ONE frame tablist.
describe("InspectorView on the frame — tablist", () => {
  it("renders one tablist with the model tabs and no Sections jump nav", async () => {
    await ready();
    const tablist = screen.getByRole("tablist", { name: "Inspector views" });
    for (const title of ["Overview", "YAML", "Events", "Related"]) {
      expect(within(tablist).getByRole("tab", { name: title })).toBeTruthy();
    }
    expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
    expect(screen.queryByTestId("inspector-jump")).toBeNull();
    expect(screen.getByTestId("inspector-tabs").contains(tablist)).toBe(true);
  });
});

describe("InspectorView on the frame — overflow menu", () => {
  it("Topology is a tab, never a menu item", async () => {
    await ready({ topology });
    expect(screen.queryByTestId("inspector-topology-tab")).toBeNull();
    expect(screen.getByRole("tab", { name: "Topology" })).toBeTruthy();
    const trigger = screen.getByTestId("inspector-menu");
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.click(trigger);
    const menu = screen.getByRole("menu");
    expect(within(menu).queryByTestId("inspector-topology-tab")).toBeNull();
    expect(within(menu).getByTestId("inspector-copy-kubectl").getAttribute("role")).toBe("menuitem");
  });

  it("moves the menuActions slot (Delete) into the menu", async () => {
    const menuActions = (
      <button type="button" role="menuitem" data-testid="fake-delete">
        Delete…
      </button>
    );
    await ready({ menuActions });
    expect(screen.queryByTestId("fake-delete")).toBeNull();
    fireEvent.click(screen.getByTestId("inspector-menu"));
    expect(within(screen.getByRole("menu")).getByTestId("fake-delete")).toBeTruthy();
  });
});

describe("InspectorView on the frame — Close and Esc", () => {
  it("Close X calls onClose", async () => {
    const onClose = vi.fn();
    await ready({ onClose });
    fireEvent.click(screen.getByTestId("inspector-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Esc inside the panel closes it", async () => {
    const onClose = vi.fn();
    await ready({ onClose });
    fireEvent.keyDown(screen.getByTestId("inspector-refresh"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Esc on the focused root (the `d` key target) closes it too", async () => {
    const onClose = vi.fn();
    await ready({ onClose });
    const root = screen.getByTestId("inspector-view");
    root.focus();
    fireEvent.keyDown(root, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Esc closes an open menu first, then the panel", async () => {
    const onClose = vi.fn();
    await ready({ onClose, topology });
    fireEvent.click(screen.getByTestId("inspector-menu"));
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.keyDown(screen.getByTestId("inspector-header"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId("inspector-header"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
