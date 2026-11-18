/** CS-24 24-2 kickoff STUB — the worker implements this (see SecretSection.test.tsx). */
import type { ResourceRef } from "../../../lib/bindings";
import type { CopyValue, LoadSecretKeys, RevealSecret } from "../../../lib/configData/types";

export type SecretSectionProps = {
  clusterId: string;
  target: ResourceRef;
  loadKeys: LoadSecretKeys;
  revealSecret: RevealSecret;
  copy?: CopyValue;
  /** Change = reload keys AND re-mask every value. */
  refreshToken?: number;
  /** true = stale/disconnected: re-mask at once, data dimmed. */
  stale?: boolean;
};

export default function SecretSection(_props: SecretSectionProps) {
  return null;
}
