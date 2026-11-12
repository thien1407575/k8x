// Security hardening for CS-06b-1 (security-reviewer findings M1, L1–L3).
// A pasted flag VALUE must never reach the AST, chips, route, copied command or
// error text; shell output must refuse invisible/line-breaking characters.
import { describe, expect, it } from "vitest";
import { filterChips, parseFilter } from "./parse";
import { shellQuote, toKubectl } from "./kubectl";
import { routeToFilter, toRouteQuery } from "./route";

const TARGET = { context: "prod-eu-west", namespace: "checkout" };

function serialized(input: string): string {
  const r = parseFilter(input);
  if (!r.ok) return `ERROR:${r.error.message}`;
  const cmd = toKubectl(r.ast, TARGET);
  return JSON.stringify([r.ast, filterChips(r.ast), toRouteQuery(r.ast), cmd]);
}

describe("M1: line continuation never turns a flag value into a pod name", () => {
  it("--token \\ <value> keeps the value out of every output", () => {
    const input = "kubectl get pods --token \\   abcdef.0123456789abcdef";
    const r = parseFilter(input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ast.fieldSelector).toBeNull();
    expect(r.ast.ignored).toEqual(["--token"]);
    expect(serialized(input)).not.toContain("0123456789abcdef");
  });

  it("--context \\ <value> keeps the context out of every output", () => {
    const input = "kubectl get pods --context \\ prod-admin -n web";
    const r = parseFilter(input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ast.fieldSelector).toBeNull();
    expect(r.ast.scope).toEqual({ kind: "namespace", namespace: "web" });
    expect(serialized(input)).not.toContain("prod-admin");
  });

  it("-n \\ <ns> takes the namespace after the continuation", () => {
    const r = parseFilter("kubectl get pods -n \\ web");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ast.scope).toEqual({ kind: "namespace", namespace: "web" });
  });
});

describe("L1: paste-mode errors never echo a flag value", () => {
  it.each([
    "kubectl get pods -n --token=SECRETVALUE",
    "kubectl get pods -l --token=SECRETVALUE",
    "kubectl get pods --field-selector --token=SECRETVALUE",
    "kubectl get pods -l a in --password=SECRETVALUE",
  ])("%s", (input) => {
    const r = parseFilter(input);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.message).not.toContain("SECRETVALUE");
  });

  it("an attached short flag value (-shttps://…) is never echoed or kept", () => {
    // `-s` is `--server`: dropped by name with its attached value.
    expect(serialized("kubectl get pods -shttps://10.0.0.1:6443")).not.toContain("10.0.0.1");
    // An unknown attached short flag errors by its two-character name only.
    expect(serialized("kubectl get pods -Zhttps://10.0.0.1:6443")).not.toContain("10.0.0.1");
  });
});

describe("L2: a quote in one route param cannot pull q's flags into the server part", () => {
  it("fs with an unbalanced quote does not swallow q", () => {
    const d = routeToFilter("?fs=a%3Db%27&q=x%27+-A");
    if (d.ok) {
      expect(d.ast.scope).toBeNull();
      expect(d.ast.fieldSelector ?? "").not.toContain("x");
    }
  });
});

describe("L3: shell output refuses invisible and line-breaking characters", () => {
  it.each([
    ["C1 NEL", "ctx\u0085x"],
    ["C1 CSI", "ctx\u009bx"],
    ["LINE SEPARATOR", "ctx x"],
    ["PARAGRAPH SEPARATOR", "ctx x"],
    ["RLO bidi override", "ctx‮x"],
    ["RLI bidi isolate", "ctx⁧x"],
  ])("refuses a context with %s", (_label, context) => {
    const r = parseFilter("");
    if (!r.ok) throw new Error("empty filter must parse");
    const cmd = toKubectl(r.ast, { context, namespace: "checkout" });
    expect(cmd.ok).toBe(false);
    if (cmd.ok) return;
    expect(cmd.message).not.toContain(context);
  });

  it("quotes a value starting with '=' (zsh equals expansion)", () => {
    expect(shellQuote("=ls")).toBe("'=ls'");
  });
});
