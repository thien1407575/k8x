/**
 * cs-ui-q1 acceptance — App surfaces render inline SVG icons (aria-hidden,
 * text label kept) instead of unicode glyphs (DECISIONS #36; ui-quality.md §4;
 * openspec/changes/cs-ui-q1-quality-gaps/design.md §Glyph inventory).
 *
 * Harness: the controllable `watchPods` fake of App.subset.test.tsx.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import type { IpcError, PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";
import { ICON_GLYPH } from "./testing/glyphs";

type Sub = {
  args: WatchPodsArgs;
  onBatch: (b: WatchBatch) => void;
  id: string;
  unwatched: boolean;
  seq: number;
};

const fake = vi.hoisted(() => ({ subs: [] as unknown[] }));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const all = fake.subs as Sub[];
      const sub: Sub = { args, onBatch, id: `w-${all.length + 1}`, unwatched: false, seq: 0 };
      all.push(sub);
      return {
        subscriptionId: sub.id,
        unwatch: async () => {
          sub.unwatched = true;
        },
      };
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];
const open = () => subs().filter((s) => !s.unwatched);

function emit(sub: Sub, deltas: PodDelta[], status: WatchStatus | null = null) {
  sub.seq += 1;
  const batch: WatchBatch = {
    clusterId: sub.args.clusterId,
    subscriptionId: sub.id,
    gvr: "v1/pods",
    seq: sub.seq,
    deltas,
    status,
  };
  act(() => sub.onBatch(batch));
}

function sync(sub: Sub, rows: PodRow[]) {
  const ups: PodDelta[] = rows.map((r) => ({
    op: "upsert",
    uid: `uid-${r.namespace}-${r.name}`,
    resourceVersion: "1",
    createdAt: null,
    row: r,
  }));
  emit(sub, [{ op: "resyncStart" }, ...ups, { op: "resyncDone" }], { state: "live" });
}

const pod = (name: string, namespace: string): PodRow => ({ ...MOCK_PODS[1], name, namespace });
const subOf = (namespace: string) => {
  const s = open().find((x) => x.args.namespace === namespace);
  if (!s) throw new Error(`no open watch for ${namespace}`);
  return s;
};

const FORBIDDEN: IpcError = {
  kind: "k8s",
  code: 403,
  reason: "Forbidden",
  hint: "check RBAC: your user needs `watch` on `pods` in `jobs`",
};


function icon(root: Element, name: string): Element | null {
  return root.querySelector(`svg[data-icon="${name}"][aria-hidden="true"]`);
}

async function connected() {
  render(<App />);
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(last(), [pod("home-1", "checkout")]);
  await screen.findByText("home-1");
}

async function applyFilter(text: string) {
  const input = screen.getByTestId("filter-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
}

beforeEach(() => {
  fake.subs.length = 0;
});

describe("App icons (cs-ui-q1)", () => {
  it("large-list warning: warning icon + text, no glyph", async () => {
    await connected();
    await applyFilter("-A");
    await waitFor(() => expect(subs()).toHaveLength(2));
    emit(last(), [], { state: "tooLarge", count: 5000, limit: 2000 });
    const warning = await screen.findByTestId("large-list-warning");
    expect(icon(warning, "warning")).not.toBeNull();
    expect(warning.textContent).toContain("Too many pods");
    expect(warning.textContent ?? "").not.toMatch(ICON_GLYPH);
  });

  it("isolated namespace failures: error icon per failed namespace + text, no glyph", async () => {
    await connected();
    await applyFilter("-n web,jobs,api");
    await waitFor(() => expect(open()).toHaveLength(3));
    sync(subOf("web"), [pod("w-1", "web")]);
    emit(subOf("jobs"), [], { state: "failed", error: FORBIDDEN });
    sync(subOf("api"), [pod("a-1", "api")]);
    await screen.findByText("w-1");
    const note = screen.getByTestId("ns-failures");
    expect(note.querySelectorAll('svg[data-icon="error"][aria-hidden="true"]')).toHaveLength(1);
    expect(note.textContent).toContain("jobs");
    expect(note.textContent ?? "").not.toMatch(ICON_GLYPH);
  });

  it("connected banner, live status line and statusbar use icons; the Refresh button is named by its text", async () => {
    await connected();
    const banner = screen.getByTestId("banner-pill");
    expect(icon(banner, "context")).not.toBeNull();
    expect(icon(banner, "status-dot")).not.toBeNull();
    expect(banner.textContent).toContain("prod-eu-west");
    expect(banner.textContent).toContain("connected");
    const live = screen.getByTestId("live-status");
    expect(icon(live, "status-dot")).not.toBeNull();
    expect(live.textContent).toContain("Live");
    const footer = document.querySelector("footer");
    expect(footer).not.toBeNull();
    expect(icon(footer as Element, "status-dot")).not.toBeNull();
    const refresh = screen.getByTestId("refresh-pods");
    expect(icon(refresh, "refresh")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Refresh" })).toBe(refresh);
    expect(document.body.textContent ?? "").not.toMatch(ICON_GLYPH);
  });
});
