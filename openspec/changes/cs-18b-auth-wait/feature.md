# cs-18b-auth-wait — Feature description

- Surfaces: **both** — **UI** (Tauri desktop app: `Connecting` sub-state `auth-wait` in the cluster banner + Cancel + countdown) and its **IPC surface** (1 new command `cluster_connect_cancel`, 1 new per-window event `cluster-connect-progress`, 1 additive `IpcError` variant `cancelled`; `cluster_connect` TS signature unchanged) + Rust domain crates (`k8x-kube` new `auth` module — **Zone A**; `k8x-core` new `pending` registry; `k8x-app` command bodies). **CLI:** no `k8x-cli` code change, but the shared `ClusterConnection::connect` path is rerouted through the sanitized error table, so CLI connect errors stop leaking plugin argv/env/output (design.md §`client.rs` — pre-existing leak fix).
- Depends on: **CS-01…CS-06 + CS-18a** merged in this branch's base `f4b2c29` (design.md §Base). Branch `ai/cc/cs-18b-auth-wait`; design/tasks/spec freeze `fce780a`; acceptance tests + stubs `[red]` `61e34d1`. Implementer: **Claude** (Zone A); `security-reviewer` MERGE-OK required before merge (tasks.md DoD).
- Source of truth:
  - `openspec/changes/cs-18b-auth-wait/proposal.md` (UXR-20 motivation + verified kube-client 5.0.0 facts), `design.md` (**frozen interfaces** + §"Lệch có chủ đích" 1–7 + §"Command rules" 1–7 + §"App wiring" 1–9 + error table + threat model + evidence plan), `tasks.md` (allowed files, READ-ONLY tests, DoD), `specs/cluster-connection/spec.md` (delta: 3 ADDED requirements, 10 scenarios).
  - `docs/vi/design/ui-shell.md` **v1.0 APPROVED** — §4.1 (banner always visible, `No cluster` valid), §4.2 (connection state machine + **CS-18b update note 2026-11-12**: auth-wait copy/grace/Cancel→`NoCluster`/timeout→`Disconnected` reason `auth`/context-switch cancels; `auth-wait` only during connect; `/version` still does not gate `Connected`), §7 (state matrix), §9 (untrusted content), §10 (a11y), §6.3 (keybindings — no new binding in CS-18b).
  - `docs/vi/design/ipc-contract.md` **v1.0 APPROVED** — §6.3 (`cluster_connect_cancel` 🧊 CS-18b row), §6.4 (`cluster-connect-progress` 🧊 CS-18b row), §5.1 (`IpcError` roadmap incl. `cancelled`), §3 (additive-only evolution, UI default branch), §8 (boundary validation ≤ 253, never body/token in errors), **§14** (CS-18b update: TS signature unchanged, limiter cap 4, 1 attempt/(window, context), window cleanup, leak fix, refresh-login out of scope).
  - Committed acceptance tests — commit `61e34d1` `test(cs-18b): acceptance tests + stubs for connect auth-wait [red]`: `crates/k8x-kube/tests/auth_wait.rs` (12), `crates/k8x-core/tests/pending_connects.rs` (7), `crates/k8x-core/tests/wire_connect.rs` (3), `ui/src/lib/shell/authWait.test.ts` (3), `ui/src/lib/api.connect.test.ts` (5), `ui/src/App.authwait.test.tsx` (9). **39 tests total. The frozen interfaces in `design.md` and these tests are immutable — this doc contradicts neither.**
  - Existing code grounding: `crates/k8x-kube/src/version.rs` (10 s `/version` timeout hint "…or a pending exec-plugin login"), `crates/k8x-kube/src/pod_table.rs` (`PROBE_TIMEOUT` 30 s, same hint + "then Refresh"), `crates/k8x-kube/src/watch.rs` (`kube::Error::Auth` is fatal — retrying would re-spawn the exec plugin forever), `crates/k8x-app/src/commands.rs` (`validate_arg` wording), `ui/src/App.tsx` (CS-18a banner/ErrorState/page-grid), `ui/src/components/ContextPicker.tsx` (placeholder `Select context…`, value `""`).
  - Visual reference: `docs/vi/design/k8x-ui-demo.html` (draft — ui-shell §1 precedence: approved docs win on conflict; the demo has **no** auth-wait screen, its titlebar `cluster-pill` is the visual anchor only — §9 N2). Per-change UI details: `ui-ux.md` (same directory).
  - design.md §"Câu hỏi mở cho architect" Q1–Q6 were **ruled by the architect** (relayed in the review conversation, 2026-11-12); the rulings are baked into the B-items below and recorded in §9 Q1–Q6 (to be confirmed by `design-review.md`).

## 1. Goal

After this change, connecting to a context whose user runs an exec credential plugin (kubelogin/OIDC, `aws eks get-token` + SSO, `gke-gcloud-auth-plugin`, gcp `cmd-path`, MFA) no longer shows an indefinite `Connecting <ctx>…`: once Rust reports the plugin is waiting and 800 ms have passed, the banner shows **`Waiting for browser login… (exec plugin/MFA)`** with the context name, an `m:ss` countdown to the Rust-owned 120 s timeout and a **Cancel** button (UXR-20, P1 — Lens#208, Headlamp#358). Cancel stops waiting and returns to `No cluster` (never an error); timeout ends in `Disconnected` + Reconnect with an actionable, **leak-free** auth error; abandoned logins are resource-capped (4 live client builds globally); and no connect error ever again exposes the plugin's argv/env/stdout/stderr/token (fixes the pre-existing kube `AuthExecRun` Display leak for UI **and** CLI).

## 2. Users & entry points

- **Who:** cluster operators / developers whose kubeconfig contexts use interactive credential plugins (browser login / MFA) — UXR-20 (P1, F9). Downstream: UI developers via mock mode (`pnpm -C ui dev`, no Tauri, no network — auth-wait never appears there, B33).
- **UI entry points:**
  - ContextPicker (CS-05, frozen — `context-picker`, placeholder `Select context…`) or banner `Reconnect` → `cluster_connect` → if the context runs a plugin and the wait exceeds the 800 ms grace, the banner pill (`banner-pill`) enters the **auth-wait** sub-state with `auth-wait-countdown` + `connect-cancel` ("Cancel").
  - **Cancel** (`connect-cancel` button, accessible name exactly `Cancel`) → `cancelConnect(name)` → banner `No cluster`, picker back to placeholder (B41).
  - Picking **another context** while waiting cancels the pending attempt first (B44); picking the **same** name re-connects without a cancel call (Rust supersedes per key — design wiring 7).
  - Timeout / plugin failure → CS-18a `Disconnected — <ctx>` pill + `reconnect` button + `error-state` frame (B42); Reconnect re-issues the connect.
- **IPC entry points (frozen — design.md, ipc-contract §6.3/§6.4/§14):**
  - `cluster_connect(context: string?) → ClusterDto` — TS `clusterConnect(context)` **byte-identical** (Rust injects `WebviewWindow`); new behaviour: `spawn_blocking` client build, 120 s timeout, limiter cap 4, 1 pending attempt per (window, context), progress event.
  - `cluster_connect_cancel(context: string?) → ()` — TS `clusterConnectCancel(context)`; cancels **only the calling window's** attempt (Q4); idempotent; the pending call rejects `cancelled`.
  - Event `cluster-connect-progress` — payload `{ context: string|null, phase: "awaitingCredentials", timeoutSecs: number }`; `emit_to` the invoking window, ≤ 1/attempt, only for plugin contexts.
  - `IpcError` additive variant `{ kind: "cancelled", message }` — UI treats it as "back to No cluster", never an error frame; the default branch for unknown kinds stays (ipc-contract §3.5).
- **Dev/e2e entry points:** mock mode (fixtures only, no progress — B33); kind fixture cluster (`just kind-up`, `./.tmp/kubeconfig`) with a fake exec plugin in a **copy** of the kubeconfig for EVD-cs-18b-1/2 (design.md §Evidence plan; never `~/.kube` — docs/agent/00-rules.md).

## 3. Behaviour (numbered, testable)

Every acceptance test maps to ≥1 B-item (§3.1 index, all 39); every B-item maps to a test or an evidence item (`EVD-cs-18b-1…3` — design.md §Evidence plan). Spec-delta coverage (`specs/cluster-connection/spec.md`): *Visible wait for interactive credential plugins* → B38/B8 (browser login in progress), B40/B9 (cached credentials never flash), B9/B6 (static credentials report no wait) · *Cancel and timeout of a pending connect* → B41/B20/B25/B32 (user cancels), B12/B42 (login times out), B13/B1 (too many abandoned logins), B44/B18 (switching context while waiting), B23/B26/B43 (window reload while waiting) · *Credential plugin errors never leak plugin data* → B14 (plugin exits with an error), B15 (plugin not installed), B47 (kubeconfig never modified).

### Wire contract (Rust = single source; design.md §Frozen interfaces, ipc-contract §5.1/§6.3/§6.4/§14)

- **B1.** Frozen constants: `DEFAULT_CONNECT_TIMEOUT = 120 s`, `MAX_PENDING_CLIENT_BUILDS = 4`, `MAX_PLUGIN_NAME_LEN = 64`; `ConnectOptions::default()` = that timeout + a fresh limiter with cap 4 and `in_flight() == 0`. The timeout is a **constant** in CS-18b; a settings key arrives with CS-07 (ruling Q5). → test: `auth_wait.rs::frozen_constants` *(green guard at `[red]`)*
- **B2.** `ConnectPhase::AwaitingCredentials` serializes to exactly `"awaitingCredentials"` (camelCase); the enum is additive — consumers must ignore unknown future phases (design deviation 6: only this one phase exists; no `readingConfig`/`ready`). → test: `auth_wait.rs::connect_phase_wire_value` *(green guard)*
- **B3.** The progress event name is `cluster-connect-progress` — kebab-case, no dots (tauri-specta default; ipc-contract §2). → test: `wire_connect.rs::progress_event_name_is_kebab_case_without_dots` *(green guard)*
- **B4.** `ClusterConnectProgress` wire shape is exactly `{ "context": <string|null>, "phase": "awaitingCredentials", "timeoutSecs": <u32> }`; `context` echoes the `cluster_connect` argument verbatim (`None` → JSON `null` = current-context); `timeoutSecs` derives from `DEFAULT_CONNECT_TIMEOUT` (120). Small/sparse payload — names only, never credentials (ipc-contract §6.4). → test: `wire_connect.rs::progress_wire_shape` *(green guard)*
- **B5.** `IpcError::Cancelled { message }` is additive and serializes to `{ "kind": "cancelled", "message": … }` (tag `kind`, camelCase); existing variants and the UI default branch are untouched (ipc-contract §3/§5.1). → test: `wire_connect.rs::ipc_error_cancelled_is_additive_and_tagged` *(green guard)*

### `credential_plugin` — pure detection (`k8x-kube::auth`, Zone A)

- **B6.** Given a loaded `Kubeconfig`, when `credential_plugin(kc, context)` runs, then it returns the plugin display name for `user.exec.command` **and** for auth-provider `name == "gcp"` with `config["cmd-path"]`: basename only, split on **both** `/` and `\` (`/usr/local/bin/kubelogin` → `kubelogin`; `C:\Program Files\Amazon\AWSCLIV2\aws.exe` → `aws.exe`; gcp `/opt/google-cloud-sdk/bin/gcloud` → `gcloud`). A static-token context, an unknown context, or no plugin → `None`. Pure — no I/O, no exec, kubeconfig only read (DECISIONS #29). → test: `auth_wait.rs::credential_plugin_detects_exec_and_gcp_cmd_path_basename_only`
- **B7.** The display name keeps only `char::is_ascii_graphic` characters (spaces, bidi overrides, non-ASCII dropped: `/bin/ev il‮naéme` → `evilname`) and is capped at `MAX_PLUGIN_NAME_LEN` (64) chars — hostile kubeconfig names can never inject control/bidi sequences into the banner (design threat model). → test: `auth_wait.rs::credential_plugin_name_is_sanitized_and_capped`

### `connect_kubeconfig` — exec-aware client build (`k8x-kube::auth`, Zone A; frozen order 1–8)

- **B8.** Given a context whose exec plugin prints a valid `ExecCredential`, when `connect_kubeconfig` runs, then `on_phase(AwaitingCredentials)` is called **exactly once, right before the blocking build**, and the result is a `ClusterConnection` with `cluster_id() == <context>` and the kubeconfig's default namespace (`team-a`); the token never appears in the connection's `Debug`. The build runs in `spawn_blocking` (`kube::Client::try_from` is synchronous and runs exec up to twice with rustls — design fact 1); no network I/O happens during connect (the fixture server `https://127.0.0.1:1` is never dialled). → test: `auth_wait.rs::exec_plugin_connect_reports_awaiting_credentials_then_succeeds`
- **B9.** Given a static-token (or client-cert) context, when `connect_kubeconfig` runs, then **no phase is reported** (no plugin → no auth-wait signal), the client builds, and the limiter permit is released after the finished build (`in_flight() == 0`). The limiter counts **every** build, not only plugin ones (design deviation 5). → test: `auth_wait.rs::token_context_connects_without_awaiting_credentials`
- **B10.** Given `context: None`, when `connect_kubeconfig` runs, then the kubeconfig's `current-context` is used (`exec-ctx` in the fixture) — read-only, never written (DECISIONS #29). → test: `auth_wait.rs::current_context_is_used_when_context_is_none`
- **B11.** Given an unknown context, when `connect_kubeconfig` runs, then it fails with `K8xError::Auth` whose message contains `` `<name>` not found `` and lists the available context names — **before** any limiter permit is taken (`in_flight() == 0`, nothing spawned). → test: `auth_wait.rs::unknown_context_lists_available_names_without_spawning`
- **B12.** Given a plugin that hangs (browser/MFA login never completes), when the `ConnectOptions.timeout` elapses, then the call returns `K8xError::Auth` **without waiting for the plugin** (measured elapsed ≪ plugin runtime), the message contains `timed out after` + the sanitized plugin basename (no-plugin contexts: `…building the client for context \`<ctx>\``), the frozen actionable copy incl. the terminal-prompt clause (ruling Q2 — §6 table), and **none** of the argv/env/stdout/stderr/token markers; the `AwaitingCredentials` phase was already reported. The timeout is decided by **Rust only** — the UI countdown is display-only (design deviation 4). → test: `auth_wait.rs::hanging_plugin_times_out_with_actionable_auth_error`
- **B13.** Given a pending build, when its future is **dropped** (Cancel/timeout at the `select!` level), then the wait is abandoned and **no connection is ever yielded**; the abandoned plugin keeps its limiter permit until it exits on its own (kube exposes no child handle — cancel can never kill it, design deviation 1). While the permit is held, a further connect with a full limiter fails **at once** with `K8xError::Auth` containing `pending` (frozen copy §6) **without spawning anything**; once the plugin exits, the permit is released and the next connect succeeds. Global cap = 4 live builds including abandoned ones (B1). → test: `auth_wait.rs::dropping_the_future_abandons_the_wait_and_the_limiter_tracks_the_running_plugin`
- **B14.** Given a plugin that exits non-zero after printing to stdout/stderr, when the build fails, then the error names the sanitized plugin and `exit code <n>` (`code() == None` → `exit code unknown`) and contains **none** of: plugin argv, env values (incl. `KUBERNETES_EXEC_INFO`), stdout, stderr, token — kube's `AuthExecRun` Display (which embeds `Command` Debug + `Output`) is **never** formatted into any message (pre-existing leak fixed; design fact 3, architect note §9). → test: `auth_wait.rs::failing_plugin_error_names_plugin_and_exit_code_but_never_argv_env_or_output`
- **B15.** Given a plugin binary that does not exist (`AuthExecStart(NotFound)`), then the error names the plugin and tells the user to install it and check **PATH** (desktop apps may not see the shell PATH); other io errors → static "could not be started" wording without the io message; no leak. → test: `auth_wait.rs::missing_plugin_binary_is_actionable`
- **B16.** The remaining frozen error-table rows hold (design.md §Bảng lỗi): `AuthExecParse`/`ExecPluginFailed` → static "returned no usable credentials — check the plugin version and its apiVersion"; other `kube::Error::Auth` → static "credential setup failed for context `<ctx>` …"; non-auth `kube::Error` (TLS/URL) → the current `client.rs` message **truncated to 160 chars**. Global invariant: a message may contain **only** the sanitized plugin basename, exit code, context name, timeout and cap — never argv/env/stdout/stderr/token or `AuthError` Display/Debug. → manual: **EVD-cs-18b-2/3** + code review (no acceptance test exercises these rows; the leak invariant itself is asserted by the marker checks inside B12/B14/B15)

### `PendingConnects` registry (`k8x-core::pending`, Zone B — pure, no I/O)

- **B17.** `begin(window_label, context_key, handle)` registers at most one attempt per **(window, context)** key; the same context in another window is independent; tickets are unique across keys. → test: `pending_connects.rs::begin_registers_one_attempt_per_window_and_context`
- **B18.** `begin` on a busy key **supersedes**: it returns the old handle (the caller drops it → the old attempt's `rx` errors → `Cancelled`) and the old ticket can never commit (`finish(old) == false` without removing the newer attempt). → test: `pending_connects.rs::begin_on_a_busy_key_supersedes_and_returns_the_old_handle`
- **B19.** Tickets are monotonic and **never reused** — a late `finish` of an old attempt can never hit a newer one. → test: `pending_connects.rs::tickets_are_never_reused`
- **B20.** `cancel(window_label, context_key)` removes the attempt and returns its handle; it is idempotent (`None` when nothing pending); a cancelled attempt can never commit. → test: `pending_connects.rs::cancel_removes_the_attempt_and_is_idempotent`
- **B21.** Cancel is scoped to the **calling window**: another window's label cannot cancel the attempt (ruling Q4 — per-window, not global-per-context). → test: `pending_connects.rs::cancel_is_scoped_to_the_window`
- **B22.** The current-context attempt uses the empty key `""` (`context_key = context.unwrap_or("")`); begin/finish/cancel all work on it. → test: `pending_connects.rs::current_context_attempt_uses_the_empty_key`
- **B23.** `remove_window(label)` returns **only** that window's handles (drop → cancel), is idempotent, and the removed attempts can never commit — a reloaded/closed window never registers an orphan connection. → test: `pending_connects.rs::remove_window_returns_only_that_windows_attempts`

### `k8x-app` commands (`k8x-app` has **no test targets** — tauri#14580; behaviour evidenced manually, wire shapes pinned by B3–B5)

- **B24.** `cluster_connect(window, state, context)` follows design.md §Command rules 1–7: `validate_arg(context)` (≤ 253, CS-05 wording §6); `key = context ?? ""`, `label = window.label()` (Tauri-provided, never from the payload); `begin` under the `pending_connects` lock, drop the superseded sender; `on_phase` emits `ClusterConnectProgress` **`emit_to(label)`** best-effort with `timeoutSecs = 120`; `tokio::select! { biased; rx => Cancelled, connect_with(…) => r }` (rx `Ok` or `Err` both cancel); then `finish(label, key, ticket)` under the lock — `!current` ⇒ drop any connection and return `Cancelled`; success **and** current ⇒ insert into `connections` **while still holding `pending_connects`** (replace + watch cleanup as CS-05/06). Lock order `pending_connects → connections → (release) → watches`; no path takes `pending_connects` while holding another lock. Never log `context` together with auth detail; never log anything from the plugin. → manual: **EVD-cs-18b-1/2/3** (+ registry units B17–B23, wire B3–B5)
- **B25.** `cluster_connect_cancel(window, state, context)`: `Some` ⇒ `validate_arg`; `cancel(label, key)` under the lock, drop the handle; **always `Ok(())`** (idempotent); only the calling window's attempt is cancelled (Q4). The pending `cluster_connect` then rejects `IpcError::Cancelled`; the plugin process keeps running until it exits on its own — its result is discarded, never registered. → manual: **EVD-cs-18b-1** (+ B20/B21 units, B32 adapter)
- **B26.** Window teardown: `lib.rs` calls `connect::stop_window_connects(&app, &label)` on **both** `PageLoadEvent::Started` (reload) and `WindowEvent::Destroyed`, next to `stop_window_watches` (CS-06 pattern): `remove_window(label)` → drop every sender → every pending connect of that window rejects `cancelled` and can never commit. → manual: **EVD-cs-18b-1** reload segment (+ B23 unit)
- **B27.** `Cancelled` messages are exactly ``connect to `<ctx>` was cancelled`` / `connect to the current context was cancelled` (design.md §Command rules). → tests: `wire_connect.rs::ipc_error_cancelled_is_additive_and_tagged` (pins the first form), `App.authwait.test.tsx::Cancel calls cancelConnect(ctx)…` + `::a cancelled rejection the user did not ask for…` (consume it quietly)
- **B28.** `client.rs`: `connect_with(context, opts, on_phase)` = `Kubeconfig::read()` (via existing `map_read_error`) → `auth::connect_kubeconfig`; `connect(context)` keeps its signature (CLI) and delegates to `connect_with(context, &ConnectOptions::default(), |_| {})`; the old `kube::Client::try_from` + `format!("{e}")` path is **deleted** — this fixes the argv/env/output leak for the CLI too (architect note §9). `k8x-cli` code unchanged; `map_read_error`/`from_client`/getters kept. → manual: **EVD-cs-18b-2/3** + review (`connect_kubeconfig` itself covered by B8–B16; no test reads a real kubeconfig — fixtures only)

### UI adapter (`ui/src/lib/api.ts` — the only module touching Tauri, DECISIONS #14)

- **B29.** Tauri mode with `onProgress`: `events.clusterConnectProgress.listen` is registered **before** `commands.clusterConnect` invokes; only payloads whose `context === (context ?? null)` reach the callback; the listener is removed when the call settles (resolve **or** reject); the DTO resolves unchanged. → test: `api.connect.test.ts::listens for progress BEFORE invoking and forwards only this context's payloads`
- **B30.** A current-context connect (`context` omitted) invokes with `null` and matches only progress payloads with `context: null`. → test: `api.connect.test.ts::current-context connect matches progress with context null`
- **B31.** A `{ kind: "cancelled" }` rejection is rethrown **as the typed `IpcError`** (no wrapping/swallowing) and the listener is removed; later progress events are not forwarded. → test: `api.connect.test.ts::rethrows the typed cancelled error and unlistens`
- **B32.** `cancelConnect(context?)` invokes `commands.clusterConnectCancel(context ?? null)` and **never rejects** — command errors and transport exceptions are swallowed (fire-and-forget, teardown-safe). → test: `api.connect.test.ts::cancelConnect invokes the cancel command and never rejects`
- **B33.** Mock mode (`!isTauri() || VITE_K8X_MOCK`): `connect` behaves exactly as CS-05 (fixtures, **no progress ever**), `cancelConnect` resolves immediately without a backend; no network. → test: `api.connect.test.ts::connect never reports progress; cancelConnect resolves without a backend` *(green guard)*

### auth-wait helpers (`ui/src/lib/shell/authWait.ts` — pure)

- **B34.** `AUTH_WAIT_GRACE_MS = 800` — the grace between the progress event and showing the auth-wait banner (cached tokens never flash it). → test: `authWait.test.ts::grace period is 800 ms` *(green guard)*
- **B35.** `formatCountdown(remainingMs)` renders `m:ss` with seconds rounded **up**: `120000 → "2:00"`, `119200 → "2:00"`, `119000 → "1:59"`, `61000 → "1:01"`, `59000 → "0:59"`, `1 → "0:01"`. → test: `authWait.test.ts::formats m:ss with seconds rounded up`
- **B36.** Zero, negative and `NaN` clamp to `"0:00"` — at 0:00 the UI keeps waiting for Rust's decision; it never times out on its own (design deviation 4). → test: `authWait.test.ts::clamps zero, negative and NaN to 0:00`

### App wiring (`ui/src/App.tsx` — design.md §"App wiring" 1–9; all existing `App.test`/`App.live`/`App.shell*` tests keep green **unmodified**)

- **B37.** `connectAnd` calls `connect(name, onProgress)` — every connect attempt passes a progress callback. → test: `App.authwait.test.tsx::passes an onProgress callback to connect`
- **B38.** Given a connecting attempt, when a valid progress arrives and **800 ms** pass with the attempt still in flight, then the banner (inside `data-testid="banner-pill"`, `role="status"`) shows exactly **`Waiting for browser login… (exec plugin/MFA)`** + the context name + `<span data-testid="auth-wait-countdown">` = `formatCountdown(since + timeoutSecs*1000 − now)` (starts `2:00`, ticks each second → `1:59`) + `<button data-testid="connect-cancel">Cancel</button>` (accessible name exactly `Cancel`). Before the grace, the banner stays `Connecting <ctx>…`. → test: `App.authwait.test.tsx::shows plain Connecting first, then auth-wait with Cancel and countdown after the 800 ms grace`
- **B39.** Progress is valid only for the **same attempt** (seq token) **and** `p.context === name` **and** `p.phase === "awaitingCredentials"`; another context's payload or an unknown phase is ignored (forward-compat, additive enum) — the banner stays plain `Connecting`. → test: `App.authwait.test.tsx::ignores progress for another context and unknown phases` *(green guard)*
- **B40.** A connect that resolves **inside** the 800 ms grace never flashes auth-wait — the banner goes `Connecting <ctx>…` → connected directly. → test: `App.authwait.test.tsx::a connect that finishes inside the grace never flashes auth-wait` *(green guard)*
- **B41.** **Cancel:** clicking `connect-cancel` calls `void cancelConnect(name)`, bumps the seq (late results dropped), clears `connecting`/auth-wait, sets `selected = ""` (picker back to the `Select context…` placeholder so the same context can be picked again); the banner reads exactly **`No cluster`** — **not** `Disconnected`, no error frame. The subsequent Rust `cancelled` rejection stays quiet (same end state, no `reconnect`, no `error-state`). → test: `App.authwait.test.tsx::Cancel calls cancelConnect(ctx) and returns to No cluster — never Disconnected or an error`
- **B42.** A Rust `auth` rejection (incl. the 120 s timeout) after auth-wait takes the **existing CS-18a `Disconnected` path**: banner `Disconnected — <ctx>` + `reconnect` button, auth-wait gone, `error-state` frame renders the message verbatim (e.g. contains `timed out after 120s`). Reconnect re-issues the connect (CS-18a behaviour, unchanged). → test: `App.authwait.test.tsx::a Rust-side timeout (auth error) after auth-wait ends in Disconnected with Reconnect`
- **B43.** A `cancelled` rejection the user did **not** ask for (superseded attempt / window reload) returns to `No cluster` quietly: picker placeholder, no `reconnect`, no `error-state`; `describeViewError` gains a `cancelled` branch that never renders an error frame (design wiring 5). → test: `App.authwait.test.tsx::a cancelled rejection the user did not ask for (superseded / reload) returns to No cluster quietly`
- **B44.** Picking **another** context while a connect is waiting calls `void cancelConnect(prev)` **before** `connect(new)`; the banner shows `Connecting <new>…` (no stale auth-wait) and the new connect can succeed. Picking the **same** name does **not** call cancel (Rust supersedes per key — avoids a cancel racing the new connect; design wiring 7). → test: `App.authwait.test.tsx::picking another context while waiting cancels the pending connect first` (different-context path); same-name sub-rule: manual **EVD-cs-18b-1** + review
- **B45.** A successful login after auth-wait clears it and shows the CS-18a Connected pill (`◆ <ctx> ·<env chip>· <version> · ● connected`); no cancel was called. → test: `App.authwait.test.tsx::a successful login clears auth-wait and shows Connected`
- **B46.** Statusbar during auth-wait reads `● waiting for login…` (design wiring 8 — copy pinned by design, **not** by a test). → manual: **EVD-cs-18b-1**
- **B47.** Nothing is persisted; the kubeconfig files and their `current-context` are **never** written by any connect/cancel/timeout path (DECISIONS #29 / UXR-2; spec delta R3 scenario 3). → manual: **EVD-cs-18b-1/2** (fixture-copy diff) + code review

### 3.1 Acceptance-test → B-item index (all 39 committed tests, commit `61e34d1`)

| # | Test (file::name) | B-item(s) |
|---|---|---|
| 1 | `auth_wait.rs::frozen_constants` | B1 |
| 2 | `auth_wait.rs::connect_phase_wire_value` | B2 |
| 3 | `auth_wait.rs::credential_plugin_detects_exec_and_gcp_cmd_path_basename_only` | B6 |
| 4 | `auth_wait.rs::credential_plugin_name_is_sanitized_and_capped` | B7 |
| 5 | `auth_wait.rs::exec_plugin_connect_reports_awaiting_credentials_then_succeeds` | B8 |
| 6 | `auth_wait.rs::token_context_connects_without_awaiting_credentials` | B9 |
| 7 | `auth_wait.rs::current_context_is_used_when_context_is_none` | B10 |
| 8 | `auth_wait.rs::unknown_context_lists_available_names_without_spawning` | B11 |
| 9 | `auth_wait.rs::hanging_plugin_times_out_with_actionable_auth_error` | B12 |
| 10 | `auth_wait.rs::dropping_the_future_abandons_the_wait_and_the_limiter_tracks_the_running_plugin` | B13 |
| 11 | `auth_wait.rs::failing_plugin_error_names_plugin_and_exit_code_but_never_argv_env_or_output` | B14 |
| 12 | `auth_wait.rs::missing_plugin_binary_is_actionable` | B15 |
| 13 | `pending_connects.rs::begin_registers_one_attempt_per_window_and_context` | B17 |
| 14 | `pending_connects.rs::begin_on_a_busy_key_supersedes_and_returns_the_old_handle` | B18 |
| 15 | `pending_connects.rs::tickets_are_never_reused` | B19 |
| 16 | `pending_connects.rs::cancel_removes_the_attempt_and_is_idempotent` | B20 |
| 17 | `pending_connects.rs::cancel_is_scoped_to_the_window` | B21 |
| 18 | `pending_connects.rs::current_context_attempt_uses_the_empty_key` | B22 |
| 19 | `pending_connects.rs::remove_window_returns_only_that_windows_attempts` | B23 |
| 20 | `wire_connect.rs::progress_event_name_is_kebab_case_without_dots` | B3 |
| 21 | `wire_connect.rs::progress_wire_shape` | B4 |
| 22 | `wire_connect.rs::ipc_error_cancelled_is_additive_and_tagged` | B5, B27 |
| 23 | `authWait.test.ts::grace period is 800 ms` | B34 |
| 24 | `authWait.test.ts::formats m:ss with seconds rounded up` | B35 |
| 25 | `authWait.test.ts::clamps zero, negative and NaN to 0:00` | B36 |
| 26 | `api.connect.test.ts::listens for progress BEFORE invoking and forwards only this context's payloads` | B29 |
| 27 | `api.connect.test.ts::current-context connect matches progress with context null` | B30 |
| 28 | `api.connect.test.ts::rethrows the typed cancelled error and unlistens` | B31 |
| 29 | `api.connect.test.ts::cancelConnect invokes the cancel command and never rejects` | B32 |
| 30 | `api.connect.test.ts::connect never reports progress; cancelConnect resolves without a backend` | B33 |
| 31 | `App.authwait.test.tsx::passes an onProgress callback to connect` | B37 |
| 32 | `App.authwait.test.tsx::shows plain Connecting first, then auth-wait with Cancel and countdown after the 800 ms grace` | B38 |
| 33 | `App.authwait.test.tsx::ignores progress for another context and unknown phases` | B39 |
| 34 | `App.authwait.test.tsx::a connect that finishes inside the grace never flashes auth-wait` | B40 |
| 35 | `App.authwait.test.tsx::Cancel calls cancelConnect(ctx) and returns to No cluster — never Disconnected or an error` | B41, B27 |
| 36 | `App.authwait.test.tsx::a Rust-side timeout (auth error) after auth-wait ends in Disconnected with Reconnect` | B42 |
| 37 | `App.authwait.test.tsx::a cancelled rejection the user did not ask for (superseded / reload) returns to No cluster quietly` | B43, B27 |
| 38 | `App.authwait.test.tsx::picking another context while waiting cancels the pending connect first` | B44 |
| 39 | `App.authwait.test.tsx::a successful login clears auth-wait and shows Connected` | B45 |

B-items without an automated test: **B16** (remaining error-table rows — no fixture exercises them; leak invariant covered by B12/B14/B15 markers) → **EVD-cs-18b-2/3** + review; **B24/B25/B26/B28** (`k8x-app`/`client.rs` bodies — `k8x-app` has no test targets, tauri#14580; no test reads a real kubeconfig) → **EVD-cs-18b-1/2/3** + the registry/wire units above; **B46** (statusbar copy — design-pinned, not test-pinned) → **EVD-cs-18b-1**; **B47** (kubeconfig never written) → **EVD-cs-18b-1/2** fixture-copy check + review; the same-name sub-rule of **B44** → **EVD-cs-18b-1** + review. Everything else maps to the tests above.

**Kept-green suites** (not CS-18b acceptance, must not regress and must not be modified — tasks.md READ-ONLY): all existing Rust suites (`crates/*/tests/**`, `#[cfg(test)]` — 152 tests green at `[red]`) and all existing UI suites (185 green at `[red]`), incl. `App.test.tsx`, `App.live.test.tsx`, `App.shell*.test.tsx`, `wire.rs` (`ContextInfo` key set frozen — no new field), `mock-data.ts`. tasks.md `[red]` totals: Rust 174 (157 green / 17 red), UI 202 (189 green / 13 red) — consistent with 22 new Rust + 17 new UI tests.

## 4. Flows

### 4.1 Main flow (connect with a browser-login plugin)

```mermaid
sequenceDiagram
  participant U as User
  participant App as App.tsx (B37-B45)
  participant API as lib/api.ts (B29-B32)
  participant CMD as k8x-app cluster_connect (B24)
  participant REG as PendingConnects (B17-B23)
  participant AUTH as k8x-kube auth (B6-B16)
  participant P as exec plugin (browser/MFA)

  U->>App: pick context (ContextPicker) / Reconnect
  App->>API: connect(name, onProgress)
  API->>API: events.clusterConnectProgress.listen FIRST (B29)
  API->>CMD: commands.clusterConnect(name)
  CMD->>REG: begin(label, key, tx) — supersede old (B18)
  CMD->>AUTH: connect_with(ctx, {timeout 120s, limiter cap 4}, on_phase)
  AUTH->>AUTH: credential_plugin(kc, ctx) = Some (B6)
  AUTH-->>CMD: on_phase(AwaitingCredentials) — exactly once (B8)
  CMD-->>API: emit_to(label) cluster-connect-progress {context, phase, timeoutSecs:120} (B4)
  API-->>App: onProgress (context matches, B29/B39)
  Note over App: record {since, timeoutSecs}; after 800 ms grace (B34/B38):<br/>banner = Waiting for browser login… (exec plugin/MFA) + ctx + m:ss + Cancel
  AUTH->>P: spawn_blocking: kube::Client::try_from → Command::output()
  P-->>U: opens browser / MFA prompt
  U->>P: completes login
  P-->>AUTH: ExecCredential (stdout — never logged/shown)
  AUTH-->>CMD: Ok(ClusterConnection)
  CMD->>REG: finish(label, key, ticket) under lock — still current (B24)
  CMD->>CMD: insert into connections (same lock) → watch cleanup as CS-05/06
  CMD-->>API: ClusterDto
  API-->>App: resolve → Connected pill (B45); unlisten (B29)
```

### 4.2 Alternative flows

1. **Cancel (user):** click `connect-cancel` → `void cancelConnect(name)` (B41) → `cluster_connect_cancel` drops the registered sender (B25) → the `select!`'s `rx` fires → `Cancelled` (B24) → App already shows `No cluster` + picker placeholder; the late rejection is consumed quietly (B41/B43). The plugin process **keeps running** until it exits on its own; its permit stays counted (B13) and its late result is dropped — never registered (seq bump + `finish(ticket)` check).
2. **Timeout:** Rust's 120 s elapses (B12) → `Auth` "timed out after 120s …" → App `Disconnected — <ctx>` + Reconnect + verbatim error frame (B42). The countdown may already read `0:00` — the UI never decides the timeout itself (B36, design deviation 4). **Retry/Reconnect** re-issues `cluster_connect` (CS-18a path); if the abandoned plugin still holds a permit and the cap is reached, the retry fails fast with the `pending` message (flow 5).
3. **Supersede (same window + context):** a second `cluster_connect` on the same key `begin`s over the first (B18) → the old sender is dropped → old call rejects `cancelled` → old App attempt is already invalidated by the seq bump; the UI shows the new attempt (B43 covers the quiet rejection). Same-name picker re-selection does **not** call `cancelConnect` (B44, design wiring 7).
4. **Context switch while waiting:** pick another context → `cancelConnect(prev)` **before** `connect(new)` (B44) → prev rejects `cancelled` (quiet), new attempt shows plain `Connecting <new>…` and can succeed.
5. **Limiter full (4 abandoned logins):** connect fails **at once** with `Auth` "too many credential logins still pending (max 4) — finish or close the open browser login, then retry" (B13/B16, §6) — no plugin spawned; the banner takes the `Disconnected` + Reconnect path (B42). Slots free themselves when the plugins exit (B13).
6. **Window reload / close while waiting:** `PageLoadEvent::Started` / `WindowEvent::Destroyed` → `stop_window_connects(label)` (B26) → `remove_window` drops all senders (B23) → pending calls reject `cancelled`; a reloaded window starts fresh (`No cluster`) and can never inherit an orphan connection.
7. **Plugin failure paths:** exit code ≠ 0 → B14 message; binary missing → B15 message; unusable output → B16 static message — all end in `Disconnected` + Reconnect (B42), none leaks plugin data.
8. **Refresh-token re-login (out of scope — ruling Q1):** a token refresh that re-triggers exec login during `/version`, list or watch is **not** surfaced as auth-wait (no kube hook exists). It shows through the existing error paths: `/version` 10 s timeout hint "…or a pending exec-plugin login" (`version.rs`), list 30 s timeout hint "…or a pending exec-plugin login, then Refresh" (`pod_table.rs` `PROBE_TIMEOUT`), watch `kube::Error::Auth` is fatal (`watch.rs` — retrying would re-spawn the plugin forever) → CS-06 failed state. A follow-up change owns the kube hook (§8/§9 Q1).
9. **Static-credential / cached-token connect:** no plugin or a fast plugin → no progress event (B9) or resolution inside the grace (B40) → plain `Connecting` → `Connected`, auth-wait never appears.
10. **Mock mode:** `connect` resolves fixtures without progress; `cancelConnect` resolves without a backend (B33) — auth-wait is unreachable; the `mock data` statusbar chip stays.

### 4.3 Evidence capture (manual, design.md §Evidence plan + tasks.md §Verification)

- **EVD-cs-18b-1** (screenshot/video): `just kind-up` → **copy** `./.tmp/kubeconfig` and add a user with a fake exec plugin (`ping`/`sleep` ~30 s script in the test tmp dir) → real app (`pnpm -C ui build` + `cargo run -p k8x-app`, `KUBECONFIG=<copy>`) → pick the exec context → banner `Connecting…` → after 800 ms auth-wait + countdown + Cancel (statusbar `● waiting for login…`, B46) → click Cancel → `No cluster` + picker placeholder (B41); reload the window mid-wait → quiet `No cluster` (B26); re-pick the same name mid-wait → no cancel call, supersede (B44 sub-rule). Fixture-copy diff proves the kubeconfig was never written (B47).
- **EVD-cs-18b-2** (screenshot): same setup, let the timeout fire — wait the full 120 s, or shorten the timeout **only in a manual debug build that is never committed** → `Disconnected` + Reconnect + error frame whose message contains no argv/env/output (B12/B42/B16).
- **EVD-cs-18b-3** (logs): real `just check`, `just ui-check`, `BASE_REF=f4b2c29 just guard` output + `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` (no drift).

## 5. States & data

UI wireframes per state: `ui-ux.md` §4 (S1–S11; cites ui-shell §7 matrix + §4.2 state machine incl. its CS-18b update note — not redefined). App state additions: `authWait = { since: number, timeoutSecs: number } | null` alongside the existing `connecting`/`selected`/`disconnected` (design wiring 2); the seq ref already exists (CS-18a) and is bumped on cancel (B41).

| State | Trigger | What user sees | IPC error / wire |
|---|---|---|---|
| no-cluster | start / after Cancel / after quiet `cancelled` | banner `No cluster`; picker placeholder `Select context…`; CS-05 main placeholder | — |
| connecting (plain) | picker/Reconnect; first 800 ms, or non-plugin context | banner `◌ Connecting <ctx>…`; main skeleton (CS-05/18a) | — |
| connecting / **auth-wait** | valid `awaitingCredentials` progress + 800 ms grace elapsed | banner `Waiting for browser login… (exec plugin/MFA)` + ctx + `m:ss` countdown + **Cancel**; statusbar `● waiting for login…`; skeleton stays | event `cluster-connect-progress` (B4) |
| auth-wait at 0:00 | countdown exhausted, Rust not yet returned | identical banner, countdown `0:00` — still waiting (UI never times out, B36) | — |
| connected | connect resolves (after auth-wait or directly) | CS-18a pill `◆ <ctx> ·<chip>· <version> · ● connected`; pods tab opens; version via separate `cluster_server_version` (Q3 — unchanged) | `ClusterDto` |
| disconnected (auth) | Rust timeout / plugin failure / limiter full / other auth | banner `✕ Disconnected — <ctx>` + Reconnect; `error-state` frame verbatim (§6) | `IpcError.auth` (B12/B14/B15/B16) |
| cancelled (quiet) | user Cancel, supersede, reload/destroy | banner `No cluster`, picker placeholder; **no** error frame, **no** Disconnected | `IpcError.cancelled` (B5/B27) |
| mock mode | `!isTauri() \|\| VITE_K8X_MOCK` | identical chrome + `mock data` chip; auth-wait never appears (B33) | — (fixtures only) |

Data notes: `ConnectTicket = u64` monotonic, never reused (B19); registry key = `(window_label, context_key)` with `""` = current-context (B22); limiter cap 4 counts **all** live blocking builds incl. abandoned (B1/B13); timeout 120 s constant (Q5); plugin display name ≤ 64 ASCII-graphic chars (B7); `context` arg ≤ 253 chars validated at the boundary (B24/B25); grace 800 ms (B34); countdown = ceil to seconds, `m:ss` (B35/B36); progress ≤ 1/attempt, `emit_to` invoking window only (B4/B24).

## 6. Errors & messages

Rules: `IpcError` `message`/`hint` render **verbatim** (D7) — all connect-path strings below are **static, sanitized by construction** (frozen table, design.md §Bảng lỗi; bold fragments are test-asserted). Never echo secrets, tokens, argv, env, plugin stdout/stderr, request bodies, or untrusted cluster text. All UI strings are English. Per ruling Q2 the copy itself carries the GUI limitation: **plugins that prompt in a terminal cannot be answered by k8x — use the CLI or a browser-based flow** (no `interactive_mode` forcing, no env var — §8).

**Rust — `k8x-kube::auth` error table (`K8xError::Auth` → `IpcError.auth`; frozen):**

| Case | Exact wording (`<…>` = sanitized substitution) |
|---|---|
| Limiter full (B13) | `too many credential logins still **pending** (max <cap>) — finish or close the open browser login, then retry` |
| Timeout, plugin context (B12) | `**timed out after <N>s** waiting for credentials from exec plugin \`<plugin>\` — finish the browser/MFA login, then Reconnect; plugins that prompt in a terminal cannot be answered by k8x: log in once in a terminal first` (`<N>` = seconds rounded up) |
| Timeout, no plugin | same shape with `…building the client for context \`<ctx>\`` instead of the plugin clause |
| `AuthExecStart(NotFound)` (B15) | `exec plugin \`<plugin>\` not found — install it and make sure it is on **PATH** for k8x (apps started from the desktop may not see your shell PATH), then Reconnect` (other io: `…could not be started…`, no io message) |
| `AuthExecRun` (B14) | `exec plugin \`<plugin>\` failed (**exit code <n>**) — run it in a terminal to see its output, then Reconnect` (`code() == None` → `exit code unknown`) |
| `AuthExecParse` / `ExecPluginFailed` (B16) | `exec plugin \`<plugin>\` returned no usable credentials — check the plugin version and its apiVersion` |
| Other `kube::Error::Auth` (B16) | `credential setup failed for context \`<ctx>\` — check the user entry in kubeconfig, then Reconnect` (static) |
| Other `kube::Error` (TLS/URL, B16) | current `client.rs` message, **truncated to 160 chars** |
| Unknown context (B11) | `context \`<x>\` not found in kubeconfig — available: [...]` (before any permit) |

Invariant (design.md §Bất biến): a message may contain **only** the sanitized plugin basename, exit code, context name, timeout and cap — never argv/env/stdout/stderr/token or `AuthError` Display/Debug. This table also fixes the **pre-existing leak** (kube `AuthExecRun` Display embedded `Command` Debug = argv+env, and `Output` = stdout/stderr) for UI **and** CLI (B28, architect note §9).

**Rust — command boundary (`validate_arg`, CS-05 frozen wording; B24/B25):**

| Case | IpcError | Exact message |
|---|---|---|
| Empty/blank `context` | `invalid` | `` `context` must not be empty — provide a value and retry `` |
| `context` > 253 chars | `invalid` | `` `context` is too long (max 253 chars) — shorten the value and retry `` |
| Cancelled (B27) | `cancelled` | ``connect to `<ctx>` was cancelled`` / `connect to the current context was cancelled` |

**UI — strings (frozen by tests unless marked † = designer-defined, §9 last note):**

| Surface | Exact wording |
|---|---|
| auth-wait banner (B38) | `Waiting for browser login… (exec plugin/MFA)` + context name + countdown `m:ss` (`auth-wait-countdown`) + button `Cancel` (`connect-cancel`, accessible name exactly `Cancel`) |
| Cancel outcome (B41) | banner exactly `No cluster`; picker placeholder `Select context…` (CS-05, unchanged) |
| Timeout/auth outcome (B42) | CS-18a pill `✕ Disconnected — <ctx>` + `Reconnect`; `error-state` frame = CS-05/18a catalog verbatim: heading `Cannot connect to <ctx>`, lines `Authentication failed` + the Rust message + `Refresh your kubeconfig credentials (token/exec plugin), then try again.` |
| Quiet cancelled (B43) | `No cluster`; no frame, no Reconnect |
| Statusbar auth-wait (B46) | `● waiting for login…` (design wiring 8 — not test-pinned) |
| Kept-green CS-05/18a strings | `◌ Connecting <ctx>…` · `◆ <ctx> <chip> <version> ● connected` · `No cluster` · placeholders — unchanged |

**Existing timeout hints (unchanged — ruling Q1 context, §4.2 flow 8):** `/version` (10 s): `no response from the API server within 10s — check VPN/proxy, cluster health, or a pending exec-plugin login` (`version.rs`); list (30 s): same hint + `, then Refresh` (`pod_table.rs`). These are the **only** surface where a refresh-triggered exec login shows in CS-18b.

## 7. Security & privacy notes

Design.md §Threat model (Zone A/B) — every row, with the enforcing B-items:

- **kubeconfig exec args/env may contain secrets** (user-owned file): the static error table + sanitized basename + exit code only; marker tests for argv/env/stdout/stderr/token incl. `KUBERNETES_EXEC_INFO` (B12/B14/B15); kube's `AuthExecRun` Display is never formatted (B14/B28 — pre-existing leak fixed for UI and CLI).
- **Plugin stdout/stderr untrusted:** never logged, never displayed; the token lives only inside `kube::Client` (kube's `SecretString`); the connection's `Debug` carries no token (B8).
- **Plugin display name from a user file:** `is_ascii_graphic` + ≤ 64 chars before it can reach the banner (B7) — no bidi/control/ANSI injection; UI renders it as text (ui-shell §9, ui-ux §7).
- **IPC `context` arg (webview = untrusted):** `validate_arg` ≤ 253 at the boundary, field named, value never echoed (B24/B25); the registry key uses `window.label()` **provided by Tauri**, never a payload field — one window cannot cancel another's attempt (B21, Q4).
- **Abandoned blocking threads / browser spam:** `BuildLimiter` cap 4 process-wide, permit released only when the plugin exits (B1/B13); Cancel/Retry cannot exceed the cap; a full limiter rejects without spawning (B13).
- **Window reload/close mid-wait:** `stop_window_connects` on `Started` + `Destroyed` (B26) + `finish(ticket)` checked under the lock before insert (B24) — no orphan connection ever reaches `AppState`.
- **Cancel ↔ completion race:** `finish` + insert happen under the **same** `pending_connects` lock; a stale ticket drops the connection and returns `Cancelled` (B18/B19/B24); lock order `pending_connects → connections → watches` prevents deadlock (B24).
- **Progress event cross-window leak:** `emit_to(label)` only; payload = context name + phase + seconds, nothing else (B4/B24); the UI additionally drops mismatched contexts/phases (B29/B39). Event routing is noise reduction, not a security boundary (ipc-contract §8.4).
- **kubeconfig write / current-context adoption:** never — read-only in every path (B10/B47, DECISIONS #29); tests use in-memory YAML fixtures + fake plugin scripts in `CARGO_TARGET_TMPDIR`, never `~/.kube`, never `set_var` (unsafe in edition 2024 — tasks.md FORBIDDEN, ruling Q2).
- **No new shell-out** beyond what kube itself runs per the user's kubeconfig (kubectl parity); **no new dependencies** (tokio `spawn_blocking`/`timeout`/`oneshot`/`select!` already in the workspace); no `unsafe`/`unwrap`/`expect`/`panic!` outside tests (tasks.md).

## 8. Out of scope (implementer MUST NOT build these)

- **auth-wait for refresh-token re-login** during `/version`/list/watch (ruling Q1): no kube `RefreshableToken` hook exists; those paths keep their existing timeout/auth errors (§4.2 flow 8). A **follow-up change** owns it.
- **Forcing `interactive_mode = Never`** (in memory or otherwise) and **setting `KUBE_RS_UNSTABLE_CREATE_NO_WINDOW`** (ruling Q2): `set_var` is `unsafe`; `Never` may break browser-login plugins (loses stderr inherit). The GUI limitation is communicated by the frozen error copy (§6) instead. Test fixtures may keep `interactiveMode: Never` as a *fixture property* — the app never rewrites the user's config.
- **Folding `/version` into connect** as a reachability probe (ruling Q3): CS-18a deviation 1 stands — connect does no network I/O; `Connected` is not gated by `/version`; the banner version segment stays the separate CS-18a command.
- **Global (cross-window) cancel per context** (ruling Q4): cancel is per calling window only.
- **A settings key for the connect timeout** (ruling Q5): 120 s stays a constant until CS-07 ships the settings engine.
- **`map_config_error` / `map_read_error` sanitization review** (ruling Q6): folded into the L1 error-message sanitization follow-up before CS-10 — not touched here (they Display `KubeconfigError` file/parse paths, not plugin output).
- **Killing the plugin process** on Cancel/timeout: kube exposes no child handle — cancel is "stop waiting" only (design deviation 1); no process-kill machinery, no PID tracking.
- **New IPC surface beyond the frozen set:** no extra commands/events/fields; `ContextInfo` (wire-frozen key set, `wire.rs`), `ClusterDto`, `PodRow`, `resource_*`, `cluster_server_version` unchanged; `clusterConnect(context)` TS byte-identical.
- **UI chrome beyond the banner/statusbar sub-state:** no new activity/zone/panel, no keybinding or palette command (CS-16), no persistence (CS-07), no light theme (CS-07), no multi-window features (P2+ — the per-window registry machinery exists but P1 has only window `main`).
- **Any Zone A file outside `crates/k8x-kube/src/auth/**` + `client.rs`**, `zones.toml`, acceptance tests, `mock-data.ts`, new dependencies (crate/npm), `cargo generate-lockfile` (tasks.md FORBIDDEN).

## 9. Spec conflicts / open questions

No unresolved conflict between proposal/design/tasks/spec/tests was found — the items below are **architect rulings** (relayed in the review conversation, 2026-11-12) on design.md §"Câu hỏi mở cho architect", baked into the B-items above and to be confirmed by `design-review.md`, plus source notes. Per the feature template a non-empty *unresolved* list would block approval; nothing here is unresolved.

- **Q1 (auth-wait scope — ruled).** auth-wait is shown **only during `cluster_connect`**. A token refresh that re-triggers exec login during list/watch/version is **not** surfaced as auth-wait in CS-18b (no kube hook) — it shows as the existing timeout errors (`/version` 10 s hint mentions exec-plugin login — `version.rs`; list 30 s — `pod_table.rs`; watch auth fatal — `watch.rs`). **Follow-up change.** Baked: §4.2 flow 8, §6 last table, §8; design deviation 2 confirmed.
- **Q2 (interactive plugins — ruled).** Do **not** force `interactive_mode = Never` and do **not** set `KUBE_RS_UNSTABLE_CREATE_NO_WINDOW` (`set_var` is `unsafe`; `Never` may break browser-login plugins). Instead the timeout/auth error **copy** tells the user that plugins requiring a terminal prompt are not supported in the GUI (use the CLI or a browser-based flow) — the frozen timeout row already carries "plugins that prompt in a terminal cannot be answered by k8x: log in once in a terminal first" (§6). Baked: B12, §6, §7, §8.
- **Q3 (`/version` probe — ruled).** Do not fold `/version` into connect; CS-18a deviation 1 stands (B8 no network I/O; §5 connected row; §8). ui-shell §4.2's original "Connected = ClusterDto + /version OK" diagram stays amended by its own CS-18a/CS-18b update notes.
- **Q4 (cancel scope — ruled).** Cancel is **per calling window** (the default). Baked: B21/B25, §7; registry keyed `(window.label(), context)`.
- **Q5 (timeout setting — ruled).** 120 s is a **constant** now; becomes a setting in **CS-07**. Baked: B1, §5, §8.
- **Q6 (`map_config_error`/`map_read_error` — ruled).** Their review is folded into the **L1 error-message sanitization follow-up before CS-10** — out of scope here. Baked: §8; `client.rs` keeps both helpers unchanged (B28).
- **Architect note (pre-existing leak — confirmed).** The static auth error table also fixes a pre-existing leak: kube `AuthExecRun` Display included plugin argv/env/stdout. The UI/CLI must **only ever show the static strings** (§6 invariant). Baked: B14/B16/B28, §7; design fact 3 + the `[red]` probe (tasks.md: stdout marker found in kube's error) confirm it.
- **N1 (proposal sketches superseded — note, not a conflict).** proposal.md §What Changes is explicitly a sketch ("phác thảo — chốt ở design.md"): its three-phase callback (`readingConfig → awaitingCredentials → ready`) is frozen down to the single `awaitingCredentials` phase (design deviation 6, B2), and its "Retry" action is the existing CS-18a **Reconnect** button (design wiring 6, B42 — test-pinned `reconnect` testid). design.md + tests win; no replan needed.
- **N2 (demo HTML has no auth-wait screen — note).** `k8x-ui-demo.html` (draft v0.3) shows only the connected `cluster-pill` (≈ line 305); it has no Connecting/auth-wait/Cancel mockup. The banner pill shape is the visual anchor; ui-shell §4.2's CS-18b update note + the frozen tests define the sub-state. Approved docs win on any conflict (ui-shell §1 precedence); demo updates are their owner's task (ui-shell §11.8).
- **Wording defined here (no source conflict).** design.md/tests freeze every string quoted in §6 except the statusbar line, which design wiring 8 pins as copy but no test asserts (B46 → EVD-1). Designer-defined details († in ui-ux.md): the countdown span's `aria-hidden` treatment (avoids per-second screen-reader chatter; tests pin only its text/testid) and moving focus to the picker after Cancel (tests do not constrain focus). The review may adjust these without touching frozen surface.
