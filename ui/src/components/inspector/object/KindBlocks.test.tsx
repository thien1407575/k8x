/**
 * CS-48 slice 48-1 (implementer-owned): renderer markup, link wiring, Certificate overview pairing.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import KindBlocks from "./KindBlocks";
import { kindBlocksOf } from "../../../lib/inspect/kindBlocks";
import { overviewRows } from "../../../lib/inspect/object";
import { MOCK_TABLES } from "../../../lib/discovery/fixtures";

const RBAC = "rbac.authorization.k8s.io/v1";
const NOW = Date.parse("2026-11-26T10:00:00Z");

describe("KindBlocks renderer", () => {
  const rb = {
    roleRef: { apiGroup: "rbac.authorization.k8s.io", kind: "ClusterRole", name: "view" },
    subjects: [
      { kind: "ServiceAccount", name: "sa-1", namespace: "payments" },
      { kind: "User", name: "alice@example.com" },
    ],
  };
  const blocks = kindBlocksOf("RoleBinding", RBAC, rb, { namespace: "payments", now: NOW });

  it("renders a table with th scope=col and one row per subject", () => {
    render(<KindBlocks blocks={blocks} onShowResource={vi.fn()} />);
    const subjects = screen.getByTestId("kind-block-subjects");
    const headers = within(subjects).getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual(["Kind", "Name", "Namespace"]);
    for (const h of headers) expect(h.getAttribute("scope")).toBe("col");
    expect(within(subjects).getAllByTestId("kind-row")).toHaveLength(2);
  });

  it("link click calls onShowResource with {gvr, namespace, select}; null namespace maps to empty string", () => {
    const onShow = vi.fn();
    render(<KindBlocks blocks={blocks} onShowResource={onShow} />);
    fireEvent.click(within(screen.getByTestId("kind-block-roleref")).getByTestId("kind-link"));
    expect(onShow).toHaveBeenCalledWith({ gvr: `${RBAC}/clusterroles`, namespace: "", select: "view" });
    fireEvent.click(within(screen.getByTestId("kind-block-subjects")).getByTestId("kind-link"));
    expect(onShow).toHaveBeenLastCalledWith({ gvr: "v1/serviceaccounts", namespace: "payments", select: "sa-1" });
  });

  it("without a host callback a link renders as text (no button)", () => {
    render(<KindBlocks blocks={blocks} />);
    expect(screen.queryAllByTestId("kind-link")).toHaveLength(0);
    expect(screen.getByText("alice@example.com")).toBeTruthy();
  });

  it("write verbs use the warn token, read verbs do not; empty table shows its copy", () => {
    const role = kindBlocksOf(
      "Role",
      RBAC,
      { rules: [{ apiGroups: [""], resources: ["pods"], verbs: ["get", "delete"] }] },
      { namespace: "ns", now: NOW },
    );
    const { unmount } = render(<KindBlocks blocks={role} />);
    const chips = screen.getAllByTestId("kind-chip");
    const get = chips.find((c) => c.textContent === "get");
    const del = chips.find((c) => c.textContent === "delete");
    expect(get?.className).not.toContain("text-warn");
    expect(del?.className).toContain("text-warn");
    unmount();
    render(<KindBlocks blocks={kindBlocksOf("Role", RBAC, { rules: [] }, { namespace: "ns", now: NOW })} />);
    expect(screen.getByTestId("kind-empty").textContent).toBe("No rules.");
  });

  it("Certificate banner and progress render with text, not colour alone", () => {
    const cert = kindBlocksOf(
      "Certificate",
      "cert-manager.io/v1",
      {
        spec: { issuerRef: { name: "le", kind: "ClusterIssuer" } },
        status: {
          conditions: [{ type: "Ready", status: "False", reason: "Failed", message: "boom" }],
          notBefore: new Date(NOW - 10 * 86_400_000).toISOString(),
          notAfter: new Date(NOW + 80 * 86_400_000).toISOString(),
        },
      },
      { namespace: "ns", now: NOW },
    );
    render(<KindBlocks blocks={cert} />);
    expect(screen.getByTestId("kind-banner").textContent).toContain("Not ready: Failed");
    expect(screen.getByTestId("kind-banner").textContent).toContain("boom");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("11");
  });

  it("returns nothing for an empty block list", () => {
    const { container } = render(<KindBlocks blocks={[]} />);
    expect(container.firstChild).toBeNull();
  });
});

describe("KindBlocks renderer — storage and ServiceAccount (48-2)", () => {
  it("PV claim link carries the claim namespace; StorageClass link is cluster-scoped", () => {
    const pv = kindBlocksOf(
      "PersistentVolume",
      "v1",
      { spec: { claimRef: { name: "data-0", namespace: "payments" }, storageClassName: "fast" } },
      { namespace: null, now: NOW },
    );
    const onShow = vi.fn();
    render(<KindBlocks blocks={pv} onShowResource={onShow} />);
    const links = within(screen.getByTestId("kind-block-pv-binding")).getAllByTestId("kind-link");
    fireEvent.click(links[0]);
    expect(onShow).toHaveBeenLastCalledWith({ gvr: "v1/persistentvolumeclaims", namespace: "payments", select: "data-0" });
    fireEvent.click(links[1]);
    expect(onShow).toHaveBeenLastCalledWith({ gvr: "storage.k8s.io/v1/storageclasses", namespace: "", select: "fast" });
  });

  it("default StorageClass shows a `default` chip; ServiceAccount secrets render as rows or empty copy", () => {
    const sc = kindBlocksOf(
      "StorageClass",
      "storage.k8s.io/v1",
      { metadata: { annotations: { "storageclass.kubernetes.io/is-default-class": "true" } }, provisioner: "p" },
      { namespace: null, now: NOW },
    );
    const { unmount } = render(<KindBlocks blocks={sc} />);
    expect(screen.getAllByTestId("kind-chip").map((c) => c.textContent)).toContain("default");
    unmount();
    const sa = kindBlocksOf("ServiceAccount", "v1", { secrets: [{ name: "tok" }] }, { namespace: "ns", now: NOW });
    const { unmount: u2 } = render(<KindBlocks blocks={sa} onShowResource={vi.fn()} />);
    expect(within(screen.getByTestId("kind-block-sa-secrets")).getAllByTestId("kind-row")).toHaveLength(1);
    u2();
    render(<KindBlocks blocks={kindBlocksOf("ServiceAccount", "v1", {}, { namespace: "ns", now: NOW })} />);
    expect(screen.getByText("No secrets.")).toBeTruthy();
  });
});

describe("Certificate Overview snapshot pairing (design §3)", () => {
  const CERT = MOCK_TABLES["cert-manager.io/v1/certificates"];
  const row = CERT.rows.find((r) => r.name === "checkout-api-tls")!;

  it("full server columns paired with the row show Issuer and Age correctly", () => {
    const byLabel = Object.fromEntries(overviewRows(CERT.columns, row).map((r) => [r.label, r.value]));
    expect(byLabel["Issuer"]).toBe("letsencrypt");
    expect(byLabel["Age"]).toBe("2h");
  });
});
