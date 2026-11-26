# cs-52-settings-ia — G1 design review (Opus, 2026-11-26)

Reviewed (docs @ e4753d7 after G1 doc fixes; reds @ 9c96dcf; synced with ai/cc/p1-integration @ merge 51650f2, no conflicts): proposal.md, design.md (D1-D6, Frozen list, acks), tasks.md, ui-ux.md, feature.md, specs/settings-ia/spec.md, mockup.html and the four [red] acceptance files.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only (no Zone A/B file; no new deps, #36).

## Facts spot-checked in code (cs-52 @ HEAD, post-sync)
- Settings files are untouched by CS-42/45/46/55: `SETTING_KEYS` settings.ts:58, `FOCUSABLE` SettingsPanel.tsx:101, `CLUSTERS_EMPTY` ClustersSection.tsx:20/203 — OK.
- `App.tsx`: `reloadContexts` (~1878: `listContexts` -> `setContexts`, error -> `setViewError("contexts")`), `focusPicker` (~3201), `MainPlaceholder` (~956), `pinned === null` branches now ~5864-5878, footer "no cluster" ~6659, `banner-pill` ~6527-6620 (line refs updated at G1). `empty-main` testid is only on the `pinned !== null` "No open tabs" branch — unaffected, now in the Frozen list.
- `ClusterBanner.tsx:23` `cluster ?? "No cluster"` — the D6 drop is a one-branch change.
- `k8x-kube kubeconfig/mod.rs:47-56`: `list_contexts` returns `Ok([])` on a missing kubeconfig, so the "none" branch (Reload contexts) is reachable; a file that fails to parse stays on the existing `error:config` panel (out of scope).
- `Icon.tsx` `ICON_NAMES` has no `search` and is pinned by `Icon.cs38.test.tsx`.

## Red-test verification (executed at G1, after the sync)
`pnpm exec vitest run <4 files> --maxWorkers=2`: **4 files failed, 35 of 36 tests failed** for the right reason (stub "not implemented"/empty arrays, no "Search settings" searchbox, no `setting-row-*`, swatch still present, no "Connect to a cluster"/CTAs, "No cluster" x3, no "Loading contexts…"). One passes vacuously on the empty stub ("every row belongs to a known section and ids are unique") — it bites once rows exist. No red passes because of merged work. Canvas `getContext` warnings are jsdom noise. (node_modules installed in the worktree with `pnpm install --frozen-lockfile --offline`; lockfile unchanged.)

## Findings and G1 fixes (committed in e4753d7)
1. HIGH (fixed) — D6 renders nothing for an unbound `ClusterBanner`, which breaks two existing tests not in the ack list: `ClusterBanner.test.tsx:30-34` and `App.window.test.tsx:102-106` (CS-23 frozen contract OQ-23-4-3, unbound half). Added Integrity-acks **I-4** and **I-5** with exact replacements, added both files to the 52-3 Allowed files (ack-only), and stated that D6 supersedes the unbound half of OQ-23-4-3 (bound half stays frozen).
2. MED (fixed) — "set KUBECONFIG …, then reload" copy (D6 none body, ui-ux §5, mockup, OQ-3 `CLUSTERS_EMPTY`) is wrong: the env is read at launch. New copy says reload for a file at the default location, restart for KUBECONFIG. Body copy is not pinned by the reds.
3. MED (fixed) — ui-ux §1 magnifier `<Icon>` does not exist; dropped (no `ICON_NAMES` change).
4. LOW (fixed) — stale App.tsx line refs after the sync; `empty-main` added to the Frozen list.

## Assessment
- Settings IA (D1-D5): scroll-spy over one container with all sections mounted keeps every existing panel test and the focus trap valid; search is a pure module (`matchRows`/`splitHighlight`), highlight rendered as React text with `<mark>`, no regex/HTML from the query. Schema keys unchanged, no new settings. Native checkbox switches keep the a11y role; the swatch removal is a planned ack (I-3).
- Empty state (D6): one `EmptyMain` with three branches; "No cluster" appears once (banner pill). CTAs reuse `focusPicker`/`reloadContexts` — no IPC, no context switch path for agents (#34), no cluster writes (#55).
- #57: nav items and CTAs are text (navigation / empty-state CTA exemption); the Close button stays the existing icon button. 24px targets and focus rings specified.

## Rulings on open questions (provisional, recommended options)
OQ-1 scroll-spy, all sections mounted. OQ-2 nav buttons are Tab stops. OQ-3 fix `CLUSTERS_EMPTY` (G1 copy; CS-36 may later point it at "Settings › Kubeconfig sources"). OQ-4 keep both switch styles. OQ-5 the banner pill is the single "No cluster". OQ-6 search scope = label + hint.

## Binding conditions
- 52-3 lands after 52-2 and rebases on the current p1-integration tip (App.tsx is shared with every Phase 4 CS); never resolve by editing tests outside I-2/I-4/I-5.
- I-1..I-5 each in their own `test(cs-52): integrity-ack replacements I-n [integrity-ack]` commit.
- **CS-36 (G1 APPROVED, not merged) overlap** — CS-36 docs need an amendment before 36-3 is queued: (a) rebase onto CS-52; (b) mount KubeconfigSources as a prop-gated nav section (`kubeconfig`), like `safeClusters`, keeping "On cluster switch" last; (c) add `settingsIndex.ts` to its Allowed files with a planned ack on the settingsIndex.test sections list; (d) reuse `EmptyMain` for first run (keep "No Kubernetes contexts found" and add "Add kubeconfig" as a CTA, or ack App.emptyState.test.tsx); (e) use CS-52 nav scroll for "open Settings at section" and the CS-52 modal size, not `max-w-xl`.

## Rebind 2026-11-27 (headless Opus tick, after 52-1 PASS)
Docs changed after approval only in 167f400 (design.md Integrity-ack list): **I-1b** (focus-trap wrap: last nav button -> search box) and **I-1c** (wrap from "On cluster switch" -> search box). Both follow directly from D3 (header = title · search · Close) and OQ-2 (nav buttons are Tab stops); same file as I-1, test-only, no interface change. RATIFIED (provisional for the maintainer batch). tasks.md ticks and evidence are not design changes. Approval rebound to 167f400.

VERDICT: APPROVED
Reviewed-Commit: 167f400926e853980fb22add90e74c546f89f97e
