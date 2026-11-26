/**
 * CS-48 [red] — slice 48-1: RBAC, Ingress and Certificate blocks (design.md §2.1–2.3).
 * Fails today because the stub `kindBlocks.ts` throws "not implemented".
 */
import { describe, expect, it } from "vitest";
import { certBadgeOf, kindBlocksOf, type BlockCtx, type KindBlock } from "./kindBlocks";

const RBAC = "rbac.authorization.k8s.io/v1";
const NOW = Date.parse("2026-11-26T10:00:00Z");
const ctx = (namespace: string | null = "payments"): BlockCtx => ({ namespace, now: NOW });
const block = (blocks: readonly KindBlock[], id: string): KindBlock => {
  const b = blocks.find((x) => x.id === id);
  if (b === undefined) throw new Error(`no block ${id}; have ${blocks.map((x) => x.id).join(",")}`);
  return b;
};
const days = (n: number): string => new Date(NOW + n * 86_400_000).toISOString();

describe("Role / ClusterRole — rules table", () => {
  const doc = {
    rules: [
      { apiGroups: [""], resources: ["pods", "configmaps"], verbs: ["get", "list", "watch"] },
      { apiGroups: ["apps"], resources: ["deployments"], verbs: ["get", "update", "patch"] },
    ],
  };

  it.each(["Role", "ClusterRole"])("%s: one row per rule, columns API group | Resources | Verbs", (kind) => {
    const b = block(kindBlocksOf(kind, RBAC, doc, ctx()), "rules");
    expect(b.table?.columns).toEqual(["API group", "Resources", "Verbs"]);
    expect(b.table?.rows).toHaveLength(2);
    expect(b.hint).toBe("2 rules");
  });

  it("empty apiGroup reads `core`; resources and verbs are chips", () => {
    const row = block(kindBlocksOf("Role", RBAC, doc, ctx()), "rules").table!.rows[0]!;
    expect(row[0]?.text).toBe("core");
    expect(row[1]?.chips?.map((c) => c.text)).toEqual(["pods", "configmaps"]);
    expect(row[2]?.chips?.map((c) => c.text)).toEqual(["get", "list", "watch"]);
  });

  it("write verbs are flagged, read verbs are not", () => {
    const verbs = block(kindBlocksOf("Role", RBAC, doc, ctx()), "rules").table!.rows[1]![2]!.chips!;
    expect(verbs.map((c) => [c.text, c.write === true])).toEqual([
      ["get", false],
      ["update", true],
      ["patch", true],
    ]);
  });

  it("`*` verb counts as write; nonResourceURLs fill the Resources cell when there are no resources", () => {
    const b = block(
      kindBlocksOf("ClusterRole", RBAC, { rules: [{ nonResourceURLs: ["/healthz"], verbs: ["*"] }] }, ctx(null)),
      "rules",
    );
    const row = b.table!.rows[0]!;
    expect(row[1]?.chips?.map((c) => c.text)).toEqual(["/healthz"]);
    expect(row[2]?.chips?.[0]?.write).toBe(true);
  });

  it("no rules → empty copy, hint `0 rules`; hostile shapes never throw", () => {
    const empty = block(kindBlocksOf("Role", RBAC, { rules: [] }, ctx()), "rules");
    expect(empty.table?.rows).toEqual([]);
    expect(empty.table?.empty).toBe("No rules.");
    expect(empty.hint).toBe("0 rules");
    expect(() => kindBlocksOf("Role", RBAC, { rules: "x" }, ctx())).not.toThrow();
    expect(() => kindBlocksOf("Role", RBAC, { rules: [null, 3, { verbs: 7 }] }, ctx())).not.toThrow();
  });

  it("control and bidi characters are stripped from cluster text", () => {
    const b = block(
      kindBlocksOf("Role", RBAC, { rules: [{ apiGroups: [""], resources: ["po‮ds"], verbs: ["get"] }] }, ctx()),
      "rules",
    );
    expect(b.table!.rows[0]![1]!.chips![0]!.text).toBe("pods");
  });
});

describe("RoleBinding / ClusterRoleBinding — roleRef link and subjects", () => {
  const rb = {
    roleRef: { apiGroup: "rbac.authorization.k8s.io", kind: "Role", name: "payments-reader" },
    subjects: [
      { kind: "ServiceAccount", name: "payments-reader-sa", namespace: "payments" },
      { kind: "User", name: "alice@example.com" },
      { kind: "ServiceAccount", name: "no-ns-sa" },
    ],
  };

  it("roleRef Role links to roles in the binding namespace", () => {
    const b = block(kindBlocksOf("RoleBinding", RBAC, rb, ctx("payments")), "roleref");
    const name = b.kv!.find((r) => r.label === "Name")!;
    expect(name.cell.text).toBe("payments-reader");
    expect(name.cell.link).toEqual({ gvr: `${RBAC}/roles`, namespace: "payments", name: "payments-reader" });
    expect(b.kv!.find((r) => r.label === "Kind")?.cell.text).toBe("Role");
  });

  it("roleRef ClusterRole links to clusterroles with namespace null (also from a ClusterRoleBinding)", () => {
    const doc = { roleRef: { apiGroup: "rbac.authorization.k8s.io", kind: "ClusterRole", name: "view" }, subjects: [] };
    for (const [kind, ns] of [
      ["RoleBinding", "payments"],
      ["ClusterRoleBinding", null],
    ] as const) {
      const link = block(kindBlocksOf(kind, RBAC, doc, ctx(ns)), "roleref").kv!.find((r) => r.label === "Name")!.cell.link;
      expect(link).toEqual({ gvr: `${RBAC}/clusterroles`, namespace: null, name: "view" });
    }
  });

  it("subjects table: Kind | Name | Namespace; ServiceAccount links, User/Group are text", () => {
    const b = block(kindBlocksOf("RoleBinding", RBAC, rb, ctx("payments")), "subjects");
    expect(b.table?.columns).toEqual(["Kind", "Name", "Namespace"]);
    expect(b.hint).toBe("3 subjects");
    const [sa, user, saNoNs] = b.table!.rows;
    expect(sa![1]!.link).toEqual({ gvr: "v1/serviceaccounts", namespace: "payments", name: "payments-reader-sa" });
    expect(user![1]!.link).toBeUndefined();
    expect(user![1]!.text).toBe("alice@example.com");
    // namespace missing on a ServiceAccount subject → the binding namespace
    expect(saNoNs![1]!.link).toEqual({ gvr: "v1/serviceaccounts", namespace: "payments", name: "no-ns-sa" });
  });

  it("missing roleRef/subjects never throw", () => {
    expect(() => kindBlocksOf("RoleBinding", RBAC, {}, ctx())).not.toThrow();
    expect(block(kindBlocksOf("RoleBinding", RBAC, {}, ctx()), "subjects").table?.rows).toEqual([]);
  });
});

describe("Ingress — rules table", () => {
  const NET = "networking.k8s.io/v1";
  const doc = {
    spec: {
      ingressClassName: "nginx",
      rules: [
        {
          host: "shop.example.com",
          http: {
            paths: [
              { path: "/", pathType: "Prefix", backend: { service: { name: "checkout-web", port: { number: 80 } } } },
              { path: "/api", pathType: "Prefix", backend: { service: { name: "checkout-api", port: { name: "http" } } } },
            ],
          },
        },
        { http: { paths: [{ path: "/s", pathType: "Exact", backend: { resource: { kind: "Bucket", name: "assets" } } }] } },
      ],
      defaultBackend: { service: { name: "fallback", port: { number: 8080 } } },
      tls: [{ hosts: ["shop.example.com"], secretName: "shop-tls" }],
    },
    status: { loadBalancer: { ingress: [{ ip: "10.0.0.20" }] } },
  };

  it("columns Host | Path | Backend; one row per path plus the default backend", () => {
    const b = block(kindBlocksOf("Ingress", NET, doc, ctx("checkout")), "ingress-rules");
    expect(b.table?.columns).toEqual(["Host", "Path", "Backend"]);
    expect(b.table?.rows).toHaveLength(4);
    expect(b.table!.rows[0]![0]!.text).toBe("shop.example.com");
    expect(b.table!.rows[0]![1]!.text).toContain("/");
    expect(b.table!.rows[1]![2]!.text).toBe("checkout-api:http");
  });

  it("service backend links to services in the ingress namespace; resource backend is plain text", () => {
    const rows = block(kindBlocksOf("Ingress", NET, doc, ctx("checkout")), "ingress-rules").table!.rows;
    expect(rows[0]![2]!.link).toEqual({ gvr: "v1/services", namespace: "checkout", name: "checkout-web" });
    expect(rows[2]![2]!.link).toBeUndefined();
    expect(rows[2]![0]!.text).toBe("*");
  });

  it("default backend row reads `(default)` under host `*`", () => {
    const row = block(kindBlocksOf("Ingress", NET, doc, ctx("checkout")), "ingress-rules").table!.rows[3]!;
    expect(row[0]?.text).toBe("*");
    expect(row[1]?.text).toContain("(default)");
    expect(row[2]?.text).toBe("fallback:8080");
  });

  it("overview has Class and Address; tls block links the secret", () => {
    const blocks = kindBlocksOf("Ingress", NET, doc, ctx("checkout"));
    const kv = block(blocks, "ingress-overview").kv!;
    expect(kv.find((r) => r.label === "Class")?.cell.text).toBe("nginx");
    expect(kv.find((r) => r.label === "Address")?.cell.text).toBe("10.0.0.20");
    const tls = block(blocks, "tls");
    expect(JSON.stringify(tls)).toContain('"gvr":"v1/secrets"');
  });

  it("no tls → no tls block; no rules → empty table, no throw", () => {
    expect(kindBlocksOf("Ingress", NET, { spec: { rules: [] } }, ctx()).some((b) => b.id === "tls")).toBe(false);
    expect(block(kindBlocksOf("Ingress", NET, {}, ctx()), "ingress-rules").table?.rows).toEqual([]);
  });
});

describe("Certificate — overview and expiry", () => {
  const CERT = "cert-manager.io/v1";
  const cert = (status: string, extra: Record<string, unknown> = {}) => ({
    spec: {
      secretName: "pay-tls",
      dnsNames: ["pay.example.com"],
      issuerRef: { name: "letsencrypt-prod", kind: "ClusterIssuer" },
    },
    status: {
      conditions: [{ type: "Ready", status, reason: "Issuing", message: "ACME order pending" }],
      notBefore: days(-85),
      notAfter: days(5),
      renewalTime: days(-25),
      ...extra,
    },
  });

  it("Ready=False is an err chip (not grey); True is ok; other is warn", () => {
    const tone = (s: string) =>
      block(kindBlocksOf("Certificate", CERT, cert(s), ctx("payments")), "cert-overview").kv!.find((r) => r.label === "Ready")!.cell.tone;
    expect([tone("False"), tone("True"), tone("Unknown")]).toEqual(["err", "ok", "warn"]);
  });

  it("issuer and secret are links; DNS names are chips", () => {
    const kv = block(kindBlocksOf("Certificate", CERT, cert("True"), ctx("payments")), "cert-overview").kv!;
    expect(kv.find((r) => r.label === "Issuer")?.cell.link).toEqual({
      gvr: "cert-manager.io/v1/clusterissuers",
      namespace: null,
      name: "letsencrypt-prod",
    });
    expect(kv.find((r) => r.label === "Secret")?.cell.link).toEqual({ gvr: "v1/secrets", namespace: "payments", name: "pay-tls" });
    expect(kv.find((r) => r.label === "DNS names")?.cell.chips?.map((c) => c.text)).toEqual(["pay.example.com"]);
  });

  it("validity: not after in 5 days → warn, relative text from the injected clock, renewal overdue", () => {
    const v = block(kindBlocksOf("Certificate", CERT, cert("True"), ctx("payments")), "cert-validity");
    expect(v.progress?.tone).toBe("warn");
    expect(v.progress?.percent).toBeGreaterThan(90);
    const kv = (l: string) => v.kv!.find((r) => r.label === l)!.cell.text ?? "";
    expect(kv("Not after")).toContain("in 5 days");
    expect(kv("Renewal")).toContain("overdue 25d");
  });

  it("expired → err tone and `expired N days ago`; far expiry → ok", () => {
    const expired = block(kindBlocksOf("Certificate", CERT, cert("True", { notAfter: days(-3) }), ctx()), "cert-validity");
    expect(expired.progress?.tone).toBe("err");
    expect(expired.kv!.find((r) => r.label === "Not after")?.cell.text).toContain("expired 3 days ago");
    const ok = block(kindBlocksOf("Certificate", CERT, cert("True", { notAfter: days(62) }), ctx()), "cert-validity");
    expect(ok.progress?.tone).toBe("ok");
  });

  it("Ready=False adds an err banner with the condition reason and message", () => {
    const b = kindBlocksOf("Certificate", CERT, cert("False"), ctx());
    const banner = b.find((x) => x.banner !== undefined)?.banner;
    expect(banner?.tone).toBe("err");
    expect(banner?.title).toBe("Not ready: Issuing");
    expect(banner?.text).toBe("ACME order pending");
    expect(kindBlocksOf("Certificate", CERT, cert("True"), ctx()).some((x) => x.banner !== undefined)).toBe(false);
  });

  it("missing status never throws; validity block simply has no bar", () => {
    expect(() => kindBlocksOf("Certificate", CERT, {}, ctx())).not.toThrow();
    expect(block(kindBlocksOf("Certificate", CERT, {}, ctx()), "cert-validity").progress).toBeUndefined();
  });

  it("certBadgeOf: Ready / Not ready / Unknown / Expiring", () => {
    expect(certBadgeOf(cert("True", { notAfter: days(62) }), NOW)).toEqual({ tone: "ok", text: "Ready" });
    expect(certBadgeOf(cert("False"), NOW)).toEqual({ tone: "err", text: "Not ready" });
    expect(certBadgeOf(cert("Unknown"), NOW)).toEqual({ tone: "warn", text: "Unknown" });
    expect(certBadgeOf(cert("True"), NOW)).toEqual({ tone: "warn", text: "Expiring" });
    expect(certBadgeOf({}, NOW)).toBeNull();
  });
});

describe("gating", () => {
  it("kind AND apiVersion: a CRD named Role / Ingress / Certificate gets no blocks", () => {
    expect(kindBlocksOf("Role", "example.io/v1", { rules: [] }, ctx())).toEqual([]);
    expect(kindBlocksOf("Ingress", "example.io/v1", { spec: {} }, ctx())).toEqual([]);
    expect(kindBlocksOf("Certificate", "example.io/v2", { status: {} }, ctx())).toEqual([]);
  });

  it("kinds without a CS-48 block return []", () => {
    expect(kindBlocksOf("Deployment", "apps/v1", { spec: {} }, ctx())).toEqual([]);
    expect(kindBlocksOf("Pod", "v1", { spec: {} }, ctx())).toEqual([]);
  });
});
