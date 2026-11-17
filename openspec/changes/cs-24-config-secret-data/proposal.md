# CS-24 — ConfigMap / Secret data view (object panel + pod detail)

> Maintainer request (2026-11-17, verbatim): "update design cho phép hiện thị key,value của secret và config trong pod detail và configmap/secret. vơi secret mặc định che value".
> Base: `ai/cc/p1-integration` (`f2f0a93`). Status: DESIGN PROPOSAL (Opus provisional rulings, OQ-24-1..n in `tasks.md`; DECISIONS #44 awaits maintainer ratification).

## Why

CS-21 shows only Secret/ConfigMap key names (Secret values masked, "no reveal", CS-21 decision 5) and pod detail shows env refs as references only (`PodDescribe`, ipc-contract §16: `secretKeyRef`/`configMapKeyRef` carry no value). Users must drop to `kubectl get cm/secret -o yaml` to see what a pod is actually configured with. FreeLens shows key/value pairs (Secret base64 per key); UXR-21 expects a decoding, audited reveal that re-masks.

## What changes

1. **ConfigMap object panel:** key/value list (sanitized text, 64 KiB cap per value + `truncated`; `binaryData` = key + size only).
2. **Secret object panel:** key list, each `••••` + decoded byte size. Per-key **Reveal** through `secret_reveal`, the IPC slot already reserved in ipc-contract §6.3 (never implemented). Server-side base64 decode; a non-UTF-8 value shows "binary, N bytes" and is not revealable as text. Re-mask on panel close, object switch and after 30 s. Copy only after reveal. No reveal-all.
3. **Pod detail:** env `configMapKeyRef` shows the resolved value; `secretKeyRef` is masked with the same per-key reveal; `envFrom` and ConfigMap/Secret volumes show key lists plus a link that opens the object in the inspector. Resolution is lazy, on section expand.
4. **Errors:** 403 -> "No permission to read <kind>"; missing object/key -> "Not found"; never fatal to the panel.

## Non-goals

Reveal-all; editing Secret/ConfigMap values (YAML editor keeps rejecting Secret, CS-09); any value exposed to MCP/LLM (`agentAllowed:false`, DECISIONS #33/#34); projected/CSI/downwardAPI volumes; Secret `stringData`; export/download; persisted reveal state; clipboard auto-clear (follow-up, OQ-24-10).

## Slices

| Slice | Content | Zone | Implementer |
|---|---|---|---|
| 24-0 | `secret_reveal` command + audit record + redaction/leak tests | **A** (plus a new file under a Zone B path) | Claude Opus writes; Fable 5.2 `security-reviewer` (DECISIONS #41) |
| 24-1 | `k8x-kube` config-data DTOs (ConfigMap values; Secret key/size, no values) + pod ref resolution, 3 read commands | **B** | Sonnet or cheap model + `security-reviewer` |
| 24-2 | UI: ConfigMap/Secret sections in object panel; env/envFrom/volume sections in pod detail; reveal UX | **C** | cheap model |
| 24-3 | Kiri e2e + evidence | C (evidence only) | cheap model / maintainer |

Order: 24-0 and 24-1 may run in parallel (24-1's Secret path never returns values, so it does not depend on 24-0); 24-2 needs both; 24-3 last. One heavy worker at a time still applies.

## Conflicts with existing decisions (flagged, proposed resolution)

1. **CS-21 decision 5** ("Secret: hide values, no reveal in CS-21") and DECISIONS section E "Secret hiển thị trên màn hình: chỉ cảnh báo": not contradicted. CS-21 scoped the limit to itself and listed "reveal Secret" as deferred; ipc-contract §6.3 already reserves `secret_reveal`. CS-24 is that follow-up; DECISIONS #44 lifts the CS-21-only limit.
2. **CS-08 Secret rules** (ipc-contract §16: refs only, never decode env or `items` of secret/configMap, "Không đọc object Secret"): `PodDescribe`/`PodSpec` DTOs are FROZEN and stay unchanged. Resolution is a NEW command, so those rules stay true for the old commands. Note: CS-24 is the first feature that reads a Secret object; it needs the narrow-decode rule in design.md.
3. **ipc-contract §8 invariant 1** ("no command returns raw `Secret.data`; `secret_reveal` per key + audit is the only exception"): consistent, since the new Secret list DTO carries no values at all.
4. **Wording:** the contract writes `secret_reveal(resourceId, key)`; k8x has no `resourceId`, so the frozen shape here is `(clusterId, ResourceRef, key)`, like `resource_manifest_view`.
5. **Zone note:** a new file under `crates/k8x-app/src/*` is Zone B by `zones.toml`, but 24-0 is treated as Zone A because it carries the audit/redaction contract (Opus writes, Fable reviews). `zones.toml` is not changed.
