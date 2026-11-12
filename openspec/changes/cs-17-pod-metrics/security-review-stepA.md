# CS-17 Bước A — security-reviewer record (tasks.md bước 9)

Date: 2026-11-13 · Reviewer: security-reviewer persona (`.claude/agents/security-reviewer.md`),
chạy read-only qua subagent (3 phiên: 2 review đầy đủ độc lập + 1 xác minh sau sửa).
Scope: `git diff ai/cc/p1-integration...HEAD` · zone-guard: zoneA=0, zoneB=6 · 0 manifest đổi.

## Findings (2 review đầy đủ độc lập — trùng khớp)

### MEDIUM — M1: unchecked u128 add trong `parse_window_secs` → ĐÃ SỬA (commit d3829c1)

- `crates/k8x-kube/src/metrics.rs:414` (trước sửa): `let secs = (nanos + 500_000_000) / 1_000_000_000;`
  — phép toán duy nhất không checked trong toàn bộ arithmetic của module.
- Khai thác: metrics-server độc/compromised (untrusted theo threat model) trả `window =
  "340282366920938463463374607431768ms"` trong response 200 hợp lệ: mantissa × 10⁶ =
  `u128::MAX − 211455` lọt mọi checked_mul; `nanos + 5·10⁸` tràn → **panic** ở debug
  (overflow-checks on, DoS command handler, RefreshGate kẹt busy) / wrap thành
  `windowSecs = Some(0)` ở release. Vi phạm frozen rule "không panic với mọi input".
- Sửa (đúng đề xuất reviewer): `let secs = nanos.checked_add(500_000_000)? / 1_000_000_000;`
  → overflow trả `None`. Không đổi hành vi input hợp lệ (tràn implies ~3.4e29 s ≫ u32::MAX,
  vốn đã phải `None` ở bước `u32::try_from`).
- Xác minh sau sửa (phiên review thứ 3, VERDICT: PASS): PoC re-check bằng tay; quét lại
  `parse_window_secs` / `parse_cpu_millis` / `parse_memory_bytes` / `percent_of` + U192 —
  không còn phép toán unchecked nào trên giá trị untrusted; `git show --stat d3829c1` = 1 file
  +3/−1; acceptance tests không bị sửa (diff tests = pure additions của planner + ruling spec-owner).
- **Planner follow-up (không phải finding):** thêm regression test cho PoC string
  `"340282366920938463463374607431768ms"` → `parse_window_secs == None` (acceptance tests
  frozen với implementer — không tự thêm được).

### LOW — L1: `NotFound` echo `clusterId` unescaped (≤253 ký tự) — CHẤP NHẬN, không sửa

- `crates/k8x-app/src/metrics.rs:187`: `cluster \`{cluster_id}\` is not connected`.
- Message **frozen trong design.md**; giống hệt 8 call site có sẵn (`commands.rs`, `logs.rs`)
  — không phải regression. React text-only chặn markup; rủi ro còn lại là visual (bidi/ANSI),
  input của chính caller. Sửa = đổi message frozen + lệch pattern toàn app → ngoài scope Bước A.
  Đề xuất defense-in-depth (dùng `preview()` như `inspect.rs`) ghi nhận làm follow-up đồng bộ.

### LOW — L2: kube đọc error body không trần + log `debug`/`warn` — residual đã chấp nhận

- `handle_api_errors` (kube-internal) + `Api::get` cho Pod spec: đã ghi trong design.md
  threat model (hàng 4–5) + Q5 follow-up; timeout 10 s bao toàn bộ; precedent CS-08a/CS-15.
  Không hành động trong change này.

## Checklist đã kiểm (cả 2 review — sạch ngoài M1)

- Không `unwrap`/`expect`/`panic!`/`unsafe`/`todo!`/`#[allow]` mới/tracing trong 2 file src mới;
  `f64` chỉ trong `#[specta(type)]` (wire vẫn số nguyên chính xác, test 8 GiB).
- Path injection: DNS-1123 label/subdomain validate **trước mọi request** ở cả 2 tầng
  (`fetch_pod_metrics` pub tự re-validate); test 0-request với `default/secrets?`,
  `web-1/../../secrets`, `*`, `web..1`. Selector: boundary (trống/>4096 B/control) +
  `validate_selector`, URL-encoded vào query (test `app%3Dweb`).
- Trần: `request_stream` + `take(cap+1)` 256 KiB/8 MiB (TooLarge tested); ≤2000 item +
  truncated; ≤64 hàng + truncated; quantity ≤64 B; timeout 10 s bao send + đọc body
  (test server treo 300 ms). Không `Client::request`/`request_text`/`Api::<PodMetrics>`.
- Không leak server text: phân loại chỉ `Status.code`/`details.group`; hint `&'static str`;
  MARKER trong 403/404/garbage/list-403 không xuất hiện trong wire JSON (tests).
- NotFound không auto-connect; clone Arc nhả lock trước network; Invalid echo ≤64 ký tự
  `escape_default` (ANSI test). Timestamp RFC3339, age ≥0, >300 s stale, future → 0.
- Tauri §4.3: không capability/tauri.conf.json mới; command đăng ký như `cluster_server_version`
  (không task/event/state); mock flag chỉ "1"/"true"; fixture `Object.hasOwn` + structuredClone;
  `usage.ts` text-only, prototype-safe; RefreshGate sàn 15 s/1 s, 1 in-flight, dispose;
  không `dangerouslySetInnerHTML` (Bước A không render DOM).
- Security acceptance tests: pod_metrics.rs 32 (0-request, caps, garbage, marker, timeout,
  GET-only, e2e gate) + wire_metrics.rs 9 (validation order, echo cap, wire shape).
- Không dependency mới (manifest diff rỗng); bindings.ts chỉ regen additive.

## Kết luận

- Review đầy đủ: VERDICT FAIL (1 MEDIUM) → sửa M1 (d3829c1) → review xác minh: **VERDICT: PASS**
  (không finding mới; L1/L2 accepted residuals). DoD "security-reviewer đã chạy, finding
  HIGH/MEDIUM đã sửa": ĐẠT.
- Gates sau sửa (HEAD d3829c1): `just check` 286/286 · `just ui-check` 458/458 ·
  `BASE_REF=ai/cc/p1-integration just guard` zoneA=0/test-integrity OK ·
  `just it "-E 'binary(pod_metrics)'"` 32/32 trên kind — xem `evidence/EVD-cs-17-1.txt`.
