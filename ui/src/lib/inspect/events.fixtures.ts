/**
 * Fixture events for mock mode + tests (CS-08b-1 — READ-ONLY for the
 * implementer; openspec/changes/cs-08b-inspector-events/design.md §UI adapter).
 *
 * Keyed by pod name (the CS-08a describe fixture pod). Static values only —
 * no clock, no real cluster data. Order = wire order (newest first).
 */
import type { ResourceEvents } from "../api";

export const MOCK_POD_EVENTS: Readonly<Record<string, ResourceEvents>> = {
  "checkout-api-7d9f8b6c4-x2k9p": {
    events: [
      {
        type: "Warning",
        reason: "BackOff",
        message: "Back-off restarting failed container api in pod checkout-api-7d9f8b6c4-x2k9p_checkout",
        count: 12,
        source: "kubelet, node-eu-1b-3",
        fieldPath: "spec.containers{api}",
        firstSeen: "2026-11-12T09:02:00Z",
        lastSeen: "2026-11-12T10:00:00Z",
        ageSecs: 120,
        firstAgeSecs: 3600,
      },
      {
        type: "Normal",
        reason: "Pulled",
        message: 'Container image "ghcr.io/example/checkout-api:2.4.1" already present on machine',
        count: 8,
        source: "kubelet, node-eu-1b-3",
        fieldPath: "spec.containers{api}",
        firstSeen: "2026-11-12T09:05:00Z",
        lastSeen: "2026-11-12T09:58:00Z",
        ageSecs: 240,
        firstAgeSecs: 3420,
      },
      {
        type: "Warning",
        reason: "OOMKilling",
        message: "Memory cgroup out of memory: Killed process 4242 (api)",
        count: 1,
        source: "kernel-monitor, node-eu-1b-3",
        fieldPath: null,
        firstSeen: "2026-11-12T09:30:00Z",
        lastSeen: "2026-11-12T09:30:00Z",
        ageSecs: 1920,
        firstAgeSecs: 1920,
      },
      {
        type: "Normal",
        reason: "Scheduled",
        message: "Successfully assigned checkout/checkout-api-7d9f8b6c4-x2k9p to node-eu-1b-3",
        count: 1,
        source: "default-scheduler",
        fieldPath: null,
        firstSeen: "2026-11-12T09:00:00Z",
        lastSeen: "2026-11-12T09:00:00Z",
        ageSecs: 3720,
        firstAgeSecs: 3720,
      },
    ],
    truncated: false,
  },
};
