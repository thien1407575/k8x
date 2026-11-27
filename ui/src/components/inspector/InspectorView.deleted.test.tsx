/**
 * CS-34-1b [red] — Pod inspector deleted state
 * (design.md §34-1b "Deleted = a reload returns NotFound (IpcError k8s code 404)
 * after a successful load", spec "Deleted state", ui-ux §2 States).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { LoadUsage } from "./InspectorUsage";
import type { LoadPodSpec } from "./InspectorPodSpec";
import type { Activity } from "../../lib/shell/activity";
import type { IpcError } from "../../lib/api";
import type { LoadPodConfigRefs, RevealSecret } from "../../lib/configData/types";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";
import { MARKER, podRefs, textReveal } from "../../lib/configData/configData.fixtures";

afterEach(() => vi.restoreAllMocks());

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const FIXTURE = MOCK_POD_DESCRIBE[NAME];

const activity: Activity = {
  id: "a-34b-d",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};

const NOT_FOUND: IpcError = { kind: "k8s", code: 404, reason: "NotFound", hint: "the pod no longer exists" };
const BANNER = new RegExp(`^${NAME} was deleted\\. Last seen \\d{2}:\\d{2}:\\d{2}\\.$`);

type Props = React.ComponentProps<typeof InspectorView>;

function setup(loadDescribe: LoadDescribe, over: Partial<Props> = {}) {
  const revealSecret = vi.fn<RevealSecret>(async () => textReveal());
  const utils = render(
    <InspectorView
      activity={activity}
      loadDescribe={loadDescribe}
      loadEvents={vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }))}
      loadUsage={vi.fn<LoadUsage>(() => new Promise(() => undefined))}
      loadPodSpec={vi.fn<LoadPodSpec>(() => new Promise(() => undefined))}
      loadPodConfigRefs={vi.fn<LoadPodConfigRefs>(async () => podRefs())}
      revealSecret={revealSecret}
      {...over}
    />,
  );
  return { ...utils, revealSecret };
}

/** First load succeeds, every later load answers 404. */
const goneAfterFirst = () =>
  vi.fn<LoadDescribe>().mockResolvedValueOnce(structuredClone(FIXTURE)).mockRejectedValue(NOT_FOUND);

async function deleteWhileOpen(over: Partial<Props> = {}) {
  const s = setup(goneAfterFirst(), over);
  await screen.findByTestId("inspector-status");
  await waitFor(() => expect((screen.getByTestId("inspector-refresh") as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByTestId("inspector-refresh"));
  return s;
}

describe("InspectorView — deleted state", () => {
  it("a 404 after a successful load shows the banner (role=status) instead of the error frame", async () => {
    await deleteWhileOpen();
    const banner = await screen.findByTestId("inspector-deleted");
    expect(banner.getAttribute("role")).toBe("status");
    expect(banner.textContent ?? "").toMatch(BANNER);
    expect(screen.queryByTestId("inspector-error")).toBeNull();
    expect(screen.queryByTestId("inspector-retry")).toBeNull();
  });

  it("keeps the last snapshot, dimmed and inert", async () => {
    await deleteWhileOpen();
    await screen.findByTestId("inspector-deleted");
    const body = screen.getByTestId("inspector-body");
    expect(body.getAttribute("inert")).not.toBeNull();
    expect(within(body).getByTestId("inspector-status").textContent).toContain("CrashLoopBackOff");
    expect(within(body).getByTestId("inspector-container-api")).toBeTruthy();
  });

  it("disables Refresh and the Shell action; Close stays available", async () => {
    const onShell = vi.fn();
    const onClose = vi.fn();
    await deleteWhileOpen({ onShell, onClose });
    await screen.findByTestId("inspector-deleted");
    expect((screen.getByTestId("inspector-refresh") as HTMLButtonElement).disabled).toBe(true);
    const shell = screen.getByTestId("inspector-shell");
    expect(shell.hasAttribute("disabled") || shell.getAttribute("aria-disabled") === "true").toBe(true);
    fireEvent.click(shell);
    expect(onShell).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("inspector-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a 404 on the FIRST load is the error state, not deleted", async () => {
    setup(vi.fn<LoadDescribe>().mockRejectedValue(NOT_FOUND));
    expect(await screen.findByTestId("inspector-error")).toBeTruthy();
    expect(screen.queryByTestId("inspector-deleted")).toBeNull();
    // the frame header stays while the error is shown
    expect(screen.getByTestId("inspector-header")).toBeTruthy();
  });

  it("a non-404 failure after a successful load is not the deleted state", async () => {
    const forbidden: IpcError = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: get pods" };
    const load = vi.fn<LoadDescribe>().mockResolvedValueOnce(structuredClone(FIXTURE)).mockRejectedValue(forbidden);
    setup(load);
    await screen.findByTestId("inspector-status");
    await waitFor(() => expect((screen.getByTestId("inspector-refresh") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("inspector-refresh"));
    expect(await screen.findByTestId("inspector-error")).toBeTruthy();
    expect(screen.queryByTestId("inspector-deleted")).toBeNull();
  });
});

describe("InspectorView — deleted state re-masks revealed Secret values", () => {
  it("no revealed value remains once the pod is deleted", async () => {
    const { container } = setup(goneAfterFirst());
    await screen.findByTestId("inspector-status");
    fireEvent.click(await screen.findByTestId("pod-config-toggle"));
    const row = await screen.findByTestId("pod-env-web-DB_PASSWORD");
    fireEvent.click(within(row).getByTestId("secret-reveal"));
    await within(row).findByTestId("secret-value");
    expect(container.innerHTML).toContain(MARKER);

    await waitFor(() => expect((screen.getByTestId("inspector-refresh") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("inspector-refresh"));

    await screen.findByTestId("inspector-deleted");
    expect(container.innerHTML).not.toContain(MARKER);
    expect(screen.queryByTestId("secret-value")).toBeNull();
  });
});
