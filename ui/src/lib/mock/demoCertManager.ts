/**
 * CS-21-0 web-demo fixtures — `cert-manager.io` kinds (design.md §21-0).
 * Superset rule: the table IS `MOCK_TABLES["cert-manager.io/v1/certificates"]`
 * verbatim (CS-13a acceptance pins its rows, order and paging). dnsNames are
 * `example.com` only.
 */
import type { TableRow_Serialize } from "../bindings";
import { MOCK_TABLES } from "../discovery/fixtures";
import { isoAgo, meta, type DemoDoc, type DemoTable } from "./demoShared";

const D = 86400;

export const CERTMANAGER_TABLES: Readonly<Record<string, DemoTable>> = {
  "cert-manager.io/v1/certificates": MOCK_TABLES["cert-manager.io/v1/certificates"],
};

const DNS_NAMES: Readonly<Record<string, string[]>> = {
  "checkout-tls": ["checkout.example.com"],
  "checkout-api-tls": ["api.checkout.example.com"],
  "payments-tls": ["payments.example.com"],
};

function certificateDoc(r: TableRow_Serialize): DemoDoc {
  return {
    metadata: meta(r),
    spec: {
      secretName: r.cells[2] ?? r.name,
      dnsNames: DNS_NAMES[r.name] ?? [`${r.name}.example.com`],
      issuerRef: { name: r.cells[3] ?? "letsencrypt", kind: "ClusterIssuer" },
    },
    status: {
      conditions: [{ type: "Ready", status: r.cells[1] ?? "False", reason: "Ready", message: r.cells[4] ?? "Certificate is up to date and has not expired" }],
      notAfter: isoAgo(-30 * D),
      renewalTime: isoAgo(-15 * D),
    },
  };
}

export const CERTMANAGER_DOCS: Readonly<Record<string, (r: TableRow_Serialize) => DemoDoc>> = {
  "cert-manager.io/v1/certificates": certificateDoc,
};
