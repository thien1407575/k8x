/**
 * CS-10b-2 implementer tests — PodExecPicker (ui-ux.md §2.1/§3/§5/§6,
 * design-review R5). The picker is pure UI: containers come in as props,
 * confirm/cancel go out as callbacks — no IPC of its own. Names suggested
 * by ui-ux.md §8: main-only list + default preselect, `/bin/sh` default,
 * Enter confirms `{container, shell}`, Esc cancels with no open.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PodExecPicker from "./PodExecPicker";
import type { PodContainers } from "../../lib/api";

const CONTAINERS: PodContainers = {
  containers: [
    { name: "app", kind: "main", restartCount: 0 },
    { name: "sidecar", kind: "main", restartCount: 1 },
    { name: "migrate", kind: "init", restartCount: 0 },
    { name: "debug", kind: "ephemeral", restartCount: 0 },
  ],
  defaultContainer: "sidecar",
};

const EMPTY: PodContainers = {
  containers: [
    { name: "migrate", kind: "init", restartCount: 0 },
    { name: "debug", kind: "ephemeral", restartCount: 0 },
  ],
  defaultContainer: null,
};

function mount(containers: PodContainers = CONTAINERS, pod = "web-0") {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const view = render(
    <PodExecPicker
      namespace="shop"
      pod={pod}
      containers={containers}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );
  return { ...view, onConfirm, onCancel };
}

describe("PodExecPicker", () => {
  it("lists main containers only, preselects the default and focuses it", () => {
    mount();
    const dialog = screen.getByTestId("pod-exec-picker");
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-label")).toBe("Shell in web-0");
    expect(screen.getByDisplayValue("app")).toBeTruthy();
    expect(screen.getByDisplayValue("sidecar")).toBeTruthy();
    expect(screen.queryByDisplayValue("migrate")).toBeNull();
    expect(screen.queryByDisplayValue("debug")).toBeNull();
    const defaultRadio = screen.getByDisplayValue("sidecar") as HTMLInputElement;
    expect(defaultRadio.checked).toBe(true);
    expect((screen.getByDisplayValue("app") as HTMLInputElement).checked).toBe(false);
    expect(document.activeElement).toBe(defaultRadio);
  });

  it("defaults the shell to /bin/sh and offers /bin/bash", () => {
    mount();
    expect((screen.getByDisplayValue("sh") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByDisplayValue("bash") as HTMLInputElement).checked).toBe(false);
    expect(screen.getByTestId("pod-exec-picker").textContent).toContain("/bin/sh");
    expect(screen.getByTestId("pod-exec-picker").textContent).toContain("/bin/bash");
  });

  it("Enter confirms the selected container and shell", () => {
    const { onConfirm, onCancel } = mount();
    fireEvent.keyDown(screen.getByTestId("pod-exec-picker"), { key: "Enter" });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith({ container: "sidecar", shell: "sh" });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("Open shell confirms a changed container + shell selection", () => {
    const { onConfirm } = mount();
    fireEvent.click(screen.getByDisplayValue("app"));
    fireEvent.click(screen.getByDisplayValue("bash"));
    fireEvent.click(screen.getByRole("button", { name: "Open shell" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith({ container: "app", shell: "bash" });
  });

  it("Esc cancels without confirming", () => {
    const { onConfirm, onCancel } = mount();
    fireEvent.keyDown(screen.getByTestId("pod-exec-picker"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("Cancel cancels without confirming", () => {
    const { onConfirm, onCancel } = mount();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("no main container: R5 notice, Open shell disabled, Enter confirms nothing", () => {
    const { onConfirm } = mount(EMPTY);
    const notice = screen.getByRole("status");
    expect(notice.textContent).toBe(
      "This pod has no container you can open a shell in. Init and ephemeral containers can't be opened — choose another pod.",
    );
    const open = screen.getByRole("button", { name: "Open shell" }) as HTMLButtonElement;
    expect(open.disabled).toBe(true);
    fireEvent.keyDown(screen.getByTestId("pod-exec-picker"), { key: "Enter" });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("renders the pod name as text, never HTML", () => {
    mount(CONTAINERS, "<b>x</b>");
    const dialog = screen.getByTestId("pod-exec-picker");
    expect(dialog.textContent).toContain("<b>x</b>");
    expect(dialog.querySelector("b")).toBeNull();
    expect(dialog.getAttribute("aria-label")).toBe("Shell in <b>x</b>");
  });
});