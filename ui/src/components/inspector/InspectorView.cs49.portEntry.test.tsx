/**
 * CS-49 [red] — exactly one entry point to start a forward per context
 * (openspec/changes/cs-49-dialogs-interactions/design.md §4.3). In the pod Inspector the port
 * text is information (and, once active, a link to the forwards list); the single start control
 * is the icon button. Supersedes the CS-39 quick-forward chip (open question 1).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { Activity } from "../../lib/shell/activity";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const activity: Activity = {
  id: "a-49",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};

async function setup() {
  const d = structuredClone(MOCK_POD_DESCRIBE[NAME]);
  d.containers[0].ports = [{ name: "http", containerPort: 8080, protocol: "TCP" }];
  const onPortForward = vi.fn();
  const onPortQuickForward = vi.fn(async () => undefined);
  const loadDescribe = vi.fn<LoadDescribe>(async () => d);
  render(
    <InspectorView {...({ activity, loadDescribe, onPortForward, onPortQuickForward } as unknown as React.ComponentProps<typeof InspectorView>)} />,
  );
  await screen.findByTestId("inspector-status");
  const card = screen.getByTestId(`inspector-container-${d.containers[0].name}`);
  return { card, name: d.containers[0].name, onPortForward, onPortQuickForward };
}

describe("InspectorView — one forward entry per port", () => {
  it("the inactive port text is not a button and never quick-forwards", async () => {
    const { card, name, onPortQuickForward } = await setup();
    const chip = card.querySelector(`[data-testid="inspector-port-${name}-8080-tcp"]`);
    expect(chip).not.toBeNull();
    expect(chip?.tagName).not.toBe("BUTTON");
    fireEvent.click(chip as Element);
    expect(onPortQuickForward).not.toHaveBeenCalled();
  });

  it("the icon button is the single start control and opens the dialog for that port", async () => {
    const { card, name, onPortForward } = await setup();
    const buttons = card.querySelectorAll(`button[data-testid^="inspector-port-"]`);
    expect(buttons.length).toBe(1);
    fireEvent.click(screen.getByTestId(`inspector-port-dialog-${name}-8080-tcp`));
    expect(onPortForward).toHaveBeenCalledWith(name, 8080);
  });
});
