/**
 * CS-24 24-2 [red] — ConfigMap/Secret data sections mounted in `ObjectBody`
 * (OQ-24-22: additive, gated by the optional `configData` bundle; the existing
 * chip sections and their tests stay untouched).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import ObjectBody from "./ObjectBody";
import type { ConfigDataLoaders } from "../../../lib/configData/types";
import { MARKER, cmTarget, configMapData, secretKeys, secretTarget, textReveal } from "../../../lib/configData/configData.fixtures";
import type { ObjectView, ResourceRef } from "../../../lib/bindings";

afterEach(() => vi.restoreAllMocks());

const mkView = (kind: string, data: Record<string, string>): ObjectView => ({
  json: JSON.stringify({ apiVersion: "v1", kind, metadata: { name: "x", namespace: "demo" }, data }),
  kind,
  apiVersion: "v1",
  masked: kind === "Secret",
  truncated: false,
});
const loadEvents = vi.fn(async () => ({ events: [], truncated: false }));
function loaders() {
  return {
    loadConfigMapData: vi.fn(async () => configMapData()),
    loadSecretKeys: vi.fn(async () => secretKeys()),
    revealSecret: vi.fn(async () => textReveal()),
    copy: vi.fn(async () => undefined),
  } satisfies ConfigDataLoaders;
}
function setup(target: ResourceRef, kind: string, configData?: ConfigDataLoaders, extra: { stale?: boolean; refreshToken?: number } = {}) {
  const loadView = vi.fn(async () => mkView(kind, {}));
  const props = { clusterId: "prod", target, loadView, loadEvents, configData, ...extra };
  const utils = render(<ObjectBody {...props} />);
  return { ...utils, loadView, rerender: (n: typeof extra) => utils.rerender(<ObjectBody {...props} {...n} />) };
}

describe("ObjectBody + config data sections", () => {
  it("configmaps target renders the ConfigMap data section with its values", async () => {
    const cd = loaders();
    setup(cmTarget, "ConfigMap", cd);
    const row = await screen.findByTestId("config-row-LOG_LEVEL");
    expect(within(row).getByTestId("config-value").textContent).toBe("info");
    expect(cd.loadConfigMapData).toHaveBeenCalledWith("prod", "demo", "app-config");
    expect(cd.loadSecretKeys).not.toHaveBeenCalled();
    expect(screen.queryByTestId("secret-section")).toBeNull();
  });

  it("secrets target renders the Secret section masked; Reveal works through the bundle", async () => {
    const cd = loaders();
    const { container } = setup(secretTarget, "Secret", cd);
    await screen.findByTestId("secret-row-api-token");
    expect(container.innerHTML).not.toContain(MARKER);
    expect(cd.loadConfigMapData).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId("secret-row-api-token")).getByTestId("secret-reveal"));
    expect(await within(screen.getByTestId("secret-row-api-token")).findByTestId("secret-value")).toBeTruthy();
    expect(cd.revealSecret).toHaveBeenCalledWith("prod", secretTarget, "api-token");
  });

  it("no configData prop => neither section, no extra calls", async () => {
    setup(cmTarget, "ConfigMap", undefined);
    await screen.findByTestId("object-body-overview");
    expect(screen.queryByTestId("configmap-section")).toBeNull();
    expect(screen.queryByTestId("secret-section")).toBeNull();
  });

  it("a deployment target with configData renders neither section and makes no config calls", async () => {
    const cd = loaders();
    setup({ group: "apps", version: "v1", resource: "deployments", namespace: "demo", name: "web" }, "Deployment", cd);
    await screen.findByTestId("object-body-overview");
    expect(screen.queryByTestId("configmap-section")).toBeNull();
    expect(screen.queryByTestId("secret-section")).toBeNull();
    expect(cd.loadConfigMapData).not.toHaveBeenCalled();
    expect(cd.loadSecretKeys).not.toHaveBeenCalled();
  });

  it("the data section sits before the raw JSON block", async () => {
    setup(cmTarget, "ConfigMap", loaders());
    await screen.findByTestId("config-row-LOG_LEVEL");
    const section = screen.getByTestId("configmap-section");
    const json = await screen.findByTestId("object-body-json");
    expect(section.compareDocumentPosition(json) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("stale rerender masks a revealed Secret value", async () => {
    const s = setup(secretTarget, "Secret", loaders(), { stale: false });
    await screen.findByTestId("secret-row-api-token");
    fireEvent.click(within(screen.getByTestId("secret-row-api-token")).getByTestId("secret-reveal"));
    await within(screen.getByTestId("secret-row-api-token")).findByTestId("secret-value");
    act(() => s.rerender({ stale: true }));
    expect(s.container.innerHTML).not.toContain(MARKER);
  });
});
