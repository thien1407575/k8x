# CS-36 — Import cluster contexts (add kubeconfig files and folders)

> Maintainer request (2026-11-23, verbatim): "thêm tính năng import cluster context vàoplan"
> Base: `ai/cc/p1-integration` (`6c35982`). Status: PROPOSAL, waiting for answers to the open questions below. Then: research (Freelens add-cluster pattern), feature.md + ui-ux.md + mockup, maintainer approval, task-planner slices.

## Why

Today k8x reads contexts only from `KUBECONFIG` (merged) or the default path (`crates/k8x-kube/src/kubeconfig/mod.rs`, CS-01). A user whose clusters live in separate files (one file per cluster downloaded from a cloud console, a folder of kubeconfigs, a file a teammate sent) must edit `KUBECONFIG` outside the app and restart. Freelens and Lens offer "Add cluster" (paste a kubeconfig) and "kubeconfig sync" (watch files and folders) [MEM: from memory of Freelens Preferences › Kubernetes; verify in research].

## Constraints (binding)

- DECISIONS #29: k8x never modifies the user's kubeconfig or `current-context`. A k8x-created file that holds credentials is forbidden unless #29 is amended (Zone A + security-reviewer).
- DECISIONS #34: agents can never add, import or switch contexts; every new command is `agentAllowed:false`.
- `ContextInfo` stays the only shape that leaves the kubeconfig module (names, server URL; never tokens, keys or CA data). No file content in logs or errors (path only).
- DECISIONS #35: the terminal overlay `KUBECONFIG` list must include the extra sources, so `kubectl` in the k8x terminal sees the same contexts as the picker.

## Proposed scope (recommendation, pending the questions)

1. **Add file / Add folder (reference only).** User picks a kubeconfig file or a folder with the OS dialog; k8x stores only the path in settings (Zone A key, e.g. `kubeconfig.extraSources`), reads the files read-only and merges them after `KUBECONFIG`/default with kubectl semantics. Folder: every regular file directly inside (no recursion), size cap, invalid files shown as errors per file, not fatal.
2. **Live reload.** File and folder changes refresh the context list (watch or re-read on window focus); a removed source shows its contexts as unavailable, not silently gone.
3. **Context source in the UI.** Context picker and a "Kubeconfig sources" Settings page show which file each context came from; duplicate context names: first wins (kubectl), shadowed entries listed with a warning.
4. **Remove source.** Removes the reference only; never deletes or edits the file.
5. **Paste kubeconfig (optional, Q1).** Validate the pasted YAML, then save it to a file. See Q1.

## Open questions (one line each, recommendation first)

- **Q1 Paste import:** (a, recommended) v1 = file/folder reference only; paste opens a Save dialog so the USER picks where the new file is written (k8x creates a new file only, never overwrites, 0600/owner ACL), then adds it as a source; (b) k8x keeps pasted kubeconfigs in its own app data folder (needs a DECISIONS #29 amendment); (c) no paste in v1.
- **Q2 Duplicate context names across sources:** (a, recommended) kubectl semantics (first wins) + warning listing shadowed contexts; (b) show both, suffix with file name (breaks parity with kubectl in the terminal).
- **Q3 Folder sync:** (a, recommended) non-recursive, files only, cap 100 files and 1 MiB each; (b) recursive.
- **Q4 Validate on add:** (a, recommended) parse + list contexts, no network; optional "Test connection" button per context; (b) connect immediately.

## Zones (estimate)

| Slice | Content | Zone |
|---|---|---|
| 36-1 | Settings key for extra sources + loader merge + source per context + terminal overlay list | A (kubeconfig module, k8x-config; Fable security-reviewer, #41) |
| 36-2 | IPC: add/remove source (dialog via Tauri), reload, per-file errors | B (+ A if capabilities change for the dialog plugin) |
| 36-3 | UI: Settings › Kubeconfig sources, picker source label, empty-state "Add kubeconfig" on first run | C |
| 36-4 | Paste import (only if Q1 = a or b) | A |

No new dependencies (file watch: check whether `notify` is already in `Cargo.lock`; if not, re-read on focus instead).

## Security rulings after G1 (2026-11-24, spec owner = Opus; details in `design.md`)

- Imported files are untrusted input: programs they run (exec / auth-provider) and risky cluster flags (`insecure-skip-tls-verify`, `proxy-url`) need an explicit per-file **Trust** (canonical path + content hash, invalidated by any change); folder membership never implies trust.
- A context's cluster and user resolve inside its own file only; cross-file references are refused (OQ-3 = refuse). `current-context` comes from base files only.
- Paste (Q1 = a) is refined (OQ-5): the file is created in an app-owned folder `<local app data>/k8x/kubeconfigs/` (not a user-typed path); the user chooses only a file name.

## Open questions (maintainer)

- **#29 amendment for the paste file (blocks slice 36-4).** DECISIONS #29 forbids a k8x-created file that holds credentials. Paste import creates exactly one such file per paste. **Recommendation: approve** an amendment limited to: user-initiated import only; one new file per paste in the app-owned folder `<local app data>/k8x/kubeconfigs/`; owner-only (0600 on unix, per-user LocalAppData ACL on Windows, same model as #35 overlays); created with `create_new`, never overwritten, never edited afterwards, never deleted by k8x (removing the source keeps the file); the text and the path are never logged; the UI states where the file is. Slices 36-1..36-3 do not depend on it; only 36-4 (Zone A) does. If the maintainer declines, paste is dropped from v1 (the disabled button stays) with no other change.

## Decided (2026-11-24, maintainer: "làm theo đề xuất")

- **Q1 = (a):** v1 imports by file/folder reference; paste creates a new file (create-only, never overwrite, owner-only),
  then adds it as a source. *Superseded in part (G1 fix round 2, N7):* there is no Save dialog and no user-chosen folder;
  per OQ-5 and design §5 the file goes into the app-owned folder `<local app data>/k8x/kubeconfigs/` and the user picks
  only the file name. DECISIONS #29 is not unchanged: the paste file needed the amendment approved as DECISIONS #56 (below).
- **Q2 = (a):** kubectl semantics (first source wins) + a warning that lists shadowed contexts.
- **Q3 = (a):** folder sync is non-recursive, files only, cap 100 files and 1 MiB per file.
- **Q4 = (a):** on add: parse + list contexts, no network; optional per-context "Test connection" button.

## Decided (2026-11-25, maintainer)

- **#29 amendment for the paste file: APPROVED** ("cho phép dán file credential") with the scope in "Open questions" above. Recorded as DECISIONS #56 on ai/cc/p1-integration (26feb69). Slice 36-4 is unblocked once G1 fix round 2 passes.
- Action buttons follow DECISIONS #57 (icon-first, `aria-label` + tooltip); the Settings > Kubeconfig sources row actions (Trust, Revoke, Remove) use icon buttons, dialog buttons keep text.
