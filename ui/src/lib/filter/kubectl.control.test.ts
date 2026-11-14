/**
 * CS-06b-2c-2 acceptance tests — "Copy as kubectl" can never carry a newline
 * or another control character (cs-06b-2c-1 security review LOW-1, second
 * half). `toKubectl` already refuses; these tests pin it for every emitted
 * value so the LOW-1 change cannot loosen it.
 */
import { describe, expect, it } from "vitest";
import { EMPTY_FILTER, type FilterAst } from "./parse";
import { toKubectl } from "./kubectl";

const T = { context: "prod-eu-west", namespace: "checkout" };
const BAD = ["\n", "\r", "\u0007", "\u001b", " ", " ", "‮", "⁧", "\u0085", "‎"];

function hasCtl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c <= 0x1f || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

describe("toKubectl — control characters (LOW-1)", () => {
  it("refuses a control/newline/bidi/line-separator character in any emitted value, without echoing it", () => {
    for (const bad of BAD) {
      const cases: Array<[string, FilterAst, { context: string; namespace: string }]> = [
        ["label selector", { ...EMPTY_FILTER, labelSelector: `app=a${bad}b` }, T],
        ["field selector", { ...EMPTY_FILTER, fieldSelector: `metadata.name=a${bad}b` }, T],
        ["label columns", { ...EMPTY_FILTER, labelColumns: [`a${bad}b`] }, T],
        ["scope namespace", { ...EMPTY_FILTER, scope: { kind: "namespace", namespace: `a${bad}b` } }, T],
        ["pinned namespace", EMPTY_FILTER, { ...T, namespace: `a${bad}b` }],
        ["context", EMPTY_FILTER, { ...T, context: `ctx${bad}x` }],
      ];
      for (const [label, ast, target] of cases) {
        const r = toKubectl(ast, target);
        expect(r.ok, `${label} ${JSON.stringify(bad)}`).toBe(false);
        if (!r.ok) expect(r.message).not.toContain(bad);
      }
    }
  });

  it("a successful command contains no control character at all", () => {
    const r = toKubectl(
      {
        ...EMPTY_FILTER,
        scope: { kind: "namespace", namespace: "web" },
        labelSelector: "app=web,tier!=db",
        fieldSelector: "status.phase=Running",
        output: "wide",
        labelColumns: ["app", "tier"],
        showLabels: true,
      },
      T,
    );
    if (!r.ok) throw new Error(r.message);
    expect(hasCtl(r.command)).toBe(false);
    expect(r.command.startsWith("kubectl get pods")).toBe(true);
  });
});
