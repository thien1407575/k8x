/**
 * CS-34-1b [red] — `InspectorPodConfig` additive `embedded` + `refreshToken`
 * (design.md §34-1b: `embedded` hides the inner Refresh because the header
 * Refresh is the only one; a `refreshToken` change re-fetches AND re-masks).
 * Default (`embedded` absent) behaviour is pinned by InspectorPodConfig.test.tsx
 * and stays untouched.
 *
 * In embedded mode the body may be mounted straight away by the frame section
 * (no own toggle) or behind the existing toggle; the helper below accepts both.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import InspectorPodConfig from "./InspectorPodConfig";
import type { LoadPodConfigRefs, RevealSecret } from "../../lib/configData/types";
import { MARKER, podRefs, textReveal } from "../../lib/configData/configData.fixtures";

afterEach(() => vi.restoreAllMocks());

type Props = React.ComponentProps<typeof InspectorPodConfig>;

function setup(over: Partial<Props> = {}) {
  const loadRefs = vi.fn<LoadPodConfigRefs>(async () => podRefs());
  const revealSecret = vi.fn<RevealSecret>(async () => textReveal());
  const base: Props = {
    clusterId: "prod",
    namespace: "checkout",
    pod: "web-pod",
    loadRefs,
    revealSecret,
    embedded: true,
    ...over,
  };
  const utils = render(<InspectorPodConfig {...base} />);
  const rerender = (next: Partial<Props>) => utils.rerender(<InspectorPodConfig {...base} {...next} />);
  return { ...utils, rerender, loadRefs };
}

async function bodyShown() {
  const toggle = screen.queryByTestId("pod-config-toggle");
  if (toggle !== null && toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
  await screen.findByTestId("pod-env-web-LOG_LEVEL");
}

describe("InspectorPodConfig — embedded", () => {
  it("has no inner Refresh button once the body is shown", async () => {
    setup();
    await bodyShown();
    expect(screen.queryByTestId("pod-config-refresh")).toBeNull();
  });

  it("a refreshToken change re-fetches the references exactly once more", async () => {
    const { rerender, loadRefs } = setup({ refreshToken: 0 });
    await bodyShown();
    expect(loadRefs).toHaveBeenCalledTimes(1);
    rerender({ refreshToken: 1 });
    await waitFor(() => expect(loadRefs).toHaveBeenCalledTimes(2));
    expect(loadRefs).toHaveBeenLastCalledWith("prod", "checkout", "web-pod");
  });

  it("a refreshToken change re-masks a revealed value", async () => {
    const { container, rerender } = setup({ refreshToken: 0 });
    await bodyShown();
    const row = await screen.findByTestId("pod-env-web-DB_PASSWORD");
    fireEvent.click(within(row).getByTestId("secret-reveal"));
    await within(row).findByTestId("secret-value");
    expect(container.innerHTML).toContain(MARKER);
    rerender({ refreshToken: 1 });
    await waitFor(() => expect(container.innerHTML).not.toContain(MARKER));
  });
});
