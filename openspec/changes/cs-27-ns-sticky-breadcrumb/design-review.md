# Design review — cs-27-ns-sticky-breadcrumb

Reviewer: Opus 2026-11-19 (G1, DECISIONS #46). Bugfix whose behaviour the maintainer stated verbatim (feature.md).

- R-27-a (sticky namespace from the most recent namespaced list tab) and R-27-b (cluster once, banner becomes the
  cluster-switch button) match the report; scope is ui/ only, Zone C; red tests cover both bugs plus regression guards.
- Visual change (banner → `kiri-k3s ▾` button) is drawn in CS-26 mockup v6, pending maintainer design approval
  ("tao chỉ duyệt thiết kế và các nguyên tắc"). G1 is approved for building slice 27-1 in its branch only;
  the merge into integration waits for the maintainer's v6 approval (STATE.md "Maintainer pending").

VERDICT: APPROVED
Reviewed-Commit: 1e0117d

## Maintainer mockup approval (2026-11-19)

Mockup v7 approved: "duyệt v7 và #45". The integration merge hold for the mockup is lifted.
