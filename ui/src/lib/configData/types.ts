/**
 * CS-24 24-2 kickoff STUB (types only). Frozen by the red tests under
 * `lib/configData/*.test.*`, `components/inspector/object/{ConfigMap,Secret}Section.test.tsx`,
 * `components/inspector/InspectorPodConfig.test.tsx` (tasks.md "24-2 kickoff").
 * The worker may ADD fields but must not change these shapes.
 */
import type { ConfigMapData, PodConfigRefs, ResourceRef, SecretKeys, SecretReveal } from "../bindings";

/** `api.secretReveal` shape. A rejection is an `IpcError` object. */
export type RevealSecret = (clusterId: string, target: ResourceRef, key: string) => Promise<SecretReveal>;
export type LoadConfigMapData = (clusterId: string, namespace: string, name: string) => Promise<ConfigMapData>;
export type LoadSecretKeys = (clusterId: string, namespace: string, name: string) => Promise<SecretKeys>;
export type LoadPodConfigRefs = (clusterId: string, namespace: string, pod: string) => Promise<PodConfigRefs>;
/** Clipboard writer (default: `copyText` from `lib/clipboard`). */
export type CopyValue = (text: string) => Promise<void>;
/** `onShowResource` shape shared with `ObjectBody` (registry `view.showResource`). */
export type ShowResource = (args: { gvr: string; namespace: string; select: string }) => void;

/** Loader bundle passed to `ObjectBody` (absent => no ConfigMap/Secret data section). */
export type ConfigDataLoaders = {
  loadConfigMapData: LoadConfigMapData;
  loadSecretKeys: LoadSecretKeys;
  revealSecret: RevealSecret;
  copy?: CopyValue;
};
