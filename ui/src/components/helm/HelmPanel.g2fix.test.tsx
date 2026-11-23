/**
 * CS-33 G2-33-3 fix round (NIT-4) - NEW test; existing tests untouched.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import HelmPanel from "./HelmPanel";
import { EXEC_OK, HISTORY_OK, MANIFEST_OK, PLAN_ROLLBACK, RELEASES_OK, VALUES_OK } from "../../lib/helm/fixtures";

describe("NIT-4: inspector keyed by namespace/name only", () => {
  it("'Rollback submitted.' stays after the re-list moves the revision", async () => {
    if (RELEASES_OK.state !== "available") throw new Error("fixture");
    const bumped = {
      ...RELEASES_OK,
      releases: RELEASES_OK.releases.map((r) => (r.name === "web" ? { ...r, revision: r.revision + 1 } : r)),
    };
    const list = vi.fn(async () => RELEASES_OK);
    const api = {
      list,
      history: vi.fn(async () => HISTORY_OK),
      values: vi.fn(async () => VALUES_OK),
      manifest: vi.fn(async () => MANIFEST_OK),
      prepare: vi.fn(async () => PLAN_ROLLBACK),
      execute: vi.fn(async () => EXEC_OK),
    };
    list.mockImplementationOnce(async () => RELEASES_OK).mockImplementation(async () => bumped);
    render(<HelmPanel clusterId="c1" context="prod" namespace="shop" api={api} />);
    fireEvent.click(await screen.findByTestId("helm-release-row-shop/web"));
    fireEvent.click(await screen.findByTestId("helm-tab-history"));
    fireEvent.click(await screen.findByTestId("helm-rollback-6"));
    fireEvent.click(await screen.findByTestId("helm-dialog-confirm"));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId("helm-dialog-result").textContent).toContain("Rollback submitted."));
  });
});
