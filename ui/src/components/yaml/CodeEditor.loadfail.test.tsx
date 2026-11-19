/**
 * CS-13 slice 13-5 acceptance — Monaco chunk fails to load (ui-ux §6:
 * "Monaco-failed-to-load: textarea fallback with note `Basic editor`").
 * Planner-owned — READ-ONLY for implementers. Separate file because the
 * mocked module throws on import, which would poison the happy-path suite.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CodeEditor } from "./CodeEditor";

vi.mock("./MonacoYamlEditor", () => {
  throw new Error("chunk load failed");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CodeEditor — Monaco chunk load failure", () => {
  it("falls back to the editable textarea with the Basic editor note", async () => {
    vi.stubGlobal("Worker", class {});
    const onChange = vi.fn();
    render(
      <CodeEditor
        value={"a: 1\n"}
        onChange={onChange}
        readOnly={false}
        ariaLabel="Manifest of configmap/x"
        schema={null}
        editorId={1}
      />,
    );
    const ta = (await screen.findByTestId("manifest-text")) as HTMLTextAreaElement;
    expect(ta.value).toBe("a: 1\n");
    expect(screen.getByTestId("code-editor-fallback-note").textContent).toBe("Basic editor");
    fireEvent.change(ta, { target: { value: "a: 2\n" } });
    expect(onChange).toHaveBeenCalledWith("a: 2\n");
  });
});
