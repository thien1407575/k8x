# CS-H1 — Tasks (response hardening)

> Gate (DECISIONS #28): **trước H1a** cần `feature.md` + `design-review.md` `VERDICT: APPROVED` khớp SHA (mọi change còn code đều cần `feature.md`); **trước H1b** (chạm `ui/`) cần thêm `ui-ux.md` + `design-review.md` APPROVED lại khớp SHA mới. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.
>
> Thứ tự: **H1a → H1b** trên cùng branch `ai/oc/cs-h1-response-hardening`; mỗi bước một commit `[green]` riêng. Hai bước có file chung (`table.rs`, `events.rs`, `discovery.rs`) — H1b chỉ sửa phần ghi ở dòng của nó.

```
export CARGO_TARGET_DIR=C:/Users/tutat/workspace/k8x-wt/.cargo-target CARGO_BUILD_JOBS=4
```

## H1a — mục 1, 2, 6B (+ CS-17 L1–L3)

### Allowed files (exact)

Rust (Zone B):
- `crates/k8x-kube/src/error.rs` — thân `status_reason_token` (bỏ STUB), `map_kube_error` (dùng token; `SerdeError`/`FromUtf8` ⇒ `invalid response` tĩnh); giữ chữ ký + `MAX_STATUS_REASON_LEN`; được thêm test trong `mod tests` (không sửa test cũ)
- `crates/k8x-kube/src/metrics.rs` — decode bounded `items`/`containers` (set `containers_truncated`), `usage` hẹp (được đổi kiểu field `ContainerMetrics.usage`), L1/L2/L3 trong `sample_state`/`pod_usage_of`/`usage_summary_of`, sửa module doc + comment `decode_capped`; giữ mọi kiểu wire, hằng số, chữ ký pub
- `crates/k8x-kube/src/table.rs` — thân `impl Deserialize for TableCell` (bỏ STUB), `RawRow.cells` dùng `TableCell`, visitor số cho `priority`/`remaining_item_count` (bỏ `Value` khỏi `Raw*`), nhánh 410 dùng `status_reason_token` (rỗng/không hợp lệ ⇒ `"Expired"`), sửa module doc §list/§parse; giữ `cell_text`, `sanitize_text` pub
- `crates/k8x-kube/src/discovery.rs` — **chỉ** phần streaming parse (struct entry hẹp lenient, bỏ mọi `Value`, kind 2 lượt hoặc tương đương, đệm hẹp có trần) + sửa module doc "Bounded reads only"; KHÔNG sửa `DiscoveryCache` (H1b), `fetch_capped` chỉ sửa comment
- `crates/k8x-kube/src/events.rs` — **chỉ** phần decode (`RawEventList`/`BoundedEvents` → item hẹp → `Event` tối giản) + comment sai; KHÔNG sửa `sanitize_event_text` (H1b), `events_of` giữ nguyên
- `crates/k8x-kube/src/logs.rs` — **chỉ** nhánh 401/403 trong mapping lỗi (dùng `status_reason_token`)
- `crates/k8x-kube/src/log_stream.rs`, `crates/k8x-kube/src/describe.rs` — **chỉ comment** nếu có câu sai về body lỗi (không đổi code)

### Steps

- [x] 0. Planner: acceptance tests + stub (đỏ) + docs — commit `[red]`
- [ ] 1. Design gate: `feature.md` (OpenCode) → Claude `design-review.md` APPROVED (H1a)
- [ ] 2. §1 `error.rs` + `table.rs` 410 + `logs.rs` → `cargo nextest run -p k8x-kube --locked -E 'binary(response_hardening) and (test(reason) or test(decode_errors) or test(table_gone))'`
- [ ] 3. §2 metrics + L1–L3 → `cargo nextest run -p k8x-kube --locked -E 'binary(response_hardening) and (test(metrics_) or test(/^l[123]_/) or test(regression_l1) or test(regression_slow_metrics))' -E 'binary(pod_metrics)'`
- [ ] 4. §2 table → `cargo nextest run -p k8x-kube --locked -E 'binary(response_hardening) and test(table)' -E 'binary(resource_table)'`
- [ ] 5. §2 discovery → `cargo nextest run -p k8x-kube --locked -E 'binary(response_hardening) and test(discovery)' -E 'binary(discovery)'`
- [ ] 6. §2 events → `cargo nextest run -p k8x-kube --locked -E 'binary(response_hardening) and test(events)' -E 'binary(pod_events)'`
- [ ] 7. 6B: sửa comment/doc module (danh sách ở design.md §2 cuối) — `git grep -n "never a .Value. tree\|Bounded reads only\|Nothing here reaches" crates/k8x-kube/src` không còn câu sai
- [ ] 8. `just check` (H1a: 14 test đỏ của §1/§2/metrics L1–L3 phải xanh; còn đúng **6 đỏ** thuộc H1b: `shared_sanitizer_*`, `describe_table_and_events_*`, `forced_discovery_refresh_*` + 3 test `echo.rs` — ghi rõ trong commit; `just check` đỏ ở H1a là dự kiến chỉ vì 6 test đó) · `BASE_REF=ai/cc/p1-integration just guard` · commit `fix(cs-h1a): … [green]`

### DoD H1a
- Mọi test §1, §2, metrics L1–L3 trong `response_hardening.rs` xanh; mọi test cũ xanh **không sửa**; `error_body_cap.rs` vẫn ignored.
- `git grep -n "serde_json::Value\|k8s_openapi::serde_json::Value" crates/k8x-kube/src/{discovery,events,metrics}.rs` rỗng; trong `table.rs` chỉ còn ở `cell_text` (pub) — không trong `Raw*`/`TableCell`.
- Không dependency mới (`git diff --exit-code Cargo.toml Cargo.lock crates/*/Cargo.toml`); không `unwrap`/`expect`/`panic!`/`unsafe`/`tracing` mới trong `src`.
- `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` (không đổi wire).

## H1b — mục 3, 4, 5 (phần còn lại)

### Allowed files (exact)

Rust (Zone B):
- `crates/k8x-kube/src/sanitize.rs` — thân `neutralize_char` (bỏ STUB, đủ tập design §3); giữ chữ ký/hằng số
- `crates/k8x-kube/src/describe.rs` — **chỉ** `sanitize_text` + `is_bidi_mark` (uỷ quyền `crate::sanitize::neutralize_char`; giữ cap/marker) + module doc dòng 11–12
- `crates/k8x-kube/src/table.rs` — **chỉ** `sanitize_text` + `is_dangerous_control` (uỷ quyền) + module doc §sanitize
- `crates/k8x-kube/src/events.rs` — **chỉ** `sanitize_event_text` (bước 1–3: uỷ quyền, giữ mask URL + cap) + module doc dòng 10–16; tuỳ chọn `invalid_name` dùng `k8x_core::echo::escaped_preview`
- `crates/k8x-kube/src/discovery.rs` — **chỉ** `DiscoveryCache` (field private mới + thân `try_force_refresh`; giữ chữ ký) 
- `crates/k8x-core/src/echo.rs` — thân `escaped_preview`, `not_connected_message` (bỏ STUB)
- `crates/k8x-app/src/commands.rs`, `crates/k8x-app/src/logs.rs`, `crates/k8x-app/src/metrics.rs`, `crates/k8x-app/src/discovery.rs`, `crates/k8x-app/src/inspect.rs` — **chỉ** các message "not connected" ⇒ `k8x_core::echo::not_connected_message`; `metrics.rs::echo` / `inspect.rs::preview` ⇒ `escaped_preview` (xoá bản sao); `discovery.rs`: `discovery_for`/`resource_list_table` dùng `try_force_refresh` theo design §5 (giữ chữ ký command, module doc cập nhật)

UI (Zone C):
- `ui/src/lib/logs/text.ts` — `isReplacedControl` + vòng quét (cặp surrogate ⇒ một U+FFFD) + header doc; giữ export
- `ui/src/lib/metrics/usage.ts` — **chỉ** constructor `RefreshGate` (`Number.isFinite`) + header doc
- `ui/src/components/inspector/InspectorEvents.tsx` — gộp reload khi đang chờ (design §5) + header doc; giữ props/testid/copy

Docs: `openspec/changes/cs-h1-response-hardening/**` trừ `design.md` và phần Allowed/READ-ONLY/FORBIDDEN của file này (evidence, tick DoD).

### Steps

- [ ] 9. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED (H1b)
- [ ] 10. §3 Rust → `cargo nextest run -p k8x-kube --locked -E 'binary(response_hardening) and (test(sanitizer) or test(character_policy))' -E 'binary(describe) | binary(describe_hardening) | binary(resource_table) | binary(pod_events)'`
- [ ] 11. §4 → `cargo nextest run -p k8x-core --locked -E 'binary(echo)'`; call site `k8x-app` → `cargo clippy --workspace --all-targets --locked -- -D warnings`
- [ ] 12. §5 throttle → `cargo nextest run -p k8x-kube --locked -E 'test(forced_discovery_refresh) | binary(discovery)'`
- [ ] 13. UI → `pnpm -C ui exec vitest run src/lib/logs src/lib/metrics src/lib/inspect src/components/inspector` (mọi test cũ xanh **không sửa**)
- [ ] 14. `just check` · `just ui-check` · `BASE_REF=ai/cc/p1-integration just guard` · `just kind-up && just it "-E 'binary(response_hardening) | binary(pod_metrics) | binary(resource_table) | binary(discovery) | binary(pod_events)'"`
- [ ] 15. `security-reviewer` (Claude — implementer không tự chạy)
- [ ] 16. Evidence `evidence/EVD-cs-h1-*.txt` (log thật mọi gate; UI: ảnh Inspector với event chứa tag chars/ZWJ trong mock — hoặc "manual check needed" + quy trình như CS-08b)

### DoD H1b
- Mọi test đỏ của change xanh (Rust 20, UI 40); mọi test cũ xanh không sửa; `error_body_cap.rs` vẫn ignored (trừ khi maintainer duyệt 6A — xem dưới).
- Không còn `format!("cluster \`{…}\` is not connected"…)` thô trong `crates/k8x-app/src` (`git grep -n "is not connected" crates/k8x-app/src` chỉ còn doc comment).
- Không dependency mới; không `unwrap`/`expect`/`panic!`/`unsafe`; không `dangerouslySetInnerHTML`; bindings không drift.

## Verification (cả hai bước)

```
just check
just ui-check
BASE_REF=ai/cc/p1-integration just guard
cargo nextest run --workspace --locked -E 'binary(response_hardening) | binary(echo)'
pnpm -C ui exec vitest run src/lib/logs/text.invisible.test.ts src/lib/metrics/usage.hardening.test.ts src/components/inspector/InspectorEvents.inflight.test.tsx
```

## Nếu maintainer duyệt 6A (bước tuỳ chọn, sau H1b)

- Allowed thêm: `crates/k8x-kube/Cargo.toml` (một dòng `http-body = { workspace = true }` hoặc như maintainer chỉ định), `Cargo.toml` (workspace dep), `Cargo.lock` (không crate mới), `crates/k8x-kube/src/discovery.rs::fetch_capped` + helper dùng chung, `metrics.rs::decode_capped`, `events.rs` (đường đọc), `crates/k8x-kube/tests/error_body_cap.rs` — **chỉ** xoá 4 dòng `#[ignore = …]` trong cùng commit.
- Lệnh: `cargo nextest run -p k8x-kube --locked -E 'binary(error_body_cap)'` (4/4) + `just check` + `cargo deny check`.

## READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn)

- `crates/k8x-kube/tests/response_hardening.rs`, `crates/k8x-kube/tests/error_body_cap.rs`, `crates/k8x-core/tests/echo.rs`
- `ui/src/lib/logs/text.invisible.test.ts`, `ui/src/lib/metrics/usage.hardening.test.ts`, `ui/src/components/inspector/InspectorEvents.inflight.test.tsx`
- Mọi test cũ: `crates/*/tests/*.rs`, `mod tests` trong `crates/*/src` (được **thêm** test mới trong `mod tests`, không sửa test cũ), `ui/src/**/*.test.ts(x)`
- `crates/k8x-kube/src/lib.rs`, `crates/k8x-core/src/lib.rs` (planner đã thêm `sanitize` / `echo`)

## FORBIDDEN

Zone A (`crates/k8x-kube/src/{auth,kubeconfig}/**`, `crates/k8x-kube/src/client.rs`, `crates/k8x-core/src/redact.rs`, mọi `*redact*`, `crates/k8x-app/capabilities/**`, `crates/k8x-app/tauri.conf.json`, `docs/agent/**`, `zones.toml`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`); mọi dependency mới (crate/npm) khi maintainer chưa duyệt 6A; `cargo generate-lockfile`; đổi kiểu wire/specta hoặc `bindings.ts`; `Api::get`/`Api::list`/`Client::request`/`request_text` mới; `tracing` body/tên/selector; `#[allow(...)]`/`eslint-disable`/`.skip`/`#[ignore]` mới; `dangerouslySetInnerHTML`; sửa `InspectorView.tsx` (in-flight cap nằm trong `InspectorEvents`); CS-17 Bước B / CS-13a-2 (UI caller).
