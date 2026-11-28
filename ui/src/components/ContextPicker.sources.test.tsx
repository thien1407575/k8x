/**
 * CS-36 36-3 — picker option text for contexts of extra kubeconfig sources
 * (ui-ux.md §3). The CS-05 text of base contexts is pinned by ContextPicker.test.tsx.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import ContextPicker from "./ContextPicker";
import type { ContextInfo } from "../lib/api";

afterEach(cleanup);

const ctx = (name: string, source: string | undefined, current = false): ContextInfo => ({
  name,
  current,
  cluster: name,
  server: "https://api.example.com",
  namespace: null,
  user: null,
  ...(source === undefined ? {} : { source }),
});

const labels = new Map([
  ["/h/.kube/config", "config"],
  ["/h/kube/prod.yaml", "prod.yaml"],
]);
const extraFiles = new Set(["/h/kube/prod.yaml"]);

function options(): HTMLOptionElement[] {
  return Array.from(screen.getByTestId("context-picker").querySelectorAll("option"));
}

describe("ContextPicker with sources", () => {
  it("labels contexts of an extra source and keeps base contexts as before", () => {
    render(
      <ContextPicker
        contexts={[ctx("dev", "/h/.kube/config", true), ctx("prod", "/h/kube/prod.yaml")]}
        value=""
        onChange={() => undefined}
        sources={{ labels, extraFiles, availability: new Map() }}
      />,
    );
    const text = options().map((o) => o.textContent);
    expect(text).toContain("dev (current)");
    expect(text).toContain("prod — prod.yaml");
  });

  it("disables contexts that need trust or are unavailable and says why", () => {
    render(
      <ContextPicker
        contexts={[ctx("a", "/h/kube/prod.yaml"), ctx("b", "/h/kube/prod.yaml"), ctx("c", "/h/kube/prod.yaml")]}
        value=""
        onChange={() => undefined}
        sources={{
          labels,
          extraFiles,
          availability: new Map([
            ["a", "needsTrust"],
            ["b", "unavailable"],
          ]),
        }}
      />,
    );
    const byName = new Map(options().map((o) => [o.value, o]));
    expect(byName.get("a")?.textContent).toBe("a — prod.yaml (needs trust)");
    expect(byName.get("a")?.disabled).toBe(true);
    expect(byName.get("b")?.textContent).toBe("b — prod.yaml (unavailable)");
    expect(byName.get("b")?.disabled).toBe(true);
    expect(byName.get("c")?.disabled).toBe(false);
    const select = screen.getByTestId("context-picker");
    const note = document.getElementById(select.getAttribute("aria-describedby") ?? "");
    expect(note?.textContent).toBe("Some contexts are unavailable. Open Settings > Kubeconfig sources.");
  });

  it("without the sources prop nothing changes", () => {
    render(<ContextPicker contexts={[ctx("dev", undefined, true)]} value="" onChange={() => undefined} />);
    expect(options().map((o) => o.textContent)).toEqual(["Select context…", "dev (current)"]);
    expect(screen.getByTestId("context-picker").getAttribute("aria-describedby")).toBeNull();
  });
});
