/**
 * CS-09-2 implementer tests — App wiring for the `yaml` activity with NO
 * acceptance pin (tasks.md "Allowed files — 09-2"): design-review R4
 * (discard confirm on close/switch of a tab with unsent edits, the CS-15
 * confirm pattern) and R6 / ui-ux §4.15 (a stale yaml tab is locked
 * read-only, never re-loads, and offers NO switch-window action).
 * `watchPods` is a controllable fake; the manifest adapter is a recording
 * fake (the y-opens-tab acceptance test lives in App.inspector.test.tsx).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "../../App";
import { setSettings as seedSettings } from "../../lib/settings/settings";
import type { PodDelta, WatchBatch, WatchPodsArgs } from "../../lib/api";
import type { PodRow_Serialize as PodRow } from "../../lib/bindings";
import type { ManifestView, ResourceRef } from "../../lib/manifest/manifest";
import { MOCK_PODS } from "../../lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  loads: [] as Array<{ clusterId: string; target: ResourceRef }>,
}));

vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, seq: 0 };
      fake.subs.push(sub);
      return { subscriptionId: sub.id, unwatch: async () => undefined };
    },
  };
});

vi.mock("../../lib/manifest/manifest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/manifest/manifest")>();
  return {
    ...actual,
    viewManifest: async (clusterId: string, target: ResourceRef): Promise<ManifestView> => {
      fake.loads.push({ clusterId, target });
      const doc = { apiVersion: "v1", kind: "Pod", metadata: { name: target.name, namespace: target.namespace } };
      return { text: JSON.stringify(doc, null, 2), format: "json", masked: false, editable: true, kind: "Pod", apiVersion: "v1" };
    },
    dryRunManifest: async () => {
      throw { kind: "invalid", message: "dry-run is not exercised in this test" };
    },
    applyManifest: async () => {
      throw { kind: "invalid", message: "apply is not exercised in this test" };
    },
  };
});

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map(
      (r): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r }),
    ),
    { op: "resyncDone" },
  ];
  sub.seq += 1;
  act(() =>
    sub.onBatch({
      clusterId: sub.args.clusterId,
      subscriptionId: sub.id,
      gvr: "v1/pods",
      seq: sub.seq,
      deltas,
      status: { state: "live" },
    }),
  );
}

const POD = MOCK_PODS[1]; // checkout-api-6b8d7f5c9-q8f2j (checkout)
const OTHER = MOCK_PODS[2];
const YAML_TITLE = `YAML · pod/${POD.name}`;

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const tabsIn = (z: "main" | "bottom" | "right") => {
  const el = screen.queryByTestId(`zone-${z}`);
  return el === null ? [] : within(el).queryAllByRole("tab");
};
const grid = () => within(zone("main")).getByTestId("pods-scroll");
const press = (key: string) => fireEvent.keyDown(grid(), { key });
const yamlTab = () => screen.getByRole("tab", { name: new RegExp(YAML_TITLE) });
const closeBtn = () => within(zone("main")).getByRole("button", { name: `Close ${YAML_TITLE}` });
const manifestText = () => within(zone("main")).getByTestId("manifest-text") as HTMLTextAreaElement;

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(lastSub(), [POD, OTHER]);
  await screen.findByText(POD.name);
}

function selectPod(pod: PodRow = POD) {
  fireEvent.click(within(zone("main")).getByText(pod.name));
  expect(document.activeElement).toBe(grid());
}

/** Open the yaml tab for POD and wait for the (fake) manifest to load. */
async function openYaml() {
  selectPod();
  press("y");
  await waitFor(() => expect(tabsIn("main").some((t) => t.textContent?.includes(YAML_TITLE))).toBe(true));
  await waitFor(() => expect(manifestText().value).toContain(POD.name));
}

const markEdited = () => fireEvent.change(manifestText(), { target: { value: `${manifestText().value}\n// unsent edit` } });

beforeEach(() => {
  // evolved by cs-23 (23-4f): this test predates per-window clusters; pin the keepTabs policy (switch in place) it was written for.
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.loads.length = 0;
});

describe("App — yaml tab discard confirm + stale lock (CS-09-2, R4/R6)", () => {
  it("closing a yaml tab with unsent edits asks once; Cancel keeps them, Discard closes (R4)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await openYaml();
    markEdited();
    fireEvent.click(closeBtn());
    const dialog = screen.getByTestId("confirm-discard-yaml");
    expect(dialog.textContent).toContain("Discard unsent changes?");
    // Cancel: the tab and the edit survive.
    fireEvent.click(within(dialog).getByTestId("confirm-discard-cancel"));
    expect(screen.queryByTestId("confirm-discard-yaml")).toBeNull();
    expect(yamlTab()).toBeTruthy();
    expect(manifestText().value).toContain("// unsent edit");
    // Close again → Discard changes: the tab goes away.
    fireEvent.click(closeBtn());
    fireEvent.click(within(screen.getByTestId("confirm-discard-yaml")).getByTestId("confirm-discard-ok"));
    await waitFor(() => expect(tabsIn("main").some((t) => t.textContent?.includes(YAML_TITLE))).toBe(false));
    expect(screen.queryByTestId("confirm-discard-yaml")).toBeNull();
  });

  it("switching away from a dirty yaml tab asks once; Discard drops the edits (R4)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await openYaml();
    markEdited();
    const podsTab = screen.getByRole("tab", { name: /Pods · checkout/ });
    fireEvent.click(podsTab);
    const dialog = screen.getByTestId("confirm-discard-yaml");
    expect(dialog.textContent).toContain("Discard unsent changes?");
    // Cancel: still on the yaml tab with the edit intact.
    fireEvent.click(within(dialog).getByTestId("confirm-discard-cancel"));
    expect(manifestText().value).toContain("// unsent edit");
    // Switch again → Discard: the pods view returns; reopening yaml reloads clean.
    fireEvent.click(podsTab);
    fireEvent.click(within(screen.getByTestId("confirm-discard-yaml")).getByTestId("confirm-discard-ok"));
    await waitFor(() => expect(within(zone("main")).getByTestId("pods-view")).toBeTruthy());
    expect(fake.loads).toHaveLength(1);
    selectPod();
    press("y");
    await waitFor(() => expect(manifestText().value).toContain(POD.name));
    expect(manifestText().value).not.toContain("// unsent edit");
    expect(fake.loads).toHaveLength(2);
  });

  it("a clean yaml tab closes without a confirm (R4)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await openYaml();
    fireEvent.click(closeBtn());
    expect(screen.queryByTestId("confirm-discard-yaml")).toBeNull();
    await waitFor(() => expect(tabsIn("main").some((t) => t.textContent?.includes(YAML_TITLE))).toBe(false));
  });

  it("a stale yaml tab is locked read-only, never re-loads, and has no switch-window action (R6, §4.15)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await openYaml();
    expect(fake.loads).toHaveLength(1);
    // Switch the window's cluster — the yaml tab turns stale and unmounts.
    await connectTo("kind-k8x-test");
    expect(within(yamlTab()).getByTestId("tab-stale")).toBeTruthy();
    fireEvent.click(yamlTab());
    const editor = await within(zone("main")).findByTestId("manifest-editor");
    expect(within(editor).getByTestId("manifest-stale").textContent).toContain(
      "stale — pinned prod-eu-west ≠ window kind-k8x-test",
    );
    expect(manifestText().readOnly).toBe(true);
    expect(within(editor).queryByTestId("manifest-review")).toBeNull();
    expect(within(editor).queryByTestId("manifest-apply")).toBeNull();
    // R6: the stale banner only — no "Switch window to …" action.
    expect(within(zone("main")).queryByTestId("switch-window-context")).toBeNull();
    // Locked ⇒ no second load (nothing is sent for the wrong cluster).
    expect(fake.loads).toHaveLength(1);
    // The locked tab closes without a discard confirm (no actionable edits).
    fireEvent.click(closeBtn());
    expect(screen.queryByTestId("confirm-discard-yaml")).toBeNull();
    await waitFor(() => expect(tabsIn("main").some((t) => t.textContent?.includes(YAML_TITLE))).toBe(false));
  });
});
