/**
 * CS-13 slice 13-5 — the two optional amendment props (design.md fee7656,
 * planner open questions 3 and 5): `describedBy` keeps the existing
 * manifest-stale / manifest-readonly / manifest-too-large description on
 * the fallback textarea, and `onProblemCount` is Monaco-only (the textarea
 * fallback never calls it). Implementer-owned; the planner's
 * CodeEditor.test.tsx / CodeEditor.loadfail.test.tsx stay READ-ONLY.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CodeEditor } from "./CodeEditor";
import type { CodeEditorProps } from "./CodeEditor";

const h = vi.hoisted(() => ({ renders: [] as Array<Record<string, unknown>> }));

vi.mock("./MonacoYamlEditor", async () => {
  const React = await import("react");
  const MonacoYamlEditor = (props: Record<string, unknown>) => {
    h.renders.push(props);
    return React.createElement("div", { "data-testid": "monaco-mock" });
  };
  return { MonacoYamlEditor, default: MonacoYamlEditor };
});

const props = (over: Partial<CodeEditorProps> = {}): CodeEditorProps => ({
  value: "a: 1\n",
  onChange: vi.fn(),
  readOnly: false,
  ariaLabel: "Manifest of configmap/x",
  schema: null,
  editorId: 3,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
  h.renders.length = 0;
});

describe("CodeEditor — describedBy / onProblemCount (amendment fee7656)", () => {
  it("the fallback textarea keeps aria-describedby", () => {
    render(<CodeEditor {...props({ describedBy: "manifest-stale manifest-readonly" })} />);
    expect(screen.getByTestId("manifest-text").getAttribute("aria-describedby")).toBe(
      "manifest-stale manifest-readonly",
    );
  });

  it("without describedBy the fallback textarea has no aria-describedby", () => {
    render(<CodeEditor {...props()} />);
    expect(screen.getByTestId("manifest-text").getAttribute("aria-describedby")).toBeNull();
  });

  it("the textarea fallback never reports problem counts", () => {
    const onProblemCount = vi.fn();
    render(<CodeEditor {...props({ onProblemCount })} />);
    fireEvent.change(screen.getByTestId("manifest-text"), { target: { value: "a: 2\n" } });
    expect(onProblemCount).not.toHaveBeenCalled();
  });

  it("forwards both props unchanged to the lazy Monaco surface", async () => {
    vi.stubGlobal("Worker", class {});
    const onProblemCount = vi.fn();
    render(<CodeEditor {...props({ describedBy: "manifest-too-large", onProblemCount })} />);
    await screen.findByTestId("monaco-mock");
    const last = h.renders[h.renders.length - 1];
    expect(last.describedBy).toBe("manifest-too-large");
    expect(last.onProblemCount).toBe(onProblemCount);
  });
});
