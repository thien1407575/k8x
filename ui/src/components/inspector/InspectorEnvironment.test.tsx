/**
 * CS-34-4b — Environment section (resolved pod env). Fake marker values only.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import InspectorEnvironment, { type LoadPodEnvironment } from "./InspectorEnvironment";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { LoadUsage } from "./InspectorUsage";
import type { Activity } from "../../lib/shell/activity";
import type { PodEnvironment } from "../../lib/bindings";
import type { RevealSecret } from "../../lib/configData/types";
import { MARKER, textReveal } from "../../lib/configData/configData.fixtures";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";
import { demoPodEnvironment } from "../../lib/mock/demoConfigData";

afterEach(() => vi.restoreAllMocks());

const env = (): PodEnvironment => ({
  containers: [
    {
      container: "migrate",
      kind: "init",
      vars: [{ name: "DB_HOST", source: { type: "literal" }, value: { type: "value", value: "postgres.demo.svc", truncated: false } }],
      envFromIssues: [],
    },
    {
      container: "web",
      kind: "main",
      vars: [
        {
          name: "DB_PASSWORD",
          source: { type: "secretKey", object: "db-creds", key: "password", optional: false },
          value: { type: "masked", byteLen: 8, binary: false },
        },
        {
          name: "FLAG_TOKEN",
          source: { type: "envFrom", kind: "secret", object: "flags", key: "token", prefix: "FLAG_", optional: false },
          value: { type: "masked", byteLen: 5, binary: false },
        },
        { name: "FEATURE_X", source: { type: "configMapKey", object: "ff", key: "X", optional: false }, value: { type: "missing" } },
        { name: "OPT_Y", source: { type: "configMapKey", object: "ff", key: "Y", optional: true }, value: { type: "missing" } },
        { name: "CM_DENIED", source: { type: "configMapKey", object: "ff", key: "Z", optional: false }, value: { type: "forbidden" } },
        { name: "CPU", source: { type: "resourceField", resource: "limits.cpu", container: "web" }, value: { type: "unresolved" } },
        { name: "POD_IP", source: { type: "field", path: "status.podIP" }, value: { type: "value", value: "10.0.2.14", truncated: false } },
        { name: "API_TOKEN", source: { type: "literal" }, value: { type: "redacted" } },
      ],
      envFromIssues: [{ kind: "secret", object: "registry-auth", prefix: "", optional: false, reason: "forbidden" }],
    },
  ],
  mounts: [{ container: "web", mountPath: "/etc/tls", subPath: null, volume: "tls", kind: "secret", object: "web-tls", readOnly: true }],
  truncated: false,
});

function setup(over: Partial<{ load: LoadPodEnvironment; reveal: RevealSecret }> = {}) {
  const load = over.load ?? vi.fn<LoadPodEnvironment>(async () => env());
  const reveal = over.reveal ?? vi.fn<RevealSecret>(async () => textReveal());
  const utils = render(
    <InspectorEnvironment clusterId="c1" namespace="checkout" pod="web-pod" loadEnvironment={load} revealSecret={reveal} />,
  );
  return { ...utils, load, reveal };
}

describe("InspectorEnvironment", () => {
  it("fetches once with (cluster, namespace, pod) and groups per container with counts", async () => {
    const { load } = setup();
    await screen.findByTestId("pod-env");
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith("c1", "checkout", "web-pod");
    expect(within(screen.getByTestId("pod-env-group-migrate")).getByText("migrate (init)")).toBeTruthy();
    expect(within(screen.getByTestId("pod-env-group-migrate")).getByText("1 variable")).toBeTruthy();
    expect(within(screen.getByTestId("pod-env-group-web")).getByText("8 variables")).toBeTruthy();
  });

  it("renders source lines, value, chips, envFrom issue rows and mounts", async () => {
    setup();
    const host = await screen.findByTestId("pod-envvar-migrate-DB_HOST");
    expect(within(host).getByTestId("env-value").textContent).toBe("postgres.demo.svc");
    expect(within(host).getByTestId("env-source").textContent).toBe("Value in pod spec");
    expect(screen.getByTestId("pod-envvar-web-POD_IP").textContent).toContain("fieldRef status.podIP");
    expect(screen.getByTestId("pod-envvar-web-CPU").textContent).toContain("Not resolved here");
    expect(screen.getByTestId("pod-envvar-web-CPU").textContent).toContain("resourceFieldRef limits.cpu");
    expect(within(screen.getByTestId("pod-envvar-web-FEATURE_X")).getByTestId("env-chip-missing").textContent).toBe(
      "Key missing — container cannot start",
    );
    expect(within(screen.getByTestId("pod-envvar-web-OPT_Y")).getByTestId("env-chip-missing").textContent).toBe("Key missing");
    expect(within(screen.getByTestId("pod-envvar-web-CM_DENIED")).getByTestId("env-chip-forbidden").textContent).toBe("No permission");
    expect(screen.getByTestId("pod-envvar-web-API_TOKEN").textContent).toContain("Hidden");
    expect(screen.getByTestId("pod-envfrom-issue-web-registry-auth").textContent).toContain("No permission — names and values unknown");
    expect(screen.getByTestId("pod-envvar-web-FLAG_TOKEN").textContent).toContain("prefix FLAG_");
    const mount = screen.getByTestId("pod-mount-web-/etc/tls");
    expect(mount.textContent).toContain("Secret web-tls");
    expect(mount.textContent).toContain("read-only");
  });

  it("Secret rows are masked, reveal the SOURCE key against secrets/<object>, and never prefetch", async () => {
    const { reveal, container } = setup();
    const row = await screen.findByTestId("pod-envvar-web-FLAG_TOKEN");
    expect(reveal).not.toHaveBeenCalled();
    expect(container.innerHTML).not.toContain(MARKER);
    expect(within(row).getByTestId("secret-mask")).toBeTruthy();
    fireEvent.click(within(row).getByTestId("secret-reveal"));
    await within(row).findByTestId("secret-value");
    expect(reveal).toHaveBeenCalledWith(
      "c1",
      { group: "", version: "v1", resource: "secrets", namespace: "checkout", name: "flags" },
      "token",
    );
    expect(container.innerHTML).toContain(MARKER);
  });

  it("a refreshToken change refetches and re-masks", async () => {
    const load = vi.fn<LoadPodEnvironment>(async () => env());
    const reveal = vi.fn<RevealSecret>(async () => textReveal());
    const { container, rerender } = render(
      <InspectorEnvironment clusterId="c1" namespace="checkout" pod="web-pod" loadEnvironment={load} revealSecret={reveal} refreshToken={0} />,
    );
    const row = await screen.findByTestId("pod-envvar-web-DB_PASSWORD");
    fireEvent.click(within(row).getByTestId("secret-reveal"));
    await within(row).findByTestId("secret-value");
    rerender(
      <InspectorEnvironment clusterId="c1" namespace="checkout" pod="web-pod" loadEnvironment={load} revealSecret={reveal} refreshToken={1} />,
    );
    expect(container.innerHTML).not.toContain(MARKER);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it("a load error shows static text and Retry (no server text)", async () => {
    const load = vi.fn<LoadPodEnvironment>(async () => {
      throw { kind: "internal", message: "SERVER-LEAK" };
    });
    setup({ load });
    const alert = await screen.findByTestId("pod-env-error");
    expect(alert.textContent).not.toContain("SERVER-LEAK");
    expect(screen.getByTestId("pod-env-retry")).toBeTruthy();
  });

  it("demo payload carries no Secret value", () => {
    expect(JSON.stringify(demoPodEnvironment("demo"))).not.toContain("K8X-FAKE-MARKER");
  });
});

describe("InspectorView - Environment (resolved)", () => {
  const NAME = "checkout-api-7d9f8b6c4-x2k9p";
  const activity: Activity = {
    id: "a-34",
    kind: "inspector",
    clusterId: "prod-eu-west",
    namespace: "checkout",
    target: `pod/${NAME}`,
    zone: "right",
    pinned: false,
    sessionId: null,
  };

  it("uses loadPodEnvironment when given and drops the body when the section closes", async () => {
    const loadPodEnvironment = vi.fn<LoadPodEnvironment>(async () => env());
    render(
      <InspectorView
        activity={activity}
        loadDescribe={vi.fn<LoadDescribe>(async () => structuredClone(MOCK_POD_DESCRIBE[NAME]))}
        loadEvents={vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }))}
        loadUsage={vi.fn<LoadUsage>(() => new Promise(() => undefined))}
        loadPodEnvironment={loadPodEnvironment}
        revealSecret={vi.fn<RevealSecret>(async () => textReveal())}
      />,
    );
    const row = await screen.findByTestId("pod-envvar-web-DB_PASSWORD");
    expect(loadPodEnvironment).toHaveBeenCalledWith("prod-eu-west", "checkout", NAME);
    fireEvent.click(within(row).getByTestId("secret-reveal"));
    await within(row).findByTestId("secret-value");
    fireEvent.click(screen.getByTestId("section-environment-toggle"));
    expect(screen.queryByTestId("pod-env")).toBeNull();
    expect(document.body.innerHTML).not.toContain(MARKER);
  });
});
