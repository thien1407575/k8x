# BLOCKED — CS-17 Bước A: `reasonLabel("forbidden")` copy vs test "no digits" (spec conflict)

Date: 2026-11-13 · Implementer: opencode/qwen4-max-preview · Branch `ai/oc/cs-17-pod-metrics`
Stop rule applied: **spec mâu thuẫn → DỪNG, không lách** (task rule 7; 00-rules: không sửa acceptance test; 01-workflow: blocking spec issue → replan, implementer không "fix").

## Mâu thuẫn (chứng minh được, không implementation nào thoả mãn cả hai)

Hai acceptance test frozen trong `ui/src/lib/metrics/usage.test.ts` (READ-ONLY):

1. **Dòng 116** — `reasonLabel > pins the user-facing copy of the main reasons`:
   ```ts
   expect(reasonLabel("forbidden")).toBe("no permission for metrics.k8s.io");
   ```
2. **Dòng 121–128** — `reasonLabel > gives every reason a distinct non-empty label without digits`:
   ```ts
   const labels = ALL.map((r) => reasonLabel(r)); // ALL gồm "forbidden"
   ...
   expect(l).not.toMatch(/\d/);
   ```

Chuỗi `"no permission for metrics.k8s.io"` chứa chữ số **`8`** (trong `k8s`) ⇒ khớp `/\d/`.
Test 1 bắt buộc đúng chuỗi đó; test 2 cấm mọi chữ số trong chuỗi đó. **Không tồn tại giá trị
`reasonLabel("forbidden")` thoả mãn cả hai.**

Mâu thuẫn nằm trong chính spec đã duyệt (không phải lỗi implement):
- `specs/pod-usage/spec.md:30` — `—` with "no permission for metrics.k8s.io"
- `feature.md` B34 (dòng 73) — pin verbatim copy đó **đồng thời** "all 10 labels distinct, >5 chars, no digits"
- `design.md` §TypeScript (bảng reasonLabel) — `forbidden` → `no permission for metrics.k8s.io`
- `ui-ux.md:100` + `:112` — cùng copy + "All labels … **no digits** (pinned)"
- `design-review.md` gate A APPROVED không phát hiện mâu thuẫn này.

## Trạng thái hiện tại (đo thật, sau rebase lên `5510717`)

Đã xong và xanh (commit WIP giữ nguyên hiện trạng, không sửa test):
- Bước 1: gate A APPROVED (SHA carried qua 2 lần rebase).
- Bước 2–3: `k8x-kube/src/metrics.rs` đầy đủ (WIP cũ `ac10e98`, escalation kube5-retry đã RESOLVED) —
  `cargo nextest run -p k8x-kube --locked -E 'binary(pod_metrics)'` → **32/32 xanh**.
- Bước 4: `k8x-app/src/metrics.rs` validate + 2 command (private DNS-1123 mirror, echo ≤64 escape_default,
  clone Arc nhả lock, NotFound không auto-connect, default-namespace fallback) —
  `cargo nextest run -p k8x-core --locked -E 'binary(wire_metrics)'` → **9/9 xanh**;
  `cargo clippy --workspace --all-targets --locked -- -D warnings` → sạch.
- Bước 5: `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` → **BINDINGS-NO-DRIFT OK**.
- Bước 6 (dở): `ui/src/lib/metrics/usage.ts` implement đầy đủ (format/reason/sample/cell/index/RefreshGate) —
  `vitest run src/lib/metrics` → **22/23 xanh**; test đỏ duy nhất là mâu thuẫn trên.
- `just check` → **PASS** (fmt + clippy + nextest **286/286** + cargo-deny).
- `just ui-check` → tsc + eslint PASS; vitest **451/458**: 1 đỏ = mâu thuẫn trên; 6 đỏ = `api.metrics.test.ts`
  (adapter còn stub — bước 7 CHƯA bắt đầu vì tasks.md yêu cầu "mỗi layer xanh riêng trước khi sang layer sau").
- `BASE_REF=ai/cc/p1-integration just guard` → zoneA=0, test-integrity **OK** (0 manifest đổi).

Chưa làm (dừng đúng chỗ): bước 7 (adapter `api.podUsage/podUsageList`), 8 (integration `just it`),
9 (security-reviewer), 10 (EVD-cs-17-1). Không commit `[green]` vì UI chưa thể xanh toàn bộ.

## Vì sao không sửa được trong Allowed files

- Cả hai test đều READ-ONLY (tasks.md §READ-ONLY; test-integrity chặn). Không `#[ignore]`/`.skip`/nới lỏng.
- Copy `forbidden` bị pin ở cả spec.md/feature.md/design.md/ui-ux.md — đổi copy = sửa spec đã duyệt
  (design.md không thuộc Allowed files; feature/ui-ux thuộc designer; design-review thuộc Claude).
- Không có cách implement trung thực nào khác: mọi hàm thuần, không state, không phân biệt caller.

## Đề xuất cho planner / architect (chọn 1, commit `[red]`/ruling riêng như vụ `conn_for` 6ba9271)

1. **Đổi copy `forbidden`** bỏ chữ số, ví dụ `"no permission for the metrics API"` — phải sửa đồng bộ:
   acceptance test dòng 116, spec.md:30, feature.md B34 + bảng, design.md bảng reasonLabel, ui-ux.md:100
   (hint vẫn giữ `metrics.k8s.io` + `RBAC` — hint không bị ràng buộc "no digits").
2. **Nới test "no digits"** thành "no digits except the API group name" (hoặc bỏ ràng buộc digits) —
   sửa acceptance test dòng 126 + feature.md B34 + ui-ux.md:112/204.
Phương án 1 giữ được invariant "đọc to không mơ hồ" của ui-ux.md §a11y; phương án 2 giữ copy đã pin.
Architect quyết định; implementer không tự chọn.

Sau khi ruling lands: phần còn lại (bước 7–10) làm tiếp được ngay — usage.ts hiện tại dự kiến xanh
23/23 với phương án 1 chỉ bằng cách đổi 1 chuỗi trong `REASON_LABELS` (hoặc không đổi gì với phương án 2).

## Lệnh đã chạy (output thật)

```
$ cargo nextest run -p k8x-kube --locked -E 'binary(pod_metrics)'
Summary [0.685s] 32 tests run: 32 passed, 0 skipped

$ cargo nextest run -p k8x-core --locked -E 'binary(wire_metrics)'
Summary [0.180s] 9 tests run: 9 passed, 0 skipped

$ just check
cargo fmt --all --check / clippy -D warnings / nextest / cargo deny  → PASS
Summary [3.947s] 286 tests run: 286 passed (1 leaky), 0 skipped
advisories ok, bans ok, licenses ok, sources ok

$ just ui-check
tsc --noEmit → PASS; eslint → PASS; vitest:
Test Files  2 failed | 47 passed (49)
     Tests  7 failed | 451 passed (458)
  FAIL usage.test.ts > reasonLabel > gives every reason a distinct non-empty label without digits
    AssertionError: expected 'no permission for metrics.k8s.io' not to match /\d/
  (6 FAIL còn lại = api.metrics.test.ts — adapter stub, bước 7 chưa bắt đầu)

$ BASE_REF=ai/cc/p1-integration just guard
zone-guard: branch=ai/oc/cs-17-pod-metrics base=ai/cc/p1-integration changed=23 zoneA=0 zoneB=6
test-integrity: OK
```

## RESOLVED (Claude, architect, 2026-11-13)

Ruling: the "no digits" rule targets numeric codes (e.g. `http 403`) in labels; the API group NAME `metrics.k8s.io` is legitimate and stays pinned verbatim for `forbidden`. The no-digits assertion now ignores that token (spec-owner ruling commit on `usage.test.ts`). Continue Step A.
