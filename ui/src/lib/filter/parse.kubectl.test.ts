/**
 * CS-06b-1 acceptance tests — filter grammar v2: column terms, `--sort-by`,
 * `-o wide`, caps, pasted `kubectl get …` (text parse only — never executed)
 * (openspec/changes/cs-06b-1-filter-kubectl/design.md §Filter grammar v2).
 */
import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTER,
  MAX_FILTER_INPUT_LENGTH,
  MAX_FILTER_TOKENS,
  filterChips,
  hasServerPart,
  parseFilter,
  type FilterAst,
} from "./parse";

function ok(input: string): FilterAst {
  const r = parseFilter(input);
  if (!r.ok) throw new Error(`expected ok for ${JSON.stringify(input)}, got ${r.error.message}`);
  return r.ast;
}

function err(input: string) {
  const r = parseFilter(input);
  if (r.ok) throw new Error(`expected error for ${JSON.stringify(input)}`);
  return r.error;
}

const labels = (a: FilterAst) => filterChips(a).map((c) => [c.label, c.source]);

describe("column terms", () => {
  it("parse into column terms (local) with canonical names", () => {
    expect(ok("restarts>3 !status:Running ns:web").terms).toEqual([
      { kind: "column", column: "restarts", op: ">", value: "3", negate: false },
      { kind: "column", column: "status", op: ":", value: "Running", negate: true },
      { kind: "column", column: "namespace", op: ":", value: "web", negate: false },
    ]);
    expect(ok("ready!=n/n age<10m node:worker-2").terms.map((t) => t.kind)).toEqual([
      "column",
      "column",
      "column",
    ]);
    expect(ok('status:"Crash Loop"').terms).toEqual([
      { kind: "column", column: "status", op: ":", value: "Crash Loop", negate: false },
    ]);
    expect(hasServerPart(ok("restarts>3"))).toBe(false);
  });

  it("chips are local with canonical labels", () => {
    expect(labels(ok("restarts>=2 !status:Running ns:web"))).toEqual([
      ["restarts>=2", "local"],
      ["!status:Running", "local"],
      ["namespace:web", "local"],
    ]);
  });

  it("unknown names with : or = stay free text (back-compat)", () => {
    expect(ok("nginx:1.25 app=web").terms).toEqual([
      { kind: "text", value: "nginx:1.25", negate: false },
      { kind: "text", value: "app=web", negate: false },
    ]);
  });

  it("column errors point at the token", () => {
    const e = err("api restart>3");
    expect(e.start).toBe(4);
    expect(e.end).toBe(13);
    expect(e.message).toContain("restarts");
    expect(err("age:10m").message).toContain("age");
    expect(err("status>3").start).toBe(0);
  });
});

describe("--sort-by and -o", () => {
  it("--sort-by in both spellings, normalised", () => {
    const want = { path: ".metadata.name", column: "name" };
    expect(ok("--sort-by=.metadata.name").sort).toEqual(want);
    expect(ok("--sort-by .metadata.name").sort).toEqual(want);
    expect(ok("--sort-by={.metadata.name}").sort).toEqual(want);
    expect(ok("nginx --sort-by=metadata.creationTimestamp").sort).toEqual({
      path: ".metadata.creationTimestamp",
      column: "age",
    });
    expect(hasServerPart(ok("--sort-by=.metadata.name"))).toBe(false);
  });

  it("--sort-by errors: unsupported path, missing value, repeated", () => {
    const e = err("nginx --sort-by=.status.phase");
    expect(e.start).toBe(6);
    expect(e.message).toContain("--sort-by");
    expect(e.message).toContain(".metadata.name");
    expect(err("--sort-by").message).toContain("--sort-by");
    expect(err("--sort-by=.metadata.name --sort-by=.spec.nodeName").message).toContain("--sort-by");
  });

  it("-o wide in every kubectl spelling; other formats are errors", () => {
    for (const s of ["-o wide", "-o=wide", "-owide", "--output wide", "--output=wide"]) {
      expect(ok(s).output).toBe("wide");
    }
    const e = err("nginx -o yaml");
    expect(e.start).toBe(6);
    expect(e.message).toContain("-o");
    expect(e.message).toContain("wide");
  });

  it("sort and output chips are local, after the terms", () => {
    expect(labels(ok("-l app=web nginx --sort-by=.spec.nodeName -o wide"))).toEqual([
      ["-l app=web", "server"],
      ["nginx", "local"],
      ["--sort-by=.spec.nodeName", "local"],
      ["-o wide", "local"],
    ]);
  });

  // Superseded by CS-06b-2a (design.md §Superseded tests): `-L` /
  // `--show-labels` are now supported (parse.subset.test.ts); the watch flags
  // stay unsupported when typed.
  it("-w / --watch / --no-headers stay unsupported when typed", () => {
    expect(err("--watch").message).toContain("--watch");
    expect(err("--no-headers").message).toContain("--no-headers");
    expect(err("-w").message).toContain("-w");
  });
});

describe("input caps", () => {
  it("rejects input over MAX_FILTER_INPUT_LENGTH and over MAX_FILTER_TOKENS", () => {
    expect(MAX_FILTER_INPUT_LENGTH).toBe(8192);
    expect(MAX_FILTER_TOKENS).toBe(128);
    const long = err("x".repeat(MAX_FILTER_INPUT_LENGTH + 1));
    expect(long.message).toContain("8192");
    expect(long.start).toBe(MAX_FILTER_INPUT_LENGTH);
    expect(err("a ".repeat(MAX_FILTER_TOKENS + 1)).message).toContain("128");
    expect(ok("a ".repeat(MAX_FILTER_TOKENS)).terms).toHaveLength(MAX_FILTER_TOKENS);
  });
});

describe("paste mode — `kubectl get …` (text only, never executed)", () => {
  it("extracts the filter part of a full command", () => {
    expect(
      ok(
        "kubectl get pods -n web -l app=api --field-selector status.phase=Running --sort-by=.metadata.name -o wide",
      ),
    ).toEqual({
      ...EMPTY_FILTER,
      scope: { kind: "namespace", namespace: "web" },
      labelSelector: "app=api",
      fieldSelector: "status.phase=Running",
      sort: { path: ".metadata.name", column: "name" },
      output: "wide",
    });
  });

  it("accepts kubectl / kubecolor / oc / k get, flags anywhere, line continuations", () => {
    expect(ok("k get po -A").scope).toEqual({ kind: "all" });
    expect(ok("oc get pod -n x").scope).toEqual({ kind: "namespace", namespace: "x" });
    expect(ok("kubecolor get pods -l a=b").labelSelector).toBe("a=b");
    expect(ok("kubectl -n web get pods").scope).toEqual({ kind: "namespace", namespace: "web" });
    expect(ok("kubectl get pods \\\n  -n web \\\n  -owide")).toEqual({
      ...EMPTY_FILTER,
      scope: { kind: "namespace", namespace: "web" },
      output: "wide",
    });
  });

  it("a single pod name becomes metadata.name in the field selector", () => {
    expect(ok("kubectl get pods api-0").fieldSelector).toBe("metadata.name=api-0");
    expect(ok("kubectl get pod/api-0 -l x=y")).toEqual({
      ...EMPTY_FILTER,
      labelSelector: "x=y",
      fieldSelector: "metadata.name=api-0",
    });
    expect(ok("kubectl get pods api-0 --field-selector status.phase=Running").fieldSelector).toBe(
      "status.phase=Running,metadata.name=api-0",
    );
  });

  // Superseded by CS-06b-2a (design.md §Superseded tests): `--show-labels` /
  // `-L` are honoured now, so the dropped no-value flags are `--no-headers` /
  // `--show-kind` instead (same intent: names kept, values never).
  it("drops watch/output/credential flags by NAME — values never kept", () => {
    const a = ok(
      "kubectl get pods -w --context prod-secret-ctx --token=s3cr3t-TOKEN " +
        "--kubeconfig /home/u/.kube/config --no-headers --show-kind -o yaml -A",
    );
    expect(a.ignored).toEqual(["-w", "--context", "--token", "--kubeconfig", "--no-headers", "--show-kind", "-o"]);
    expect(a.scope).toEqual({ kind: "all" });
    expect(a.output).toBeUndefined();
    const dump = JSON.stringify([a, filterChips(a)]);
    for (const secret of ["s3cr3t", "prod-secret-ctx", ".kube", "yaml"]) {
      expect(dump).not.toContain(secret);
    }
    expect(filterChips(a).map((c) => c.label)).toEqual(["-A"]);
  });

  it("only `get` on pods is accepted", () => {
    expect(err("kubectl get deploy").message).toContain("pods");
    expect(err("kubectl get pods,svc").message).toContain("pods");
    expect(err("kubectl describe pod x").message).toContain("get");
    expect(err("kubectl delete pods --all").message).toContain("get");
    expect(err("kubectl get").message).toContain("pods");
    expect(err("kubectl get pods a b").message.toLowerCase()).toContain("name");
    expect(err("kubectl get pods Bad_Name").message.toLowerCase()).toContain("name");
  });

  it("shell syntax is rejected at its position, never interpreted", () => {
    const pipe = err("kubectl get pods -A | grep Crash");
    expect(pipe.start).toBe(20);
    expect(pipe.message).toContain("|");
    for (const s of [
      "kubectl get pods; rm -rf ~",
      "kubectl get pods && echo x",
      "kubectl get pods $(whoami)",
      "kubectl get pods `id`",
      "kubectl get pods > out.txt",
    ]) {
      expect(parseFilter(s).ok).toBe(false);
    }
  });

  it("unknown flags error by name only — a pasted value is never echoed", () => {
    const e = err("kubectl get pods --frobnicate=SECRETVAL");
    expect(e.message).toContain("--frobnicate");
    expect(e.message).not.toContain("SECRETVAL");
  });

  it("bare words that merely look like prefixes stay text outside paste mode", () => {
    expect(ok("kubectl").terms).toEqual([{ kind: "text", value: "kubectl", negate: false }]);
    expect(ok("k nginx").terms).toEqual([
      { kind: "text", value: "k", negate: false },
      { kind: "text", value: "nginx", negate: false },
    ]);
    expect(ok("oc").terms).toEqual([{ kind: "text", value: "oc", negate: false }]);
  });
});
