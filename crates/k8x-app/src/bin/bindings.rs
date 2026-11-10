//! Regenerates `ui/src/lib/bindings.ts` from the Rust IPC contract
//! (tauri-specta — DECISIONS #4, spike #1).
//!
//! Run via `just gen-types` (also invoked by `just check`). Living in a
//! `[[bin]]` instead of a `#[test]` is deliberate: test executables that
//! link `tauri` fail to load on Windows (STATUS_ENTRYPOINT_NOT_FOUND,
//! tauri-apps/tauri#14580). Binaries are unaffected.

fn main() {
    let out = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/src/lib/bindings.ts");
    if let Some(parent) = out.parent()
        && let Err(err) = std::fs::create_dir_all(parent)
    {
        eprintln!("failed to create {}: {err}", parent.display());
        std::process::exit(1);
    }
    if let Err(err) = k8x_app_lib::specta_builder().export(specta_typescript::Typescript::default(), &out) {
        eprintln!("failed to export TS bindings: {err}");
        std::process::exit(1);
    }
    println!("bindings written to {}", out.display());
}
