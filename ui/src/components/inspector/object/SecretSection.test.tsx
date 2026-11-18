/**
 * CS-24 24-2 [red] — `SecretSection` (ui-ux §2.2-2.5, feature B7-B13, B28;
 * design-gate rulings 5/6/8/9; OQ-24-19..).
 *
 * DOM contract (frozen here):
 * - root `secret-section`; loading `secret-section-loading` (aria-busy="true");
 *   type chip text = `secretType`; empty "No data keys in this Secret.";
 *   `secret-section-truncated` when `SecretKeys.truncated`; `secret-refresh`
 *   button; panel error `secret-section-error` (+ `secret-section-retry` for
 *   non-403/404);
 * - one row per key `secret-row-<key>` holding: `secret-mask` (masked only),
 *   byte size text "<n> bytes", `secret-reveal` (text "Reveal" / "Hide" while
 *   revealed), `secret-copy` (aria-disabled="true" unless revealed),
 *   `secret-value` (revealed only, text node), `secret-status` (row notices:
 *   binary / too large / errors / "Revealing…");
 * - NO reveal-all control.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import SecretSection from "./SecretSection";
import type { CopyValue, LoadSecretKeys, RevealSecret } from "../../../lib/configData/types";
import {
  MARKER,
  deferred,
  otherSecretTarget,
  secretKeys,
  secretTarget,
  textReveal,
} from "../../../lib/configData/configData.fixtures";
import type { SecretKeys, SecretReveal } from "../../../lib/bindings";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const flush = () => act(async () => {
  await vi.advanceTimersByTimeAsync(0);
});

type Over = Partial<React.ComponentProps<typeof SecretSection>>;
function setup(over: Over = {}) {
  const loadKeys = vi.fn<LoadSecretKeys>(async () => secretKeys());
  const revealSecret = vi.fn<RevealSecret>(async () => textReveal());
  const copy = vi.fn<CopyValue>(async () => undefined);
  const base = { clusterId: "prod", target: secretTarget, loadKeys, revealSecret, copy, ...over };
  const utils = render(<SecretSection {...base} />);
  const rerender = (next: Over = {}) => utils.rerender(<SecretSection {...base} {...next} />);
  return { ...utils, rerender, loadKeys: base.loadKeys as typeof loadKeys, revealSecret: base.revealSecret as typeof revealSecret, copy: base.copy as typeof copy, base };
}
const row = (key: string) => screen.getByTestId(`secret-row-${key}`);
const reveal = (key: string) => within(row(key)).getByTestId("secret-reveal");
const copyBtn = (key: string) => within(row(key)).getByTestId("secret-copy");
const copyDisabled = (key: string) => copyBtn(key).getAttribute("aria-disabled") === "true";

async function revealed(over: Over = {}) {
  const s = setup(over);
  await screen.findByTestId("secret-row-api-token");
  fireEvent.click(reveal("api-token"));
  await within(row("api-token")).findByTestId("secret-value");
  return s;
}

describe("SecretSection - masked by default", () => {
  it("shows skeleton (aria-busy) first, then one masked row per key with sizes and type", async () => {
    const d = deferred<SecretKeys>();
    setup({ loadKeys: vi.fn<LoadSecretKeys>(() => d.promise) });
    expect(screen.getByTestId("secret-section-loading").getAttribute("aria-busy")).toBe("true");
    await act(async () => d.resolve(secretKeys()));
    expect(screen.queryByTestId("secret-section-loading")).toBeNull();
    expect(screen.getByTestId("secret-section").textContent).toContain("Opaque");
    for (const [k, n] of [["api-token", 20], ["blob.bin", 512], ["password", 8]] as const) {
      const r = row(k);
      expect(r.textContent).toContain(k);
      expect(r.textContent).toContain(`${n} bytes`);
      expect(within(r).getByTestId("secret-mask")).toBeTruthy();
      expect(within(r).queryByTestId("secret-value")).toBeNull();
      expect(within(r).getByTestId("secret-reveal").textContent).toBe("Reveal");
      expect(copyDisabled(k)).toBe(true);
    }
  });

  it("loads once with (clusterId, namespace, name) and never calls reveal on its own", async () => {
    const { loadKeys, revealSecret } = setup();
    await screen.findByTestId("secret-row-api-token");
    expect(loadKeys).toHaveBeenCalledTimes(1);
    expect(loadKeys).toHaveBeenCalledWith("prod", "demo", "db-creds");
    expect(revealSecret).not.toHaveBeenCalled();
  });

  it("the marker value is NOT in the DOM before Reveal (even though the mock would return it)", async () => {
    const { container } = setup();
    await screen.findByTestId("secret-row-api-token");
    expect(container.innerHTML).not.toContain(MARKER);
    expect(document.body.textContent).not.toContain(MARKER);
  });

  it("has no reveal-all control: exactly one Reveal per key and no 'all' button", async () => {
    setup();
    await screen.findByTestId("secret-row-api-token");
    expect(screen.getAllByTestId("secret-reveal")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /reveal all|show all|all keys/i })).toBeNull();
    for (const b of screen.getAllByRole("button")) expect(b.textContent ?? "").not.toMatch(/\ball\b/i);
  });

  it("empty and truncated notices", async () => {
    setup({ loadKeys: vi.fn<LoadSecretKeys>(async () => ({ keys: [], secretType: "Opaque", truncated: false })) });
    expect((await screen.findByTestId("secret-section")).textContent).toContain("No data keys in this Secret.");
  });

  it("shows the truncated notice when SecretKeys.truncated", async () => {
    setup({ loadKeys: vi.fn<LoadSecretKeys>(async () => ({ ...secretKeys(), truncated: true })) });
    await screen.findByTestId("secret-row-api-token");
    expect(screen.getByTestId("secret-section-truncated")).toBeTruthy();
  });
});

describe("SecretSection - per-key Reveal, Hide, Copy", () => {
  it("Reveal on one key calls secret_reveal for that key only and shows the value as text in that row only", async () => {
    const { revealSecret } = await revealed();
    expect(revealSecret).toHaveBeenCalledTimes(1);
    expect(revealSecret).toHaveBeenCalledWith("prod", secretTarget, "api-token");
    expect(within(row("api-token")).getByTestId("secret-value").textContent).toBe(MARKER);
    expect(within(row("api-token")).queryByTestId("secret-mask")).toBeNull();
    expect(reveal("api-token").textContent).toBe("Hide");
    expect(row("password").textContent).not.toContain(MARKER);
    expect(within(row("password")).getByTestId("secret-mask")).toBeTruthy();
    expect(reveal("password").textContent).toBe("Reveal");
  });

  it("shows 'Revealing…' in that row while in flight and ignores a second press (aria-disabled)", async () => {
    const d = deferred<SecretReveal>();
    const { revealSecret } = setup({ revealSecret: vi.fn<RevealSecret>(() => d.promise) });
    await screen.findByTestId("secret-row-api-token");
    fireEvent.click(reveal("api-token"));
    expect(within(row("api-token")).getByTestId("secret-status").textContent).toContain("Revealing");
    expect(reveal("api-token").getAttribute("aria-disabled")).toBe("true");
    expect(reveal("api-token").hasAttribute("disabled")).toBe(false);
    fireEvent.click(reveal("api-token"));
    expect(revealSecret).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve(textReveal()));
    expect(within(row("api-token")).getByTestId("secret-value").textContent).toBe(MARKER);
  });

  it("Copy is aria-disabled with a described hint until revealed; clicking it does nothing", async () => {
    const { copy } = setup();
    await screen.findByTestId("secret-row-api-token");
    expect(copyDisabled("api-token")).toBe(true);
    const hintId = copyBtn("api-token").getAttribute("aria-describedby");
    expect(hintId).toBeTruthy();
    expect(document.getElementById(hintId ?? "")?.textContent).toContain("Reveal the value first to copy it");
    fireEvent.click(copyBtn("api-token"));
    expect(copy).not.toHaveBeenCalled();
  });

  it("after Reveal, Copy is enabled and writes exactly the revealed value", async () => {
    const { copy } = await revealed();
    expect(copyDisabled("api-token")).toBe(false);
    fireEvent.click(copyBtn("api-token"));
    expect(copy).toHaveBeenCalledTimes(1);
    expect(copy).toHaveBeenCalledWith(MARKER);
    expect(await within(row("api-token")).findByText(/Copied/)).toBeTruthy();
  });

  it("Copy failure shows 'Copy failed' and no value text elsewhere", async () => {
    const copy = vi.fn<CopyValue>(async () => {
      throw new Error("clipboard unavailable");
    });
    await revealed({ copy });
    fireEvent.click(copyBtn("api-token"));
    expect(await within(row("api-token")).findByText(/Copy failed/)).toBeTruthy();
  });

  it("Hide re-masks at once: no value in the DOM, Copy disabled", async () => {
    const { container } = await revealed();
    fireEvent.click(reveal("api-token"));
    expect(container.innerHTML).not.toContain(MARKER);
    expect(reveal("api-token").textContent).toBe("Reveal");
    expect(copyDisabled("api-token")).toBe(true);
  });

  it("the value renders as a text node: no HTML element, no auto-link", async () => {
    const html = "<img src=x onerror=alert(1)> https://evil.example/x";
    const { container } = await revealed({ revealSecret: vi.fn<RevealSecret>(async () => textReveal(html)) });
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(within(row("api-token")).getByTestId("secret-value").textContent).toBe(html);
  });

  it("binary and too-large outcomes show a static label, no value, Copy stays disabled", async () => {
    const outcomes: Record<string, SecretReveal> = {
      "blob.bin": { type: "binary", byteLen: 512 },
      password: { type: "tooLarge", byteLen: 512 },
    };
    const { container } = setup({ revealSecret: vi.fn<RevealSecret>(async (_c, _t, k) => outcomes[k] ?? textReveal()) });
    await screen.findByTestId("secret-row-blob.bin");
    fireEvent.click(reveal("blob.bin"));
    expect(await within(row("blob.bin")).findByText(/binary, 512 bytes/)).toBeTruthy();
    fireEvent.click(reveal("password"));
    expect(await within(row("password")).findByText(/too large, 512 bytes/)).toBeTruthy();
    expect(within(row("blob.bin")).queryByTestId("secret-value")).toBeNull();
    expect(within(row("password")).queryByTestId("secret-value")).toBeNull();
    expect(copyDisabled("blob.bin")).toBe(true);
    expect(copyDisabled("password")).toBe(true);
    expect(container.innerHTML).not.toContain(MARKER);
  });
});

describe("SecretSection - re-mask events (B10, B28)", () => {
  it("re-masks 30 s after Reveal (fake timers): no value in the DOM, Copy disabled", async () => {
    vi.useFakeTimers();
    const { container } = setup();
    await flush();
    fireEvent.click(reveal("api-token"));
    await flush();
    expect(container.innerHTML).toContain(MARKER);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_999);
    });
    expect(container.innerHTML).toContain(MARKER);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(container.innerHTML).not.toContain(MARKER);
    expect(copyDisabled("api-token")).toBe(true);
  });

  it("unmount drops the value: a fresh mount of the same Secret is masked", async () => {
    const first = await revealed();
    first.unmount();
    expect(document.body.innerHTML).not.toContain(MARKER);
    const { container } = setup();
    await screen.findByTestId("secret-row-api-token");
    expect(container.innerHTML).not.toContain(MARKER);
  });

  it("object switch masks at once, before the new keys arrive", async () => {
    const s = await revealed();
    const d = deferred<SecretKeys>();
    s.rerender({ target: otherSecretTarget, loadKeys: vi.fn<LoadSecretKeys>(() => d.promise) });
    expect(s.container.innerHTML).not.toContain(MARKER);
    await act(async () => d.resolve(secretKeys()));
    expect(s.container.innerHTML).not.toContain(MARKER);
    expect(copyDisabled("api-token")).toBe(true);
  });

  it("Refresh button: masks at once, reloads the keys, Copy disabled", async () => {
    const s = await revealed();
    const d = deferred<SecretKeys>();
    s.loadKeys.mockImplementationOnce(() => d.promise);
    fireEvent.click(screen.getByTestId("secret-refresh"));
    expect(s.container.innerHTML).not.toContain(MARKER);
    expect(s.loadKeys).toHaveBeenCalledTimes(2);
    await act(async () => d.resolve(secretKeys()));
    expect(s.container.innerHTML).not.toContain(MARKER);
    expect(copyDisabled("api-token")).toBe(true);
  });

  it("refreshToken change masks at once and reloads", async () => {
    const s = await revealed({ refreshToken: 0 });
    s.rerender({ refreshToken: 1 });
    expect(s.container.innerHTML).not.toContain(MARKER);
    expect(s.loadKeys).toHaveBeenCalledTimes(2);
    await screen.findByTestId("secret-row-api-token");
    expect(copyDisabled("api-token")).toBe(true);
  });

  it("stale / disconnect (stale=true) masks at once, Copy disabled, no new reveal request", async () => {
    const s = await revealed({ stale: false });
    s.rerender({ stale: true });
    expect(s.container.innerHTML).not.toContain(MARKER);
    expect(copyDisabled("api-token")).toBe(true);
    expect(s.copy).not.toHaveBeenCalled();
  });

  type Fire = (s: Awaited<ReturnType<typeof revealed>>) => void;
  const events: Array<[string, Fire]> = [
    ["Refresh button", () => void fireEvent.click(screen.getByTestId("secret-refresh"))],
    ["refreshToken", (s) => s.rerender({ refreshToken: 5 })],
    ["stale", (s) => s.rerender({ stale: true })],
    ["object switch", (s) => s.rerender({ target: otherSecretTarget })],
    ["unmount", (s) => s.unmount()],
  ];
  it.each(events)("a reveal resolving AFTER %s is discarded: never in the DOM", async (name, fire) => {
    const s = setup({ refreshToken: 0, stale: false });
    await screen.findByTestId("secret-row-api-token");
    const d = deferred<SecretReveal>();
    s.revealSecret.mockImplementationOnce(() => d.promise);
    fireEvent.click(reveal("api-token"));
    expect(s.revealSecret).toHaveBeenCalledTimes(1);
    act(() => fire(s as never));
    await act(async () => d.resolve(textReveal()));
    expect(document.body.innerHTML).not.toContain(MARKER);
    if (name !== "unmount") {
      await screen.findByTestId("secret-row-api-token");
      expect(copyDisabled("api-token")).toBe(true);
    }
  });
});

describe("SecretSection - errors (non-fatal, static text)", () => {
  async function revealWith(rejection: unknown) {
    const s = setup({ revealSecret: vi.fn<RevealSecret>(async () => Promise.reject(rejection)) });
    await screen.findByTestId("secret-row-api-token");
    fireEvent.click(reveal("api-token"));
    return s;
  }
  const status = (key = "api-token") => within(row(key)).findByTestId("secret-status");

  it.each<[string, unknown, string]>([
    ["403", { kind: "k8s", code: 403, reason: "Forbidden", hint: "SERVER-TEXT" }, "No permission to read Secret"],
    ["404", { kind: "k8s", code: 404, reason: "NotFound", hint: "SERVER-TEXT" }, "Not found"],
    ["throttled", { kind: "k8s", code: 429, reason: "RevealThrottled", hint: "SERVER-TEXT" }, "Too many reveals — wait a minute and try again"],
    ["server 429 without the reason token", { kind: "k8s", code: 429, reason: "TooManyRequests", hint: "SERVER-TEXT" }, "Could not reveal this key."],
    ["invalid", { kind: "invalid", message: "SERVER-TEXT" }, "Could not reveal this key."],
    ["transport", { kind: "auth", message: "SERVER-TEXT" }, "Could not reveal this key."],
  ])("reveal %s => row text, never the server text, other rows intact", async (_n, rejection, text) => {
    const { container } = await revealWith(rejection);
    expect((await status()).textContent).toContain(text);
    expect(container.innerHTML).not.toContain("SERVER-TEXT");
    expect(within(row("api-token")).queryByTestId("secret-value")).toBeNull();
    expect(copyDisabled("api-token")).toBe(true);
    expect(reveal("password").textContent).toBe("Reveal");
    expect(screen.getByTestId("secret-section")).toBeTruthy();
  });

  it("an errored row can retry by pressing Reveal again", async () => {
    const { revealSecret } = setup({
      revealSecret: vi
        .fn<RevealSecret>()
        .mockRejectedValueOnce({ kind: "invalid", message: "x" })
        .mockResolvedValueOnce(textReveal()),
    });
    await screen.findByTestId("secret-row-api-token");
    fireEvent.click(reveal("api-token"));
    await status();
    fireEvent.click(reveal("api-token"));
    expect(await within(row("api-token")).findByTestId("secret-value")).toBeTruthy();
    expect(revealSecret).toHaveBeenCalledTimes(2);
  });

  it.each<[string, unknown, string]>([
    ["403", { kind: "k8s", code: 403, reason: "Forbidden", hint: "SERVER-TEXT" }, "No permission to read Secret"],
    ["404", { kind: "k8s", code: 404, reason: "NotFound", hint: "SERVER-TEXT" }, "Secret not found"],
  ])("panel-level k8s %s => static text in the section, no rows", async (_n, rejection, text) => {
    const { container } = setup({ loadKeys: vi.fn<LoadSecretKeys>(async () => Promise.reject(rejection)) });
    const box = await screen.findByTestId("secret-section-error");
    expect(box.textContent).toContain(text);
    expect(container.innerHTML).not.toContain("SERVER-TEXT");
    expect(screen.queryByTestId("secret-row-api-token")).toBeNull();
  });

  it("other load error => section error with Retry that reloads", async () => {
    const loadKeys = vi
      .fn<LoadSecretKeys>()
      .mockRejectedValueOnce({ kind: "invalid", message: "x" })
      .mockResolvedValueOnce(secretKeys());
    setup({ loadKeys });
    await screen.findByTestId("secret-section-error");
    fireEvent.click(screen.getByTestId("secret-section-retry"));
    expect(await screen.findByTestId("secret-row-api-token")).toBeTruthy();
    expect(loadKeys).toHaveBeenCalledTimes(2);
  });
});
