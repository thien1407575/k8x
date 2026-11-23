# k8x task runner — https://github.com/casey/just
# Cài: cargo install just  (hoặc winget install Casey.Just / brew install just)

set shell := ["bash", "-euo", "pipefail", "-c"]
set windows-shell := ["bash", "-euo", "pipefail", "-c"]

# Slash-normalized (Windows: justfile_directory() trả về backslash; bash recipe
# sẽ strip backslash nếu không quote → path hỏng. Luôn quote "{{kubeconfig}}").
kubeconfig := replace(justfile_directory() / ".tmp" / "kubeconfig", "\\", "/")
base := env_var_or_default("BASE_REF", "origin/main")

default:
    @just --list

# fmt + clippy + test + cargo-deny (Rust) + regen TS bindings
check: gen-types
    cargo fmt --all --check
    cargo clippy --workspace --all-targets --locked -- -D warnings
    cargo clippy --workspace --lib --bins --locked -- -D clippy::unwrap_used -D clippy::expect_used
    cargo nextest run --workspace --locked
    cargo deny check

# Sinh ui/src/lib/bindings.ts từ IPC contract (tauri-specta, DECISIONS #4)
gen-types:
    cargo run -q -p k8x-app --bin k8x-bindings --locked

# typecheck + lint + test (UI)
ui-check:
    pnpm -C ui exec tsc --noEmit
    pnpm -C ui lint
    pnpm -C ui test --run

# zone-guard + test-integrity so với BASE_REF (mặc định origin/main)
guard:
    bash scripts/ci/zone-guard.sh {{base}}
    bash scripts/ci/test-integrity.sh {{base}}

# Tạo cluster kind cho test; kubeconfig riêng ở .tmp/ (không đụng ~/.kube)
# Image pin v1.33.12: (1) Docker Desktop trên máy dev đang chạy cgroup v1 —
# kindest/node v1.37 fail kubeadm init; (2) v1.33 = sàn hỗ trợ của kube 5.0
# (kube.rs "tested against v1.33+") → test đúng biên dưới skew. Nâng image khi
# Docker Desktop chuyển cgroup v2 (WALIDATED lại bằng `just it`).
kind-up:
    mkdir -p .tmp
    kind create cluster --name k8x-test --image kindest/node:v1.33.12 --kubeconfig "{{kubeconfig}}"
    @echo "KUBECONFIG={{kubeconfig}}"

kind-down:
    kind delete cluster --name k8x-test --kubeconfig "{{kubeconfig}}"

# Integration test trên kind: just it <filter>  (K8X_E2E gate — xem openspec cs-02 design)
it filter="":
    KUBECONFIG="{{kubeconfig}}" K8X_E2E=1 cargo nextest run --workspace --locked --profile integration {{filter}}

# Cài tool dev (một lần)
setup:
    cargo install --locked cargo-nextest cargo-deny rust-analyzer-mcp rust-docs-mcp
    npm install -g @fission-ai/openspec@1.16.1   # pin (DEV-WORKFLOW §4.1); nâng = PR riêng + review file sinh trong .claude/.opencode
    @echo "Cài thêm: kind, gitleaks, pre-commit (xem docs/vi/DEV-WORKFLOW.md §5)"

# Regenerate desktop icons from the SVG source (CS-14). Fails unless `cargo tauri` is tauri-cli 2.12.4.
# Removes the mobile/Store outputs (android/, ios/, Square*Logo.png, StoreLogo.png, 64x64.png) afterwards.
icons:
    test "$(cargo tauri --version)" = "tauri-cli 2.12.4"
    cd crates/k8x-app && cargo tauri icon icons/source/k8x.svg -o icons
    cd crates/k8x-app/icons && find . -mindepth 1 -maxdepth 1 \( -name android -o -name ios -o -name 'Square*Logo.png' -o -name StoreLogo.png -o -name 64x64.png \) -exec rm -r {} +

# Host-OS release bundle (local only; CS-14). No AppImage until linuxdeploy downloads are hash-verified.
[windows]
bundle:
    test "$(cargo tauri --version)" = "tauri-cli 2.12.4"
    cd crates/k8x-app && cargo tauri build --bundles nsis,msi -- --locked

[macos]
bundle:
    test "$(cargo tauri --version)" = "tauri-cli 2.12.4"
    cd crates/k8x-app && cargo tauri build --bundles app,dmg -- --locked

[linux]
bundle:
    test "$(cargo tauri --version)" = "tauri-cli 2.12.4"
    cd crates/k8x-app && cargo tauri build --bundles deb,rpm -- --locked
