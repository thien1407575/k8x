# CS-H1c — Tasks (trần body lỗi 6A + đo khuếch đại + follow-up CS-H1)

> Gate (DECISIONS #28): **trước H1c-1** cần `feature.md` + `design-review.md` `VERDICT: APPROVED` khớp SHA; **trước H1c-4** (chạm `ui/`) cần thêm `ui-ux.md` + APPROVED lại. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG tạo/sửa `design-review.md`.
>
> Thứ tự **H1c-1 → H1c-2 → H1c-3 → H1c-4**, mỗi bước một commit `fix(cs-h1c-N): … [green]`. Không chạy song song (file chung).

```
export CARGO_TARGET_DIR=C:/Users/tutat/workspace/k8x-wt/.cargo-target CARGO_BUILD_JOBS=4
```

## Đỏ dự kiến còn lại sau mỗi bước (KHÔNG tính vào luật "2 lần CI đỏ")

`just check` / CI chạy toàn bộ suite nên vẫn đỏ tới hết H1c-3 (Rust) và H1c-4 (UI). Mỗi commit `[green]` PHẢI trích danh sách đỏ còn lại của bước đó; **không** được làm xanh sớm test của bước sau, và một test đỏ ngoài danh sách = lỗi thật.

| Sau bước | Rust đỏ còn lại | UI đỏ còn lại |
|---|---|---|
| `[red]` (planner) | 20 = 12 của hàng H1c-1 + `error_body_cap::{metrics,table,discovery,events}_error_body_is_capped_not_awaited`, `error_body_cap::{status_body_over_the_cap_is_classified_by_the_http_status_alone, body_code_never_overrides_the_http_status, metrics_details_over_the_cap_are_never_decoded}`, `alloc_amplification::error_body_of_64_mib_is_never_buffered` | 3 |
| H1c-1 | 12: `alloc_amplification::{sanitize_capped_allocates_only_its_output, event_text_is_capped_before_it_is_sanitized, table_c1_heavy_string_cell_is_capped_before_it_is_sanitized, table_c1_heavy_row_name_costs_at_most_its_own_copy, metrics_list_containers_share_one_budget}`, `h1c_followups::{metrics_list_container_budget_is_shared_across_items, metrics_usage_list_over_the_container_budget_is_truncated}` + 5 của H1c-3 | 3 |
| H1c-2 | 5: `h1c_followups::{service_and_auth_errors_get_a_static_reason, other_transport_summaries_are_sanitized_and_capped, log_request_validation_echoes_names_escaped_and_capped, pod_row_text_fields_go_through_the_shared_sanitizer}`, `echo_connect::hostile_context_names_are_escaped_and_capped` | 3 |
| H1c-3 | 0 | 3: `InspectorEvents.strictmode.test.tsx` (cả 3) |
| H1c-4 | 0 | 0 |

## H1c-1 — 6A: đọc body có trần qua `Client::send` (Sonnet)

### Allowed files (exact)
- `crates/k8x-kube/src/discovery.rs` — **chỉ** `FetchError`/`fetch_capped` (→ v2 + `CappedGet`, design §1; helper private được thêm cạnh nó), 2 lời gọi trong `discover`, module doc §fetch/"Bounded reads"; KHÔNG sửa parse/cache
- `crates/k8x-kube/src/table.rs` — **chỉ** lời gọi `fetch_capped` trong `list_table` + module doc §list
- `crates/k8x-kube/src/metrics.rs` — **chỉ** `fetch_pod_metrics`, `pod_usage_list` (đường đọc), `decode_capped` (viết lại/xoá), imports, module doc §Network (giữ câu về pod spec qua `Api::get`)
- `crates/k8x-kube/src/events.rs` — **chỉ** khối đọc trong `pod_events` + module doc §fetch
- `crates/k8x-kube/src/error.rs` — **chỉ** doc của `MAX_ERROR_BODY_BYTES` nếu cần (giá trị frozen)

### Steps
- [x] 0. Planner: acceptance tests + stub (đỏ) + docs — commit `[red]`
- [x] 1. Design gate (feature.md → design-review.md APPROVED)
- [x] 2. `fetch_capped` v2 + 5 caller → `cargo nextest run -p k8x-kube --locked -E 'binary(error_body_cap) | test(error_body_of_64_mib) | binary(pod_metrics) | binary(resource_table) | binary(discovery) | binary(pod_events) | binary(response_hardening)'`
- [x] 3. `git grep -n "request_stream(" crates/k8x-kube/src/{metrics,table,discovery,events}.rs` rỗng
- [x] 4. `cargo clippy --workspace --all-targets --locked -- -D warnings` · commit `fix(cs-h1c-1): … [green]`

### DoD H1c-1
- `error_body_cap.rs` 12/12 xanh (mỗi test `*_awaited` < 3 s); `alloc_amplification::error_body_of_64_mib_is_never_buffered` xanh; mọi test cũ xanh **không sửa**.
- Không `tracing`/`log` mới; không `unwrap`/`expect`/`panic!`/`unsafe` trong `src`; `message` của `Status` dựng lại luôn rỗng.

## H1c-2 — L5 + L6 (Sonnet)

### Allowed files (exact)
- `crates/k8x-kube/src/sanitize.rs` — thân `sanitize_capped` (bỏ STUB; giữ chữ ký, `CAP_MARKER`), module doc
- `crates/k8x-kube/src/table.rs` — `TableCellVisitor` (visit_str/visit_string/visit_seq/visit_map), `push_capped`, `push_json_string`, `write_seq`, `write_map` (bộ đếm chạy), `parse_table` (name/column dùng `sanitize_capped`), `cap_chars`/`sanitize_text` (được uỷ quyền; giữ pub)
- `crates/k8x-kube/src/events.rs` — **chỉ** `sanitize_event_text` (cửa sổ quét, design §4) + doc của nó
- `crates/k8x-kube/src/describe.rs` — **chỉ** thêm helper `pub(crate)` cạnh `mask_url_userinfo` (che authority mở ở cuối); KHÔNG đổi `mask_url_userinfo`/`sanitize_text`
- `crates/k8x-kube/src/metrics.rs` — **chỉ** decode `PodMetricsList`/`RawPodMetricsList`/`PodMetrics` (seed ngân sách, design §5) + doc; giữ field/hằng số pub

### Steps
- [x] 5. `cargo nextest run -p k8x-kube --locked -E 'binary(alloc_amplification) | binary(h1c_followups) | binary(response_hardening) | binary(resource_table) | binary(pod_events) | binary(pod_metrics) | binary(describe)'` — các test §3/§4/§5 xanh
- [x] 6. clippy · commit `fix(cs-h1c-2): … [green]`

### DoD H1c-2
- `alloc_amplification.rs` 11/11 xanh; `h1c_followups` các test L5/L6 xanh; `regression_table_cell_matches_cell_text_for_every_json_shape` xanh không sửa.
- Không `buf.chars().count()` trong vòng lặp ghi cell (`git grep -n "chars().count()" crates/k8x-kube/src/table.rs` chỉ còn ngoài vòng lặp ghi).

## H1c-3 — L1, L2, L8 (OpenCode)

### Allowed files (exact)
- `crates/k8x-kube/src/error.rs` — **chỉ** `map_kube_error` (nhánh `Service`/`Auth`/`other` + comment, design §7); được **thêm** test trong `mod tests` (không sửa test cũ)
- `crates/k8x-kube/src/logs.rs` — **chỉ** `validate_log_request`
- `crates/k8x-kube/src/resources.rs` — **chỉ** `pod_row` (+ import); giữ hằng số
- `crates/k8x-core/src/echo.rs` — thân `cancelled_connect_message` (bỏ STUB) + module doc
- `crates/k8x-app/src/commands.rs` — **chỉ** closure `cancelled` trong `cluster_connect`

### Steps
- [x] 7. `cargo nextest run --workspace --locked -E 'binary(h1c_followups) | binary(echo_connect) | binary(echo) | binary(logs) | binary(log_stream) | binary(get_pods) | binary(pod_table) | binary(pod_table_hardening) | binary(wire_connect)'`
- [x] 8. `git grep -n "was cancelled" crates/k8x-app/src` chỉ còn doc comment · clippy · commit `fix(cs-h1c-3): … [green]`

### DoD H1c-3
- `h1c_followups.rs` 12/12, `echo_connect.rs` 2/2 xanh; `bindings.ts` không đổi (`just gen-types && git diff --exit-code ui/src/lib/bindings.ts`).

## H1c-4 — L3 UI (OpenCode)

### Allowed files (exact)
- `ui/src/components/inspector/InspectorEvents.tsx` — logic in-flight (design §8) + header doc; giữ props/testid/copy

### Steps
- [x] 9. Design gate UI (`ui-ux.md` + APPROVED lại)
- [x] 10. `pnpm -C ui exec vitest run src/components/inspector` (mọi test cũ xanh không sửa)
- [x] 11. `just check` · `just ui-check` · `BASE_REF=ai/cc/p1-integration just guard` · `just kind-up && just it "-E 'binary(error_body_cap) | binary(pod_metrics) | binary(resource_table) | binary(discovery) | binary(pod_events)'"` · commit `fix(cs-h1c-4): … [green]`
- [ ] 12. `security-reviewer` (Claude — implementer không tự chạy)
- [x] 13. Evidence `evidence/EVD-cs-h1c-*.txt` (design §Evidence plan)

### DoD H1c-4 (cả change)
- Mọi test đỏ của change xanh (Rust 20, UI 3); mọi test cũ xanh không sửa.
- `just check`, `just ui-check` xanh; `just guard` chỉ còn finding dự kiến: `unsafe` trong `crates/k8x-kube/tests/alloc_amplification.rs` (DECISIONS #31) ⇒ `integrity-ack`.
- Không dependency mới (`git diff --exit-code 5094166 -- Cargo.toml Cargo.lock crates/*/Cargo.toml ui/package.json ui/pnpm-lock.yaml`); không `unwrap`/`expect`/`panic!`/`unsafe` trong `src`; không `dangerouslySetInnerHTML`; bindings không drift.

## Verification (cả change)

```
just check
just ui-check
BASE_REF=ai/cc/p1-integration just guard
cargo nextest run --workspace --locked -E 'binary(error_body_cap) | binary(alloc_amplification) | binary(h1c_followups) | binary(echo_connect)'
pnpm -C ui exec vitest run src/components/inspector/InspectorEvents.strictmode.test.tsx
```

## READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn)

- `crates/k8x-kube/tests/error_body_cap.rs`, `crates/k8x-kube/tests/alloc_amplification.rs`, `crates/k8x-kube/tests/h1c_followups.rs`, `crates/k8x-core/tests/echo_connect.rs`, `ui/src/components/inspector/InspectorEvents.strictmode.test.tsx`
- Mọi test cũ: `crates/*/tests/*.rs`, `mod tests` trong `crates/*/src` (được **thêm** test trong `error.rs`), `ui/src/**/*.test.ts(x)`
- Stub đã commit (chữ ký + giá trị hằng số frozen): `error::MAX_ERROR_BODY_BYTES`, `sanitize::{CAP_MARKER, sanitize_capped}`, `metrics::MAX_LIST_SAMPLE_CONTAINERS`, `resources::{MAX_POD_STATUS_CHARS, MAX_POD_TEXT_CHARS}`, `k8x_core::echo::cancelled_connect_message`

## FORBIDDEN

Zone A (`zones.toml`: `crates/k8x-kube/src/{auth,kubeconfig}/**`, `crates/k8x-kube/src/client.rs`, `*redact*`, `docs/agent/**`, …); **mọi thay đổi `Cargo.toml`/`Cargo.lock`/`ui/package.json`** (đã xong ở `5094166`); `http-body-util` hay crate khác; `cargo generate-lockfile`; `unsafe` ngoài file test; `Api::get`/`Api::list`/`request_stream`/`request_text` mới; `tracing`/`log` body/tên/selector; `#[allow(...)]`/`eslint-disable`/`.skip`/`#[ignore]` mới; đổi kiểu wire/specta hoặc `bindings.ts`; sửa `InspectorView.tsx`; đổi `describe::mask_url_userinfo`/`describe::sanitize_text`.
