import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import DemoStrip from "./DemoStrip";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("CS-54-3 DemoStrip", () => {
  it("renders nothing when demo mode is off", () => {
    const { container } = render(<DemoStrip />);
    expect(container.firstChild).toBeNull();
  });

  it("renders a role=status text strip without any button in demo mode", () => {
    vi.stubEnv("VITE_K8X_MOCK", "1");
    vi.stubEnv("VITE_K8X_DEMO", "1");
    render(<DemoStrip />);
    const strip = screen.getByRole("status");
    expect(strip.textContent).toContain("Demo data — changes are simulated");
    expect(strip.querySelector("button")).toBeNull();
  });
});
