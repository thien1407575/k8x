/**
 * CS-33 slice 33-3a — values / manifest presentation helpers (design §1.4,
 * G2-33-2b NIT-5 / NIT-7, DECISIONS A2). The backend masks every value; this
 * module only re-formats text and NEVER unmasks anything.
 */

/** Mirrors `k8x-helm` mask.rs. */
export const VALUE_MASK = "<masked>";
export const UNPARSED_PLACEHOLDER = "# document withheld: could not be inspected safely";

/** Rust ships COMPACT json (NIT-7); pretty-print it with 2 spaces. */
export function prettyValues(compact: string): { ok: true; text: string } | { ok: false } {
  try {
    const parsed: unknown = JSON.parse(compact);
    return { ok: true, text: JSON.stringify(parsed, null, 2) };
  } catch {
    return { ok: false };
  }
}

export interface ManifestDoc {
  /** 1-based. */
  index: number;
  kind: string;
  name: string;
  /** Secret: values masked by the backend. */
  masked: boolean;
  /** The unparsed placeholder. */
  withheld: boolean;
  /** This document only, without the separator. */
  text: string;
}

const SEPARATOR = /^---\s*$/;

/** Top-level `kind:` and the first indented `name:` under `metadata:`. */
function field(text: string, key: "kind" | "name"): string {
  const lines = text.split("\n");
  if (key === "kind") {
    for (const line of lines) {
      const m = /^kind:\s*(.*?)\s*$/.exec(line);
      if (m !== null) return m[1];
    }
    return "";
  }
  let inMeta = false;
  for (const line of lines) {
    if (/^metadata:\s*$/.test(line)) {
      inMeta = true;
      continue;
    }
    if (inMeta) {
      if (/^\S/.test(line)) break;
      const m = /^\s+name:\s*(.*?)\s*$/.exec(line);
      if (m !== null) return m[1];
    }
  }
  return "";
}

/** Split a multi-document manifest on `---` lines; "" → []. */
export function splitManifestDocs(text: string): ManifestDoc[] {
  const sections: string[] = [];
  let current: string[] = [];
  for (const line of text.split("\n")) {
    if (SEPARATOR.test(line)) {
      sections.push(current.join("\n"));
      current = [];
    } else {
      current.push(line);
    }
  }
  sections.push(current.join("\n"));
  const docs: ManifestDoc[] = [];
  for (const raw of sections) {
    const body = raw.replace(/^\n+/, "").replace(/\s+$/, "");
    if (body === "") continue;
    const kind = field(body, "kind");
    docs.push({
      index: docs.length + 1,
      kind,
      name: field(body, "name"),
      masked: kind === "Secret",
      withheld: body.includes(UNPARSED_PLACEHOLDER),
      text: body,
    });
  }
  return docs;
}
