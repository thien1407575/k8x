# cs-18b-auth-wait — UI/UX

Companion to `feature.md` (same directory; B-item numbers referenced below). Follows **`docs/vi/design/ui-shell.md` v1.0 APPROVED** (incl. §4.2's **CS-18b update note, 2026-11-12** — the auth-wait copy/grace/Cancel→`NoCluster`/timeout→`Disconnected` ruling) and **`docs/vi/design/ipc-contract.md` v1.0 APPROVED** (incl. **§14** — the CS-18b update: TS signature unchanged, cap 4, 1 attempt/(window, context), window cleanup, leak fix, refresh-login out of scope); visual reference `docs/vi/design/k8x-ui-demo.html` (draft — ui-shell §1 precedence: on conflict the approved docs win; the demo has **no** auth-wait screen, its connected `cluster-pill` ≈ line 305 is the visual anchor only — feature §9 N2, §9 OQ-2). Frozen interfaces: `design.md` (+ §"App wiring" 1–9, §Bảng lỗi) and the committed acceptance tests (commit `61e34d1`, docs freeze `fce780a`, base `f4b2c29`). No IPC command, event, field, keybinding, string, or testid is invented here beyond those sources; where they leave copy/layout open, this doc defines it (designer latitude — feature.md §9 last note, marked †). Architect rulings Q1–Q6 (feature §9) are baked in.

**Citation index (cite, do not redefine — ui-shell footer requires §3/§5.3/§6.3/§7/§9 per-change):**

| Source section | Governs in this doc | Honoured at |
|---|---|---|
| ui-shell §4.1/§4.2 (banner + state machine) | banner always visible, `No cluster` valid; `Connecting` gains the **auth-wait** sub-state; **CS-18b update note**: copy `Waiting for browser login… (exec plugin/MFA)` + context + `m:ss` + **Cancel** after `awaitingCredentials` + **800 ms**; **Cancel → `NoCluster`** (picker back to placeholder); **timeout 120 s decided by Rust → `Disconnected`** (reason `auth`) + Reconnect; picking another context cancels the old attempt; Cancel = stop waiting, the plugin lives until it exits; auth-wait only during connect; `/version` still does not gate `Connected` | §1, §2, §4 S2–S10 |
| ui-shell §3 (activity model & tab rules) | **unchanged CS-18a surface** — auth-wait opens no tab and changes no tab rule; tabs of a previous session keep their pins/badges during a connect; a successful connect opens/focuses the deduped `Pods · <ns>` tab exactly as CS-18a | §1, §4 S8/S9 |
| ui-shell §5.3 (resource table) | the pods view inside a tab body is the **unchanged CS-06 surface**; during any connect (incl. auth-wait) the main body shows the CS-05 skeleton (priority (b), CS-18a B94) | §2, §4 S2/S3/S8 |
| ui-shell §6.3 (default keybindings) | **no new keybinding and no palette command in CS-18b** — Cancel is a real button reached by `Tab` + `Enter`/`Space`; the CS-18a bindings (`Alt+←/→`, `Ctrl\|Cmd+J`, `Ctrl\|Cmd+Shift+Y`) are untouched; `F5`/`Ctrl+R` stay avoided | §5 |
| ui-shell §7 (state matrix — mandatory) | every applicable state has a frame below; `loading` = skeleton (no full-screen spinner); `error:auth` = verbatim *what broke + why + next step* (D7); `disconnected`/context-switch rows = S6/S9; the new `cancelled` kind is a **quiet** path, not an error frame | §4 |
| ui-shell §9 (untrusted content) | text-only rendering, no `dangerouslySetInnerHTML`, ANSI/bidi stripped **in Rust** before the plugin name can reach the banner, CSP unchanged, secrets never displayed | §7 |
| ui-shell §10 (accessibility) | real buttons, token focus ring, keyboard-only 100 %, no colour-only status (D3), reduced motion, axe-core CI | §6 |
| ipc-contract §5.1/§6.3/§6.4 (🧊 CS-18b rows) | `IpcError` additive `{kind:"cancelled", message}`; `cluster_connect_cancel(context?)` — calling window only, idempotent, never kills the plugin; event `cluster-connect-progress {context, phase:"awaitingCredentials", timeoutSecs}` — `emit_to` invoking window, ≤ 1/attempt, plugin contexts only | §3, §4 S3/S5/S10 |
| ipc-contract §3/§3.5 (additive evolution) | `clusterConnect(context)` TS byte-identical; unknown `phase` values and unknown error kinds keep the UI default branch (forward-compat) | §3, §4 S2, §6 |
| ipc-contract §8.2/§8.4 | error fields never carry bodies/tokens/argv/env; event routing is noise reduction, **not** a security boundary — the UI still filters context/phase itself | §7 |
| ipc-contract §14 (CS-18b update) | cap 4 live builds incl. abandoned; 1 attempt/(window, context), same-key supersede; reload/destroy cancels the window's pending connects; client-build errors never contain plugin argv/env/stdout/stderr (pre-existing leak fixed); refresh-login emits no progress | §4 S6/S7/S9/S10, §7 |
| CS-05 / CS-06 / CS-18a `ui-ux.md` (same repo) | shell chrome (titlebar cells, static sidebar, statusbar), banner pill variants, `ErrorState` frames, placeholders, page-grid DOM order (banner after main → its button tabs last), pods-view internals — **reused unchanged**; CS-18b adds one pill sub-state + one statusbar line | §2, §4 S1/S2/S6–S9/S11, §5 |

**UXR coverage (ui-shell header directive — CS-18b scope):**

| UXR | How this UI meets it | Beyond frozen scope |
|---|---|---|
| **UXR-20** — interactive auth (exec plugin/MFA), P1, F9 (Lens#208, Headlamp#358) | the indefinite `Connecting <ctx>…` becomes an explicit **auth-wait** sub-state: what is happening (`Waiting for browser login… (exec plugin/MFA)`), for which context, how long is left (`m:ss` countdown to Rust's 120 s), and an escape hatch (**Cancel** → `No cluster`, never an error). Timeout ends in `Disconnected` + Reconnect with actionable, leak-free copy (S3–S7) | refresh-token re-login surfacing → follow-up change (ruling Q1); timeout setting → CS-07 (Q5) |
| **UXR-2** — never write `current-context` (P0) | Cancel/timeout/supersede/reload are **window state only**: the picker returns to its placeholder, no kubeconfig file or `current-context` is ever written by any connect/cancel path (B47, DECISIONS #29); the `(current)` option suffix stays a read-only hint | terminal pinning mechanism → CS-10 |

---

## 1. Placement

### 1.1 Where it lives in the shell

**No new activity, zone, panel, dialog, keybinding, or palette command.** CS-18b is a sub-state of the existing cluster banner plus one statusbar line:

- **Titlebar, banner cell** (page-grid col 2, rendered **after** `<main>` in DOM — CS-18a): the `banner-pill` (`role="status"`) gains the **auth-wait** variant of `Connecting`. It contains, in order: the frozen copy `Waiting for browser login… (exec plugin/MFA)`, the context name, `<span data-testid="auth-wait-countdown">` (`m:ss`), and `<button data-testid="connect-cancel">Cancel</button>`. All other pill variants (`No cluster`, plain `Connecting`, `Connected` + `banner-version`, `Reconnecting`, `Disconnected` + `reconnect`) are **unchanged CS-05/18a**.
- **Titlebar, picker cell** (col 3): `ContextPicker` (`context-picker`) is **unchanged** (not in tasks.md allowed files) — placeholder `Select context…`, value `""` after Cancel/quiet-cancelled so the same context can be picked again.
- **Main content column:** unchanged CS-18a zones/tabs. While a connect is in flight (plain or auth-wait) the main body shows the CS-05 `pods-skeleton` (priority (b)); existing tab strips stay visible.
- **Statusbar:** the `connecting` line gains one variant — `● waiting for login…` while auth-wait is shown (design wiring 8; copy design-pinned, **not** test-pinned → EVD-cs-18b-1). All other lines unchanged (`● connecting…`, `● disconnected`, `● <ctx> connected`, `● no cluster`, `k8x <version>`, `mock data` chip).

### 1.2 How the user gets there

Launch → `context-picker` → select a context whose user runs an exec credential plugin (kubelogin/OIDC, `aws eks get-token` + SSO, `gke-gcloud-auth-plugin`, gcp `cmd-path`, MFA) → banner `◌ Connecting <ctx>…` → Rust emits `cluster-connect-progress` (`awaitingCredentials`) → after the **800 ms grace** the pill becomes **auth-wait** (S3) while the browser/MFA login completes in the plugin's own UI. From there: complete the login → `Connected` (S8); click **Cancel** → `No cluster` (S5); pick another context → old attempt cancelled, new `Connecting` (S9); let Rust's 120 s elapse → `Disconnected` + Reconnect + error frame (S6). The same sub-state is reached via the banner's `reconnect` button or a stale tab's `switch-window-context` (both re-issue `cluster_connect` — CS-18a paths, unchanged). **Mock mode never shows auth-wait** (S11).

## 2. Mockup — main state (S3: auth-wait, dark theme `k8x-dark`)

Example context = `prod-eu-west` (the acceptance-test fixture name; real evidence uses the kind fixture copy — feature §4.3). First connect: no tabs yet. The pill keeps the Connecting info tone and `◌` glyph † (waiting is normal, not an alarm — no colour-only meaning, D3); spacing between the four pill parts is the pill's existing flex gap †.

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ TITLEBAR — App.tsx (CS-05/18a page grid; banner cell AFTER main in DOM → connect-cancel is the LAST tab stop, §5)        │
│  k8x    [◌ Waiting for browser login… (exec plugin/MFA)   prod-eu-west   2:00   [ Cancel ]]      [ prod-eu-west     ▾]  │
│  logo    banner-pill (role="status", aria-live="polite")   └ context      └ auth-wait-countdown   context-picker          │
│          └ auth-wait variant of Connecting                              └ connect-cancel          (CS-05, unchanged;    │
│                                                                                                    shows the context   │
│                                                                                                    while connecting)   │
├──────────────┬─────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ SIDEBAR      │ ZONE-MAIN — <section data-testid="zone-main" aria-label="Main area">                                    │
│ (static CS-05│  (no tabs during a first connect → tabstrip invisible; on Reconnect the existing strip stays visible)   │
│ placeholder, │ ┌─────────────────────────────────────────────────────────────────────────────────────────────────────┐ │
│ unchanged)   │ │ ░░░░░░░░░░░░ ░░░░░░░░░░░░░░░░ ░░░░░ ░░░ ░░░░░░░░   pods-skeleton (CS-05, static, aria-hidden)      │ │
│              │ │ ░░░░░░░░░░░░ ░░░░░░░░░░░░░░░░ ░░░░░ ░░░ ░░░░░░░░   — the skeleton stays for the WHOLE wait         │ │
│              │ │ ░░░░░░░░░░░░ ░░░░░░░░░░░░░░░░ ░░░░░ ░░░ ░░░░░░░░   (main-body priority (b): connecting !== null)   │ │
│              │ └─────────────────────────────────────────────────────────────────────────────────────────────────────┘ │
│              │  (zone-bottom / zone-right ABSENT from the DOM — no tabs there, CS-18a render rule)                     │
├──────────────┴─────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ STATUSBAR — App.tsx <footer>   ● waiting for login… │ k8x 0.1.0          (no mock chip — real Tauri mode)              │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Region → component/testid legend: titlebar = `banner-pill` (auth-wait variant: frozen copy + context + `auth-wait-countdown` + `connect-cancel`) + `context-picker` · main = `zone-main` > `pods-skeleton` · statusbar = the `● waiting for login…` line (B46). The countdown starts at `2:00` and ticks each second (`1:59`, … — B35/B38); it is display-only: at `0:00` the UI keeps waiting for Rust (S4, design deviation 4). Nothing else in the shell changes while auth-wait is shown.

## 3. Components

| Component (file) | Props / data source (IPC per design.md frozen interfaces → `lib/api.ts` → `bindings.ts`) | Responsibility |
|---|---|---|
| `ui/src/App.tsx` | `connect(name, onProgress)` (B37); event `cluster-connect-progress` via the adapter callback (B4/B29); `cancelConnect(name)` (B32/B41/B44); existing `now`/`seq`/`connecting`/`selected`/`disconnected` state | New state `authWait = { since: number, timeoutSecs: number } \| null` alongside `connecting` (design wiring 2). Valid progress = same attempt (seq token) **and** `p.context === name` **and** `p.phase === "awaitingCredentials"` (B39); record `{since: Date.now(), timeoutSecs}`, start the **800 ms** grace (`AUTH_WAIT_GRACE_MS`); when it fires and the attempt is still connecting → render the auth-wait pill variant (B38). Cancel: `void cancelConnect(name)`, bump seq, clear `connecting`/`authWait`, `selected = ""` → `No cluster` (B41). Quiet `cancelled` rejection: same end state without the cancel call; `describeViewError` gains a `cancelled` branch that never renders a frame (B43, wiring 5). `auth` rejection → existing CS-18a Disconnected path (B42). Different-context pick → `cancelConnect(prev)` before `connect(new)`; same-name pick → no cancel (B44, wiring 7). Statusbar line variant (B46). No persistence, no kubeconfig write (B47) |
| `ui/src/lib/shell/authWait.ts` | — (pure) | `AUTH_WAIT_GRACE_MS = 800` (B34); `formatCountdown(remainingMs)` → `m:ss`, seconds rounded **up**, ≤ 0/`NaN` → `"0:00"` (B35/B36). Countdown value = `formatCountdown(since + timeoutSecs*1000 − now)` (wiring 3) |
| `ui/src/lib/api.ts` | sole Tauri adapter (DECISIONS #14): `commands.clusterConnect` (TS byte-identical), `commands.clusterConnectCancel`, `events.clusterConnectProgress` | `connect(context?, onProgress?)`: Tauri mode registers the progress listener **before** invoking, forwards only payloads with `context === (context ?? null)`, unlistens on settle (resolve **or** reject), rethrows `IpcError` as-is (incl. `cancelled`) (B29–B31). `cancelConnect(context?)`: invokes `clusterConnectCancel(context ?? null)`, **never rejects** (B32). Mock mode: fixtures, no progress ever; cancel resolves without a backend (B33) |
| `ui/src/lib/bindings.ts` | `just gen-types` — never hand-edited; regenerated at `[red]`, must not drift | Adds `clusterConnectCancel(context)`, `events.clusterConnectProgress`, `ClusterConnectProgress_Serialize`, `ConnectPhase`, `IpcError` `cancelled` variant; `clusterConnect(context)` unchanged (deviation 7) |
| `ui/src/components/ContextPicker.tsx` | `listContexts` (CS-05, unchanged) | **Unchanged** (not in allowed files): placeholder `Select context…`, `(current)` suffix, native `<select>` semantics; App resets its value to `""` on Cancel/quiet-cancelled |
| `ui/src/index.css` | tokens only (eslint C1 — no hex) | Only if the Cancel button/countdown need styling beyond the existing pill button tokens (`border-border`, `bg-panel`, `text-muted`, focus `--color-accent` — the `reconnect` button precedent); no new theme surface |
| Rust (data source, not UI files): `k8x-app` `cluster_connect` / `cluster_connect_cancel` / `stop_window_connects`; `k8x-kube::auth`; `k8x-core::pending` | design.md §Frozen interfaces | Emit `cluster-connect-progress` (`emit_to` invoking window, ≤ 1/attempt, `timeoutSecs = 120`); decide the timeout; reject `cancelled`/`auth` with the static sanitized messages (feature §6); registry keyed `(window.label(), context ?? "")` |

**Data flow per render:** valid progress → `authWait` set + grace timer → (800 ms, still connecting) → pill variant + statusbar line; countdown re-renders **each second** while auth-wait is shown. Implementation note (not interface): drive the countdown with a 1 s interval **started when auth-wait becomes visible and cleared when it ends** (cancel/settle/unmount) — the acceptance tests install fake timers *after* the first render, so the mount-time freshness tick alone is not a reliable driver; the grace is a `setTimeout(AUTH_WAIT_GRACE_MS)` from progress receipt. A connect that settles inside the grace never flashes auth-wait (B40); the grace timer and listener are cleaned up on every exit path.

## 4. States

Coverage of the ui-shell §7 matrix + template checklist: `first-run`/`empty:no-context`/`empty:no-kubeconfig` = S1 + unchanged CS-05 placeholders (its ui-ux S1/S2/S3 — not restated); `loading` = S2/S3 skeleton **immediately** (CS-05, no spinner delay); `empty:no-object`/populated/long data = the **unchanged CS-06 pods view** inside the tab body after S8 (virtualization, columns, formatting — CS-06 ui-ux, not restated); `error:auth` = S6/S7 (verbatim D7 frame); `error:config`/`error:k8s`/`error:notFound`/`error:invalid` on connect = unchanged CS-05/18a Disconnected + catalog path (S7 note); the new `cancelled` kind = **quiet** S5/S10 (never a frame); `disconnected`/context-switched = S6/S9; `reconnecting`/`stale since…` = unchanged CS-06/18a (watch-level, no auth-wait — ruling Q1); `forbidden`/`read-only`/`feature-off`/`metrics-unavailable` = untouched (no new view). Exact strings: feature §6. Every state has a frame; unchanged chrome is elided. Example context: `prod-eu-west`.

**S1 — no cluster (start; also the end state of S5/S10)** — CS-05 frame unchanged:

```
│ TITLEBAR   k8x   [ No cluster ]                              [ Select context…  ▾]  │
│                  banner-pill (muted)                        context-picker, value ""│
│ ZONE-MAIN  ┌────────────────────────────────────────────────────────────────────┐   │
│            │              No cluster connected                                 │   │
│            │   Select a kubeconfig context in the title bar to see its pods.    │   │
│            └────────────────────────────────────────────────────────────────────┘   │
│ STATUSBAR  ● no cluster │ k8x 0.1.0                                                 │
```

**S2 — plain Connecting** (picker select / Reconnect; the first 800 ms after progress, a non-plugin context, or invalid progress — B38/B39/B40; skeleton immediately):

```
│ TITLEBAR   k8x   [◌ Connecting prod-eu-west…]                [ prod-eu-west     ▾]  │
│                  banner-pill (info tone) — NO countdown, NO Cancel yet              │
│ ZONE-MAIN  ┌ ░░░░░░░░░░░░ ░░░░░░░░░░░░░░░░ ░░░░░ ░░░ ░░░░░░░░ ┐  pods-skeleton     │
│            │ ░░░░░░░░░░░░ ░░░░░░░░░░░░░░░░ ░░░░░ ░░░ ░░░░░░░░ │  (CS-05, static,   │
│            └ ░░░░░░░░░░░░ ░░░░░░░░░░░░░░░░ ░░░░░ ░░░ ░░░░░░░░ ┘   aria-hidden)     │
│ STATUSBAR  ● connecting… │ k8x 0.1.0                                                │
```

A progress payload for **another context** or an **unknown phase** is ignored — the pill stays exactly this (B39, forward-compat). A connect resolving inside the grace goes straight to S8 without ever showing S3 (B40).

**S3 — auth-wait** (valid `awaitingCredentials` + 800 ms grace elapsed, attempt still in flight — B38): the §2 full-window mockup. Pill close-up:

```
│ [◌ Waiting for browser login… (exec plugin/MFA)   prod-eu-west   2:00   [ Cancel ]] │
│  banner-pill (role="status")        context name    └ auth-wait-countdown            │
│                                                     └ connect-cancel (name "Cancel")│
│  t = grace end: "2:00" · t + 1 s: "1:59" · … (ceil m:ss, B35)                        │
│ STATUSBAR  ● waiting for login… │ k8x 0.1.0   (B46 — design-pinned, EVD-1)           │
```

The skeleton stays; no tab opens; focus is **not** stolen (the pill is a polite live region — §6). The browser/MFA prompt belongs to the plugin, outside the k8x window.

**S4 — countdown at 0:00, still waiting** (Rust has not returned — B36, design deviation 4):

```
│ [◌ Waiting for browser login… (exec plugin/MFA)   prod-eu-west   0:00   [ Cancel ]] │
│  identical to S3 — the UI NEVER times out on its own; it keeps waiting for Rust's   │
│  decision (usually immediate after 0:00). Cancel still works. Zero/negative/NaN     │
│  remaining all clamp to "0:00" (B36).                                               │
│ STATUSBAR  ● waiting for login… │ k8x 0.1.0                                         │
```

**S5 — user Cancel → No cluster** (click/`Enter` on `connect-cancel` — B41; **never** Disconnected, **never** an error frame):

```
│ TITLEBAR   k8x   [ No cluster ]                              [ Select context…  ▾]  │
│            banner-pill textContent EXACTLY "No cluster"       picker value "" — the │
│            auth-wait gone immediately (before Rust answers)   same context can be   │
│                                                               picked again          │
│ ZONE-MAIN  the S1 placeholder (No cluster connected)                                 │
│ STATUSBAR  ● no cluster │ k8x 0.1.0                                                  │
│  focus → context-picker † (the button just disappeared; tests do not constrain focus)│
│  Rust then rejects `cancelled` ("connect to `prod-eu-west` was cancelled") — the     │
│  rejection is consumed QUIETLY: same frame, no reconnect, no error-state (B41/B43).  │
│  The plugin process keeps running until it exits on its own; its late result is     │
│  dropped (seq bump + ticket check) and its limiter permit stays counted (B13).      │
```

**S6 — Rust timeout (120 s) → Disconnected + Reconnect + error frame** (B42; the existing CS-18a path, verbatim D7):

```
│ TITLEBAR   k8x   [✕ Disconnected — prod-eu-west  [ Reconnect ]] [ prod-eu-west   ▾] │
│                  banner-pill (err tone) + reconnect             picker keeps the   │
│                  auth-wait GONE                                 failed context     │
│ ZONE-MAIN  ┌────────────────────────────────────────────────────────────────────┐   │
│            │ ⚠ Cannot connect to prod-eu-west                        [ Retry ]  │   │
│            │ Authentication failed                                    error-    │   │
│            │ timed out after 120s waiting for credentials from exec   state     │   │
│            │ plugin `kubelogin` — finish the browser/MFA login, then  (role=    │   │
│            │ Reconnect; plugins that prompt in a terminal cannot be   "alert")  │   │
│            │ answered by k8x: log in once in a terminal first                   │   │
│            │ Refresh your kubeconfig credentials (token/exec plugin), then try  │   │
│            │ again.                                                             │   │
│            └────────────────────────────────────────────────────────────────────┘   │
│ STATUSBAR  ● disconnected │ k8x 0.1.0                                               │
```

The message is the frozen feature §6 timeout row rendered **verbatim** (the test asserts the `timed out after 120s` fragment; the terminal-prompt clause carries ruling Q2). `Reconnect` (banner) and `Retry` (frame) both re-issue the connect — CS-18a behaviour, unchanged. If abandoned plugins still hold all 4 permits, the retry fails fast with the `pending` message (S7).

**S7 — other connect failures** (plugin exit ≠ 0 / binary missing / unusable output / limiter full / other auth — B14/B15/B16; same frame shape as S6, only the message line differs):

```
│ ZONE-MAIN  error-state, heading "Cannot connect to prod-eu-west", line 1            │
│            "Authentication failed", line 2 = ONE of the frozen static messages:    │
│            · exec plugin `kubelogin` failed (exit code 7) — run it in a terminal   │
│              to see its output, then Reconnect                                     │
│            · exec plugin `kubelogin` not found — install it and make sure it is on │
│              PATH for k8x (apps started from the desktop may not see your shell    │
│              PATH), then Reconnect                                                 │
│            · too many credential logins still pending (max 4) — finish or close    │
│              the open browser login, then retry                                    │
│            · exec plugin `kubelogin` returned no usable credentials — check the    │
│              plugin version and its apiVersion                                     │
│            line 3 = the same "Refresh your kubeconfig credentials…" step; banner   │
│            ✕ Disconnected — prod-eu-west + Reconnect; statusbar ● disconnected     │
```

No message ever contains plugin argv/env/stdout/stderr/token (feature §6 invariant — the pre-existing kube `AuthExecRun` Display leak is fixed for UI **and** CLI, B28). Non-auth connect failures (`config`/`invalid`/`k8s`/`notFound`) keep the **unchanged** CS-05/18a Disconnected + catalog wording; only `cancelled` is new (quiet, S5/S10).

**S8 — login completed → Connected** (B45; auth-wait cleared, no cancel was called):

```
│ TITLEBAR   k8x   [◆ prod-eu-west  PROD  v…  ● connected]     [ prod-eu-west     ▾]  │
│                  banner-pill + banner-version (CS-18a: v… → sanitized gitVersion;  │
│                  a version failure shows — + reason, never gates Connected — Q3)   │
│ ZONE-MAIN  tabstrip-main: [ Pods · checkout  ✕ ⋯ ] → the intact CS-06 live pods    │
│            view (deduped tab opened/focused exactly as CS-18a B78)                 │
│ STATUSBAR  ● prod-eu-west connected │ k8x 0.1.0                                     │
```

**S9 — context switch while waiting** (pick `kind-k8x-test` during auth-wait — B44; `cancelConnect(prev)` fires **before** `connect(new)`):

```
│ TITLEBAR   k8x   [◌ Connecting kind-k8x-test…]               [ kind-k8x-test    ▾]  │
│                  plain Connecting — NO stale auth-wait/countdown/Cancel            │
│ ZONE-MAIN  pods-skeleton; tabs of a previous session (if any) stay in the strip    │
│            and show their CS-18a [prod-eu-west][stale] badges — unchanged          │
│ STATUSBAR  ● connecting… │ k8x 0.1.0                                                │
│  the old attempt rejects `cancelled` → consumed quietly (S10); the new connect     │
│  can succeed (→ S8). Picking the SAME name again does NOT call cancel — Rust       │
│  supersedes per (window, context) key (wiring 7; manual EVD-1 + review).           │
```

**S10 — quiet cancelled (superseded attempt / window reload or close)** (B43/B26; the user did not press Cancel):

```
│ TITLEBAR   k8x   [ No cluster ]                              [ Select context…  ▾]  │
│ ZONE-MAIN  the S1 placeholder — NO error-state, NO reconnect, banner textContent   │
│            EXACTLY "No cluster"                                                    │
│ STATUSBAR  ● no cluster │ k8x 0.1.0                                                 │
│  triggers: same-key supersede (Rust drops the old sender), PageLoadEvent::Started  │
│  (reload) or WindowEvent::Destroyed → stop_window_connects(label). A reloaded      │
│  window starts fresh and can never inherit an orphan connection (B23/B26).         │
```

**S11 — mock mode** (`pnpm -C ui dev` — no Tauri, no network; B33):

```
│ TITLEBAR   k8x   [◆ prod-eu-west  PROD  v1.33.2  ● connected] [ prod-eu-west    ▾]  │
│ STATUSBAR  ● prod-eu-west connected │ k8x 0.1.0 │ mock data                         │
│  connect resolves fixtures with NO progress ever; cancelConnect resolves without   │
│  a backend. S1/S2/S8 render as usual; S3–S7/S10 are UNREACHABLE — auth-wait never   │
│  appears in mock mode (the `mock data` chip is the only visible difference).       │
```

## 5. Interaction

### 5.1 Pointer

| Target | Action |
|---|---|
| `context-picker` (change) | select a context → `connect(name, onProgress)`; if a connect is waiting: **different** name → `void cancelConnect(prev)` first (B44); **same** name → no cancel call, Rust supersedes (wiring 7) |
| `connect-cancel` (click) | `void cancelConnect(name)`; immediate `No cluster` + picker placeholder (S5, B41); the late `cancelled` rejection stays quiet |
| `reconnect` (click) | Disconnected pill only — re-issues the connect (unchanged CS-18a; can re-enter S2/S3) |
| `error-retry` / `error-focus-picker` | unchanged CS-05/18a `ErrorState` actions (S6/S7) |
| tabs / zones / pods view | unchanged CS-18a/CS-06 — auth-wait adds no pointer surface there |

No context menu on the pill; no drag, no hover-only affordance.

### 5.2 Keyboard

**No new keybinding, no command ID, no palette entry** (ui-shell §6.3; feature §8 — the registry arrives with CS-16). Every CS-18b action is reachable with the existing primitives:

| Keys | Scope | Action |
|---|---|---|
| `Tab` / `Shift+Tab` | window | reach `connect-cancel` (the banner cell is after main in DOM → the pill button is the **last** tab stop while auth-wait is shown, exactly where `reconnect` sits in S6) |
| `Enter` / `Space` on `connect-cancel` | button | native button activation = Cancel (S5) |
| `Enter` / `Space` on `reconnect`, `error-retry` | button | unchanged CS-18a |
| native `<select>` keys on `context-picker` | picker | unchanged CS-05 (open, arrows, type-ahead, `Enter`) — the switch rules of §5.1 apply |
| `Alt+←/→`, `Ctrl\|Cmd+J`, `Ctrl\|Cmd+Shift+Y` | window | unchanged CS-18a (history / zone toggles); they never reload the webview, so a wait survives them |
| `/`, `r`, `Esc`, … in a pods body | pods-view | unchanged CS-06 — unreachable during a first connect (skeleton), unchanged during Reconnect |

`Escape` is deliberately **not** bound to Cancel (no frozen requirement; a new binding would exceed feature §8). `F5`/`Ctrl+R` stay avoided (ui-shell §6.3) — a webview reload mid-wait is still safe: Rust cancels the window's pending connects (S10, B26).

### 5.3 Focus & selection

- **Focus order (DOM order, CS-18a page grid):** `context-picker` → `zone-main` (strip's roving tab entry → per-tab ✕/⋯ → active body controls) → `zone-bottom` → `zone-right` → banner cell (`connect-cancel` in S3/S4, `reconnect` in S6/S7 — last stop) → statusbar (no focusables).
- **No focus steal when auth-wait appears** † — the pill is a polite live region (§6); the user keeps typing/navigating wherever they were. The browser login happens outside the window.
- **After Cancel, focus moves to `context-picker`** † (the activated button disappears; moving focus to the picker lets the user re-pick immediately — tests do not constrain focus; feature §9 last note).
- **Selection model:** `selected` drives the picker; Cancel/quiet-cancelled reset it to `""` (placeholder `Select context…`) so the **same** context can be picked again (B41/B43 — the placeholder option is `disabled` but remains the displayed value). A failed connect keeps the failed context selected (CS-18a, S6).
- One attempt per (window, context) in Rust; the UI's seq token drops every late result of a cancelled/superseded attempt (B41/B43/B44).

## 6. Accessibility

- **Roles & accessible names:** `banner-pill` keeps `role="status"` `aria-live="polite"` (CS-05/18a) — the Connecting→auth-wait→outcome transitions are announced without stealing focus. `connect-cancel` is a real `<button type="button">` whose accessible name is **exactly `Cancel`** (test-pinned via `getByRole("button", { name: "Cancel" })`). `context-picker` keeps `aria-label="Kubernetes context"`; `error-state` keeps `role="alert"` (S6/S7 announce the failure).
- **Countdown:** `<span data-testid="auth-wait-countdown">` is `aria-hidden="true"` † — a per-second polite announcement would flood screen readers; the meaningful announcements are the state transitions (wait started / cancelled / timed out), and the remaining time is available on demand by reading the pill. Tests pin only its text + testid, not its a11y attributes (feature §9 last note).
- **No colour-only status (D3):** auth-wait = full sentence + context + countdown + Cancel button (the info tone † is decorative); timeout = `✕` symbol **and** `Disconnected — <ctx>` **and** the verbatim error frame; success = `● connected` word + symbol.
- **Visible focus:** token focus ring on `connect-cancel` (the `reconnect` button precedent — `border-border`/`bg-panel` + `--color-accent` focus); `index.css` changes, if any, are token-only (eslint C1 — no hex). Focus is never trapped.
- **Keyboard 100 %:** every affordance in §5.1 has a keyboard path in §5.2; no hover-only or mouse-only control is added.
- **Motion:** CS-18b adds **no animation** — the countdown is a once-per-second text update, the skeleton stays static and `aria-hidden`; the global reduced-motion posture is untouched.
- **Contrast/theme:** `k8x-dark` only until CS-07 (ui-shell §8); the pill/statusbar reuse audited CS-05 tokens (`text-info`, `text-warn`, `text-muted`, `bg-panel2`, `border-border2`…), so existing contrast budgets hold; axe-core (ui-shell §10) sweeps the new markup via `just ui-check` — evidence is dark-only (§9 OQ-1).

## 7. Untrusted content rendering

Per ui-shell §9 + ipc-contract §8 — kubeconfig/plugin/cluster output is DATA, never markup:

- **Text-only rendering:** the context name, the plugin display name inside error messages, and every `IpcError.message` render as text nodes (D7 verbatim); no `dangerouslySetInnerHTML`, no data-driven `href`/`src`. The hostile-name posture of CS-18a is unchanged.
- **Rust-side reduction before IPC:** the plugin display name is basename-only, `is_ascii_graphic`, ≤ 64 chars (B7) **before** it can reach the banner/error frame — no bidi/control/ANSI injection from a user-owned kubeconfig. Error messages are **static by construction** (feature §6 table): only sanitized plugin name, exit code, context name, timeout, cap — never argv/env/stdout/stderr/token, never `AuthError` Display/Debug (B12/B14/B15/B16/B28 — fixes the pre-existing leak for UI and CLI).
- **Progress payload is minimal:** `{context, phase, timeoutSecs}` — names and a number, nothing else (B4); the UI forwards only same-context payloads (B29) and drops mismatched context/unknown phase (B39). Event routing (`emit_to`) is noise reduction, **not** a security boundary (ipc-contract §8.4). `timeoutSecs` feeds only the clamped `formatCountdown` (B36) — no injection surface.
- **Boundary validation:** `context` ≤ 253 chars, `validate_arg` names the field but never echoes its value (B24/B25); the registry key uses Tauri-provided `window.label()` — one window cannot cancel another's attempt (B21, Q4).
- **Secrets:** the ExecCredential token lives only inside `kube::Client` (kube's `SecretString`); it is never displayed, logged, or put in `title`/`aria-label`; the connection's `Debug` carries no token (B8). No Secret surface is added.
- **Platform posture unchanged:** CSP and Tauri allowlist untouched; no new remote content; **no kubeconfig/current-context write anywhere** (B47, UXR-2); no filesystem access from the UI; manual evidence uses a **copy** of the kind fixture kubeconfig, never `~/.kube` (feature §4.3).

## 8. Test & evidence mapping

Full 39-test → B-item index: feature.md §3.1 (Rust: `auth_wait.rs` 12, `pending_connects.rs` 7, `wire_connect.rs` 3; UI: `authWait.test.ts` 3, `api.connect.test.ts` 5, `App.authwait.test.tsx` 9 — commit `61e34d1`, frozen). Below: frame/interaction → the tests that pin it → evidence (design.md §Evidence plan; capture steps feature §4.3). Evidence is dark-theme only (§9 OQ-1).

| Frame / interaction | Acceptance tests (committed — frozen) | Evidence |
|---|---|---|
| S1/S5 Cancel → `No cluster`, picker placeholder, quiet late rejection | `App.authwait.test.tsx::Cancel calls cancelConnect(ctx) and returns to No cluster — never Disconnected or an error`; `api.connect.test.ts::cancelConnect invokes the cancel command and never rejects` | EVD-cs-18b-1 (Cancel segment) |
| S2 plain Connecting first; invalid progress ignored; no flash inside grace | `App.authwait.test.tsx::shows plain Connecting first, then auth-wait with Cancel and countdown after the 800 ms grace` (first half); `::ignores progress for another context and unknown phases`; `::a connect that finishes inside the grace never flashes auth-wait` | EVD-cs-18b-1 (connect segment) |
| S3 auth-wait pill: copy + context + countdown `2:00`→`1:59` + Cancel | `App.authwait.test.tsx::shows plain Connecting first, then auth-wait…` (second half); `::passes an onProgress callback to connect`; `authWait.test.ts::grace period is 800 ms`; `::formats m:ss with seconds rounded up`; `api.connect.test.ts::listens for progress BEFORE invoking and forwards only this context's payloads`; `::current-context connect matches progress with context null` | EVD-cs-18b-1 (auth-wait screenshot) |
| S4 countdown clamps at `0:00`, UI keeps waiting | `authWait.test.ts::clamps zero, negative and NaN to 0:00` | EVD-cs-18b-2 (full-120 s capture passes 0:00) |
| S6 timeout → Disconnected + Reconnect + verbatim frame | `App.authwait.test.tsx::a Rust-side timeout (auth error) after auth-wait ends in Disconnected with Reconnect`; Rust `auth_wait.rs::hanging_plugin_times_out_with_actionable_auth_error` | EVD-cs-18b-2 (timeout screenshot, no argv in frame) |
| S7 other auth failures (exit code / missing binary / limiter) | Rust `auth_wait.rs::failing_plugin_error_names_plugin_and_exit_code_but_never_argv_env_or_output`; `::missing_plugin_binary_is_actionable`; `::dropping_the_future_abandons_the_wait_and_the_limiter_tracks_the_running_plugin`; remaining table rows = B16 (review); frame shape = kept-green CS-05 `App.test.tsx` | EVD-cs-18b-2/3 + code review |
| S8 success after auth-wait → Connected | `App.authwait.test.tsx::a successful login clears auth-wait and shows Connected` | EVD-cs-18b-1 (login-completed segment, fake plugin that exits) |
| S9 different-context switch cancels first | `App.authwait.test.tsx::picking another context while waiting cancels the pending connect first`; same-name sub-rule (no cancel) = B44 manual | EVD-cs-18b-1 (same-name re-pick segment) + review |
| S10 quiet cancelled (superseded / reload) | `App.authwait.test.tsx::a cancelled rejection the user did not ask for (superseded / reload) returns to No cluster quietly`; `api.connect.test.ts::rethrows the typed cancelled error and unlistens`; Rust `pending_connects.rs` (7: supersede, tickets, per-window cancel, `remove_window`) | EVD-cs-18b-1 (reload segment) |
| S11 mock mode: no progress, cancel without backend | `api.connect.test.ts::connect never reports progress; cancelConnect resolves without a backend` *(green guard)* | — (mock mode is the capture vehicle of CS-18a evidence; auth-wait unreachable) |
| Statusbar `● waiting for login…` (B46 — design-pinned, not test-pinned) | — | EVD-cs-18b-1 |
| Wire shapes behind every frame | `wire_connect.rs::progress_event_name_is_kebab_case_without_dots`; `::progress_wire_shape`; `::ipc_error_cancelled_is_additive_and_tagged`; `auth_wait.rs::frozen_constants`; `::connect_phase_wire_value` | EVD-cs-18b-3 (`just check` logs) |
| Rust command bodies B24–B26/B28 (`k8x-app` has no test targets — tauri#14580) | — (manual by design; registry/wire units above) | EVD-cs-18b-1/2 + EVD-cs-18b-3 (bindings no-drift) |
| kubeconfig never written (B47) | — (fixture-copy diff + review) | EVD-cs-18b-1/2 |

**Evidence items** (design.md §Evidence plan; feature §4.3): **EVD-cs-18b-1** real kind app + fake exec plugin in a **copy** of `./.tmp/kubeconfig` — auth-wait + countdown + Cancel → `No cluster`, statusbar line, reload mid-wait, same-name re-pick (screenshot/video); **EVD-cs-18b-2** timeout → `Disconnected` + Reconnect + leak-free frame (full 120 s wait, or a shortened timeout **only in a manual debug build that is never committed**); **EVD-cs-18b-3** real `just check` / `just ui-check` / `BASE_REF=f4b2c29 just guard` logs + `just gen-types && git diff --exit-code ui/src/lib/bindings.ts`.

## 9. Out of scope / open questions

**Out of scope (implementer must not build; full list with sources in feature.md §8):** auth-wait for refresh-token re-login during `/version`/list/watch (ruling Q1 — existing timeout hints are the only surface; follow-up change); forcing `interactive_mode = Never` / setting `KUBE_RS_UNSTABLE_CREATE_NO_WINDOW` (Q2 — the frozen error copy carries the GUI limitation instead); folding `/version` into connect (Q3 — CS-18a deviation 1 stands); cross-window cancel (Q4 — per calling window); a timeout setting (Q5 — 120 s constant until CS-07); `map_config_error`/`map_read_error` sanitization review (Q6 — L1 follow-up before CS-10); killing the plugin process (no child handle — Cancel is stop-waiting only); any new IPC command/event/field, keybinding, palette command, activity/zone/panel, persistence, light theme, or multi-window UI (P1 has only window `main`; the per-window registry machinery exists but no second window is built).

**Open questions (UI-specific — none contradicts frozen interfaces or tests):**

- **OQ-1 (dark-only evidence).** Template §8 asks for light + dark evidence; only `k8x-dark` exists until CS-07 (ui-shell §8) — all screenshots/videos are dark, as in CS-05/06/18a OQ-3.
- **OQ-2 (demo HTML has no auth-wait screen).** `k8x-ui-demo.html` (draft v0.3) shows only the connected `cluster-pill` (≈ line 305); there is no Connecting/auth-wait/Cancel mockup to mirror. The pill shape is the visual anchor; ui-shell §4.2's CS-18b update note + the frozen tests define the sub-state. Approved docs win on any conflict (ui-shell §1 precedence); updating the demo is its owner's task (ui-shell §11.8). No implementer action.
- **OQ-3 († designer-defined details).** The review may adjust these without touching frozen surface: the countdown's `aria-hidden="true"` (§6), focus-to-picker after Cancel (§5.3), no focus steal when auth-wait appears (§5.3), the info tone + `◌` glyph continuity and flex-gap spacing of the pill (§2). The statusbar copy `● waiting for login…` is **design-pinned** (wiring 8) but not test-pinned — evidenced by EVD-cs-18b-1 (B46). The dedicated countdown interval (§3 note) is an implementation requirement derived from the frozen tests' fake-timer setup, not a new interface.
- Cross-cutting source notes (proposal sketches superseded — N1; demo gap — N2; architect rulings Q1–Q6 and the pre-existing-leak note) live in **feature.md §9** — not repeated or resolved here.

---

*Cites ui-shell §3 / §5.3 / §6.3 / §7 / §9 (footer mandate) plus §4.1 / §4.2 (incl. the CS-18b update note) / §8 / §10 and ipc-contract §3 / §5.1 / §6.3 / §6.4 / §8 / §14 — see the citation index in the header. † = designer-defined detail (feature.md §9 last note).*
