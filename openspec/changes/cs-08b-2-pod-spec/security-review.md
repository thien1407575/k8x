# cs-08b-2-pod-spec — Security review (security-reviewer subagent, 2026-11-13)

Scope: `git diff 26c8a77...HEAD`. 28 files changed: zoneA=0, zoneB=7 (`crates/k8x-app/src/{inspect.rs,lib.rs}`, `crates/k8x-kube/src/{pod_spec.rs,lib.rs}`, and 3 test files). No change to dependencies, capabilities or the tauri config.

**SECURITY VERDICT: APPROVE.** No Critical, High or Medium findings.

## Checked with no finding

- Allow-list `Raw*` decode:
  - No `serde_json::Value` and no full `Pod` decode in production.
  - Exec probes keep only the basename of argv[0]. httpGet keeps header names only, and the path is cut at `?`/`#` on the raw string.
  - CSI `volumeAttributes` and Secret/ConfigMap `items` are never decoded.
- Bounds:
  - `BoundedVec` stops collecting at the cap and drains the rest; it never collects first and truncates afterwards.
  - `fetch_capped` limits success bodies to 4 MiB and error bodies to 64 KiB.
  - A single 10 s timeout covers send, body read and decode.
- Request path:
  - Names are validated twice (DNS-1123) before the path is built.
  - One `Request::get`; no `Api::get` and no `Client::request`.
  - The connection lock is released before the await; there is no auto-connect.
- Errors are static: `status_from_capped_body` always empties `message`.
- `unsafe` appears only in the test counting allocator. Every block has a `// SAFETY:` comment, as DECISIONS #31 allows; the 10 test-integrity hits need `integrity-ack`.
- UI renders text nodes only, through `displayText`. Copy-name copies the pod name from `activity.target`, never from cluster data. No `console` calls.

## LOW (non-blocking follow-ups)

- **LOW-1:** `pod_spec.rs` `opt_host` (≈1050). A probe `host` without a scheme, such as `user:pass@h`, keeps its userinfo, because `mask_url_userinfo` only handles `scheme://`.
  - Fix: if the raw string contains `@`, mask everything before the last `@`.
  - Add schemeless httpGet and tcpSocket MARKER tests.
- **LOW-2:** `pod_spec.rs` `RawVolumeVisitor` (≈784) uses `next_key::<&str>()`. A key containing an escape fails the whole decode with "invalid pod response". This fails closed and is not reachable from a real API server.
  - Fix: decode keys as `Cow<str>` or a field-identifier enum.
- **Optional:** add `flexVolume.secretRef`, configMap `items`, `env.valueFrom`/`envFrom` and the SA token `path` to the poison fixture.
