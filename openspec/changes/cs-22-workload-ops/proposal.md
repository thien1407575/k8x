# CS-22 — Workload operations: rollout status / history / undo, node cordon / uncordon / drain

## Why

PLAN §6 hàng **P2 — Vận hành** liệt kê "rollout/scale/restart/cordon/drain". Sau CS-12 user vẫn phải ra terminal cho
`kubectl rollout status|history|undo`, `kubectl cordon|uncordon|drain` — mất ngữ cảnh window/cluster (UXR-1/2,
DECISIONS #29/#34), không thấy trước pod nào sẽ bị evict, không biết PDB có chặn không, không huỷ được giữa chừng.
Drain là thao tác rủi ro nhất của P2 (eviction hàng loạt, PDB, pod DaemonSet / emptyDir / không có controller) nên
cần thiết kế riêng, không nhồi vào đường mutation 1-request của CS-12.

## Thực trạng đã có (kiểm tra code 2026-11-16, base `5f71a87`)

CS-12 (`openspec/changes/cs-12-mutations/`, DECISIONS #40) **đã ship** trong `crates/k8x-kube/src/mutation.rs`,
`crates/k8x-app/src/mutation.rs`, `ui/src/lib/mutation/`, `ui/src/components/mutation/`:

| Đã có | Chi tiết |
|---|---|
| Delete | mọi object **có namespace**; `uid` precondition; propagation Background |
| Force delete | chỉ pod, `gracePeriodSeconds: 0`, gõ `force delete` |
| **Scale** | `apps/v1` `deployments` / `statefulsets` / `replicasets` qua subresource `/scale` (0..=1000) |
| **Restart** | `apps/v1` `deployments` / `statefulsets` / `daemonsets` (annotation `restartedAt`, từ chối Deployment paused) |
| Máy móc xác nhận | `MutationSession` prepare → GET (trần) → server dry-run → **ticket 1 lần** (window + cluster + connection `ptr_eq` + epoch, TTL 120 s, 4/window, 16/process) → execute; SSAR hiển thị (fail-open) |
| IPC | `resource_mutation_access` / `_prepare` / `_execute` (đường 1-request) |
| UI | `resource.delete/scale/restart` (`mutating: true`, `agentAllowed: false`, không phím tắt), `MutationDialog`, `ResourceActions` (toolbar `ResourceTable` + header Inspector pod) |
| **Bị từ chối có chủ đích** | mọi action trên object **cluster-scoped** (nodes, namespaces, CRD…) — `supports()` trả `false`; test CS-12 ghim `v1/nodes ⇒ [false,false,false]` |

**Scale / restart "chưa phủ"**: không còn kind built-in nào kubectl hỗ trợ mà CS-12 thiếu, ngoại trừ
`v1/replicationcontrollers` (scale, legacy) và scale qua `/scale` của CRD. Hai thứ này **không** nằm trong CS-22 (xem
Câu hỏi mở 5) — đổi `SCALABLE: [_; 3]` sẽ phá test đã đóng băng của CS-12.

## Change này thêm gì

- **Đọc (không ticket)** — `k8x_kube::rollout` (Zone B): `rollout_status` (ngữ nghĩa `kubectl rollout status` cho
  Deployment/StatefulSet/DaemonSet, hàm phân loại thuần) và `rollout_history` (ReplicaSet của Deployment /
  ControllerRevision của StatefulSet, DaemonSet; lọc theo `ownerReferences.uid`, tối đa 50 revision, sanitize +
  cắt `change-cause`/image).
- **Ghi 1-request qua máy móc CS-12** (`MutationSession` mở rộng, không có session song song): `MutationAction`
  thêm `Undo { revision }` (JSON-patch `replace /spec/template` + `test /metadata/uid`, bỏ `pod-template-hash`,
  từ chối Deployment paused, từ chối revision = template hiện tại, từ chối `ControllerRevision.data` ngoài
  `spec.template`), `Cordon`, `Uncordon` (merge-patch `spec.unschedulable` + uid). Mở **đúng một** ngoại lệ cho quy
  tắc "cluster-scoped bị từ chối": `v1/nodes` chỉ cho Cordon/Uncordon (node delete/scale/restart vẫn bị từ chối).
  RBAC qua hàm riêng `ops_access` → `OpsAccess {undo, cordon, drain}` (không đụng `MutationAccess` đã đóng băng).
- **Drain** — `k8x_kube::drain` (Zone B, module riêng vì nhiều request + dài + huỷ được): `DrainSession`
  prepare (liệt kê pod trên node, phân loại, dry-run cordon + dry-run từng eviction để xem trước PDB, **chốt cứng
  tập pod**) → ticket → execute (cordon, rồi evict tuần tự đúng các pod đã duyệt bằng `policy/v1` Eviction +
  `preconditions.uid`; 429 do PDB ⇒ retry backoff trong ngân sách thời gian; huỷ được; **không bao giờ** uncordon,
  `DELETE`, hay re-list). Mặc định không `--force` / `--delete-emptydir-data`: là option tường minh, gõ `force drain`.
- **IPC** (`k8x-app`, Zone B): `workload_rollout_status|history`, `workload_ops_access`, `node_drain_prepare|execute|
  cancel` (tiến độ qua `tauri::ipc::Channel` như logs — không cần capability mới). Undo/cordon/uncordon dùng lại
  `resource_mutation_prepare|execute`.
- **UI** (Zone C): panel rollout (status + history + Undo…) và nút Cordon/Uncordon/Drain… trên toolbar
  `ResourceTable` (deployments/statefulsets/daemonsets, nodes); `DrainDialog` (xem trước pod, gợi ý blocker, tiến độ,
  Cancel, tóm tắt). Gõ: **drain** luôn gõ `drain`, có option nguy hiểm gõ `force drain` (không bỏ qua được);
  undo/cordon/uncordon chỉ bấm Confirm (như scale/restart, DECISIONS #40).

## Zone và lát cắt (không có code Zone A)

Không đụng `zones.toml` Zone A: không `client.rs`, `auth/*`, `kubeconfig/*`, capabilities (Channel đã chạy dưới
`core:default`, CS-15), `tauri.conf.json`. Duy nhất `docs/agent/03-security.md` (Zone A **docs**) cần một dòng quy tắc
"ghi chỉ qua sender có trần của `mutation.rs`; `drain.rs` dùng lại sender đó" → lát **22-0** do spec-owner (Claude/Opus)
viết, Fable review (DECISIONS #41). Chi tiết lát ở `tasks.md`.

| Lát | Phạm vi | Zone | Implementer | Phụ thuộc |
|---|---|---|---|---|
| 22-0 | dòng quy tắc ghi trong `docs/agent/03-security.md` | A (docs) | Claude Opus; Fable review | — |
| 22-1 | `rollout.rs` + IPC đọc (status/history) | B | Sonnet / OpenCode | — |
| 22-2 | Undo + Cordon/Uncordon + `ops_access` (mở rộng `mutation.rs`) | B | Sonnet (Opus review) | 22-1 (history cho Undo) |
| 22-3 | Drain (`drain.rs` + IPC + Channel) | B | **Sonnet**, Opus review + `security-reviewer` | 22-2 |
| 22-4 | UI: rollout panel, undo, cordon/uncordon trên `ResourceTable` | C | OpenCode/Qwen | 22-1, 22-2, design gate #28 |
| 22-5 | UI: `DrainDialog` | C | OpenCode/Qwen | 22-3, 22-4, design gate #28 |
| 22-6 | Gắn action vào header ObjectInspector | C | OpenCode/Qwen | **CS-21 merged** |

## Lệch có chủ đích / ngoài phạm vi

- **Không CLI-first** (`k8x rollout status` …) — CLI chưa có mô hình window/ticket (như CS-12 D12). Follow-up.
- **Không bulk** (cordon/drain nhiều node một lúc), **không** theo dõi `rollout status -w` bằng watch (UI poll
  `rollout_status` khi panel mở), **không** chờ pod terminate xong sau eviction (v1 báo "evicted" khi API nhận 201).
- **Không** audit lưu đĩa (đợi `k8x-store`); **không** read-only profile (đợi CS-07); `agentAllowed: false` cho mọi
  lệnh ghi (DECISIONS #33/#34/#38) — đọc (`rollout status/history`) cũng chưa mở cho agent trước CS-20.
- **Không** `kubectl drain --grace-period/--pod-selector/--chunk-size`; **không** `kubectl rollout pause|resume`.
- ObjectInspector header (CS-21 chưa merge): chỉ lát 22-6 chờ CS-21; 22-4/22-5 gắn vào `ResourceTable` đã merge.

## Impact

Zone B + C + 1 dòng docs Zone A. Không thêm dependency. **60 acceptance test, 53 đỏ** (Rust 50: rollout 14 + workload_ops 18 + drain 18; UI 10; 7 test xanh có chủ đích: 3 frozen + 4 e2e kind bỏ qua khi không có `K8X_E2E`). Test
CS-12 đóng băng **không** bị sửa (đã thiết kế để không đụng: `MutationAccess`/`MutationPlan` giữ nguyên, kind mới ở enum
riêng). Thay đổi `ui/src/lib/bindings.ts` (3 biến thể `MutationAction` mới) buộc `mutation.ts` xử lý đủ nhánh — thuộc 22-2.

## Đã chốt (2026-11-16)

Maintainer: "1 chỉ cần bấm confirm, còn lại làm theo đề xuất".

1. **Mọi thao tác của CS-22 chỉ cần bấm Confirm** (sau dry-run): undo, cordon, uncordon **và drain** — kể cả khi bật
   option `force` / `deleteEmptydirData`. Không có câu gõ xác nhận cho drain (khác đề xuất ban đầu). Option rủi ro vẫn là
   checkbox tường minh, mặc định tắt; dialog phải hiện rõ danh sách pod bị evict/bị chặn trước khi Confirm.
   Không đổi quy tắc của CS-12 (delete gõ `delete`, force delete pod gõ `force delete` — DECISIONS #40).
2. Ngân sách drain 300 s / tối đa 1800 s. 3. Không chờ pod terminate ở v1. 4. Trần 200 pod/node.
5. Hoãn scale RC / CRD `/scale`. 6. Sao chép ràng buộc ticket trong 22-3, trích store chung sau (Fable review).
7. Rollout cho agent giữ `agentAllowed: false`. 8. CLI `k8x rollout status|history` ở change sau CS-22.

## Câu hỏi mở (mỗi dòng có đề xuất) — đã trả lời ở trên

1. Gõ xác nhận: undo / cordon / uncordon chỉ bấm Confirm (như scale/restart), drain luôn gõ `drain`, drain kèm option
   force/emptyDir gõ `force drain`, không có option bỏ gõ? **Đề xuất: đúng như vậy** (drain có hiệu ứng lên mọi pod trên node).
2. Ngân sách drain mặc định `300 s`, tối đa `1800 s` (option `timeoutSecs`)? **Đề xuất: giữ 300 / 1800.**
3. Có chờ pod terminate xong (poll tới 404) trước khi báo "Completed"? **Đề xuất: không ở v1** (báo evicted khi 201); thêm bước chờ ở follow-up nếu user cần.
4. Trần pod của drain: `200` pod/node, vượt thì từ chối và gợi ý dùng `kubectl drain`? **Đề xuất: 200**, tăng sau khi có dữ liệu thực tế.
5. Có mở rộng Scale cho `v1/replicationcontrollers` và CRD có `/scale`? **Đề xuất: hoãn** (phá test CS-12 đóng băng `SCALABLE: [_;3]`; làm change riêng cùng CS-13a discovery).
6. `ticket store` của drain: **sao chép ngữ nghĩa ràng buộc** của `MutationSession` (đề xuất v1, không đụng code đã security-review) hay **trích store chung** ngay (refactor `mutation.rs` đã đóng băng)? **Đề xuất: sao chép trong 22-3, trích store chung ở follow-up có Fable review.**
7. Rollout status/history cho agent (đọc, không ghi) khi CS-20 hồi sinh: để `agentAllowed: false` cho tới khi CS-19/20 chốt? **Đề xuất: giữ `false`.**
8. CLI-first cho `k8x rollout status|history` (chỉ đọc, an toàn nhất) ở một change sau? **Đề xuất: có, sau CS-22.**
