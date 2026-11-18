/** CS-24 24-2 kickoff STUB — the worker implements this (see InspectorPodConfig.test.tsx). */
import type { CopyValue, LoadPodConfigRefs, RevealSecret, ShowResource } from "../../lib/configData/types";

export type InspectorPodConfigProps = {
  clusterId: string;
  namespace: string;
  pod: string;
  loadRefs: LoadPodConfigRefs;
  revealSecret: RevealSecret;
  copy?: CopyValue;
  onShowResource?: ShowResource;
  /** Change = re-mask every value (pod panel Refresh); no refetch. */
  refreshToken?: number;
  /** true = stale/disconnected: re-mask at once. */
  stale?: boolean;
};

export default function InspectorPodConfig(_props: InspectorPodConfigProps) {
  return null;
}
