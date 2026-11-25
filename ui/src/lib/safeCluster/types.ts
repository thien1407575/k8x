/**
 * CS-37 (37-3a): safe cluster wire types, re-pointed to the generated
 * `bindings.ts` (slice 37-2). The `_Serialize` variants are the shapes the
 * backend sends (every field present).
 */
import type {
  NameMatch as BindingsNameMatch,
  NameSource as BindingsNameSource,
  SafeClusterEntry_Serialize,
  SafeClusterList_Serialize,
  SafeSource_Serialize,
  SafeState_Serialize,
} from "../bindings";

export type NameSource = BindingsNameSource;
export type NameMatch = BindingsNameMatch;
export type SafeSource = SafeSource_Serialize;
export type SafeState = SafeState_Serialize;
export type SafeClusterEntry = SafeClusterEntry_Serialize;
export type SafeClusterList = SafeClusterList_Serialize;
