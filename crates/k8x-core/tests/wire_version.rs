//! CS-18a wire-contract test — `ServerVersion` (command
//! `cluster_server_version`, openspec/changes/cs-18a-shell-foundation/design.md).
//!
//! Lives in `k8x-core` because `k8x-app` cannot have test targets on Windows
//! (tauri-apps/tauri#14580). Pins the wire shape the TS bindings are
//! generated from: exactly one camelCase key, no build metadata.

use k8x_kube::version::ServerVersion;

fn assert_specta_type<T: specta::Type>() {}

#[test]
fn server_version_wire_shape_is_a_single_camel_case_key() {
    assert_specta_type::<ServerVersion>();
    let value = serde_json::to_value(ServerVersion {
        git_version: "v1.33.2".to_owned(),
    })
    .expect("test-only");
    assert_eq!(value, serde_json::json!({ "gitVersion": "v1.33.2" }));
}
