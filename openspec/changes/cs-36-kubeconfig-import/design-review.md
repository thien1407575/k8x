# CS-36 — G1 design review (Opus)

VERDICT: CHANGES_REQUESTED
Reviewed-Commit: bfe2740
Date: 2026-11-25
Inputs: security-design-review.md (round 1), security-design-review-r2.md (Fable, APPROVED_WITH_CONDITIONS)

## Ruling

Round-1 HIGH findings H1 (exec/auth-provider without trust) and H2 (cross-file hijack) are resolved and pinned by red tests.
Round 2 found a **new HIGH, N1**, which is still open: a kubeconfig's `exec.env` can steer a trusted bare command (`PATH`, `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`, `NODE_OPTIONS`, `PYTHONPATH`, ...). kube-client applies this env to the child process, so a prompt that reads "Runs a program: aws" can run code that sits next to the file.
DECISIONS #46 makes G1 fail-closed, so an open HIGH blocks approval even though the fix is additive. The fix round is small and needs no architecture change.

## Conditions (fix round 2; Zone A, Opus writes; Fable re-checks C1 only, C2-C4 Opus)

- **C1 (N1, HIGH)** — env allow-list for extra-source exec entries. Steering env names, and any name outside the allow-list, make the context Unavailable. Absolute program paths get the §2 lexical rules. Red tests: `PATH`, `LD_PRELOAD`, and one allowed `AWS_PROFILE` case.
- **C2 (N2, MED)** — the trust prompt shows the full program path, the full args and the env names, not only the basename. Update the ui-ux / mockup text and the UI contract test.
- **C3 (N3, MED)** — add lint/source pins: the terminal uses `terminal_extra_files`, connect goes through `connectable(`, and trust calls `trust_candidate` first.
- **C4 (N4, MED)** — revoke matches on the canonical path that the backend returns. The UI never sends a display path. Add a red test for revoke after a display/canonical mismatch.

The PARTIAL items (M2-M4, L1, L4, L5; Windows junction/ACL/reparse) stay as implementation-time tests in slices 36-1/36-2.

## Still blocked

Slice **36-4** (paste a credential file) stays blocked until the maintainer approves the DECISIONS #29 amendment. This review does not approve it.
