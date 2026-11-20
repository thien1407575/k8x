# cs-h3-findings — Design

Zones come from `zones.toml` (read-only): `crates/k8x-term/*` = **B** (except `src/sensitive/*` = A, untouched),
`crates/k8x-app/src/*` = **B**, `crates/k8x-config/*` = **A**, `ui/src/**` and `openspec/**` = **C**.
No new dependency, no `unsafe`, no `unwrap`/`expect`/`panic!` in production paths, no frozen interface changes
(`ui/src/lib/bindings.ts` is not touched; nothing here adds a Tauri command or event).

## 1. Finding register (verified against the code on this branch)

Verdict key: **present** = still in the code, fixed here; **closed** = already satisfied; **residual** = accepted, no code.

| Id | Source | Sev | Zone | Verdict | Where (current) | Fix | Test |
|---|---|---|---|---|---|---|---|
| H3-1 | CS-30 G2 #1 | LOW | B | present | `k8x-term/src/osc.rs:250` `candidate != nonce.as_bytes()` | XOR-fold compare in a small private fn (`len` check, then OR of `a^b`); behaviour identical | `hardening_h3::nonce_compare_*_source_lint` [red]; existing `osc_detector.rs` stays green |
| H3-2 | CS-30 G2 #2 | LOW | B | present | `integration/mod.rs:135` `.replace('\'', "''")` | double each of `'` U+2018 U+2019 U+201A U+201B | `hardening_h3::pwsh_pointer_doubles_every_unicode_single_quote` [red] |
| H3-3 | CS-30 G2 #3 | NIT | B | present | `integration/mod.rs:238` `starts_with('c'\|'C')` | `contains('c') \|\| contains('C')` on the cluster | `hardening_h3::fish_clustered_command_flags_disable_integration` [red] |
| H3-4 | CS-30 G2 #4 | NIT | B | present | `integration/mod.rs:206,242` | bash/zsh: an arg that does not start with `-`/`+` is a script operand => conflict (same rule as `pwsh_conflict`) | `hardening_h3::bash_and_zsh_bare_operands_disable_integration` [red] |
| H3-5 | CS-30 G2 #5 | NIT | B | present (bash, zsh `.zshrc`); n/a pwsh, fish | `BASH_SCRIPT:313`, `ZSHRC_SCRIPT:470` delete the file last, after `. ~/.bashrc` / `. ~/.zshrc` | move `rm -f` to the line right after the nonce assignment (the nonce is already in a shell variable); pwsh/fish chain no rc file, unchanged | `hardening_h3::bash_and_zsh_delete_the_nonce_file_before_chaining_the_users_rc` [red]; `integration_scripts::every_script_file_deletes_itself_after_sourcing` stays green |
| H3-6 | CS-30 G2 #6 | NIT | B | present | `integration/dir.rs:153-173` checks mode only | `#[cfg(unix)]`: owner uid of `base` must equal the uid of the instance dir created next (`MetadataExt::uid()`; no libc/`geteuid`, no unsafe, no dep); mismatch => static `err(..)`, instance dir removed | `hardening_h3::script_store_checks_the_owner_*_source_lint` [red]; behaviour needs a foreign-owned dir (root) — see OQ-6 |
| H3-7 | CS-30 G2 #7 | NIT | B | present | zsh login shell: `ZDOTDIR` = private dir at `.zprofile` time, so the user's `.zprofile` is never read. `.zlogin` is fine (read after `.zshrc` restored `ZDOTDIR`) | write a third file `.zprofile` (no nonce): chain the user's `.zprofile` (carrier var or `$HOME`), `rm -f` itself, never touch `ZDOTDIR`; add it to `Injection.files`. A non-login shell never reads it; the session dir cleanup removes it | `hardening_h3::zsh_chains_the_users_zprofile_*` [red]; `every_script_file_deletes_itself_*` covers the new file |
| H3-8 | CS-30 G2 #8 | NIT | C | present (docs) | CS-19/20 are ON HOLD; the constraint lives only in a review | record as a spec requirement (`specs/h3/spec.md` R-H3-9): raw terminal `Output`/scrollback never reaches agent surfaces or logs | none (spec only; guarded by CS-19/20 G1 when resumed) |
| H3-9 | CS-30 G2 #9 | LOW | C | present | `ui/src/lib/terminal/linkify.ts:56`, wired at `App.tsx:1662` (pods cache only) | `findLinks` returns `[]` unless `intent.resource` is a pod token (`po`, `pod`, `pods`, case-insensitive) | slice H3-2 UI test (pass 2, OQ-7) |
| H3-10 | CS-30 G2 #10 | NIT | C | present | `TerminalView.tsx:297,446` `linkIntent` only set, cleared on resize | clear on every `detected` event and on a `commandFinished` that is not a linkable `get` | slice H3-2 UI test |
| H3-11 | CS-31 G2-31-3 LOW-3 | LOW | C | present | `App.tsx:2570-2575` rebind drops the pending save (<=500 ms of edits) | flush **before the rebind starts**, see section 2 | slice H3-2 UI test |
| H3-12 | CS-31 G2-31-3 LOW-4 | LOW | C | present | `App.tsx:2577-2581` `.catch(() => undefined)` | static toast `loadFailed` (visible UI, `ui-ux.md`); no baseline, window still never saves (safe direction) | slice H3-2 UI test |
| H3-13 | CS-31 G2-31-3 NIT | NIT | C | present | `App.tsx:2558` baseline set before `layoutSave` resolves | on **rejection** restore the previous baseline (if no newer baseline was set), so the next change retries; success path unchanged (keeps the optimistic baseline, no revert race) | slice H3-2 UI test |
| H3-14 | CS-31 G2-31-3 NIT | NIT | C | present | `ui/src/lib/shell/layout.ts:224` `mergeRestoredLayout` keeps an unpinned tab next to the restored pinned tab with the same target | drop a *kept* activity that is unpinned, has no `sessionId`, and equals a restored activity on (zone, kind, clusterId, namespace, target); the restored pinned tab wins (keeps "reload never re-saves", `layout.merge.test.ts`) | slice H3-2 UI test |
| H3-15 | CS-31 G2-31-3 (pre-existing) | NIT | C | present | `App.tsx:2430` raw `0x00` inside `" empty"` (grep treats App.tsx as binary) | replace the byte with the escape `"\0empty"` (same key semantics: only compared inside `pendingOpens`); byte-level replace, see tasks.md | `grep -c -a -P '\x00' ui/src/App.tsx` = 0; existing `App.*` tests green |
| H3-16 | CS-31 G2-31-2 LOW-1 | LOW | B | present, **OQ-1** | `k8x-app/src/layout.rs`: `clear_window` only on close (386, 469); a rebound pop-out keeps its flag | slice H3-3, only after OQ-1 | guard test, written after OQ-1 |
| H3-17 | cs31a NIT-3 | NIT | A | present | `k8x-config/src/layout_store.rs:141` removes the temp only on error; a kill between open and rename leaves `layout.json.tmp-<pid>-<nanos>` | best-effort sweep in `write_layout_bytes`: remove regular, non-link `layout.json.tmp-*` files older than a bound (e.g. 1 h) in the trusted dir before writing; never follows links, never fails the save | Opus writes tests (Zone A path) |
| H3-18 | cs31a LOW-5 | LOW | A | present | `k8x-config/tests/layout_store.rs` frozen; gaps: `check_dir_path` (relative/UNC/credential component), Windows file-level link, handle re-check, temp cleanup on error, `Io` no-path-echo, substring temp-name lint | new test file `crates/k8x-config/tests/layout_store_h3.rs` (Zone A path, Opus) | Opus |
| H3-19 | cs31a NIT-1 | NIT | C | present (docs) | `cs-31-layout/design.md` section 3 says "metadata AND a bounded read"; code uses the bounded read only | reword (Opus, with H3-A) | none |
| H3-20 | cs31a NIT-2 | NIT | A | **OQ-2** | `NotWritable` renders as "settings are read-only"; `error.rs` is frozen | no change unless Opus approves a new variant/message | - |
| -- | cs31a LOW-1, LOW-3, LOW-4 | LOW | A | **residual** | see proposal "Out of scope" | none | - |
| -- | cs31a LOW-2 | LOW | B | **closed** | cs-31 G2-31-2 pinned `layout_dir_comes_only_from_settings_dir` | - | existing |
| -- | G2-31-2 MED-1, LOW-2, NIT-1 | - | B | **closed** | fixed in 31-2-fix (bad669a), Opus re-check | - | existing |
| -- | CS-30 design-review L1-L3, N-items for 30-2 | - | B | **closed** | g2-review.md: M1-M3, M5, M7, L1/L2/L3 met; `dropped_marks` has no logging use (grep `crates/**/src`: only getters); skipped OSC never buffered (`osc.rs:179`, `MAX_OSC_PAYLOAD`) | - | existing |
| -- | CS-30 design-review L4, N1-N3 for 30-3 (re-check pin at chip click, no spinner after lost `D`, rc may override KUBECONFIG) | - | C | **OQ-3** | whole-change G2 verified D9 and chip no-auto-execute but did not record these three individually; `handleChipNavigate` (`TerminalView.tsx:232`) forwards the target without a pin re-check | planner could not verify "closed" with evidence | - |
| -- | G2-31-2 NIT-2..4, IA-31-2-a NIT-2/3 | NIT | B | **unrecoverable, OQ-4** | texts exist only in the lost review prompt; the design-review NIT-2 (`layout_pop_out`/`layout_redock` return `()`) is already satisfied (`pop_out_response_carries_no_label`) | Opus supplies the text or drops them | - |
| -- | LOW-2 multi-process last-writer-wins | LOW | A/B | **out of scope** | proposal | none | - |

## 2. H3-11 — flush on rebind (the dangerous one)

`layout_save` takes **no cluster**: Rust reads the window's binding at save time under the layout lock
(`layout.rs:21-30` known limitation). Flushing from the `windowClusterId` effect (`App.tsx:2568`) is therefore wrong: by the time
that effect runs Rust may already be rebound, so the OLD cluster's arrangement would be written under the NEW key, every time.

Required order, inside `connectAnd` (`App.tsx:2328`), **before** `setPinned(null)` and before the `connect()` IPC:

1. If a debounced save is pending (`layoutPendingWireRef.current !== null`) and `pinnedRef.current !== null`, call the save and **await its
   settlement** (resolve or reject; a rejection shows the existing `saveFailed` toast and the rebind proceeds — never blocks the connect).
2. Only then proceed with the existing `setPinned(null)` / `connect(...)` code.

Rules: the await is bounded by the IPC itself (no new timer); the `seq` token check after the await keeps the existing supersede
semantics (a second `connectAnd` that started meanwhile wins); `flushLayoutSave` is declared after `connectAnd`, so the worker
reaches it through a ref (`flushLayoutSaveRef`) — no reordering of the file. There is no UI call site of `cluster_disconnect`
today; if one is added the same rule applies (stated in the spec, R-H3-6).

Known and unchanged: the stale-write race for a rebind that starts *outside* `connectAnd` (none exists today).

## 3. H3-12 — load failure toast

`layoutGet().catch(...)` (still superseded-guarded by `active`) sets `{ kind: "loadFailed" }`. Static text (no cause echoed, same rule
as the other layout toasts): "The saved layout could not be loaded. Changes to the layout will not be saved until you run Reload layout."
The toast carries the existing "Reload layout" button (same handler as the defaulted toast); no "Reset layout" button (the file state
is unknown, resetting would delete something we could not read). `baselineRef` stays `null` => the window never saves (unchanged,
safe). `workbench.reloadLayout` recovers: it calls `layoutGet`, `applyLayoutView` sets the baseline.

## 4. Slice interfaces (no signature changes)

- k8x-term: private helpers only (`ct_eq(&[u8], &[u8]) -> bool` in `osc.rs`; extend `bash_conflict`/`zsh_conflict`/`fish_conflict`;
  `ZPROFILE_SCRIPT` const + one more `dir.write_file(".zprofile", ..)`; `Injection.files` gains `.zprofile`). `build_injection` signature,
  `ShellKind`, `IntegrationError`, `ScriptStore::open` signature unchanged.
- ui: `findLinks` signature unchanged; `mergeRestoredLayout` signature unchanged; `LayoutToast` union gains `{ kind: "loadFailed" }` (file-local type in `App.tsx`).
- k8x-config (Zone A): `write_layout_bytes` / `read_layout_bytes` signatures unchanged.

## 5. Mini threat model (Zone B/A items)

- H3-1/H3-2/H3-5/H3-6/H3-7 tighten an existing boundary (nonce secrecy, quoting, owner trust); none widens exposure. H3-7 adds one file to the
  private 0700 per-session dir, created `create_new` 0600 like the others, carrying no secret.
- H3-4 and H3-3 fail closed (integration off, plain session); a user with a script operand loses marks, never gains a spoofable path.
- H3-17 deletes files: only regular, non-link, `layout.json.tmp-` prefixed, inside the already-trusted dir, best effort, errors ignored; it must
  never delete `layout.json` itself or follow a link (Fable review point).
- UI items touch no IPC surface; H3-12 adds a static string only.

## 6. Open questions (planner) — each with a recommended answer

- **OQ-1 (H3-16, pop-out flag survives rebind).** Should rebinding a pop-out window to another cluster clear its pop-out flag (making it an ordinary
  window that can own that cluster's layout), or keep it a pop-out until it closes? The fix needs a hook at the rebind site in
  `commands.rs`/`connect.rs`/`window.rs`, whose call sites are pinned by `window_f1_guard.rs`/`window_open_guard.rs` (IA-31-2-a); a new call there
  needs a planner-owned guard edit (integrity-ack). *Recommended:* **do not fix in H3-3 now**; keep the flag (safe: a flagged window never saves,
  never owns) and document it in the `layout.rs` module comment. Reopen only if pop-outs become rebindable in the UI (no switcher path for a pop-out
  was found). If Opus wants the fix: clear the flag in the same lock section that applies the rebind, with one new insert-only guard.
- **OQ-2 (H3-20, `NotWritable` wording).** The message is wrong for the layout store but `error.rs` is frozen and shared with settings.
  *Recommended:* leave as is (no leak, cosmetic); drop.
- **OQ-3 (CS-30 L4, N1-N3).** Opus to confirm whether the three 30-3 requirements (pin re-check at chip click, no infinite spinner after a lost `D`,
  rc/direnv overriding KUBECONFIG) were verified in the 30-3 review. *Recommended:* if not, one extra G2 reviewer question on the H3-2 diff
  (`TerminalView.tsx` is in that slice); no separate slice.
- **OQ-4 (G2-31-2 NIT-2..4, IA-31-2-a NIT-2/3).** Source text is not in the repo (`tasks.md` and EVD-5 only say "NIT-2..4 -> CS-H2"). *Recommended:*
  Opus pastes the one-line texts into this change's `tasks.md`; otherwise drop them (the G2-31-2 fix round closed the review).
- **OQ-5 (H3-4, bare operand).** Failing closed on any non-dash arg also disables integration for `bash -o vi` / `zsh -o promptsubst`
  (the option's value looks like an operand). *Recommended:* accept (fail closed, consistent with `pwsh_conflict`); such users keep a plain terminal.
  Alternative (parse option arities) is more code for an edge case.
- **OQ-6 (H3-6, no behavioural red test).** A foreign-owned 0700 base dir needs root. *Recommended:* accept the source lint; the cfg(unix) body is
  exercised on CI Linux by the existing `integration_dir.rs` (must stay green) which proves the new check does not reject a normal dir.
- **OQ-7 (H3-2 red tests).** `ui/node_modules` is absent in this worktree, so UI reds cannot be verified red. *Recommended:* the UI-lane red tests are
  written in a second planner pass in a worktree with `pnpm install`, after Opus approves this G1; slice H3-2 starts only when they are committed (`red` condition, #49).
- No existing test needs to change: `integration_scripts.rs` (conflict table, self-delete, zsh), `layout.merge.test.ts` (reload never re-saves) and
  `linkify.test.ts` (resource `pods`) are all compatible with the fixes above.
