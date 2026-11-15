# CS-14 slice 14-0 — Zone A security review

Reviewer: security-reviewer (Opus). Diff `b6fb2f2..ee7286d` (b440ec1 feat, ee7286d evidence).
zone-guard: Zone A 1 (`crates/k8x-app/tauri.conf.json`), Zone B 0. Acceptance tests unchanged since 77867db.
Packaging tests: 20 pass, 5 `build_check_*` red (14-1, expected).

**Verdict: APPROVE.** No Critical/High/Medium findings.

## Checked OK
- `tauri.conf.json`: only design §3.1 fields + the `beforeBuildCommand` cwd fix (static literal, runs the repo's
  `ui` build script only). `app.*` (CSP, windows, security block, `withGlobalTauri`) byte-identical; capabilities
  untouched; no updater/signing.
- Identifier `dev.k8x.app` → `dev.k8x.desktop`: moves only identifier-derived dirs (WebView2 data, NSIS keys).
  Settings (`k8x-config`) and kubeconfig overlay hardcode the `k8x` folder; UI uses no web storage. No installer
  has shipped, so no migration.
- SVG source inert; committed icon set = exactly the 6 desktop files + SVG; correct magic bytes; no PNG text chunks.
- `just icons` deletion anchored to `crates/k8x-app/icons`, `-maxdepth 1`, fixed names, `rm -r`; `just bundle` has
  no secrets or signing.
- NSIS 3.13 and nsis_tauri_utils v0.5.3 downloads hash-verified by tauri-bundler (smoke log).

## Low
- L1 `beforeDevCommand` kept the broken string form. **Fixed by the spec owner**: now
  `{ "script": "pnpm dev", "cwd": "../../ui" }` (design §4.3-1).
- L2 WiX (msi) and linuxdeploy/AppImage plugin downloads not yet shown to be hash-verified. **Carried to 14-1**:
  CI must show "validating hash" for WiX and record the exact appimage-tool URLs and whether they are pinned; if
  unpinned, keep `appimage` out of build-check until reviewed and record the residual.
