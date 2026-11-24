/**
 * CS-08a acceptance tests — InspectorView (pod describe snapshot)
 * (openspec/changes/cs-08a-row-keys-describe/design.md §InspectorView;
 * ui-shell §5.2/§7/§9, UXR-30, DECISIONS #30).
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { Activity } from "../../lib/shell/activity";
import type { IpcError, PodDescribe } from "../../lib/api";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const FIXTURE = MOCK_POD_DESCRIBE[NAME];

const activity = (target = `pod/${NAME}`): Activity => ({
  id: "a-9",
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

async function loaded(d: PodDescribe = structuredClone(FIXTURE)) {
  const load = vi.fn<LoadDescribe>(async () => d);
  render(<InspectorView activity={activity()} loadDescribe={load} />);
  await screen.findByTestId("inspector-status");
  return load;
}

describe("InspectorView — loading & errors", () => {
  it("is a labelled, programmatically focusable region that loads its pod once", async () => {
    const load = await loaded();
    const root = screen.getByTestId("inspector-view");
    expect(root.getAttribute("role")).toBe("region");
    expect(root.getAttribute("aria-label")).toBe(`Inspector · pod/${NAME}`);
    expect(root.getAttribute("tabindex")).toBe("-1");
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith("prod-eu-west", "checkout", NAME);
  });

  it("shows a skeleton until the first load resolves", async () => {
    const d = deferred<PodDescribe>();
    render(<InspectorView activity={activity()} loadDescribe={() => d.promise} />);
    expect(screen.getByTestId("inspector-skeleton")).toBeTruthy();
    await act(async () => d.resolve(structuredClone(FIXTURE)));
    expect(screen.queryByTestId("inspector-skeleton")).toBeNull();
    expect(screen.getByTestId("inspector-status").textContent).toContain("CrashLoopBackOff");
  });

  it("renders k8s errors as reason + hint with Retry", async () => {
    const err: IpcError = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: get pods" };
    const load = vi
      .fn<LoadDescribe>()
      .mockRejectedValueOnce(err)
      .mockResolvedValueOnce(structuredClone(FIXTURE));
    render(<InspectorView activity={activity()} loadDescribe={load} />);
    const box = await screen.findByTestId("inspector-error");
    expect(box.textContent).toContain("Forbidden");
    expect(box.textContent).toContain("check RBAC: get pods");
    fireEvent.click(screen.getByTestId("inspector-retry"));
    await screen.findByTestId("inspector-status");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("renders other errors by message", async () => {
    const err: IpcError = { kind: "notFound", message: "cluster `prod-eu-west` is not connected" };
    render(<InspectorView activity={activity()} loadDescribe={async () => Promise.reject(err)} />);
    expect((await screen.findByTestId("inspector-error")).textContent).toContain("is not connected");
  });

  it("rejects a non-pod target without calling the backend", async () => {
    const load = vi.fn<LoadDescribe>();
    render(<InspectorView activity={activity("v1/pods")} loadDescribe={load} />);
    expect((await screen.findByTestId("inspector-error")).textContent).toContain("Unsupported inspector target");
    expect(load).not.toHaveBeenCalled();
  });

  it("Refresh reloads while keeping the previous snapshot visible, with source + time label", async () => {
    const second = deferred<PodDescribe>();
    const load = vi
      .fn<LoadDescribe>()
      .mockResolvedValueOnce(structuredClone(FIXTURE))
      .mockImplementationOnce(() => second.promise);
    render(<InspectorView activity={activity()} loadDescribe={load} />);
    await screen.findByTestId("inspector-status");
    expect(screen.getByTestId("inspector-fetched").textContent).toMatch(/^Fetched \d{2}:\d{2}:\d{2} · source: kube API$/);
    fireEvent.click(screen.getByTestId("inspector-refresh"));
    expect(load).toHaveBeenCalledTimes(2);
    // CS-34 (design.md §34-1a): the frame header Refresh is disabled only in the
    // deleted state, never while a reload is pending; it keeps one stable "Refresh" name.
    expect(screen.getByRole("button", { name: "Refresh" })).toBe(screen.getByTestId("inspector-refresh"));
    expect(screen.getByTestId("inspector-status")).toBeTruthy();
    await act(async () => second.resolve({ ...structuredClone(FIXTURE), status: "Running" }));
    await waitFor(() => expect(screen.getByTestId("inspector-status").textContent).toContain("Running"));
  });
});

describe("InspectorView — content", () => {
  it("summary: status, QoS, node, IP, owner, service account", async () => {
    await loaded();
    expect(screen.getByTestId("inspector-qos").textContent).toContain("Burstable");
    expect(screen.getByTestId("inspector-node").textContent).toContain("node-eu-1b-3");
    expect(screen.getByTestId("inspector-pod-ip").textContent).toContain("10.42.3.17");
    expect(screen.getByTestId("inspector-controlled-by").textContent).toContain("ReplicaSet/checkout-api-7d9f8b6c4");
    expect(screen.getByTestId("inspector-service-account").textContent).toContain("checkout-api");
  });

  it("QoS and missing values render — (never 0)", async () => {
    await loaded({ ...structuredClone(FIXTURE), qosClass: null, node: null, controlledBy: null });
    expect(screen.getByTestId("inspector-qos").textContent).toContain("—");
    expect(screen.getByTestId("inspector-node").textContent).toContain("—");
    expect(screen.getByTestId("inspector-controlled-by").textContent).toContain("—");
  });

  it("containers: state, restarts, last state, OOMKilled badge only where it happened", async () => {
    await loaded();
    const api = screen.getByTestId("inspector-container-api");
    expect(api.textContent).toContain("Waiting (CrashLoopBackOff)");
    expect(api.textContent).toContain("Restarts 7");
    expect(api.textContent).toContain("Last: Terminated (OOMKilled, exit 137)");
    expect(api.textContent).toContain("ghcr.io/example/checkout-api:2.4.1");
    expect(screen.getByTestId("inspector-oom-api").textContent).toContain("OOMKilled");
    const migrate = screen.getByTestId("inspector-container-migrate");
    expect(migrate.textContent).toContain("(init)");
    expect(screen.queryByTestId("inspector-oom-migrate")).toBeNull();
  });

  it("requests/limits show raw quantities and — when unset", async () => {
    await loaded();
    expect(screen.getByTestId("inspector-req-api-cpu").textContent).toBe("250m");
    expect(screen.getByTestId("inspector-req-api-memory").textContent).toBe("256Mi");
    expect(screen.getByTestId("inspector-lim-api-memory").textContent).toBe("512Mi");
    expect(screen.getByTestId("inspector-lim-api-cpu").textContent).toBe("—");
    expect(screen.getByTestId("inspector-req-migrate-cpu").textContent).toBe("—");
  });

  it("env shows literal values and secret REFERENCES only", async () => {
    await loaded();
    const env = screen.getByTestId("inspector-env-api");
    const items = within(env).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(items.some((t) => t.includes("LOG_LEVEL") && t.includes("debug"))).toBe(true);
    expect(items.some((t) => t.includes("DB_PASSWORD") && t.includes("***REDACTED***"))).toBe(true);
    expect(items.some((t) => t.includes("DB_USER") && t.includes("secret db-creds/username"))).toBe(true);
    expect(items.some((t) => t.includes("FEATURES") && t.includes("configmap flags/features"))).toBe(true);
    expect(items.some((t) => t.includes("POD_IP") && t.includes("field status.podIP"))).toBe(true);
    expect(screen.getByTestId("inspector-container-api").textContent).toContain("all keys of secret api-secrets");
  });

  it("conditions, labels, annotations, last-applied note", async () => {
    await loaded();
    const cond = screen.getByTestId("inspector-conditions").textContent ?? "";
    expect(cond).toContain("Ready");
    expect(cond).toContain("ContainersNotReady");
    expect(screen.getByTestId("inspector-labels").textContent).toContain("app=checkout-api");
    expect(screen.getByTestId("inspector-annotations").textContent).toContain("vault.example.com/api-token=***REDACTED***");
    expect(screen.getByTestId("inspector-last-applied").textContent).toBe(
      "last-applied-configuration omitted (2048 bytes)",
    );
    expect(screen.queryByTestId("inspector-truncated")).toBeNull();
  });

  it("sanitizes untrusted strings (bidi/escape) and renders them as text", async () => {
    const d = structuredClone(FIXTURE);
    d.labels = [{ key: "x", value: "<img src=x onerror=alert(1)>" }];
    d.containers[0].state.message = "boom \u001b[31mred\u001b[0m";
    await loaded(d);
    const annotations = screen.getByTestId("inspector-annotations").textContent ?? "";
    expect(annotations).not.toContain("\u202E");
    expect(annotations).toContain("txt.exe");
    const view = screen.getByTestId("inspector-view");
    expect(view.textContent).not.toContain("\u001b");
    expect(view.querySelector("img")).toBeNull();
    expect(screen.getByTestId("inspector-labels").textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("flags truncated payloads and hides the last-applied note when absent", async () => {
    await loaded({ ...structuredClone(FIXTURE), truncated: true, lastAppliedBytes: null });
    expect(screen.getByTestId("inspector-truncated")).toBeTruthy();
    expect(screen.queryByTestId("inspector-last-applied")).toBeNull();
  });
});
