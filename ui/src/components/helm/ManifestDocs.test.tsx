/**
 * CS-33 slice 33-3a acceptance - `components/helm/ManifestDocs.tsx` (ui-ux.md sections 3/4/7).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export default function ManifestDocs(props: {
 *     slot: Slot<MaskedManifest>;                 // lib/helm/useReleaseDetail
 *     onRetry: () => void;
 *     onOpenInEditor?: (text: string) => void;    // wired in 33-3c; button hidden when absent
 *   }): JSX.Element
 * Documents are collapsed by default; a header button per document toggles its body.
 * Past 20 documents only ONE body is open at a time.
 * Test ids: helm-loading, helm-empty, helm-manifest-doc-<i> (header button, aria-expanded, text
 * "<kind>/<name>"), helm-manifest-body-<i> (<pre>, text only), helm-manifest-masked-<i> (Secret:
 * "values masked"), helm-manifest-withheld-<i>, helm-manifest-summary ("N documents"),
 * helm-manifest-open-editor, helm-unavailable (+ -hint), helm-retry.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ManifestDocs from "./ManifestDocs";
import { ALL_REASONS, MANIFEST_EMPTY, MANIFEST_EVIL, MANIFEST_OK, MANIFEST_TEXT, HOSTILE, hintOf, manifestWithDocs } from "../../lib/helm/fixtures";
import { UNPARSED_PLACEHOLDER } from "../../lib/helm/mask";
import type { Slot } from "../../lib/helm/useReleaseDetail";
import type { MaskedManifest } from "../../lib/bindings";

const data = (r: typeof MANIFEST_OK): MaskedManifest => {
  if (r.state !== "available") throw new Error("fixture");
  return r.manifest;
};

function mount(slot: Slot<MaskedManifest>, onOpenInEditor?: (t: string) => void) {
  const onRetry = vi.fn();
  const utils = render(<ManifestDocs slot={slot} onRetry={onRetry} onOpenInEditor={onOpenInEditor} />);
  return { onRetry, ...utils };
}

describe("ManifestDocs", () => {
  it("loading", () => {
    mount({ state: "loading" });
    expect(screen.getByTestId("helm-loading")).toBeTruthy();
  });

  it("empty manifest", () => {
    mount({ state: "available", data: data(MANIFEST_EMPTY) });
    expect(screen.getByTestId("helm-empty")).toBeTruthy();
  });

  it("lists one collapsed document per --- section with kind/name and a count", () => {
    mount({ state: "available", data: data(MANIFEST_OK) });
    expect(screen.getByTestId("helm-manifest-summary").textContent).toContain("3");
    expect(screen.getByTestId("helm-manifest-doc-1").textContent).toContain("Deployment/web");
    expect(screen.getByTestId("helm-manifest-doc-2").textContent).toContain("Secret/db");
    expect(screen.getByTestId("helm-manifest-doc-1").getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("helm-manifest-body-1")).toBeNull();
  });

  it("expanding shows the document text; collapsing hides it", () => {
    mount({ state: "available", data: data(MANIFEST_OK) });
    fireEvent.click(screen.getByTestId("helm-manifest-doc-1"));
    expect(screen.getByTestId("helm-manifest-doc-1").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("helm-manifest-body-1").textContent).toContain("kind: Deployment");
    fireEvent.click(screen.getByTestId("helm-manifest-doc-1"));
    expect(screen.queryByTestId("helm-manifest-body-1")).toBeNull();
  });

  it("a Secret document is flagged 'values masked' and shows only the masked text", () => {
    mount({ state: "available", data: data(MANIFEST_OK) });
    expect(screen.getByTestId("helm-manifest-masked-2").textContent).toMatch(/values masked/i);
    fireEvent.click(screen.getByTestId("helm-manifest-doc-2"));
    expect(screen.getByTestId("helm-manifest-body-2").textContent).toContain("<masked>");
  });

  it("a withheld (unparsed) document shows the placeholder, flagged", () => {
    mount({ state: "available", data: data(MANIFEST_OK) });
    expect(screen.getByTestId("helm-manifest-withheld-3")).toBeTruthy();
    fireEvent.click(screen.getByTestId("helm-manifest-doc-3"));
    expect(screen.getByTestId("helm-manifest-body-3").textContent).toContain(UNPARSED_PLACEHOLDER);
  });

  it("past 20 documents only one body is open at a time", () => {
    const m = data(manifestWithDocs(25));
    mount({ state: "available", data: m });
    fireEvent.click(screen.getByTestId("helm-manifest-doc-1"));
    fireEvent.click(screen.getByTestId("helm-manifest-doc-2"));
    expect(screen.queryByTestId("helm-manifest-body-1")).toBeNull();
    expect(screen.getByTestId("helm-manifest-body-2")).toBeTruthy();
  });

  it("up to 20 documents several bodies may be open", () => {
    mount({ state: "available", data: data(manifestWithDocs(20)) });
    fireEvent.click(screen.getByTestId("helm-manifest-doc-1"));
    fireEvent.click(screen.getByTestId("helm-manifest-doc-2"));
    expect(screen.getByTestId("helm-manifest-body-1")).toBeTruthy();
    expect(screen.getByTestId("helm-manifest-body-2")).toBeTruthy();
  });

  it("renders hostile kind / name / body as inert text (NIT-5)", () => {
    const { container } = mount({ state: "available", data: data(MANIFEST_EVIL) });
    fireEvent.click(screen.getByTestId("helm-manifest-doc-1"));
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain(HOSTILE);
  });

  it("'Open in editor' passes the whole manifest text; hidden without the prop", () => {
    const onOpen = vi.fn();
    const first = mount({ state: "available", data: data(MANIFEST_OK) }, onOpen);
    fireEvent.click(screen.getByTestId("helm-manifest-open-editor"));
    expect(onOpen).toHaveBeenCalledWith(MANIFEST_TEXT);
    first.unmount();
    mount({ state: "available", data: data(MANIFEST_OK) });
    expect(screen.queryByTestId("helm-manifest-open-editor")).toBeNull();
  });

  it.each(ALL_REASONS)("unavailable %s: title + hint + Retry", (reason) => {
    const { onRetry } = mount({ state: "unavailable", reason, hint: hintOf(reason) });
    expect(screen.getByTestId("helm-unavailable").getAttribute("data-reason")).toBe(reason);
    expect(screen.getByTestId("helm-unavailable-hint").textContent).toBe(hintOf(reason));
    fireEvent.click(screen.getByTestId("helm-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
