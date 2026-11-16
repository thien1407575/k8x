/**
 * CS-21-0 web-demo fixtures — `storage.k8s.io` kinds (design.md §21-0).
 * Cluster-scoped rows (`namespace: null`); fake provisioner host.
 */
import type { TableRow_Serialize } from "../bindings";
import { col, meta, row, type DemoDoc, type DemoTable } from "./demoShared";

const D = 86400;

export const STORAGE_TABLES: Readonly<Record<string, DemoTable>> = {
  "storage.k8s.io/v1/storageclasses": {
    columns: [col("Name", "string", 0, "name"), col("Provisioner"), col("ReclaimPolicy"), col("VolumeBindingMode"), col("Age")],
    rows: [
      row("standard", null, "demo-sc-1", ["standard", "csi.example.com", "Delete", "WaitForFirstConsumer", "90d"], 90 * D),
      row("fast-ssd", null, "demo-sc-2", ["fast-ssd", "csi.example.com", "Retain", "Immediate", "90d"], 90 * D),
    ],
  },
};

function storageClassDoc(r: TableRow_Serialize): DemoDoc {
  return {
    metadata: meta(r),
    provisioner: r.cells[1] ?? "csi.example.com",
    reclaimPolicy: r.cells[2] ?? "Delete",
    volumeBindingMode: r.cells[3] ?? "WaitForFirstConsumer",
    allowVolumeExpansion: true,
  };
}

export const STORAGE_DOCS: Readonly<Record<string, (r: TableRow_Serialize) => DemoDoc>> = {
  "storage.k8s.io/v1/storageclasses": storageClassDoc,
};
