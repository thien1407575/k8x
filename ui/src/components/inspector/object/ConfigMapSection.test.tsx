/**
 * CS-24 24-2 [red] — `ConfigMapSection` (ui-ux §2.1/§2.5, feature B1-B6, B30,
 * B31; OQ-24-2/-12).
 *
 * DOM contract (frozen here):
 * - root `configmap-section`; loading `configmap-section-loading`
 *   (aria-busy="true"); `configmap-refresh`; empty "No data keys in this
 *   ConfigMap."; `configmap-section-truncated` when `ConfigMapData.truncated`;
 * - row per entry `config-row-<key>`: key text, `config-value` (a `<pre>`,
 *   text node only), `config-truncated-badge` ONLY when the entry is
 *   truncated, `config-copy` (per-value Copy, enabled without any reveal);
 * - binary keys `config-binary-<key>`: key + "<n> bytes", no value, no Copy;
 * - panel error `configmap-section-error` (+ `configmap-section-retry`).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import ConfigMapSection from "./ConfigMapSection";
import type { CopyValue, LoadConfigMapData } from "../../../lib/configData/types";
import { cmTarget, configMapData, deferred } from "../../../lib/configData/configData.fixtures";
import type { ConfigMapData } from "../../../lib/bindings";

afterEach(() => vi.restoreAllMocks());

type Over = Partial<React.ComponentProps<typeof ConfigMapSection>>;
function setup(over: Over = {}) {
  const loadData = vi.fn<LoadConfigMapData>(async () => configMapData());
  const copy = vi.fn<CopyValue>(async () => undefined);
  const base = { clusterId: "prod", target: cmTarget, loadData, copy, ...over };
  const utils = render(<ConfigMapSection {...base} />);
  const rerender = (next: Over = {}) => utils.rerender(<ConfigMapSection {...base} {...next} />);
  return { ...utils, rerender, loadData: base.loadData as typeof loadData, copy: base.copy as typeof copy };
}
const row = (key: string) => screen.getByTestId(`config-row-${key}`);

describe("ConfigMapSection", () => {
  it("skeleton (aria-busy) first, then key/value rows; loads once with (clusterId, namespace, name)", async () => {
    const d = deferred<ConfigMapData>();
    const { loadData } = setup({ loadData: vi.fn<LoadConfigMapData>(() => d.promise) });
    expect(screen.getByTestId("configmap-section-loading").getAttribute("aria-busy")).toBe("true");
    await act(async () => d.resolve(configMapData()));
    expect(screen.queryByTestId("configmap-section-loading")).toBeNull();
    expect(loadData).toHaveBeenCalledTimes(1);
    expect(loadData).toHaveBeenCalledWith("prod", "demo", "app-config");
    expect(row("LOG_LEVEL").textContent).toContain("LOG_LEVEL");
    expect(within(row("LOG_LEVEL")).getByTestId("config-value").textContent).toBe("info");
  });

  it("values render in a <pre>, multi-line preserved, as text only (no HTML)", async () => {
    const html = "<img src=x onerror=alert(1)>\nline2";
    const { container } = setup({
      loadData: vi.fn<LoadConfigMapData>(async () => ({
        entries: [{ key: "x", value: html, truncated: false }],
        binary: [],
        truncated: false,
      })),
    });
    const v = within(await screen.findByTestId("config-row-x")).getByTestId("config-value");
    expect(v.tagName).toBe("PRE");
    expect(v.textContent).toBe(html);
    expect(container.querySelector("img")).toBeNull();
    const multi = setup();
    expect(multi.container).toBeTruthy();
  });

  it("shows the multi-line fixture value verbatim", async () => {
    setup();
    const v = within(await screen.findByTestId("config-row-app.properties")).getByTestId("config-value");
    expect(v.textContent).toBe("server.port=8080\nserver.name=demo");
  });

  it("'truncated' badge only on the truncated entry (B32 object-panel side)", async () => {
    setup();
    await screen.findByTestId("config-row-LOG_LEVEL");
    expect(within(row("app.properties")).getByTestId("config-truncated-badge").textContent).toMatch(/truncated/i);
    expect(within(row("LOG_LEVEL")).queryByTestId("config-truncated-badge")).toBeNull();
  });

  it("binary keys: key + size only, no value, no Copy", async () => {
    setup();
    const b = await screen.findByTestId("config-binary-logo.png");
    expect(b.textContent).toContain("logo.png");
    expect(b.textContent).toContain("512 bytes");
    expect(within(b).queryByTestId("config-value")).toBeNull();
    expect(within(b).queryByTestId("config-copy")).toBeNull();
  });

  it("per-value Copy works with no reveal step and copies exactly that value (B30)", async () => {
    const { copy } = setup();
    await screen.findByTestId("config-row-LOG_LEVEL");
    const btn = within(row("LOG_LEVEL")).getByTestId("config-copy");
    expect(btn.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(btn);
    expect(copy).toHaveBeenCalledTimes(1);
    expect(copy).toHaveBeenCalledWith("info");
    expect(await within(row("LOG_LEVEL")).findByText(/Copied/)).toBeTruthy();
  });

  it("has no Reveal control (a ConfigMap is not a Secret)", async () => {
    setup();
    await screen.findByTestId("config-row-LOG_LEVEL");
    expect(screen.queryByRole("button", { name: /reveal|hide/i })).toBeNull();
    expect(screen.queryByTestId("secret-reveal")).toBeNull();
  });

  it("empty and truncated notices", async () => {
    setup({ loadData: vi.fn<LoadConfigMapData>(async () => ({ entries: [], binary: [], truncated: false })) });
    expect((await screen.findByTestId("configmap-section")).textContent).toContain("No data keys in this ConfigMap.");
  });

  it("ConfigMapData.truncated => notice row", async () => {
    setup({ loadData: vi.fn<LoadConfigMapData>(async () => ({ ...configMapData(), truncated: true })) });
    await screen.findByTestId("config-row-LOG_LEVEL");
    expect(screen.getByTestId("configmap-section-truncated")).toBeTruthy();
  });

  it("target switch shows loading at once (never the old values) and reloads", async () => {
    const s = setup();
    await screen.findByTestId("config-row-LOG_LEVEL");
    const d = deferred<ConfigMapData>();
    s.loadData.mockImplementationOnce(() => d.promise);
    s.rerender({ target: { ...cmTarget, name: "other" } });
    expect(screen.queryByTestId("config-row-LOG_LEVEL")).toBeNull();
    expect(screen.getByTestId("configmap-section-loading")).toBeTruthy();
    expect(s.loadData).toHaveBeenLastCalledWith("prod", "demo", "other");
  });

  it("Refresh button and refreshToken reload", async () => {
    const s = setup({ refreshToken: 0 });
    await screen.findByTestId("config-row-LOG_LEVEL");
    fireEvent.click(screen.getByTestId("configmap-refresh"));
    expect(s.loadData).toHaveBeenCalledTimes(2);
    await screen.findByTestId("config-row-LOG_LEVEL");
    s.rerender({ refreshToken: 1 });
    expect(s.loadData).toHaveBeenCalledTimes(3);
  });

  it.each<[string, unknown, string]>([
    ["403", { kind: "k8s", code: 403, reason: "Forbidden", hint: "SERVER-TEXT" }, "No permission to read ConfigMap"],
    ["404", { kind: "k8s", code: 404, reason: "NotFound", hint: "SERVER-TEXT" }, "ConfigMap not found"],
  ])("panel-level k8s %s => static text, server text never echoed (B31)", async (_n, rejection, text) => {
    const { container } = setup({ loadData: vi.fn<LoadConfigMapData>(async () => Promise.reject(rejection)) });
    expect((await screen.findByTestId("configmap-section-error")).textContent).toContain(text);
    expect(container.innerHTML).not.toContain("SERVER-TEXT");
  });

  it("other error => Retry reloads", async () => {
    const loadData = vi
      .fn<LoadConfigMapData>()
      .mockRejectedValueOnce({ kind: "invalid", message: "x" })
      .mockResolvedValueOnce(configMapData());
    setup({ loadData });
    await screen.findByTestId("configmap-section-error");
    fireEvent.click(screen.getByTestId("configmap-section-retry"));
    expect(await screen.findByTestId("config-row-LOG_LEVEL")).toBeTruthy();
    expect(loadData).toHaveBeenCalledTimes(2);
  });
});
