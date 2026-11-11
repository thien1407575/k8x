/**
 * CS-05 acceptance test — App workbench in mock mode
 * (openspec/changes/cs-05-ipc-ui-pods/design.md §Acceptance tests).
 *
 * The `listPods` failure path is injected through a partial vi.mock so the
 * error-state test can assert the actionable hint is rendered verbatim (D7).
 *
 * CS-06 (planner-owned update, design.md §Superseded tests): the pods view
 * now loads through `watchPods` (live watch) instead of `listPods` + 30 s
 * poll, so the same failure is ALSO injected into `watchPods`; the
 * assertions are unchanged.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import App from "./App";

const flags = vi.hoisted(() => ({ failListPods: false }));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    listPods: (...args: Parameters<typeof actual.listPods>) =>
      flags.failListPods
        ? Promise.reject({
            kind: "k8s",
            code: 403,
            reason: "Forbidden",
            hint: "check RBAC: your user needs `list` on `pods` — verify with `kubectl auth can-i list pods`",
          })
        : actual.listPods(...args),
    watchPods: (...args: Parameters<typeof actual.watchPods>) =>
      flags.failListPods
        ? Promise.reject({
            kind: "k8s",
            code: 403,
            reason: "Forbidden",
            hint: "check RBAC: your user needs `list` on `pods` — verify with `kubectl auth can-i list pods`",
          })
        : actual.watchPods(...args),
  };
});

afterEach(() => {
  flags.failListPods = false;
});

async function selectContext(name: string) {
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: name } });
}

describe("App workbench (mock mode)", () => {
  it("keeps the k8x titlebar", () => {
    render(<App />);
    expect(screen.getByTestId("titlebar-logo").textContent).toContain("k8x");
  });

  it("loads contexts into the picker on mount", async () => {
    render(<App />);
    const picker = await screen.findByTestId("context-picker");
    expect(picker.textContent).toContain("kind-k8x-test");
    expect((picker as HTMLSelectElement).options.length).toBeGreaterThanOrEqual(2);
  });

  it("connects on context select and shows the pods table", async () => {
    render(<App />);
    await selectContext("prod-eu-west");
    await screen.findByTestId("pods-table");
    expect(await screen.findByText("checkout-api-7d9f8b6c4-x2k9p")).toBeTruthy();
  });

  it("renders the actionable hint when the api fails", async () => {
    flags.failListPods = true;
    render(<App />);
    await selectContext("prod-eu-west");
    const errorState = await screen.findByTestId("error-state");
    expect(errorState.textContent).toContain("check RBAC");
    expect(errorState.textContent).toContain("403");
  });
});
