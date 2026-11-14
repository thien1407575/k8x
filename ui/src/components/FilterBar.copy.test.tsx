/**
 * CS-06b-2c-2 acceptance tests — FilterBar "Copy as kubectl" never falls back
 * to a BROADER command when the applied text cannot be parsed
 * (cs-06b-2c-1 security review LOW-1: once `parseFilter` rejects control
 * characters, "unparseable appliedText -> EMPTY_FILTER -> copy" would silently
 * drop a pasted selector). Design §LOW-1 / FilterBar.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import FilterBar from "./FilterBar";

const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

function copyWith(appliedText: string) {
  render(
    <FilterBar
      appliedText={appliedText}
      onApply={() => undefined}
      onClear={() => undefined}
      kubectlTarget={{ context: "prod-eu-west", namespace: "checkout" }}
    />,
  );
  fireEvent.click(screen.getByTestId("copy-kubectl"));
}

describe("FilterBar — Copy as kubectl with an unusable applied filter (LOW-1)", () => {
  it("applied text that no longer parses (a pasted selector with a control character) copies nothing and says why — today the fallback copies a BROADER command", async () => {
    copyWith("-l app=a\u0007b");
    const status = await screen.findByTestId("copy-kubectl-status");
    await waitFor(() => expect(status.textContent).toContain("cannot build a kubectl command"));
    expect(writeText).not.toHaveBeenCalled();
    expect(status.textContent).not.toContain("a\u0007b");
  });

  it("any other unparseable applied text copies nothing either (no scope-only fallback)", async () => {
    copyWith("nginx -l");
    const status = await screen.findByTestId("copy-kubectl-status");
    await waitFor(() => expect(status.textContent).toContain("cannot build a kubectl command"));
    expect(writeText).not.toHaveBeenCalled();
  });

  it("an empty applied filter still copies the pinned scope (guard)", async () => {
    copyWith("");
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toBe("kubectl get pods --context prod-eu-west -n checkout");
  });
});
