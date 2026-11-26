/**
 * CS-52 acceptance (52-3) — no-cluster empty state: "No cluster" once, a CTA,
 * and no false empty state while contexts load. Planner-owned, READ-ONLY.
 * openspec/changes/cs-52-settings-ia/design.md §D6.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";

const fake = vi.hoisted(() => ({
  mode: "actual" as "actual" | "none" | "pending",
  calls: 0,
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    listContexts: () => {
      fake.calls += 1;
      if (fake.mode === "none") return Promise.resolve([]);
      if (fake.mode === "pending") return new Promise<never>(() => undefined);
      return actual.listContexts();
    },
  };
});

beforeEach(() => {
  fake.mode = "actual";
  fake.calls = 0;
});
afterEach(cleanup);

describe("App — empty state with contexts available", () => {
  it("says 'No cluster' exactly once, in the status pill", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Connect to a cluster" });
    const hits = screen.getAllByText(/no cluster/i);
    expect(hits).toHaveLength(1);
    expect(hits[0].closest('[data-testid="banner-pill"]')).not.toBeNull();
  });

  it("offers 'Choose a context', which focuses the picker and connects nothing", async () => {
    render(<App />);
    const cta = await screen.findByRole("button", { name: "Choose a context" });
    fireEvent.click(cta);
    expect(document.activeElement).toBe(screen.getByTestId("context-picker"));
    expect(screen.getByTestId("banner-pill").textContent).toBe("No cluster");
  });
});

describe("App — empty state with no contexts", () => {
  it("offers 'Reload contexts', which lists contexts again", async () => {
    fake.mode = "none";
    render(<App />);
    await screen.findByRole("heading", { name: "No Kubernetes contexts found" });
    const before = fake.calls;
    fireEvent.click(screen.getByRole("button", { name: "Reload contexts" }));
    await waitFor(() => expect(fake.calls).toBe(before + 1));
  });

  it("does not repeat 'No cluster' in the heading or the statusbar", async () => {
    fake.mode = "none";
    render(<App />);
    await screen.findByRole("heading", { name: "No Kubernetes contexts found" });
    expect(screen.getAllByText(/no cluster/i)).toHaveLength(1);
  });
});

describe("App — contexts still loading", () => {
  it("shows a loading line, not an empty state or a CTA", async () => {
    fake.mode = "pending";
    render(<App />);
    await screen.findByTestId("banner-pill");
    expect(screen.getByText("Loading contexts…")).toBeTruthy();
    expect(screen.queryByText("No cluster connected")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Connect to a cluster" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose a context" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reload contexts" })).toBeNull();
  });
});
