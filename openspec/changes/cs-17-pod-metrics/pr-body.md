## Tóm tắt

CS-17 Bước A — pod resource usage qua metrics-server (UXR-30, DECISIONS #30): backend
`k8x-kube::metrics` (client metrics.k8s.io read-only, body có trần, parser Quantity số nguyên)
+ 2 command `k8x-app` (`resource_pod_usage`, `resource_pod_usage_list`) + helper UI thuần
(`lib/metrics/usage.ts`, `RefreshGate`) + adapter `api.podUsage/podUsageList` (mock/Tauri).
Bước B (inspector + cột bảng) chờ CS-08a merge — KHÔNG nằm trong PR này.
OpenSpec change: `openspec/changes/cs-17-pod-metrics/`.

## AI disclosure
- Tool: OpenCode
- Model: bailian-cli/qwen4-max-preview
- OpenSpec change: cs-17-pod-metrics
- Escalation: 2 lần dừng đúng luật rồi architect ruling — (1) kube5 default retry vs test 503
  (`BLOCKED-kube5-default-retry.md`, ruling 6ba9271 + fix base 5510717); (2) copy `reasonLabel("forbidden")`
  chứa `8` của `k8s` vs test "no digits" (`BLOCKED-reasonlabel-no-digits.md`, ruling spec-owner 2cf76e8).
  Security-reviewer (subagent, persona `.claude/agents/security-reviewer.md`): 1 MEDIUM → đã sửa (d3829c1),
  review xác minh VERDICT: PASS.

## Zone
- [ ] A (auth, kubeconfig, policy/approval, redaction, store/audit, MCP HTTP, Tauri capabilities, CI, cấu hình agent)
- [x] B (domain crate khác)
- [x] C (UI, CLI output, docs, test, xtask)
<!-- Implementer là model giá rẻ (branch ai/oc/*) thì KHÔNG được tick A. -->

## Checklist
- [x] `just check` xanh (dán output rút gọn bên dưới)
- [x] `just guard` không có finding (hoặc đã giải thích + cần label `integrity-ack`)
- [x] Không thêm dependency (hoặc đã giải thích lý do + người duyệt)
- [x] Không `unwrap`/`expect`/`unsafe` mới ở production path
- [x] Không log body/header auth/token/Secret
- [x] Dữ liệu từ cluster/MCP/LLM/IPC được coi là untrusted (validate, giới hạn kích thước, escape khi render)
- [x] Zone A/B: có mini threat model trong `design.md` + security acceptance test
- [x] Đã chạy subagent `security-reviewer` (Zone A/B)

## Evidence (PRINCIPLES §C)
- EVD-cs-17-1: `openspec/changes/cs-17-pod-metrics/evidence/EVD-cs-17-1.txt` — log thật
  `just check` (286/286) + `just ui-check` (458/458) + `BASE_REF=ai/cc/p1-integration just guard`
  (zoneA=0, test-integrity OK) + `just it "-E 'binary(pod_metrics)'"` 32/32 trên kind k8x-test
  (e2e coredns chạy thật, K8X_E2E=1; kind không metrics-server ⇒ nhánh unavailable).
  EVD-cs-17-2/3 (ảnh inspector/bảng) thuộc Bước B.

## Kết quả kiểm tra
```
$ just check                                   # HEAD d3829c1
Summary [4.300s] 286 tests run: 286 passed (1 leaky), 0 skipped
advisories ok, bans ok, licenses ok, sources ok

$ just ui-check
Test Files  49 passed (49) · Tests  458 passed (458)

$ BASE_REF=ai/cc/p1-integration just guard
zone-guard: branch=ai/oc/cs-17-pod-metrics base=ai/cc/p1-integration changed=24 zoneA=0 zoneB=6
test-integrity: OK

$ just it "-E 'binary(pod_metrics)'"           # kind k8x-test, K8X_E2E=1
PASS e2e_coredns_usage_has_spec_requests_and_a_labelled_sample_state
Summary [0.674s] 32 tests run: 32 passed, 0 skipped

$ git diff --exit-code ui/src/lib/bindings.ts  # BINDINGS-NO-DRIFT
```

Ghi chú cho người duyệt:
- Acceptance tests KHÔNG sửa (diff tests = pure additions của planner + 2 ruling spec-owner/architect).
- Security M1 (unchecked u128 rounding add, `parse_window_secs`) sửa ở d3829c1;
  planner follow-up: regression test PoC `"340282366920938463463374607431768ms"` → `None`.
- `ipc-contract.md` §17 khớp shape thực tế (đã đối chiếu — không lệch).
