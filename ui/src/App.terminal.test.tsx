/**
 * CS-10a acceptance — terminal wired into the shell (design.md §4.1/§4.2).
 * Planner-owned — READ-ONLY for implementers.
 *
 * `TerminalView` is replaced by a recording fake (its own behaviour is
 * covered by TerminalView.test.tsx): it reports a live session through
 * `onSession` on mount and records unmount (= `terminal_close`). The pods
 * watch is a controllable fake; the rest runs in fixture mode.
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

describe("App — terminal (CS-10a)", () => {
  it("Toggle Terminal opens ONE bottom terminal pinned to the window's context", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(tabsIn("bottom")).toHaveLength(0);

    runCommand("Toggle Terminal");
    await waitFor(() => expect(views()).toHaveLength(1));
    const v = views()[0];
    expect(v.activity.kind).toBe("terminal");
    expect(v.activity.zone).toBe("bottom");
    expect(v.activity.clusterId).toBe("prod-eu-west");
    expect(tabsIn("bottom")).toHaveLength(1);
    expect(tabsIn("bottom")[0].textContent).toContain("Terminal");
    expect(within(zone("bottom")).getByTestId("terminal-view")).toBeTruthy();

    // A second toggle never starts another shell.
    runCommand("Toggle Terminal");
    expect(views()).toHaveLength(1);
    expect(tabsIn("bottom").length).toBeLessThanOrEqual(1);
  });

  it("+ Terminal opens a second shell as `Terminal · 2`", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    runCommand("Toggle Terminal");
    await waitFor(() => expect(views()).toHaveLength(1));

    const btn = within(zone("bottom")).getByTestId("terminal-new");
    expect(btn.getAttribute("aria-label")).toBe("New terminal");
    fireEvent.click(btn);
    await waitFor(() => expect(views()).toHaveLength(2));
    expect(views()[1].activity.id).not.toBe(views()[0].activity.id);
    expect(tabsIn("bottom").map((t) => t.textContent ?? "")).toEqual(
      expect.arrayContaining([expect.stringContaining("Terminal · 2")]),
    );
  });

  it("switching tabs and hiding the panel never stop a shell (keep-mounted rule)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    runCommand("Toggle Terminal");
    await waitFor(() => expect(views()).toHaveLength(1));
    fireEvent.click(within(zone("bottom")).getByTestId("terminal-new"));
    await waitFor(() => expect(views()).toHaveLength(2));
    const alive = () => views().every((v) => !v.unmounted);

    const first = tabsIn("bottom").find((t) => !(t.textContent ?? "").includes("Terminal · 2"));
    if (first === undefined) throw new Error("first terminal tab missing");
    fireEvent.click(first);
    expect(alive()).toBe(true);

    expect(winKey("j", { ctrlKey: true })).toBe(false);
    await waitFor(() => expect(zone("bottom").hidden).toBe(true));
    expect(alive()).toBe(true);

    expect(winKey("j", { ctrlKey: true })).toBe(false);
    await waitFor(() => expect(zone("bottom").hidden).toBe(false));
    expect(views()).toHaveLength(2);
    expect(alive()).toBe(true);
  });

  it("closing a live terminal asks first; Stop and close ends the shell", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    runCommand("Toggle Terminal");
    await waitFor(() => expect(views()).toHaveLength(1));

    fireEvent.click(screen.getByRole("button", { name: "Close Terminal" }));
    const dialog = await screen.findByTestId("confirm-stop-session");
    fireEvent.click(within(dialog).getByTestId("confirm-cancel"));
    expect(views()[0].unmounted).toBe(false);
    expect(tabsIn("bottom")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Close Terminal" }));
    fireEvent.click(within(await screen.findByTestId("confirm-stop-session")).getByTestId("confirm-stop"));
    await waitFor(() => expect(views()[0].unmounted).toBe(true));
    await waitFor(() => expect(tabsIn("bottom")).toHaveLength(0));
  });

  it("inside the terminal, shell chords pass through; Ctrl+Shift+M returns to the main area", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    runCommand("Toggle Terminal");
    await waitFor(() => expect(views()).toHaveLength(1));
    const xterm = within(zone("bottom")).getByTestId("fake-xterm");
    xterm.focus();

    // Ctrl+P / Ctrl+Shift+K belong to the shell: not handled, not prevented.
    expect(fireEvent.keyDown(xterm, { key: "p", ctrlKey: true })).toBe(true);
    expect(screen.queryByTestId("command-palette")).toBeNull();
    expect(fireEvent.keyDown(xterm, { key: "K", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(screen.queryByTestId("command-palette")).toBeNull();

    // Escape hatch.
    expect(fireEvent.keyDown(xterm, { key: "M", ctrlKey: true, shiftKey: true })).toBe(false);
    await waitFor(() => expect(zone("main").contains(document.activeElement)).toBe(true));

    // Outside the terminal Ctrl+Shift+M is not bound.
    expect(winKey("M", { ctrlKey: true, shiftKey: true })).toBe(true);
  });

  it("Toggle Terminal is not offered before a cluster is connected", async () => {
    render(<App />);
    await screen.findByTestId("context-picker");
    runCommand("Toggle Terminal");
    expect(views()).toHaveLength(0);
    expect(screen.queryByTestId("zone-bottom")).toBeNull();
  });
});
