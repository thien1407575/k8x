/**
 * CS-33 slice 33-3a acceptance - values / manifest presentation helpers
 * (`lib/helm/mask.ts`). Planner-owned - READ-ONLY for implementers.
 *
 * Contract (design.md section 1.4, G2-33-2b NIT-7 / NIT-5, DECISIONS A2):
 *   export const VALUE_MASK = "<masked>";
 *   export const UNPARSED_PLACEHOLDER = "# document withheld: could not be inspected safely";
 *   // Rust ships COMPACT json (NIT-7); the UI pretty-prints it (2 spaces). Never unmasks.
 *   export function prettyValues(compact: string): { ok: true; text: string } | { ok: false };
 *   export interface ManifestDoc {
 *     index: number;     // 1-based
 *     kind: string; name: string;
 *     masked: boolean;   // Secret: values masked by the backend
 *     withheld: boolean; // the unparsed placeholder
 *     text: string;      // this document only, without the separator
 *   }
 *   export function splitManifestDocs(text: string): ManifestDoc[]; // "" -> []
 */
import { describe, expect, it } from "vitest";
import { UNPARSED_PLACEHOLDER, VALUE_MASK, prettyValues, splitManifestDocs } from "./mask";
import { HOSTILE, MANIFEST_TEXT, VALUES_COMPACT } from "./fixtures";

describe("constants mirror k8x-helm mask.rs", () => {
  it("VALUE_MASK / UNPARSED_PLACEHOLDER", () => {
    expect(VALUE_MASK).toBe("<masked>");
    expect(UNPARSED_PLACEHOLDER).toBe("# document withheld: could not be inspected safely");
  });
});

describe("prettyValues (NIT-7: compact JSON in, pretty text out)", () => {
  it("pretty-prints compact json with 2-space indentation", () => {
    const r = prettyValues(VALUES_COMPACT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.text).toContain('\n  "replicaCount": "<masked>"');
    expect(r.text).toContain('\n  "image": {\n    "repository": "<masked>"');
    expect(r.text.split("\n").length).toBeGreaterThan(5);
  });

  it("keeps bool / null leaves and the masked leaves; never invents a value", () => {
    const r = prettyValues('{"a":"<masked>","b":true,"c":null}');
    expect(r).toEqual({ ok: true, text: '{\n  "a": "<masked>",\n  "b": true,\n  "c": null\n}' });
  });

  it("keeps hostile keys as inert text", () => {
    const r = prettyValues(VALUES_COMPACT);
    if (!r.ok) throw new Error("expected ok");
    expect(r.text).toContain(HOSTILE);
  });

  it("empty object", () => {
    expect(prettyValues("{}")).toEqual({ ok: true, text: "{}" });
  });

  it("invalid json -> { ok: false } (never throws)", () => {
    expect(prettyValues("{not json")).toEqual({ ok: false });
    expect(prettyValues("")).toEqual({ ok: false });
  });
});

describe("splitManifestDocs", () => {
  it("empty text -> no documents", () => {
    expect(splitManifestDocs("")).toEqual([]);
    expect(splitManifestDocs("\n")).toEqual([]);
  });

  it("splits on --- lines; 1-based index; kind/name from the document text", () => {
    const docs = splitManifestDocs(MANIFEST_TEXT);
    expect(docs).toHaveLength(3);
    expect(docs.map((d) => d.index)).toEqual([1, 2, 3]);
    expect(docs[0]).toMatchObject({ kind: "Deployment", name: "web", masked: false, withheld: false });
    expect(docs[0].text).toContain("kind: Deployment");
    expect(docs[0].text).not.toContain("---");
  });

  it("flags Secret documents as masked and the placeholder as withheld", () => {
    const docs = splitManifestDocs(MANIFEST_TEXT);
    expect(docs[1]).toMatchObject({ kind: "Secret", name: "db", masked: true, withheld: false });
    expect(docs[2]).toMatchObject({ withheld: true });
    expect(docs[2].text).toContain(UNPARSED_PLACEHOLDER);
  });

  it("a hostile kind/name is returned verbatim as data (the component renders text only)", () => {
    const docs = splitManifestDocs(`apiVersion: v1\nkind: ${HOSTILE}\nmetadata:\n  name: x\n`);
    expect(docs).toHaveLength(1);
    expect(docs[0].kind).toBe(HOSTILE);
  });

  it("does not treat '---' inside a scalar line as a separator", () => {
    const docs = splitManifestDocs("kind: ConfigMap\nmetadata:\n  name: a\ndata:\n  k: a---b\n");
    expect(docs).toHaveLength(1);
  });
});
