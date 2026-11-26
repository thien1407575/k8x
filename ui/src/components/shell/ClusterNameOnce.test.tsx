/**
 * cs-45 45-3 (implementer-owned) — the cluster name appears once in the chrome
 * (CS-27 R-27-b: the ClusterBanner; breadcrumb starts at the namespace). Mounts
 * the shell parts that take the cluster (banner, breadcrumb, tab strip, sidebar)
 * with one cluster and counts visible text occurrences. `App.tsx` is not mounted
 * here (hot file; Tauri-backed), so the titlebar composition is pinned by parts.
 */
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import ClusterBanner from "./ClusterBanner";
import Breadcrumb from "./Breadcrumb";
import TabStrip from "./TabStrip";
import Sidebar from "./Sidebar";
import type { Activity } from "../../lib/shell/activity";
import type { NavGroup } from "../../lib/nav/tree";

const CLUSTER = "prod-eu-west-1";

const TABS: Activity[] = [
  {
    id: "a-1",
    kind: "workloads",
    clusterId: CLUSTER,
    namespace: "checkout",
    target: "v1/pods",
    zone: "main",
    pinned: false,
    sessionId: null,
  },
  {
    id: "a-2",
    kind: "logs",
    clusterId: CLUSTER,
    namespace: "checkout",
    target: "pod/api-1",
    zone: "main",
    pinned: false,
    sessionId: null,
  },
];

const TREE: NavGroup[] = [
  {
    id: "network",
    label: "Network",
    items: [{ id: "v1/services", label: "Services", target: { type: "resource", gvr: "v1/services" }, namespaced: true }],
    groups: [],
  },
];

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

describe("cluster name once (cs-45 45-3)", () => {
  it("shows the cluster name exactly once across banner, breadcrumb, tabs and sidebar", () => {
    const { container } = render(
      <div>
        <ClusterBanner cluster={CLUSTER} onChange={vi.fn()} />
        <Breadcrumb
          crumbs={[{ level: "namespace", text: "checkout", request: { id: "workbench.switchNamespace", args: {} } }]}
          onRun={vi.fn()}
        />
        <TabStrip
          zone="main"
          tabs={TABS}
          activeId="a-1"
          windowClusterId={CLUSTER}
          onFocus={vi.fn()}
          onClose={vi.fn()}
          onCloseAll={vi.fn()}
          onMoveTo={vi.fn()}
          onTogglePin={vi.fn()}
        />
        <Sidebar
          tree={TREE}
          state={{ collapsed: false, expanded: ["network"] }}
          activeId={null}
          onState={vi.fn()}
          onOpen={vi.fn()}
        />
      </div>,
    );
    expect(occurrences(container.textContent ?? "", CLUSTER)).toBe(1);
  });

  it("the single occurrence is the banner", () => {
    const { getByTestId } = render(<ClusterBanner cluster={CLUSTER} onChange={vi.fn()} />);
    expect(getByTestId("cluster-banner").textContent).toBe(CLUSTER);
  });
});
