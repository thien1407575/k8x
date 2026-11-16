/**
 * CS-21-0 acceptance - web-demo fixtures (design.md section 21-0). Type
 * conformance is enforced by `tsc` (fixtures are typed with `bindings.ts`);
 * these tests pin coverage, determinism, masking and "no real data".
 */
import { describe, expect, it } from "vitest";
import { DEMO_GVRS, demoDiscovery, demoEvents, demoManifest, demoTable } from "./demo";
import { buildKindIndex, parseGvrKey } from "../discovery/kinds";

const GROUPS = [
  "",
  "apps",
  "batch",
  "networking.k8s.io",
  "rbac.authorization.k8s.io",
  "storage.k8s.io",
  "cert-manager.io",
];

const refOf = (gvr: string, namespace: string | null, name: string) => {
  const g = parseGvrKey(gvr);
  if (g === null) throw new Error(`bad gvr ${gvr}`);
  return { ...g, namespace, name };
};

describe("demo discovery", () => {
  it("serves every DEMO_GVRS kind as listable and spans all required groups", () => {
    const index = buildKindIndex(demoDiscovery());
    for (const gvr of DEMO_GVRS) expect(index.byKey.has(gvr), gvr).toBe(true);
    const groups = new Set(demoDiscovery().resources.map((r) => r.group));
    for (const g of GROUPS) expect(groups.has(g), `group ${g || "core"}`).toBe(true);
  });

  it("is deterministic", () => {
    expect(demoDiscovery()).toEqual(demoDiscovery());
  });
});

describe("demo tables", () => {
  it("every DEMO_GVRS kind has a well-formed table", () => {
    const index = buildKindIndex(demoDiscovery());
    for (const gvr of DEMO_GVRS) {
      const t = demoTable(gvr);
      expect(t, gvr).not.toBeNull();
      if (t === null) continue;
      expect(t.columns[0]?.format, gvr).toBe("name");
      expect(t.rows.length, gvr).toBeGreaterThanOrEqual(2);
      const namespaced = index.byKey.get(gvr)?.info.namespaced === true;
      const uids = new Set<string | null>();
      for (const r of t.rows) {
        expect(r.cells.length, `${gvr}/${r.name}`).toBe(t.columns.length);
        expect(r.cells[0], `${gvr}/${r.name}`).toBe(r.name);
        expect(uids.has(r.uid), `${gvr} duplicate uid`).toBe(false);
        uids.add(r.uid);
        expect(r.namespace === null, `${gvr}/${r.name}`).toBe(!namespaced);
      }
      if (namespaced) {
        expect(new Set(t.rows.map((r) => r.namespace)).size, `${gvr} namespaces`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("unknown gvr -> null; deterministic", () => {
    expect(demoTable("example.io/v9/nothing")).toBeNull();
    expect(demoTable("apps/v1/deployments")).toEqual(demoTable("apps/v1/deployments"));
  });
});

describe("demo manifests", () => {
  it("every table row has a YAML manifest of the right kind", () => {
    const index = buildKindIndex(demoDiscovery());
    for (const gvr of DEMO_GVRS) {
      const t = demoTable(gvr);
      for (const r of t?.rows ?? []) {
        const m = demoManifest(refOf(gvr, r.namespace, r.name));
        expect(m, `${gvr}/${r.name}`).not.toBeNull();
        if (m === null) continue;
        expect(m.format).toBe("yaml");
        expect(m.kind).toBe(index.byKey.get(gvr)?.info.kind);
        expect(m.text).toContain(`name: ${r.name}`);
      }
    }
  });

  it("Secrets are masked exactly like the backend (<masked>, not editable, no raw value)", () => {
    const t = demoTable("v1/secrets");
    expect(t).not.toBeNull();
    for (const r of t?.rows ?? []) {
      const m = demoManifest(refOf("v1/secrets", r.namespace, r.name));
      expect(m?.masked).toBe(true);
      expect(m?.editable).toBe(false);
      const lines = (m?.text ?? "").split("\n");
      const start = lines.findIndex((l) => l === "data:" || l === "stringData:");
      expect(start, `${r.name} has data`).toBeGreaterThanOrEqual(0);
      for (let i = start + 1; i < lines.length && lines[i].startsWith("  "); i++) {
        expect(lines[i].endsWith(": <masked>"), lines[i]).toBe(true);
      }
    }
  });

  it("non-secret manifests are not masked", () => {
    const r = demoTable("apps/v1/deployments")?.rows[0];
    expect(r).toBeDefined();
    const m = r === undefined ? null : demoManifest(refOf("apps/v1/deployments", r.namespace, r.name));
    expect(m?.masked).toBe(false);
  });

  it("an object that is not a demo row -> null", () => {
    expect(demoManifest(refOf("apps/v1/deployments", "checkout", "no-such-deployment"))).toBeNull();
  });
});

describe("demo events", () => {
  it("mixes Normal and Warning, newest first, valid counts", () => {
    const seen = new Set<string>();
    for (const gvr of ["apps/v1/deployments", "v1/pods", "v1/nodes", "apps/v1/statefulsets"]) {
      const kind = buildKindIndex(demoDiscovery()).byKey.get(gvr)?.info.kind ?? "";
      for (const r of demoTable(gvr)?.rows ?? []) {
        const ev = demoEvents(r.namespace ?? "default", kind, r.name);
        let prev = Number.POSITIVE_INFINITY;
        for (const e of ev.events) {
          seen.add(e.type);
          expect(e.count).toBeGreaterThanOrEqual(1);
          const t = e.lastSeen === null ? 0 : Date.parse(e.lastSeen);
          expect(t).toBeLessThanOrEqual(prev);
          prev = t;
        }
      }
    }
    expect(seen.has("Normal")).toBe(true);
    expect(seen.has("Warning")).toBe(true);
  });
});

describe("demo data is obviously fake", () => {
  it("contains no real-looking hosts, IPs or credentials", () => {
    const blob = JSON.stringify(
      DEMO_GVRS.flatMap((gvr) => {
        const t = demoTable(gvr);
        return [
          t,
          ...(t?.rows ?? []).map((r) => demoManifest(refOf(gvr, r.namespace, r.name))),
        ];
      }),
    );
    for (const ip of blob.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) ?? []) {
      expect(ip.startsWith("10.0.") || ip === "0.0.0.0", ip).toBe(true);
    }
    for (const url of blob.match(/https?:\/\/[^\s"\\/]+/g) ?? []) {
      expect(/(example\.(com|org)|\.svc|\.local)$/.test(url), url).toBe(true);
    }
    expect(blob).not.toMatch(/AKIA[0-9A-Z]{12}|eyJ[A-Za-z0-9_-]{10}|BEGIN [A-Z ]*PRIVATE|ghp_[A-Za-z0-9]{10}/);
  });
});
