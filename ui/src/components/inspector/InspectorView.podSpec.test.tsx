/**
 * CS-08b-2 acceptance tests — "Pod spec" section + copy-name of the pod
 * Inspector (openspec/changes/cs-08b-2-pod-spec/design.md §InspectorPodSpec,
 * §InspectorView; ui-shell §5.2/§7/§9, UXR-16, PRINCIPLES D3).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { sectionMemory } from "../../lib/inspect/sectionState";
import InspectorView, { type CopyName, type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { LoadPodSpec } from "./InspectorPodSpec";
import type { LoadUsage } from "./InspectorUsage";
import type { Activity } from "../../lib/shell/activity";
import type { IpcError, PodDescribe, PodSpecDescribe } from "../../lib/api";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";
import { EMPTY_POD_SPEC, MOCK_POD_SPEC } from "../../lib/inspect/podSpec.fixtures";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const DESCRIBE = MOCK_POD_DESCRIBE[NAME];
const SPEC = MOCK_POD_SPEC[NAME];

const activity = (target = `pod/${NAME}`): Activity => ({
  id: "a-8b2",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target,
  zone: "right",
  pinned: false,
  sessionId: null,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const okDescribe = () => vi.fn<LoadDescribe>(async () => structuredClone(DESCRIBE));
const okEvents = () => vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }));
const noUsage = () => vi.fn<LoadUsage>(() => new Promise(() => undefined));

function renderView(props: {
  loadDescribe?: LoadDescribe;
  loadPodSpec?: LoadPodSpec;
  copyName?: CopyName;
  target?: string;
}) {
  return render(
    <InspectorView
      activity={activity(props.target)}
      loadDescribe={props.loadDescribe ?? okDescribe()}
      loadEvents={okEvents()}
      loadUsage={noUsage()}
      loadPodSpec={props.loadPodSpec}
      copyName={props.copyName}
    />,
  );
}

// CS-34 (design.md "Default open sections"): Pod spec is closed by default and a closed
// section renders no body, so every Pod spec assertion opens the section first.
beforeEach(() => sectionMemory.clear());

async function openSpec() {
  const toggle = await screen.findByTestId("section-spec-toggle");
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
}

async function withSpec(spec: PodSpecDescribe = structuredClone(SPEC)) {
  const loadPodSpec = vi.fn<LoadPodSpec>(async () => spec);
  renderView({ loadPodSpec });
  await openSpec();
  await screen.findByTestId("inspector-podspec");
  await waitFor(() => expect(screen.queryByTestId("inspector-podspec-loading")).toBeNull());
  return { loadPodSpec };
}

describe("InspectorView pod spec — loading", () => {
  it("loads the pod spec once, only after the describe snapshot is shown", async () => {
    const d = deferred<PodDescribe>();
    const loadPodSpec = vi.fn<LoadPodSpec>(async () => structuredClone(SPEC));
    renderView({ loadDescribe: () => d.promise, loadPodSpec });
    expect(loadPodSpec).not.toHaveBeenCalled();
    expect(screen.queryByTestId("inspector-podspec")).toBeNull();
    await act(async () => d.resolve(structuredClone(DESCRIBE)));
    await openSpec();
    await screen.findByTestId("inspector-volumes");
    expect(loadPodSpec).toHaveBeenCalledTimes(1);
    expect(loadPodSpec).toHaveBeenCalledWith("prod-eu-west", "checkout", NAME);
  });

  it("makes no pod-spec call when the describe fails or the target is unsupported", async () => {
    const loadPodSpec = vi.fn<LoadPodSpec>(async () => structuredClone(SPEC));
    const err: IpcError = { kind: "notFound", message: "cluster `prod-eu-west` is not connected" };
    const { unmount } = renderView({ loadDescribe: async () => Promise.reject(err), loadPodSpec });
    await screen.findByTestId("inspector-error");
    unmount();
    renderView({ loadPodSpec, target: "v1/pods" });
    await screen.findByTestId("inspector-error");
    expect(loadPodSpec).not.toHaveBeenCalled();
    expect(screen.queryByTestId("inspector-podspec")).toBeNull();
  });

  it("shows a loading line until the first load resolves", async () => {
    const p = deferred<PodSpecDescribe>();
    renderView({ loadPodSpec: () => p.promise });
    await openSpec();
    expect((await screen.findByTestId("inspector-podspec-loading")).textContent).toBe("Loading pod spec…");
    expect(screen.getByTestId("inspector-status")).toBeTruthy();
    await act(async () => p.resolve(structuredClone(SPEC)));
    expect(screen.queryByTestId("inspector-podspec-loading")).toBeNull();
    expect(screen.getByTestId("inspector-volumes")).toBeTruthy();
  });

  it("an error shows reason — hint with its own Retry; the describe stays visible", async () => {
    const err: IpcError = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: get pods" };
    const loadDescribe = okDescribe();
    const loadPodSpec = vi
      .fn<LoadPodSpec>()
      .mockRejectedValueOnce(err)
      .mockResolvedValueOnce(structuredClone(SPEC));
    renderView({ loadDescribe, loadPodSpec });
    await openSpec();
    const box = await screen.findByTestId("inspector-podspec-error");
    expect(box.getAttribute("role")).toBe("alert");
    expect(box.textContent).toContain("Forbidden");
    expect(box.textContent).toContain("check RBAC: get pods");
    expect(screen.getByTestId("inspector-status").textContent).toContain("CrashLoopBackOff");
    expect(screen.queryByTestId("inspector-error")).toBeNull();
    fireEvent.click(screen.getByTestId("inspector-podspec-retry"));
    await screen.findByTestId("inspector-volumes");
    expect(loadPodSpec).toHaveBeenCalledTimes(2);
    expect(loadDescribe).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("inspector-podspec-error")).toBeNull();
  });

  it("Refresh reloads describe AND pod spec, keeping the previous content visible meanwhile", async () => {
    const second = deferred<PodSpecDescribe>();
    const loadDescribe = okDescribe();
    const loadPodSpec = vi
      .fn<LoadPodSpec>()
      .mockResolvedValueOnce(structuredClone(SPEC))
      .mockImplementationOnce(() => second.promise);
    renderView({ loadDescribe, loadPodSpec });
    await openSpec();
    await screen.findByTestId("inspector-volumes");
    fireEvent.click(screen.getByTestId("inspector-refresh"));
    await waitFor(() => expect(loadPodSpec).toHaveBeenCalledTimes(2));
    expect(loadDescribe).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("inspector-volumes")).toBeTruthy();
    expect(screen.queryByTestId("inspector-podspec-loading")).toBeNull();
    await act(async () => second.resolve(structuredClone(EMPTY_POD_SPEC)));
    await screen.findByTestId("inspector-podspec-empty");
  });

  it("uses the fixture adapter when no loader is passed (App wiring unchanged)", async () => {
    render(<InspectorView activity={activity()} loadDescribe={okDescribe()} loadEvents={okEvents()} loadUsage={noUsage()} />);
    await openSpec();
    const first = await screen.findByTestId("inspector-volume-0");
    expect(first.textContent).toContain("config");
    expect(first.textContent).toContain("configmap checkout-config");
  });
});

describe("InspectorView pod spec — content", () => {
  it("section root, single heading, volumes in wire order", async () => {
    await withSpec();
    const section = screen.getByTestId("inspector-podspec");
    expect(section.tagName).toBe("SECTION");
    expect(section.getAttribute("aria-label")).toBe("Pod spec");
    expect(within(section).getAllByRole("heading")[0].textContent).toBe("Pod spec");
    const items = within(screen.getByTestId("inspector-volumes")).getAllByRole("listitem");
    expect(items).toHaveLength(6);
    expect(screen.getByTestId("inspector-volume-1").textContent).toContain("api-tls: secret checkout-api-tls");
    expect(screen.getByTestId("inspector-volume-2").textContent).toContain(
      "kube-api-access-7xk2p: projected: service account token (expires 3607s), configmap kube-root-ca.crt, downward API",
    );
    expect(screen.getByTestId("inspector-volume-3").textContent).toContain("data: pvc checkout-data");
  });

  it("hostPath volumes are flagged with icon + text (never colour alone); others are not", async () => {
    await withSpec();
    const host = screen.getByTestId("inspector-volume-4");
    // cs-ui-q1 supersede S2 (design.md §Superseded tests): icon is an inline SVG, not the ⚠ glyph.
    expect(host.querySelector('svg[data-icon="warning"][aria-hidden="true"]')).not.toBeNull();
    expect(host.textContent).toContain("hostPath /var/log (DirectoryOrCreate)");
    expect(screen.getByTestId("inspector-volume-0").querySelector("svg[data-icon]")).toBeNull(); // cs-ui-q1 supersede S2
  });

  it("per container: mounts and probes; init containers are labelled", async () => {
    await withSpec();
    const api = screen.getByTestId("inspector-podspec-container-api");
    const mounts = within(screen.getByTestId("inspector-mounts-api")).getAllByRole("listitem");
    expect(mounts).toHaveLength(5);
    expect(mounts[0].textContent).toBe("/etc/checkout from config (ro)");
    expect(mounts[3].textContent).toBe("/data from data (rw, subPath checkout)");
    expect(screen.getByTestId("inspector-probe-api-liveness").textContent).toBe(
      "Liveness: http-get http://:8080/healthz (headers: X-Probe) delay=10s timeout=1s period=10s #success=1 #failure=3",
    );
    expect(screen.getByTestId("inspector-probe-api-readiness").textContent).toBe(
      "Readiness: http-get http://:http/ready delay=0s timeout=1s period=5s #success=1 #failure=3",
    );
    expect(screen.getByTestId("inspector-probe-api-startup").textContent).toBe(
      "Startup: exec (sh) delay=0s timeout=1s period=5s #success=1 #failure=30",
    );
    expect(api.textContent).toContain("api");
    const migrate = screen.getByTestId("inspector-podspec-container-migrate");
    expect(migrate.textContent).toContain("(init)");
    expect(within(screen.getByTestId("inspector-mounts-migrate")).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByTestId("inspector-probe-migrate-liveness")).toBeNull();
  });

  it("containers with neither mounts nor probes are not listed", async () => {
    const spec = structuredClone(SPEC);
    spec.containers.push({ name: "bare", kind: "main", mounts: [], liveness: null, readiness: null, startup: null });
    await withSpec(spec);
    expect(screen.queryByTestId("inspector-podspec-container-bare")).toBeNull();
  });

  it("tolerations, node selector and affinity", async () => {
    await withSpec();
    const tol = within(screen.getByTestId("inspector-tolerations")).getAllByRole("listitem");
    expect(tol.map((li) => li.textContent)).toEqual([
      "node.kubernetes.io/not-ready:NoExecute op=Exists for 300s",
      "node.kubernetes.io/unreachable:NoExecute op=Exists for 300s",
      "dedicated=checkout:NoSchedule",
    ]);
    const sel = within(screen.getByTestId("inspector-node-selector")).getAllByRole("listitem");
    expect(sel.map((li) => li.textContent)).toEqual(["kubernetes.io/os=linux", "topology.kubernetes.io/zone=eu-1b"]);
    expect(screen.getByTestId("inspector-affinity").textContent).toBe(
      "Affinity: node affinity: 1 required, 0 preferred · pod anti-affinity: 0 required, 1 preferred",
    );
  });

  it("empty spec shows the empty line (and no lists)", async () => {
    await withSpec(structuredClone(EMPTY_POD_SPEC));
    expect(screen.getByTestId("inspector-podspec-empty").textContent).toBe(
      "No volumes, probes or scheduling constraints.",
    );
    expect(screen.queryByTestId("inspector-volumes")).toBeNull();
    expect(screen.queryByTestId("inspector-tolerations")).toBeNull();
    expect(screen.queryByTestId("inspector-affinity")).toBeNull();
  });

  it("flags truncated payloads only when truncated", async () => {
    await withSpec({ ...structuredClone(SPEC), truncated: true });
    expect(screen.getByTestId("inspector-podspec-truncated").textContent).toBe(
      "Pod spec truncated — some entries were cut to fit the inspector bounds.",
    );
  });

  it("no truncated note when complete", async () => {
    await withSpec();
    expect(screen.queryByTestId("inspector-podspec-truncated")).toBeNull();
  });

  it("renders untrusted strings as sanitized text only", async () => {
    const spec = structuredClone(SPEC);
    spec.volumes[0].name = "<img src=x onerror=alert(1)>";
    spec.containers[0].mounts[0].mountPath = "/etc/\u001b[31mred\u001b[0m \u202Etxt";
    spec.tolerations[0].key = "<marquee>k</marquee>";
    await withSpec(spec);
    const section = screen.getByTestId("inspector-podspec");
    expect(section.querySelector("img")).toBeNull();
    expect(section.querySelector("marquee")).toBeNull();
    expect(section.textContent).not.toContain("\u001b");
    expect(section.textContent).not.toContain("\u202E");
    expect(screen.getByTestId("inspector-volume-0").textContent).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("InspectorView copy name (UXR-16)", () => {
  it("copies the pod name from the activity target and reports success", async () => {
    const copyName = vi.fn<CopyName>(async () => undefined);
    const snap = structuredClone(DESCRIBE);
    snap.name = "spoofed\u202Ename"; // cluster string — must NOT be what is copied
    renderView({ loadDescribe: async () => snap, loadPodSpec: async () => structuredClone(SPEC), copyName });
    const button = await screen.findByTestId("inspector-copy-name");
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("aria-label")).toBe("Copy name");
    expect(button.textContent).toBe("");
    fireEvent.click(button);
    await waitFor(() => expect(copyName).toHaveBeenCalledTimes(1));
    expect(copyName).toHaveBeenCalledWith(NAME);
    expect((await screen.findByTestId("inspector-copy-status")).textContent).toBe("Copied");
  });

  it("reports a failed clipboard write without throwing", async () => {
    const copyName = vi.fn<CopyName>(async () => Promise.reject(new Error("denied")));
    renderView({ loadPodSpec: async () => structuredClone(SPEC), copyName });
    fireEvent.click(await screen.findByTestId("inspector-copy-name"));
    expect((await screen.findByTestId("inspector-copy-status")).textContent).toBe("Copy failed");
    expect(screen.getByTestId("inspector-status")).toBeTruthy();
  });

  it("no copy status before the first click", async () => {
    renderView({ loadPodSpec: async () => structuredClone(SPEC), copyName: vi.fn<CopyName>(async () => undefined) });
    await screen.findByTestId("inspector-copy-name");
    expect(screen.queryByTestId("inspector-copy-status")).toBeNull();
  });
});
