import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import App from "./App";

describe("App scaffold shell", () => {
  it("renders the k8x titlebar", () => {
    render(<App />);
    const logo = screen.getByTestId("titlebar-logo");
    expect(logo.textContent).toContain("k8x");
  });

  it("shows the P0 scaffold heading and planned slices", () => {
    render(<App />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("scaffold P0");
    expect(screen.getByText(/CS-01/)).toBeTruthy();
  });

  it("renders statusbar with core state", () => {
    render(<App />);
    expect(screen.getByText("● core ready")).toBeTruthy();
  });
});
