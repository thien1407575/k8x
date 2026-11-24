/**
 * CS-34-3 [red] — Pod `InspectorView` wiring of the Inspector settings
 * (design.md §34-3, ui-ux §3.2 / §8, spec "Remembered sections" / "Section
 * shortcuts"). Planner-owned: READ-ONLY for implementers.
 *
 * Additive props pinned here (type-only stubs exist on `InspectorViewProps`; App passes
 * them from the settings snapshot): `layout` ("sections" default | "tabs"),
 * `rememberSections` (default true), `sectionShortcuts` (default false),
 * `keepDeletedSnapshot` (default true), `rawJson` (default false) and
 * `loadManifest(clusterId, ResourceRef)` (default `viewManifest`).
 *
 * Pinned DOM:
 * - tabs: the jump bar becomes `role=tablist` named "Sections" (no `nav` "Sections"),
 *   one `role=tab` per jump section (same titles/order as the chips), exactly ONE
 *   `role=tabpanel` showing the selected section's body; the first tab is selected
 *   at first; selecting a tab shows that section even if it is collapsed by default
 *   and every other section body is not in the DOM (so a revealed Secret is re-masked
 *   by the tab change, ui-ux §3.2).
 * - shortcuts on: jump chip n carries `aria-keyshortcuts="Alt+n"` (n <= 9); Alt+Digit(n)
 *   pressed inside the panel (`e.code`) opens/scrolls/focuses section n; off: nothing.
 * - Raw JSON: section id `json`, title "Raw JSON", default closed, lazy (the loader is
 *   called on first expand with `podManifestRef(ns, pod)`), text node in
 *   `inspector-raw-json`; header Refresh reloads it while open.
 * - keepDeletedSnapshot=false: banner + the text "Last snapshot not kept", no snapshot.
 * Section order unchanged (containers, events, environment, usage, history, spec,
 * conditions, metadata).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { LoadUsage } from "./InspectorUsage";
import type { LoadPodSpec } from "./InspectorPodSpec";
import type { Activity } from "../../lib/shell/activity";
import type { IpcError } from "../../lib/api";
import type { ManifestView, ResourceRef } from "../../lib/bindings";
import type { LoadPodConfigRefs, RevealSecret } from "../../lib/configData/types";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";
import { MARKER, podRefs, textReveal } from "../../lib/configData/configData.fixtures";
import { sectionMemory } from "../../lib/inspect/sectionState";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const FIXTURE = MOCK_POD_DESCRIBE[NAME];

const activity: Activity = {
  id: "a-34-3-pod",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};

const scrollIntoView = vi.fn();
beforeEach(() => {
  sectionMemory.clear();
  scrollIntoView.mockClear();
  window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  sectionMemory.clear();
  vi.restoreAllMocks();
});

type Props = React.ComponentProps<typeof InspectorView>;

const manifest = (text = '{"kind":"Pod"}'): ManifestView => ({
  text,
  format: "json",
  masked: false,
  editable: true,
  kind: "Pod",
  apiVersion: "v1",
});

function setup(over: Partial<Props> = {}, load: LoadDescribe = vi.fn<LoadDescribe>(async () => structuredClone(FIXTURE))) {
  const loadManifest = vi.fn<(clusterId: string, target: ResourceRef) => Promise<ManifestView>>(async () => manifest());
  const utils = render(
    <InspectorView
      activity={activity}
      loadDescribe={load}
      loadEvents={vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }))}
      loadUsage={vi.fn<LoadUsage>(() => new Promise(() => undefined))}
      loadPodSpec={vi.fn<LoadPodSpec>(() => new Promise(() => undefined))}
      loadPodConfigRefs={vi.fn<LoadPodConfigRefs>(async () => podRefs())}
      revealSecret={vi.fn<RevealSecret>(async () => textReveal())}
      loadManifest={loadManifest}
      {...over}
    />,
  );
  return { ...utils, loadManifest };
}

async function ready(over: Partial<Props> = {}, load?: LoadDescribe) {
  const s = setup(over, load);
  await screen.findByTestId("inspector-status");
  return s;
}

const toggle = (id: string) => screen.getByTestId(`section-${id}-toggle`);
const expanded = (id: string) => toggle(id).getAttribute("aria-expanded");
const body = (id: string) => document.getElementById(`inspector-section-${id}-body`);
const chips = () => within(screen.getByRole("navigation", { name: "Sections" })).getAllByRole("button");

describe("InspectorView — Layout B (tabs)", () => {
  it("default layout keeps the jump bar and renders no tablist", async () => {
    await ready();
    expect(screen.getByRole("navigation", { name: "Sections" })).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("layout=tabs: the jump bar becomes a tablist named Sections, first tab selected, one tabpanel", async () => {
    await ready({ layout: "tabs" });
    expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
    const list = screen.getByRole("tablist", { name: "Sections" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs[0].textContent).toMatch(/^Containers/);
    expect(tabs[1].textContent).toMatch(/^Events/);
    expect(tabs[2].textContent).toMatch(/^Environment/);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(tabs.slice(1).every((t) => t.getAttribute("aria-selected") === "false")).toBe(true);
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(within(screen.getByRole("tabpanel")).getByTestId("inspector-container-api")).toBeTruthy();
  });

  it("selecting a tab shows only that section's body", async () => {
    await ready({ layout: "tabs" });
    const list = () => within(screen.getByRole("tablist", { name: "Sections" }));
    fireEvent.click(list().getByRole("tab", { name: /^Events/ }));
    expect(await within(screen.getByRole("tabpanel")).findByTestId("inspector-events")).toBeTruthy();
    expect(screen.queryByTestId("inspector-container-api")).toBeNull();
    expect(list().getByRole("tab", { name: /^Events/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  });

  it("a section collapsed by default is shown when its tab is selected", async () => {
    await ready({ layout: "tabs" });
    expect(body("usage")).toBeNull();
    fireEvent.click(within(screen.getByRole("tablist", { name: "Sections" })).getByRole("tab", { name: /^Usage/ }));
    await waitFor(() => expect(body("usage")).not.toBeNull());
    expect(body("containers")).toBeNull();
  });

  it("switching tabs re-masks a revealed Secret value (the other section is unmounted)", async () => {
    const { container } = await ready({ layout: "tabs" });
    const tabs = () => within(screen.getByRole("tablist", { name: "Sections" }));
    fireEvent.click(tabs().getByRole("tab", { name: /^Environment/ }));
    fireEvent.click(await screen.findByTestId("pod-config-toggle"));
    const row = await screen.findByTestId("pod-env-web-DB_PASSWORD");
    fireEvent.click(within(row).getByTestId("secret-reveal"));
    await within(row).findByTestId("secret-value");
    expect(container.innerHTML).toContain(MARKER);
    fireEvent.click(tabs().getByRole("tab", { name: /^Events/ }));
    expect(container.innerHTML).not.toContain(MARKER);
    fireEvent.click(tabs().getByRole("tab", { name: /^Environment/ }));
    expect(container.innerHTML).not.toContain(MARKER);
  });
});

describe("InspectorView — remember collapsed sections", () => {
  it("default: a remembered collapse (kind pod, id events) is applied", async () => {
    sectionMemory.set("pod", "events", false);
    await ready();
    expect(expanded("events")).toBe("false");
  });

  it("rememberSections=false: the memory is ignored and not written", async () => {
    sectionMemory.set("pod", "events", false);
    await ready({ rememberSections: false });
    expect(expanded("events")).toBe("true");
    fireEvent.click(toggle("metadata"));
    expect(expanded("metadata")).toBe("false");
    expect(sectionMemory.get("pod", "metadata")).toBeUndefined();
    expect(sectionMemory.get("pod", "events")).toBe(false);
  });

  it("rememberSections=true: a toggle is written under kind pod + section id only", async () => {
    await ready({ rememberSections: true });
    fireEvent.click(toggle("events"));
    expect(sectionMemory.get("pod", "events")).toBe(false);
  });
});

describe("InspectorView — section shortcuts (Alt+1..9)", () => {
  const altDigit = (n: number) =>
    fireEvent.keyDown(screen.getByTestId("inspector-header"), { altKey: true, code: `Digit${n}`, key: String(n) });

  it("off by default: chips carry no aria-keyshortcuts and Alt+4 does nothing", async () => {
    await ready();
    expect(chips().every((c) => !c.hasAttribute("aria-keyshortcuts"))).toBe(true);
    expect(expanded("usage")).toBe("false");
    altDigit(4);
    expect(expanded("usage")).toBe("false");
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("on: chip n has aria-keyshortcuts Alt+n", async () => {
    await ready({ sectionShortcuts: true });
    chips()
      .slice(0, 9)
      .forEach((c, i) => expect(c.getAttribute("aria-keyshortcuts")).toBe(`Alt+${i + 1}`));
  });

  it("on: Alt+4 opens the 4th section (Usage), scrolls to it and focuses its heading", async () => {
    await ready({ sectionShortcuts: true });
    expect(expanded("usage")).toBe("false");
    altDigit(4);
    expect(expanded("usage")).toBe("true");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    await waitFor(() => expect(document.activeElement).toBe(toggle("usage")));
  });

  it("on: Alt+9 beyond the last section does nothing", async () => {
    await ready({ sectionShortcuts: true });
    const states = () => [...document.querySelectorAll("[aria-expanded]")].map((e) => e.getAttribute("aria-expanded"));
    const before = states();
    altDigit(9);
    expect(states()).toEqual(before);
  });
});

describe("InspectorView — Pod Raw JSON (inspector.podRawJson)", () => {
  it("off by default: no section, no chip, no load", async () => {
    const { loadManifest } = await ready();
    expect(screen.queryByTestId("section-json")).toBeNull();
    expect(chips().some((c) => /Raw JSON/.test(c.textContent ?? ""))).toBe(false);
    expect(loadManifest).not.toHaveBeenCalled();
  });

  it("on: a closed Raw JSON section and a chip; nothing is loaded until it opens", async () => {
    const { loadManifest } = await ready({ rawJson: true });
    expect(expanded("json")).toBe("false");
    expect(toggle("json").textContent).toMatch(/^Raw JSON/);
    expect(chips().some((c) => /^Raw JSON/.test(c.textContent ?? ""))).toBe(true);
    expect(loadManifest).not.toHaveBeenCalled();
  });

  it("opening loads the pod manifest once and renders it as text", async () => {
    const text = '{"kind":"Pod","note":"<b>x</b>"}';
    const { loadManifest } = await ready({ rawJson: true });
    loadManifest.mockResolvedValue(manifest(text));
    fireEvent.click(toggle("json"));
    const pre = await screen.findByTestId("inspector-raw-json");
    expect(pre.textContent).toBe(text);
    expect(pre.querySelector("b")).toBeNull();
    expect(loadManifest).toHaveBeenCalledTimes(1);
    expect(loadManifest).toHaveBeenCalledWith("prod-eu-west", {
      group: "",
      version: "v1",
      resource: "pods",
      namespace: "checkout",
      name: NAME,
    });
  });

  it("header Refresh reloads it while open; collapsing removes the body", async () => {
    const { loadManifest } = await ready({ rawJson: true });
    fireEvent.click(toggle("json"));
    await screen.findByTestId("inspector-raw-json");
    await waitFor(() => expect((screen.getByTestId("inspector-refresh") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("inspector-refresh"));
    await waitFor(() => expect(loadManifest).toHaveBeenCalledTimes(2));
    fireEvent.click(toggle("json"));
    expect(screen.queryByTestId("inspector-raw-json")).toBeNull();
  });

  it("a failed manifest load shows an alert inside the section, not the pod error frame", async () => {
    const { loadManifest } = await ready({ rawJson: true });
    const err: IpcError = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: get pods" };
    loadManifest.mockRejectedValue(err);
    fireEvent.click(toggle("json"));
    expect(await within(screen.getByTestId("section-json")).findByRole("alert")).toBeTruthy();
    expect(screen.queryByTestId("inspector-error")).toBeNull();
    expect(screen.getByTestId("inspector-status")).toBeTruthy();
  });
});

describe("InspectorView — keep deleted snapshot (inspector.keepDeletedSnapshot)", () => {
  const NOT_FOUND: IpcError = { kind: "k8s", code: 404, reason: "NotFound", hint: "the pod no longer exists" };
  const goneAfterFirst = () =>
    vi.fn<LoadDescribe>().mockResolvedValueOnce(structuredClone(FIXTURE)).mockRejectedValue(NOT_FOUND);

  async function deleteWhileOpen(over: Partial<Props>) {
    await ready(over, goneAfterFirst());
    await waitFor(() => expect((screen.getByTestId("inspector-refresh") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("inspector-refresh"));
    await screen.findByTestId("inspector-deleted");
  }

  it("default (true): the dimmed snapshot stays", async () => {
    await deleteWhileOpen({});
    expect(within(screen.getByTestId("inspector-body")).getByTestId("inspector-container-api")).toBeTruthy();
    expect(screen.queryByText("Last snapshot not kept")).toBeNull();
  });

  it("false: the banner and 'Last snapshot not kept', no snapshot content", async () => {
    await deleteWhileOpen({ keepDeletedSnapshot: false });
    expect(screen.getByTestId("inspector-deleted").getAttribute("role")).toBe("status");
    expect(screen.getByText("Last snapshot not kept")).toBeTruthy();
    expect(screen.queryByTestId("inspector-container-api")).toBeNull();
    expect(screen.queryByTestId("inspector-status")).toBeNull();
    expect((screen.getByTestId("inspector-refresh") as HTMLButtonElement).disabled).toBe(true);
  });
});
