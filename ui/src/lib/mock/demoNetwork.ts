/**
 * CS-21-0 web-demo fixtures — `networking.k8s.io` kinds (design.md §21-0).
 * Hosts are `example.com` only; addresses are `10.0.x.x`.
 */
import type { ServiceEndpoints_Serialize, TableRow_Serialize } from "../bindings";
import { col, meta, row, type DemoDoc, type DemoTable } from "./demoShared";

const D = 86400;

export const NETWORK_TABLES: Readonly<Record<string, DemoTable>> = {
  "networking.k8s.io/v1/ingresses": {
    columns: [col("Name", "string", 0, "name"), col("Class"), col("Hosts"), col("Address"), col("Ports"), col("Age")],
    rows: [
      row("checkout", "checkout", "demo-ing-1", ["checkout", "nginx", "checkout.example.com", "10.0.0.50", "80, 443", "12d"], 12 * D),
      row("payments", "payments", "demo-ing-2", ["payments", "nginx", "payments.example.com", "10.0.0.50", "80, 443", "40d"], 40 * D),
    ],
  },
};

/** CS-34-5b: demo Service endpoints (10.0.x.x addresses, fake pod/node names). */
export function demoServiceEndpoints(_namespace: string, service: string): ServiceEndpoints_Serialize {
  return {
    type: "listed",
    endpoints: [
      { address: "10.0.2.14", ready: true, pod: `${service}-7d9f-abcde`, node: "node-a" },
      { address: "10.0.2.15", ready: true, pod: `${service}-7d9f-fghij`, node: "node-b" },
      { address: "10.0.2.16", ready: false, pod: `${service}-7d9f-klmno`, node: "node-a" },
    ],
    truncated: false,
  };
}

function ingressDoc(r: TableRow_Serialize): DemoDoc {
  return {
    metadata: meta(r, { annotations: { "nginx.ingress.kubernetes.io/rewrite-target": "/" } }),
    spec: {
      ingressClassName: r.cells[1] ?? "nginx",
      rules: [
        {
          host: r.cells[2] ?? "checkout.example.com",
          http: {
            paths: [
              { path: "/", pathType: "Prefix", backend: { service: { name: `${r.name}-api`, port: { number: 8080 } } } },
            ],
          },
        },
      ],
      tls: [{ hosts: [r.cells[2] ?? "checkout.example.com"], secretName: `${r.name}-tls` }],
    },
    status: { loadBalancer: { ingress: [{ ip: r.cells[3] ?? "10.0.0.50" }] } },
  };
}

export const NETWORK_DOCS: Readonly<Record<string, (r: TableRow_Serialize) => DemoDoc>> = {
  "networking.k8s.io/v1/ingresses": ingressDoc,
};
