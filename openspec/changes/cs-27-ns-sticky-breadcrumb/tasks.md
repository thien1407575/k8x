# Tasks — cs-27-ns-sticky-breadcrumb

Zone C, UI only. Implementer: cheap OpenCode worker (ui lane). Branch `ai/cc/cs-27-ns-sticky-breadcrumb` (from `ai/cc/p1-integration` 53f17ed). Never push. No new dependencies. Escalate after 2 CI failures.

## Allowed files (exact)

Production (implementer edits):
- `ui/src/lib/shell/stickyNamespace.ts` (replace the stub body; signature frozen)
- `ui/src/components/shell/ClusterBanner.tsx`
- `ui/src/lib/commands/breadcrumb.ts`
- `ui/src/components/shell/Breadcrumb.tsx` (doc comment only)
- `ui/src/App.tsx`

READ-ONLY for the implementer (committed red, do not edit to pass):
- `ui/src/lib/shell/stickyNamespace.test.ts` (new, 9 tests)
- `ui/src/components/shell/ClusterBanner.test.tsx` (new, 5 tests)
- `ui/src/App.stickyns.test.tsx` (new, 7 tests)
- the modified existing tests listed below

Nothing else. Not allowed: `ui/src/lib/bindings.ts`, any Rust, Zone A (`zones.toml`), `docs/vi/*`.

## Existing tests changed by the architect — integrity-ack IA-27-a

Reason for every item: "R-27-b ruling (maintainer report 2026-11-19)"; only the cluster-crumb assertions changed.
- `ui/src/lib/commands/breadcrumb.test.ts`: dropped the `CLUSTER` constant and the leading cluster crumb in every expectation; "cluster only" cases now expect `[]`; indexes shifted (`[1]`→`[0]`, `crumbs[3]`→`crumbs[2]`, `toHaveLength(4)`→`3`, `3 + 3 + 4`→`2 + 2 + 3`); hostile-name test now uses a hostile `clusterId` + context and asserts crumbs are `["namespace","kind"]` and the name appears nowhere.
- `ui/src/components/shell/Breadcrumb.test.tsx`: fixture `CRUMBS` without the cluster crumb; button texts/testids/aria index, separator count 2→1; "each level runs its request" clicks the kind crumb instead of the cluster crumb (2 calls kept); the hostile-text test uses a hostile NAMESPACE crumb (`breadcrumb-namespace`) instead of a cluster crumb.
- `ui/src/App.goto.test.tsx` (describe "App — titlebar breadcrumb"): `crumbs()` expectations without `"prod-eu-west"` (`["checkout","pods"]`, `["checkout","deployments"]`, `["kube-system","deployments"]`, index `[2]`→`[1]`); the last test now opens the context picker through the banner button `Change cluster: prod-eu-west` instead of `breadcrumb-cluster`; test titles adjusted.
- `ui/src/App.window.test.tsx`, `ui/src/App.nspicker.test.tsx`: NOT changed (they read `cluster-banner` text / `breadcrumb-namespace`, still valid).

## Work (one slice)

- [x] 1. `stickyNamespace` body (design.md §Interfaces); `just ui-check` for `stickyNamespace.test.ts` green.
- [x] 2. `ClusterBanner`: button variant (`onChange`); `ClusterBanner.test.tsx` green.
- [x] 3. `breadcrumbOf` without the cluster crumb, `CrumbLevel` without `"cluster"`, doc comments (`breadcrumb.ts`, `Breadcrumb.tsx`); `breadcrumb.test.ts`, `Breadcrumb.test.tsx` green.
- [x] 4. `App.tsx` wiring (design.md §App wiring 1-4); `App.stickyns.test.tsx`, `App.goto.test.tsx` green.
- [x] 5. Full `just ui-check` green (tsc + eslint + vitest), no other test touched. (1815/1815 after e0d297f, headless tick 5afa73cb)

> Implementer note (2026-11-19, opencode/qwen4-max-preview): wiring 1-4 IS implemented;
> `App.goto.test.tsx` fully green; 20/22 red tests fixed, 0 regressions (full vitest
> 1813 passed / 2 failed; tsc + eslint clean; `BASE_REF=42b2f0e just guard` OK).
> BLOCKED on 2 `App.stickyns.test.tsx` assertions that conflict with the frozen design /
> Allowed files: line 164 (one deployments tab — the `:ns` switch opens a NEW tab per
> frozen CS-16b semantics, so the helper's first click leaves a `checkout` tab) and
> line 204 (`getAllByText` in titlebar = 1 — the ContextPicker `<option>` also matches;
> `ContextPicker.tsx` not allowed). Analysis + real outputs:
> `evidence/EVD-cs-27-ns-sticky-breadcrumb-1.txt` §5. Architect ruling needed; no test
> edited, no workaround applied.

## Checks

```
pnpm -C ui exec tsc --noEmit
pnpm -C ui exec vitest run src/lib/shell/stickyNamespace.test.ts src/components/shell src/lib/commands/breadcrumb.test.ts src/App.stickyns.test.tsx src/App.goto.test.tsx src/App.window.test.tsx src/App.nspicker.test.tsx src/App.nav.test.tsx
just ui-check
just guard
```

Red baseline (this commit): `tsc` clean; full vitest = 22 failed / 1793 passed (stickyNamespace 8, ClusterBanner 1, breadcrumb.test.ts 6, App.goto 2, App.stickyns 5). Two new tests pass today by design (regression guards): default namespace when nothing namespaced is open; "No cluster" is text.

## Definition of Done

- All tests above green; full `just ui-check` green; `just guard` OK (test-integrity: only the IA-27-a edits above + IA-27-1-a/b below).
- Deployments in ns X → sidebar StatefulSets opens in X; Pods → Nodes → Deployments keeps X; all-namespaces preserved; default namespace only when nothing namespaced was opened.
- Titlebar shows the cluster once (banner button `Change cluster: <name>`), breadcrumb starts at the namespace.
- Only allowed files changed; no `unwrap`-style shortcuts, no hex colours, text-only rendering.
- IA-27-a and rulings R-27-a/b: Opus self-acked 2026-11-19 (maintainer policy: "tao chỉ duyệt thiết kế và các nguyên tắc. còn lại mày tự approve"); edits are assertion-preserving apart from the removed cluster crumb required by R-27-b.
- IA-27-1-a/b (e0d297f, `App.stickyns.test.tsx`): Opus self-ack 2026-11-19. a: pin "returning to Deployments adds no tab" instead of total=1 (CS-16b dedupe legitimately opens 2). b: ignore ContextPicker `<option>` text in the titlebar duplicate-text check. G2 judged both faithful to intent.
