/**
 * CS-21-0 web-demo fixtures — object events (design.md section 21-0).
 * Deterministic recipes per kind: fixed offsets from `DEMO_ANCHOR`, newest
 * first, a Normal/Warning mix over the demo (kinds without a recipe have no
 * events — the panel's "No events found." state). No env, no `window`.
 */
import type { KubeEvent_Serialize, KubeEventType, ResourceEvents_Serialize } from "../bindings";
import { isoAgo, nameHash } from "./demoShared";

type Recipe = {
  type: KubeEventType;
  reason: string;
  message: (name: string, namespace: string) => string;
  agoSecs: number;
  firstAgoSecs: number;
  source: string;
  fieldPath?: string;
  repeated?: boolean;
};

const RECIPES: Readonly<Record<string, Recipe[]>> = {
  Pod: [
    {
      type: "Warning", reason: "BackOff", agoSecs: 120, firstAgoSecs: 3600, repeated: true,
      message: (n, ns) => `Back-off restarting failed container app in pod ${n}_${ns}`,
      source: "kubelet, node-eu-1a-1", fieldPath: "spec.containers{app}",
    },
    {
      type: "Normal", reason: "Started", agoSecs: 3590, firstAgoSecs: 3590,
      message: () => "Started container app",
      source: "kubelet, node-eu-1a-1", fieldPath: "spec.containers{app}",
    },
    {
      type: "Normal", reason: "Pulled", agoSecs: 3600, firstAgoSecs: 3600,
      message: () => 'Container image "acme/checkout:2.14.1" already present on machine',
      source: "kubelet, node-eu-1a-1", fieldPath: "spec.containers{app}",
    },
  ],
  Deployment: [
    {
      type: "Warning", reason: "ProgressDeadlineExceeded", agoSecs: 600, firstAgoSecs: 600,
      message: (n) => `ReplicaSet "${n}-6c7d8f9b" has timed out progressing.`,
      source: "deployment-controller",
    },
    {
      type: "Normal", reason: "ScalingReplicaSet", agoSecs: 3600, firstAgoSecs: 3600, repeated: true,
      message: (n) => `Scaled up replica set ${n}-7d9f8b6c4 to 3`,
      source: "deployment-controller",
    },
  ],
  StatefulSet: [
    {
      type: "Warning", reason: "FailedMount", agoSecs: 240, firstAgoSecs: 1800, repeated: true,
      message: (n) => `Unable to attach or mount volumes for pod ${n}-0: timed out waiting for the condition`,
      source: "kubelet, node-eu-1a-2",
    },
    {
      type: "Normal", reason: "SuccessfulCreate", agoSecs: 1800, firstAgoSecs: 1800,
      message: (n) => `create Pod ${n}-0 in StatefulSet ${n} successful`,
      source: "statefulset-controller",
    },
  ],
  Node: [
    {
      type: "Warning", reason: "Rebooted", agoSecs: 86400, firstAgoSecs: 86400,
      message: (n) => `Node ${n} has been rebooted`,
      source: "node-controller",
    },
    {
      type: "Normal", reason: "NodeReady", agoSecs: 86000, firstAgoSecs: 86000,
      message: (n) => `Node ${n} status is now: NodeReady`,
      source: "node-controller",
    },
  ],
  DaemonSet: [
    {
      type: "Normal", reason: "SuccessfulCreate", agoSecs: 2500, firstAgoSecs: 2500,
      message: (n) => `Created pod ${n}-x7k2p`,
      source: "daemonset-controller",
    },
  ],
  Job: [
    {
      type: "Normal", reason: "Completed", agoSecs: 3000, firstAgoSecs: 3000,
      message: (n) => `Job ${n} completed`,
      source: "job-controller",
    },
  ],
  CronJob: [
    {
      type: "Normal", reason: "SawCompletedJob", agoSecs: 7200, firstAgoSecs: 7200,
      message: (n) => `Saw completed job ${n}-28841120`,
      source: "cronjob-controller",
    },
  ],
  Service: [
    {
      type: "Normal", reason: "EnsuredLoadBalancer", agoSecs: 5000, firstAgoSecs: 5000,
      message: () => "Ensured load balancer",
      source: "service-controller",
    },
  ],
  Ingress: [
    {
      type: "Normal", reason: "Sync", agoSecs: 5400, firstAgoSecs: 5400,
      message: (n) => `Scheduled for sync of ingress ${n}`,
      source: "nginx-ingress-controller",
    },
  ],
  PersistentVolumeClaim: [
    {
      type: "Normal", reason: "ProvisioningSucceeded", agoSecs: 2000, firstAgoSecs: 2000,
      message: (n) => `Successfully provisioned volume for claim ${n}`,
      source: "csi.example.com",
    },
  ],
  Certificate: [
    {
      type: "Normal", reason: "Issued", agoSecs: 4000, firstAgoSecs: 4000,
      message: (n) => `Certificate ${n} issued`,
      source: "cert-manager",
    },
  ],
};

/** Events of one demo object: newest first, deterministic, never truncated. */
export function eventsFor(namespace: string, kind: string, name: string): ResourceEvents_Serialize {
  const recipes = RECIPES[kind];
  if (recipes === undefined) return { events: [], truncated: false };
  const events: KubeEvent_Serialize[] = recipes.map((r) => ({
    type: r.type,
    reason: r.reason,
    message: r.message(name, namespace),
    count: r.repeated === true ? 1 + (nameHash(name) % 7) : 1,
    source: r.source,
    fieldPath: r.fieldPath ?? null,
    firstSeen: isoAgo(r.firstAgoSecs),
    lastSeen: isoAgo(r.agoSecs),
    ageSecs: r.agoSecs,
    firstAgeSecs: r.firstAgoSecs,
  }));
  // Recipes are authored newest first; sort defensively on the fixed offsets.
  events.sort((a, b) => (a.ageSecs ?? 0) - (b.ageSecs ?? 0));
  return { events, truncated: false };
}
