/** CS-24 24-2 kickoff STUB — the worker implements this (see ConfigMapSection.test.tsx). */
import type { ResourceRef } from "../../../lib/bindings";
import type { CopyValue, LoadConfigMapData } from "../../../lib/configData/types";

export type ConfigMapSectionProps = {
  clusterId: string;
  target: ResourceRef;
  loadData: LoadConfigMapData;
  copy?: CopyValue;
  /** Change = reload. */
  refreshToken?: number;
  /** true = connection stale/disconnected: data dimmed. */
  stale?: boolean;
};

export default function ConfigMapSection(_props: ConfigMapSectionProps) {
  return null;
}
