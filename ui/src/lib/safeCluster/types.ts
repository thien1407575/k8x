/**
 * CS-37 (37-3a): local mirror of the Rust wire types in
 * `crates/k8x-config/src/safe_cluster.rs` (design.md section 2). Slice 37-2
 * regenerates `bindings.ts`; 37-3a re-points these aliases to the generated
 * types without changing their shape.
 */
export type NameSource = "context" | "cluster";
export type NameMatch = { source: NameSource; token: string };
export type SafeSource =
  | { kind: "auto"; matched: NameMatch }
  | { kind: "manualOn" }
  | { kind: "manualOff"; wouldMatch: NameMatch | null }
  | { kind: "notFlagged" }
  | { kind: "configInvalid" };
export type SafeState = { safe: boolean; source: SafeSource };
