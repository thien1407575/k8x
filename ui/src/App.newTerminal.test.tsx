/**
 * CS-26-5 acceptance - titlebar Terminal button + `workbench.newTerminal`
 * wired into the App (design.md R-26-8, feature.md F1/A1).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Same harness as App.terminal.test.tsx: `TerminalView` is a recording fake,
 * the pods watch a controllable fake, the rest runs in fixture mode.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { Activity } from "./lib/shell/activity";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };
type View = { activity: Activity; visible: boolean; unmounted: boolean };

const fake = vi.hoisted(() => ({ subs: [] as unknown[], views: [] as unknown[] }));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, seq: 0 };
      fake.subs.push(sub);
      return { subscriptionId: sub.id, unwatch: async () => undefined };
    },
  };
});

vi.mock("./components/terminal/TerminalView", () => {
  function FakeTerminalView(props: {
    activity: Activity;
    visible: boolean;
    onSession: (activityId: string, sessionId: string | null) => void;
  }) {
    const { activity, onSession } = props;
    useEffect(() => {
      const view: View = { activity, visible: props.visible, unmounted: false };
      fake.views.push(view);
      onSession(activity.id, `t-${fake.views.length}`);
      return () => {
        view.unmounted = true;
      };
    }, []); // mount-only fake
    return (
      <section className="terminal-view" data-testid="terminal-view">
        <textarea data-testid="fake-xterm" aria-label="Terminal input" />
      </section>
    );
  }
  return { TerminalView: FakeTerminalView, default: FakeTerminalView };
});

const subs = () => fake.subs as Sub[];
const views = () => fake.views as View[];
const lastSub = () => subs()[subs().length - 1];

function sync(sub: Sub, rows = [MOCK_PODS[1]]) {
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

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(lastSub());
  await screen.findByText(MOCK_PODS[1].name);
}

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const tabsIn = (z: "main" | "bottom" | "right") =>
  screen.queryByTestId(`zone-${z}`) === null ? [] : within(zone(z)).queryAllByRole("tab");
const winKey = (key: string, mods: Record<string, boolean> = {}) => fireEvent.keyDown(window, { key, ...mods });
const button = () => screen.getByTestId("new-terminal-button") as HTMLButtonElement;

function runCommand(text: string) {
  winKey("P", { ctrlKey: true, shiftKey: true });
  const input = screen.getByTestId("palette-input");
  fireEvent.change(input, { target: { value: `>${text}` } });
  fireEvent.keyDown(input, { key: "Enter" });
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.views.length = 0;
});

describe("App - Terminal button (CS-26-5)", () => {
  it("sits in the titlebar right after the New window button", async () => {
    render(<App />);
    await screen.findByTestId("context-picker");
    const win = screen.getByTestId("new-window-button");
    const term = button();
    expect(term.getAttribute("aria-label")).toBe("New terminal");
    expect(win.compareDocumentPosition(term) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(win.parentElement).toBe(term.parentElement);
    expect(term.previousElementSibling).toBe(win);
  });

  it("is disabled before a cluster is connected and enabled after", async () => {
    render(<App />);
    await screen.findByTestId("context-picker");
    expect(button().disabled).toBe(true);
    fireEvent.click(button());
    expect(views()).toHaveLength(0);
    expect(screen.queryByTestId("zone-bottom")).toBeNull();

    await connectTo("prod-eu-west");
    expect(button().disabled).toBe(false);
  });

  it("shows the chord in its tooltip and aria-keyshortcuts (Ctrl+` off macOS)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(button().getAttribute("title")).toMatch(/^New terminal \(.+`\)$/);
    expect(button().getAttribute("aria-keyshortcuts")).toMatch(/`$/);
  });

  it("each click opens a NEW bottom terminal pinned to the window's context", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(tabsIn("bottom")).toHaveLength(0);

    fireEvent.click(button());
    await waitFor(() => expect(views()).toHaveLength(1));
    expect(views()[0].activity.kind).toBe("terminal");
    expect(views()[0].activity.zone).toBe("bottom");
    expect(views()[0].activity.clusterId).toBe("prod-eu-west");
    expect(tabsIn("bottom")).toHaveLength(1);

    fireEvent.click(button());
    await waitFor(() => expect(views()).toHaveLength(2));
    fireEvent.click(button());
    await waitFor(() => expect(views()).toHaveLength(3));
    expect(new Set(views().map((v) => v.activity.id)).size).toBe(3);
    for (const v of views()) {
      expect(v.activity.kind).toBe("terminal");
      expect(v.activity.clusterId).toBe("prod-eu-west");
      expect(v.activity.zone).toBe("bottom");
    }
    expect(tabsIn("bottom")).toHaveLength(3);
    expect(views().every((v) => !v.unmounted)).toBe(true);
  });

  it("shows the bottom zone when it was hidden, without stopping shells", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fireEvent.click(button());
    await waitFor(() => expect(views()).toHaveLength(1));

    expect(winKey("j", { ctrlKey: true })).toBe(false);
    await waitFor(() => expect(zone("bottom").hidden).toBe(true));

    fireEvent.click(button());
    await waitFor(() => expect(views()).toHaveLength(2));
    expect(zone("bottom").hidden).toBe(false);
    expect(views().every((v) => !v.unmounted)).toBe(true);
  });

  it("Ctrl+` and the palette command open a new terminal too; both need a cluster", async () => {
    render(<App />);
    await screen.findByTestId("context-picker");
    expect(winKey("`", { ctrlKey: true })).toBe(true); // not handled before a cluster is connected
    expect(views()).toHaveLength(0);

    await connectTo("prod-eu-west");
    expect(winKey("`", { ctrlKey: true })).toBe(false); // handled -> preventDefault
    await waitFor(() => expect(views()).toHaveLength(1));
    runCommand("New Terminal");
    await waitFor(() => expect(views()).toHaveLength(2));
    expect(views()[1].activity.clusterId).toBe("prod-eu-west");
  });

  it("workbench.toggleTerminal is unchanged: never opens a second shell", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    runCommand("Toggle Terminal");
    await waitFor(() => expect(views()).toHaveLength(1));
    runCommand("Toggle Terminal");
    expect(views()).toHaveLength(1);
    expect(tabsIn("bottom").length).toBeLessThanOrEqual(1);
  });
});
