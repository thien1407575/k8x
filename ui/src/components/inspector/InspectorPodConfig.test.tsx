/**
 * CS-24 24-2 [red] — pod detail "Config & env" section (`InspectorPodConfig`;
 * ui-ux §3, feature B14-B22, B28, B32; OQ-24-19..).
 *
 * DOM contract (frozen here):
 * - root `pod-config`; toggle `pod-config-toggle` (aria-expanded); body
 *   `pod-config-body` only while expanded; loading `pod-config-loading`;
 *   `pod-config-refresh`; `pod-config-truncated`; `pod-config-empty`;
 *   panel error `pod-config-error` (+ `pod-config-retry`);
 * - env row `pod-env-<container>-<name>`: `<name>`, source "<object> / <key>",
 *   `pod-env-value` (plain value), `pod-env-truncated-badge`,
 *   `pod-env-status` (notFound / forbidden / reveal errors), and for secret
 *   refs `secret-mask`, `secret-reveal`, `secret-copy` (aria-disabled until
 *   revealed), `secret-value`;
 * - envFrom `pod-envfrom-<container>-<object>`, volume `pod-volume-<volume>`:
 *   key list text, "optional, not found" for optional+notFound, and an
 *   `pod-open-<kind>-<object>` "Open in inspector" button calling
 *   `onShowResource({gvr, namespace, select})`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import InspectorPodConfig from "./InspectorPodConfig";
import type { CopyValue, LoadPodConfigRefs, RevealSecret } from "../../lib/configData/types";
import { MARKER, MARKER2, deferred, podRefs, textReveal } from "../../lib/configData/configData.fixtures";
import type { PodConfigRefs, SecretReveal } from "../../lib/bindings";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Over = Partial<React.ComponentProps<typeof InspectorPodConfig>>;
function setup(over: Over = {}) {
  const loadRefs = vi.fn<LoadPodConfigRefs>(async () => podRefs());
  const revealSecret = vi.fn<RevealSecret>(async () => textReveal());
  const copy = vi.fn<CopyValue>(async () => undefined);
  const onShowResource = vi.fn();
  const base = { clusterId: "prod", namespace: "checkout", pod: "web-pod", loadRefs, revealSecret, copy, onShowResource, ...over };
  const utils = render(<InspectorPodConfig {...base} />);
  const rerender = (next: Over = {}) => utils.rerender(<InspectorPodConfig {...base} {...next} />);
  return { ...utils, rerender, loadRefs: base.loadRefs as typeof loadRefs, revealSecret: base.revealSecret as typeof revealSecret, copy: base.copy as typeof copy, onShowResource: base.onShowResource as typeof onShowResource };
}
const toggle = () => screen.getByTestId("pod-config-toggle");
const envRow = (n: string) => screen.getByTestId(`pod-env-web-${n}`);
const rev = (n: string) => within(envRow(n)).getByTestId("secret-reveal");
async function expand(over: Over = {}) {
  const s = setup(over);
  fireEvent.click(toggle());
  await screen.findByTestId("pod-env-web-LOG_LEVEL");
  return s;
}
async function revealed(name = "DB_PASSWORD", over: Over = {}) {
  const s = await expand(over);
  fireEvent.click(rev(name));
  await within(envRow(name)).findByTestId("secret-value");
  return s;
}
const copyDisabled = (n: string) =>
  within(envRow(n)).getByTestId("secret-copy").getAttribute("aria-disabled") === "true";

describe("InspectorPodConfig - lazy fetch (B14)", () => {
  it("collapsed by default: 0 loadRefs calls and no body", () => {
    const { loadRefs } = setup();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("pod-config-body")).toBeNull();
    expect(loadRefs).not.toHaveBeenCalled();
  });

  it("expand => exactly one call with (clusterId, namespace, pod), loading then rows", async () => {
    const d = deferred<PodConfigRefs>();
    const { loadRefs } = setup({ loadRefs: vi.fn<LoadPodConfigRefs>(() => d.promise) });
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("pod-config-loading").getAttribute("aria-busy")).toBe("true");
    await act(async () => d.resolve(podRefs()));
    expect(screen.getByTestId("pod-env-web-LOG_LEVEL")).toBeTruthy();
    expect(loadRefs).toHaveBeenCalledTimes(1);
    expect(loadRefs).toHaveBeenCalledWith("prod", "checkout", "web-pod");
  });
});

describe("InspectorPodConfig - env rows (B15-B17, B32)", () => {
  it("configMapKeyRef value is shown inline; truncated badge only where truncated", async () => {
    await expand();
    expect(within(envRow("LOG_LEVEL")).getByTestId("pod-env-value").textContent).toBe("info");
    expect(envRow("LOG_LEVEL").textContent).toContain("app-config");
    expect(within(envRow("LOG_LEVEL")).queryByTestId("pod-env-truncated-badge")).toBeNull();
    expect(within(envRow("APP_CONFIG")).getByTestId("pod-env-truncated-badge").textContent).toMatch(/truncated/i);
  });

  it("secretKeyRef rows are masked with size, never the value; marker not in the DOM", async () => {
    const { container, revealSecret } = await expand();
    for (const [n, bytes] of [["DB_PASSWORD", 8], ["API_KEY", 20]] as const) {
      expect(within(envRow(n)).getByTestId("secret-mask")).toBeTruthy();
      expect(envRow(n).textContent).toContain(`${bytes} bytes`);
      expect(copyDisabled(n)).toBe(true);
    }
    expect(container.innerHTML).not.toContain(MARKER);
    expect(revealSecret).not.toHaveBeenCalled();
  });

  it("Reveal targets the pod's namespace + the ref's object/key, and only that row", async () => {
    const calls: Array<[string, string, string]> = [];
    const revealSecret = vi.fn<RevealSecret>(async (_c, t, k) => {
      calls.push([t.namespace ?? "", t.name, k]);
      return textReveal(t.name === "db-creds" ? MARKER : MARKER2);
    });
    await expand({ revealSecret });
    fireEvent.click(rev("DB_PASSWORD"));
    await within(envRow("DB_PASSWORD")).findByTestId("secret-value");
    expect(revealSecret.mock.calls[0]?.[1]).toMatchObject({ group: "", version: "v1", resource: "secrets", namespace: "checkout", name: "db-creds" });
    expect(calls).toEqual([["checkout", "db-creds", "password"]]);
    expect(within(envRow("DB_PASSWORD")).getByTestId("secret-value").textContent).toBe(MARKER);
    expect(within(envRow("API_KEY")).queryByTestId("secret-value")).toBeNull();
    fireEvent.click(rev("API_KEY"));
    await within(envRow("API_KEY")).findByTestId("secret-value");
    expect(calls[1]).toEqual(["checkout", "api-keys", "token"]);
    expect(within(envRow("API_KEY")).getByTestId("secret-value").textContent).toBe(MARKER2);
  });

  it("Copy enabled only after reveal and copies the revealed value", async () => {
    const { copy } = await revealed();
    expect(copyDisabled("DB_PASSWORD")).toBe(false);
    fireEvent.click(within(envRow("DB_PASSWORD")).getByTestId("secret-copy"));
    expect(copy).toHaveBeenCalledWith(MARKER);
  });

  it("notFound / forbidden refs show a static row status, with no Reveal", async () => {
    await expand();
    expect(within(envRow("API_URL")).getByTestId("pod-env-status").textContent).toMatch(/not found/i);
    expect(within(envRow("TOKEN")).getByTestId("pod-env-status").textContent).toMatch(/no permission/i);
    expect(within(envRow("TOKEN")).queryByTestId("secret-reveal")).toBeNull();
  });

  it("reveal errors are row-local static text (server text never echoed)", async () => {
    const revealSecret = vi.fn<RevealSecret>(async () =>
      Promise.reject({ kind: "k8s", code: 403, reason: "Forbidden", hint: "SERVER-TEXT" }),
    );
    const { container } = await expand({ revealSecret });
    fireEvent.click(rev("DB_PASSWORD"));
    expect((await within(envRow("DB_PASSWORD")).findByTestId("secret-status")).textContent).toContain("No permission to read Secret");
    expect(container.innerHTML).not.toContain("SERVER-TEXT");
    expect(within(envRow("API_KEY")).getByTestId("secret-mask")).toBeTruthy();
  });
});

describe("InspectorPodConfig - envFrom / volumes (B18-B20)", () => {
  it("lists keys of envFrom and volumes, no values, with the prefix shown", async () => {
    const { container } = await expand();
    const ef = screen.getByTestId("pod-envfrom-web-app-config");
    expect(ef.textContent).toContain("LOG_LEVEL");
    expect(ef.textContent).toContain("app.properties");
    expect(ef.textContent).toContain("APP_");
    expect(screen.getByTestId("pod-envfrom-web-db-creds").textContent).toContain("username");
    expect(screen.getByTestId("pod-volume-cfg").textContent).toContain("LOG_LEVEL");
    expect(container.innerHTML).not.toContain(MARKER);
  });

  it("optional + notFound => 'optional, not found'; non-optional notFound / forbidden are labelled", async () => {
    await expand();
    expect(screen.getByTestId("pod-envfrom-web-gone").textContent).toContain("optional, not found");
    expect(screen.getByTestId("pod-volume-certs").textContent).toContain("optional, not found");
    expect(screen.getByTestId("pod-volume-locked-vol").textContent).toMatch(/no permission/i);
  });

  it("'Open in inspector' calls onShowResource with the gvr, the pod namespace and the object name", async () => {
    const { onShowResource } = await expand();
    fireEvent.click(screen.getByTestId("pod-open-configMap-app-config"));
    expect(onShowResource).toHaveBeenLastCalledWith({ gvr: "v1/configmaps", namespace: "checkout", select: "app-config" });
    fireEvent.click(screen.getByTestId("pod-open-secret-db-creds"));
    expect(onShowResource).toHaveBeenLastCalledWith({ gvr: "v1/secrets", namespace: "checkout", select: "db-creds" });
  });

  it("no Open button without onShowResource", async () => {
    await expand({ onShowResource: undefined });
    expect(screen.queryByTestId("pod-open-configMap-app-config")).toBeNull();
  });
});

describe("InspectorPodConfig - states", () => {
  it("empty and truncated notices", async () => {
    setup({ loadRefs: vi.fn<LoadPodConfigRefs>(async () => ({ env: [], envFrom: [], volumes: [], truncated: false })) });
    fireEvent.click(toggle());
    expect((await screen.findByTestId("pod-config-empty")).textContent).toMatch(/no config/i);
  });

  it("truncated => notice", async () => {
    setup({ loadRefs: vi.fn<LoadPodConfigRefs>(async () => ({ ...podRefs(), truncated: true })) });
    fireEvent.click(toggle());
    expect(await screen.findByTestId("pod-config-truncated")).toBeTruthy();
  });

  it("section error shows static text (no server text) and Retry re-fetches", async () => {
    const loadRefs = vi
      .fn<LoadPodConfigRefs>()
      .mockRejectedValueOnce({ kind: "k8s", code: 500, reason: "x", hint: "SERVER-TEXT" })
      .mockResolvedValueOnce(podRefs());
    const { container } = setup({ loadRefs });
    fireEvent.click(toggle());
    await screen.findByTestId("pod-config-error");
    expect(container.innerHTML).not.toContain("SERVER-TEXT");
    fireEvent.click(screen.getByTestId("pod-config-retry"));
    expect(await screen.findByTestId("pod-env-web-LOG_LEVEL")).toBeTruthy();
    expect(loadRefs).toHaveBeenCalledTimes(2);
  });
});

describe("InspectorPodConfig - re-mask events (B10, B28)", () => {
  it("collapse re-masks at once; re-expand does not refetch and stays masked", async () => {
    const s = await revealed();
    fireEvent.click(toggle());
    expect(s.container.innerHTML).not.toContain(MARKER);
    fireEvent.click(toggle());
    expect(s.loadRefs).toHaveBeenCalledTimes(1);
    expect(within(envRow("DB_PASSWORD")).getByTestId("secret-mask")).toBeTruthy();
    expect(s.container.innerHTML).not.toContain(MARKER);
  });

  it("re-masks 30 s after Reveal (fake timers)", async () => {
    vi.useFakeTimers();
    const s = setup();
    fireEvent.click(toggle());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(rev("DB_PASSWORD"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(s.container.innerHTML).toContain(MARKER);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(s.container.innerHTML).not.toContain(MARKER);
    expect(copyDisabled("DB_PASSWORD")).toBe(true);
  });

  it("section Refresh re-fetches, keeps rows, and re-masks", async () => {
    const s = await revealed();
    fireEvent.click(screen.getByTestId("pod-config-refresh"));
    expect(s.container.innerHTML).not.toContain(MARKER);
    expect(s.loadRefs).toHaveBeenCalledTimes(2);
    expect(await screen.findByTestId("pod-env-web-LOG_LEVEL")).toBeTruthy();
    expect(copyDisabled("DB_PASSWORD")).toBe(true);
  });

  it("refreshToken change re-masks only (no refetch required)", async () => {
    const s = await revealed("DB_PASSWORD", { refreshToken: 0 });
    s.rerender({ refreshToken: 1 });
    expect(s.container.innerHTML).not.toContain(MARKER);
    expect(copyDisabled("DB_PASSWORD")).toBe(true);
  });

  it("stale / disconnect re-masks at once", async () => {
    const s = await revealed("DB_PASSWORD", { stale: false });
    s.rerender({ stale: true });
    expect(s.container.innerHTML).not.toContain(MARKER);
    expect(copyDisabled("DB_PASSWORD")).toBe(true);
  });

  type S = Awaited<ReturnType<typeof expand>>;
  const events: Array<[string, (s: S) => void]> = [
    ["collapse", () => void fireEvent.click(toggle())],
    ["section Refresh", () => void fireEvent.click(screen.getByTestId("pod-config-refresh"))],
    ["stale", (s) => s.rerender({ stale: true })],
    ["refreshToken", (s) => s.rerender({ refreshToken: 9 })],
    ["unmount", (s) => s.unmount()],
  ];
  it.each(events)("a reveal resolving AFTER %s is discarded: never in the DOM", async (_n, fire) => {
    const s = await expand({ stale: false, refreshToken: 0 });
    const d = deferred<SecretReveal>();
    s.revealSecret.mockImplementationOnce(() => d.promise);
    fireEvent.click(rev("DB_PASSWORD"));
    act(() => fire(s));
    await act(async () => d.resolve(textReveal()));
    expect(document.body.innerHTML).not.toContain(MARKER);
  });
});
