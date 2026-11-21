# cs-h4-findings — Design

Zones come from `zones.toml` (read-only): `crates/k8x-kube/*` (except `src/client.rs`, `src/auth/*`, `src/kubeconfig/*` = **A**, untouched),
`crates/k8x-helm/*`, `crates/k8x-core/*`, `crates/k8x-app/src/*` = **B**; `ui/src/**` and `openspec/**` = **C**.
No new dependency, no `unsafe`, no `unwrap`/`expect`/`panic!` in production paths, no frozen interface change
(`ui/src/lib/bindings.ts` is not touched: no new command, event, wire field or enum variant).

## 1. Finding register (verified against the code on this branch)

Verdict key: **present** = fixed here; **closed** = already satisfied (evidence given); **residual** = accepted, no code; **OQ** = open question (section 6).

### 1a. Present

| Id | Source | Sev | Zone | Where (current) | Fix | Test |
|---|---|---|---|---|---|---|
| H4-1 | G2-33-2a LOW-1 | LOW | B | `k8x-kube/src/multidoc.rs:1056` `unwrap_or_else(\|\| "default")` in `apply`. `prepare_apply_body` injects the resolved namespace into every namespaced body at dry-run (`manifest.rs:635`), so a body without `metadata.namespace` is a cluster-scoped one; if the CRD turns namespaced before apply, the body is applied into `default` | pass `""` as the fallback: `resolve_target` -> `validate_namespace("")` fails (`resources.rs:140`) -> `InvalidNamespace` -> the item stays `Failed{unresolved}`, zero requests | `k8x-kube/tests/multidoc_h4.rs` [red, verified: fails with `Failed{NotFound}` != `Failed{Unresolved}`] |
| H4-2 | G2-33-2a NIT-1 | NIT | B | `k8x-app/src/multidoc.rs:120` passes the raw `&request`; the session keys the ticket take on `request.cluster_id` (`multidoc.rs:1035`). Identical today (`resolve_cluster` returns the same id) | build `MultiDocApplyRequest { cluster_id: cluster_id.clone(), confirm_id: request.confirm_id }` after `resolve_cluster` and pass that | `k8x-core/tests/h4_findings_guard.rs::h4_2_*` [red lint] |
| H4-3 | G2-33-2b LOW-4 | LOW | B | `k8x-app/src/helm.rs:522-604` `helm_mutation_prepare`: reads (history, manifest), `still_current` check, then `issue`. A reload that runs `stop_window_helm_tickets` after the last read and before `issue` leaves a ticket in a reloaded window (the old page that holds the id is gone; effect = an orphan ticket until TTL, not an exposure) | `HelmSession::epoch(&self, window_label) -> u64` (per-window counter stored INSIDE the existing ticket lock, so `close_window` bumps it and retains in one critical section, and `issue`/`revoke`/`epoch` see a consistent pair; a separate mutex would leave the interleaving close(retain) -> issue -> compare -> close(bump) with a live ticket) and `HelmSession::revoke(&self, owner, conn_id, confirm_id) -> bool` (removes that ticket if it exists and is owned). `helm_mutation_prepare` snapshots `epoch` **before the first helm read**; after `prepare_*` it compares and, on a change, `revoke`s and returns `Invalid("window reloaded — review again")`. Additive: no existing signature changes | `h4_findings_guard.rs::h4_3_*` [2 red lints]; worker adds behavioural tests for `epoch`/`revoke` in the NEW file `k8x-helm/tests/helm_epoch.rs` (allowed, see tasks) |
| H4-4 | G2-33-2b "execute consumes the ticket before LOW-2 / helm-resolution failure" | LOW | B | `helm.rs:631-656`: `consume` runs first; `run_helm` (`:880`) then fails on a relative `KUBECONFIG` (`:889`), a missing helm, an unsupported version or a missing cwd, and the ticket is already gone ("fail-closed UX": the user must re-prepare) | new `helm_preflight(...)` that runs BEFORE `consume` and **spawns nothing**: cwd create + `scrub_env` + `kubeconfig_is_absolute` + `locate_helm`/`is_file` (no `helm version` probe). A failure returns `HelmExecuteResult::Failed{reason, hint}` with the ticket untouched. The version probe (`helm_program`'s first-use `helm version`) stays inside `run_helm` after `consume`, i.e. under the mutation slot: moving it before `consume` would be an unslotted spawn, the T4 process-cap class of G2-33-2b MED-1. `run_helm` reuses the same non-spawning pieces (no duplicated logic). A missing/unsupported-version helm discovered only by the probe therefore still burns the ticket (accepted, documented, same as today). `build_argv` of a validated ticket cannot fail in practice and stays after `consume` | `h4_findings_guard.rs::h4_4_*` [red lint] |
| H4-5 | G2-33-2b NIT-8 | NIT | B | `helm.rs:889-890` a relative `KUBECONFIG` returns the generic `Failed` + `hint(Failed)`, which does not say what to fix | return a dedicated **static** hint string (the hint fields are `String` on the wire; no new reason, no bindings change): "KUBECONFIG must list absolute paths — fix the variable and retry". Wired for execute (via H4-4) and reads | OQ-3 recommends this; pass-2 planner test in `k8x-helm` (`HELM_KUBECONFIG_RELATIVE_HINT` constant) |
| H4-6 | G2-33-2b NIT-1 | NIT | B | `k8x-helm/src/runner.rs:227-228` `collect(..)?` returns `Io` when a reader is abandoned after `READER_GRACE`, even though the child exited 0: a FINISHED mutation is reported `Failed` | **mutation path only.** Add an explicit `RunLimits`-independent opt-in (a new `run_capped_mutation` wrapper or a bool parameter on a new fn; `run_capped`'s signature and every read caller stay unchanged) that, when the child exited and a reader timed out, returns `RawOutput{ stdout: empty, stderr_head: empty, exit_ok: status.success() }`. Reads keep returning `Io` on any abandoned reader: an abandoned stdout is EMPTY, and for `GetManifest` an empty string is valid input, so `prepare_*` would build the A3 risk summary (object counts, `rbac`) from nothing and under-report the risk in the rollback/uninstall dialogs. A mutation's stdout is not used, so `Succeeded` on `exit_ok` is safe | pass-2 planner test (`helm_runner_h4.rs`, a grandchild keeps the pipe) |
| H4-7 | G2-33-2b NIT-4 | NIT | B | `runner.rs:168-176` no `CREATE_NO_WINDOW`; a console window may flash on Windows | `#[cfg(windows)] command.creation_flags(0x0800_0000)` via `std::os::windows::process::CommandExt` (std only, no unsafe, no dep) | pass-2 `cfg(windows)` source lint |
| H4-8 | G2-33-2b NIT-2 | NIT | B | `helm.rs:857` `static PROGRAM` caches the located path for the process lifetime; a replaced or removed binary is never re-checked | on a cache hit, `is_file(path)` must still hold, else drop the cache entry and re-locate + re-check | pass-2 planner test through a pure `fn cached_program(..)` helper extracted into `k8x-helm` |
| H4-9 | G2-33-2b NIT-6 | NIT | B | `k8x-helm/src/mask.rs:136` `!value.is_object()`: `parse_manifest_text` (`k8x-kube/src/manifest.rs:422`) already returns `Err` for a non-mapping, so the branch is dead | keep as defence in depth, add a one-line comment saying so (zero behaviour change). OQ-4 offers removal | none |
| H4-10 | G2-33-2b LOW-3 | LOW | B (A if OQ-1 says fix) | k8x resolves the default kubeconfig with `std::env::home_dir()` (`kubeconfig/overlay.rs:862`, Zone A); helm (Go client-go) may prefer `HOME` over `USERPROFILE` on Windows; `scrub_env` passes both (`env.rs:8-9`, pinned by `helm_env.rs:41-42`). Divergence needs a Windows host with `HOME` set (Git Bash) and no `KUBECONFIG`; **unverified** (R1 class) | **OQ-1 decides**: (a) Windows-only, give the helm child an explicit absolute `KUBECONFIG` = the file k8x resolved (Zone B accessor, or Zone A slice H4-A if it must live in `kubeconfig/*`), or (b) document as proposed residual R6 for explicit maintainer acceptance. Until Opus answers, the slice does NOT implement H4-10 | if (a): pass-2 planner test |
| H4-11 | G2-33-2a NIT-4 (part 1) | NIT | B | `k8x-kube/src/multidoc.rs:858-866` `fail_reason` matches the producer strings `"timeout"` / `"response too large"`. Those literals are produced in 14 `k8x-kube/src` files (`version`, `table`, `port_forward`, `pod_table`, `pod_spec`, `node_metrics`, `metrics`, `multidoc`, `manifest`, `log_stream`, `exec`, `events`, `discovery`, `describe`), so a shared-const refactor is not a sweep-sized, exactly-listable change | **dropped to residual R8** (NIT; the string coupling is real but exists across the whole crate); reopen as its own change if a producer string ever drifts | none |
| H4-12 | G2-32-3 LOW-1 | LOW | B (test) | `ui/src/lib/metrics/history.ts:205` renders `state.hint` verbatim; `history.test.ts:203-208,245-247` and `InspectorHistory.test.tsx` pin that passthrough | **close by Rust pin, UI unchanged** (OQ-2): `k8x-kube/tests/prometheus_hint_pin.rs` pins that every Rust hint comes from `prom_hint` (`&'static str` table) | `prometheus_hint_pin.rs` [**green guard, 2 tests, done**] |
| H4-13 | G2-33-3 LOW-3 (fix-round ruling) | LOW | C | `useTopology.ts:41`, `useBatch.ts:40`, `useReleases.ts:48`, `useReleaseDetail.ts:117`, `RollbackDialog.tsx:91,134` pass `e.message` through | section 3: one pure helper `ipcErrorCopy(err, scope)` mapping `kind` (and `code` for `k8s`) to static copy; unknown shapes -> one generic line. Components keep rendering the hook's `message` string unchanged | new `*.h4.test.ts(x)` (pass 2) + the 5 pinned-test edits of OQ-5 |
| H4-14 | G2-32-3 NIT-1 | NIT | C | `InspectorHistory.tsx:213-224` `copyQuery` sets state after unmount | mounted ref (`useRef(true)`, cleared in the existing unmount effect `:140-144`) guards both `.then` callbacks | pass-2 UI test |
| H4-15 | G2-32-3 NIT-2 | NIT | C | `HistoryChart.tsx:119,145` map every series; Rust caps `MAX_SERIES = 8` | `series.slice(0, 8)` for chart and legend; the wire `truncated` flag already drives the existing notice | pass-2 UI test |
| H4-16 | G2-32-3 NIT-3 | NIT | C | `HistoryChart.tsx:61-62` `new Date(t*1000).toLocaleTimeString` prints "Invalid Date" for out-of-range `t` | `Number.isFinite(d.getTime())` else `"—"` | pass-2 UI test |
| H4-17 | G2-32-2 NIT-1 + G2-33-2a NIT-4 (part 2) | NIT | C | `ui/src/lib/api.ts` has many mid-file `import` statements (lines 796, 867, 935, 942, 949, 952, 1141, 1153, 1206, 1208, 1209, 1365, 1366, 1399, 1490; the top block is 20-80) | move every `import` to the top block, no behaviour change. **Large diff in a hot file**: run this change alone, see OQ-8 | none; `just ui-check` (tsc + eslint) is the proof |
| H4-18 | G2-33-3 NIT-5 (optional test, not done in 0d5a924) | NIT | C | no test that a key change during an in-flight helm read does not start a concurrent read | test-only: `useReleaseDetail.h4.test.tsx` | pass-2 UI test |

### 1b. Closed (dropped, with evidence)

| Source | Evidence |
|---|---|
| G2-33-1 F1, F2, N1, N2 | `g2-review.md` G2-33-2a: "F1 O(N+E) under spawn_blocking; F2/N1/N2 fixed". N3 (bare `\r`) accepted in the same review |
| G2-33-2b NIT-7 (`HelmValuesResult` doc said pretty-printed) | `k8x-app/src/helm.rs:96,917` now say COMPACT |
| G2-33-2b NIT-9 (serialize helm reads per window) | `ui/src/lib/helm/useReleaseDetail.ts:1-7` single-flight + busy retry; `useReleaseDetail.test.tsx` has 10 `busy` cases |
| G2-33-2b NIT-10 (teardown hook order, unbind before cancel) | `k8x-app/src/lifecycle.rs:124-131`: `on_window_closed` stops sessions, releases the binding, then sweeps again (review-23-2c MEDIUM); pinned by `window_lifecycle_guard.rs` |
| G2-33-2a NIT-3 (stale note in EVD-2a) | historical evidence file; not rewritten. The wiring it denies exists (`lifecycle.rs:38,58`, `multidoc_lifecycle_guard.rs`) |
| G2-32-1 N1/N2/N3, G2-32-2 LOW-1, N2, C5 | each marked SATISFIED in `cs-32-metrics/g2-review.md` (32-2 and 32-3 sections) |
| G2-33-3 MED-1, LOW-2, NIT-4 | fixed in 0d5a924 (`*.g2fix.test.tsx`) |

### 1c. Residual (accepted, no code)

G2-32-2 NIT-2 (manual target's Service type unchecked, by design §2/§6); whole-change NIT-4 (duplicate namespace/pod validation, defence in depth);
G2-33-2a NIT-2 (`get_fetch_error` `pub(crate)`) and NIT-4 "dry-run not cancelled on window close" (bounded, re-validated at ticket issue);
`design-review.md` R1 (accepted by the maintainer), R2/R3/R4 (LOW, accepted), R5 (A3, accepted);
**R6 (new): H4-10 Windows `HOME` vs `USERPROFILE`** if OQ-1 is "document"; **R7 (new): CS-32 G2-32-3 LOW-2 chip overlap**, OQ-6; **R8 (new): H4-11 string-coupled failure reasons**.
**R6, R7, R8 are proposed residuals: per `01-workflow` only the maintainer accepts a residual, so each needs maintainer acceptance (reported by Opus) before this change merges; they are not settled by the planner or by Opus.**

## 2. Slice interfaces (additive only)

- `k8x-helm`: `HelmSession::epoch(&self, &str) -> u64`, `HelmSession::revoke(&self, &HelmOwner, u64, &str) -> bool` (new methods; `prepare_*`, `consume`, `close_*` signatures unchanged); a `pub const` hint string; `run_capped` signature and `RawOutput` fields unchanged.
- `k8x-app/src/helm.rs`: private `helm_preflight`; command signatures unchanged (no specta/bindings change).
- `k8x-kube`: no interface change (only the `apply` fallback value).
- ui: new `ui/src/lib/ipcErrorCopy.ts` (pure); hook result types unchanged (`{state:"error"; message: string}` keeps its shape, the string is now static).

## 3. H4-13 — static error copy (kind / code -> copy)

`ipcErrorCopy(err: unknown, scope: "topology" | "batch" | "helm"): string`. Never reads `.message`, `.path` or any free text of `err`.

| Input shape | Copy |
|---|---|
| `{kind:"k8s", code}` | `401`/`403`: "Access denied — check your permissions."; `404`: "Not found."; `408`/`504`: "The request timed out."; `429`: "Too many requests — retry shortly."; other `>= 500`: "The cluster API returned an error."; otherwise "Request failed." Then, if `hint` is a string of printable ASCII, `<= 200` chars (Rust hints are static), append ` — ${hint}` (keeps today's `reason — hint` shape without trusting the free `reason` text) |
| `{kind:"invalid"}` | scope `batch`: "The request was rejected as invalid — run the dry-run again."; `topology`: "The topology request was rejected."; `helm`: "The Helm request was rejected — review the change again." (this is also what the user sees for "window reloaded — review again" and an expired/unknown ticket; the Rust text itself is not shown) |
| `{kind:"notFound"}` | "The cluster is not connected." |
| `{kind:"auth"}` | "Authentication failed — reconnect to the cluster." |
| `{kind:"cancelled"}` | "The request was cancelled." |
| `{kind:"config"}` or any unknown / non-object / `Error` instance | "Request failed." (`helm` scope: "Helm request failed." — today's literal fallback) |

Why `code` and not `reason` for `k8s`: `IpcError::K8s.reason` is produced from the API server's Status `reason` token or a fixed string (`"timeout"`,
`"response too large"`); a hostile API server controls the former. `code` is numeric. (The Opus reviewer should confirm `map_kube_error`'s reason source; the
design is safe either way because `reason` is not rendered.)
Used by: `useTopology.ts` (`topologyErrorText` becomes a thin wrapper, still exported), `useBatch.ts` (`errorText`), `useReleases.ts`, `useReleaseDetail.ts`,
`RollbackDialog.tsx` (both catch sites). Components that render the hook string (`TopologyPanel`, `ApplyDocuments`, `ReleasesTable`, `ValuesView`) are unchanged.

## 4. Zones and the Zone A question

No finding verified so far requires a Zone A edit: H4-10 is the only candidate (`kubeconfig/overlay.rs` is Zone A); it needs a Zone A slice only if Opus answers OQ-1 with a fix
that cannot live in a Zone B accessor, and is otherwise a proposed residual. Hence **no Zone A slice for now**; H4-1 is Zone B (`security-reviewer` G2 on the whole-change diff as usual), H4-2 is Zone C.

## 5. Mini threat model (Zone B items)

- H4-1 and H4-4 fail closed (a document or a mutation that cannot be resolved is not sent / not run); H4-4 keeps the ticket, which stays bound to
  window + cluster + connection, single-use, TTL-bounded. No new way to reuse a ticket: `consume` is unchanged, the preflight only precedes it and **spawns no process**
  (the `helm version` probe stays under the mutation slot, T4).
- H4-3 only revokes tickets (removes), never issues. The epoch is a `u64` counter inside the existing ticket lock (bump and retain are one critical section); no logging of ids.
- H4-6 changes what is reported for a MUTATION whose child already exited 0, via an opt-in path; reads still fail on an abandoned reader (empty stdout would under-report the A3 summary).
  It never hides a non-zero exit (`exit_ok` is the child's status).
- H4-7 is cosmetic (no console window). H4-8 re-checks a cached path; a replaced binary is re-version-checked.
- UI items touch no IPC surface; H4-13 removes a path by which server text could reach the DOM (it renders as text today, so this is hardening, not an exploit fix).

## 6. Open questions (planner) — each with a recommended answer

- **OQ-1 (H4-10 Windows `HOME` vs `USERPROFILE`).** Unverified, needs a Windows host with `HOME` set (Git Bash) and no `KUBECONFIG`. Note that `--kube-context <name>` does **not** bound the
  risk: the name is resolved inside whichever kubeconfig file helm reads, and a different file that defines the same context name against another cluster would be targeted. This is the
  R1 context-drift class (**MED**, maintainer-accepted for the best-effort pin, #35 class), not a cosmetic LOW, and a mutation (rollback/uninstall) could land on the wrong cluster.
  *Recommended:* do not leave it undocumented: either (a) cheap fix — on Windows, when `USERPROFILE` is set and `KUBECONFIG` is unset, give the helm child an explicit absolute `KUBECONFIG`
  = the file k8x itself resolved (`home_dir()/.kube/config`, exposed through a Zone B accessor; no Zone A edit needed if the accessor lives outside `kubeconfig/*`, else Zone A slice H4-A), or
  (b) document as proposed residual R6 and ask the maintainer to accept it explicitly. Opus picks (a) or (b); the planner leans (a) because helm mutations are the risk.
- **OQ-2 (H4-12).** Close CS-32 LOW-1 by the Rust pin (done, green) instead of a UI reason->hint map. *Recommended:* accept; a UI map would force editing 5+ pinned tests.
- **OQ-3 (H4-5).** NIT-8 fix without a new `HelmUnavailableReason` variant (static hint string on the existing `Failed`). *Recommended:* accept (a variant forces a `bindings.ts` regen, a hot file).
- **OQ-4 (H4-9).** Keep the dead `!value.is_object()` with a comment, or remove it. *Recommended:* keep + comment (defence in depth if `parse_manifest_text` ever relaxes).
- **OQ-5 (H4-13, integrity-ack for 5 READ-ONLY tests).** LOW-3 changes what 5 existing tests pin. Each test rejects with a kind that is NOT in `IpcError`
  (`"forbidden"`, `"invalidArgument"`), so after the fix they reach the unknown-kind fallback "Request failed.". Exact edits for the Opus-owned integrity-ack
  (replace the one positive assertion, never add `.skip`; insert one negative assertion so the intent "server text never reaches the UI" is pinned):
  1. `ui/src/lib/multidoc/useBatch.test.tsx:86` — line 86 is the body of an `if (result.current.state.phase === "error")` narrowing guard, so the edit stays INSIDE the guard: replace the guarded line `if (result.current.state.phase === "error") expect(result.current.state.message).toContain("text too large");` with `if (result.current.state.phase === "error") { expect(result.current.state.message).toBe("Request failed."); expect(result.current.state.message).not.toContain("text too large"); }` (an inserted line outside the guard would not type-check).
  2. `ui/src/lib/topology/useTopology.test.tsx:61` — same shape: replace the guarded line `if (result.current.result?.state === "error") expect(result.current.result.message).toContain("no access");` with `if (result.current.result?.state === "error") { expect(result.current.result.message).toBe("Request failed."); expect(result.current.result.message).not.toContain("no access"); }` (the title on `:57` stays true).
  3. `ui/src/components/yaml/ApplyDocuments.test.tsx:114` — replace `.textContent).toContain("text too large")` with `.toContain("Request failed.")`; insert `expect(screen.getByTestId("apply-docs-error").textContent).not.toContain("text too large");`
  4. `ui/src/components/yaml/ApplyDocuments.test.tsx:159` — replace `.toContain("confirmation expired")` with `.toContain("Request failed.")`; insert `expect(screen.getByTestId("apply-docs-error").textContent).not.toContain("confirmation expired");` (the later `applyBtn().disabled` and single-call assertions stay unchanged).
  5. `ui/src/components/topology/TopologyPanel.test.tsx:58` — replace `.toContain("no access to pods")` with `.toContain("Request failed.")`; insert `expect(screen.getByTestId("topo-error").textContent).not.toContain("no access to pods");`

  *Recommended:* accept all five (each replaces one text pin with its static equivalent and adds a negative pin; none weakens a security contract, they strengthen it).
  Not edited by the planner. A worker that needs any other pin edit = BLOCKED, never self-ack (G2-33-3 ruling).
  Not affected (verified): `ReleasesTable.test.tsx:89-90` and `ValuesView.test.tsx:95-96` feed `message: "ipc down"` straight into component props (components keep rendering the prop);
  `useReleases.test.tsx:56` and `useReleaseDetail.test.tsx:195` reject with `new Error("ipc down")` but assert state only, not the text.
- **OQ-6 (R7, CS-32 LOW-2 chip overlap).** `useHistory.ts:4-9` documents and `useHistory.test.tsx` pins "a scope change starts ONE load immediately, the superseded result is ignored".
  A debounce or coalescing would contradict that contract (a design change, not a sweep fix). Overlap is bounded: one live request per hook, the superseded one is ignored.
  *Recommended:* propose residual R7 to the maintainer for explicit acceptance (planner and Opus cannot accept it); reopen only if Prometheus load is observed.
- **OQ-7 (UI reds, Rust reds depending on API shape).** `ui/node_modules` is absent in this worktree (`ui/node_modules/vitest/package.json` not found), so UI reds cannot be shown failing here.
  *Recommended:* planner pass 2 writes the H4-2 UI reds and the H4-5..H4-8 Rust reds (they depend on the API shapes in section 2) in a worktree with `pnpm install`, after Opus answers
  OQ-1..OQ-6; the dependent slice starts only when they are committed (`red` condition, #49). The H4-1 slice can start now on the reds already committed (H4-1..H4-4, H4-12).
- **OQ-8 (H4-17 conflict).** The `api.ts` import move touches the whole file and conflicts with any change editing `api.ts` (CS-19/20 are on hold). *Recommended:* run it last in H4-2, alone in the UI lane, as its own commit.
- No other existing test needs to change: `helm_session.rs`, `helm_runner.rs`, `multidoc*.rs`, `prometheus*.rs`, `window_*_guard.rs` are compatible with all fixes above.
