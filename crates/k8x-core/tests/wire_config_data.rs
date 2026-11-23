//! CS-24-1 [red] — wire contract + source guards of the config-data commands
//! (`resource_configmap_data`, `resource_secret_keys`, `resource_pod_config_refs`;
//! openspec/changes/cs-24-config-secret-data/{design.md "24-1", tasks.md
//! "24-1 kickoff"}).
//!
//! Lives in `k8x-core` because `k8x-app` has no test targets (tauri#14580);
//! the tasks.md path `crates/k8x-app/tests/wire_config_data.rs` cannot work
//! (`autotests = false`) and is replaced by this file (recorded in tasks.md).
//! Run: `cargo nextest run -p k8x-core wire_config_data`.
//!
//! Pinned exactly (security): a Secret DTO cannot carry a value (exhaustive
//! struct/variant patterns), k8s 403/404 cross IPC as `kind:"k8s"` never
//! `kind:"notFound"`, the app/kube sources never log, never reach
//! `secret_reveal`, never apply key-name redaction to ConfigMap values.
//! Everything else pins the serialized shape.

use std::fs;
use std::path::{Path, PathBuf};

use k8x_app_lib::ipc_error::IpcError;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::config_data::{
    BinaryEntry, ConfigEntry, ConfigKind, ConfigMapData, EnvFromRef, EnvRef, KeyList, PodConfigRefs,
    RefValue, SecretKeyInfo, SecretKeys, VolumeRef,
};
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

fn to_json<T: serde::Serialize>(v: &T) -> serde_json::Value {
    serde_json::to_value(v).expect("serialize")
}

#[test]
fn wire_config_data_dtos_are_specta_types() {
    assert_specta_type::<ConfigMapData>();
    assert_specta_type::<ConfigEntry>();
    assert_specta_type::<BinaryEntry>();
    assert_specta_type::<SecretKeys>();
    assert_specta_type::<SecretKeyInfo>();
    assert_specta_type::<ConfigKind>();
    assert_specta_type::<RefValue>();
    assert_specta_type::<KeyList>();
    assert_specta_type::<EnvRef>();
    assert_specta_type::<EnvFromRef>();
    assert_specta_type::<VolumeRef>();
    assert_specta_type::<PodConfigRefs>();
}

#[test]
fn wire_config_data_configmap_shape_is_camel_case() {
    let dto = ConfigMapData {
        entries: vec![ConfigEntry {
            key: "a".to_owned(),
            value: "v".to_owned(),
            truncated: true,
        }],
        binary: vec![BinaryEntry {
            key: "b".to_owned(),
            byte_len: 3,
        }],
        truncated: false,
    };
    assert_eq!(
        to_json(&dto),
        json!({
            "entries": [{ "key": "a", "value": "v", "truncated": true }],
            "binary": [{ "key": "b", "byteLen": 3 }],
            "truncated": false
        })
    );
}

#[test]
fn wire_config_data_secret_dto_has_no_value_field() {
    // Exhaustive literal: adding ANY field (e.g. `value`) to SecretKeyInfo or
    // SecretKeys stops this from compiling. SECURITY CONTRACT.
    let dto = SecretKeys {
        keys: vec![SecretKeyInfo {
            key: "password".to_owned(),
            byte_len: 8,
            binary: false,
        }],
        secret_type: "Opaque".to_owned(),
        truncated: false,
    };
    assert_eq!(
        to_json(&dto),
        json!({
            "keys": [{ "key": "password", "byteLen": 8, "binary": false }],
            "secretType": "Opaque",
            "truncated": false
        })
    );
    // Exhaustive destructuring of the masked pod-ref variant: no value field.
    let masked = RefValue::Masked {
        byte_len: 5,
        binary: true,
    };
    match masked {
        RefValue::Masked {
            byte_len: _,
            binary: _,
        } => {}
        RefValue::Value { .. } | RefValue::NotFound | RefValue::Forbidden => panic!("wrong variant"),
    }
    assert_eq!(
        to_json(&masked),
        json!({ "type": "masked", "byteLen": 5, "binary": true })
    );
}

#[test]
fn wire_config_data_pod_refs_shape() {
    let dto = PodConfigRefs {
        env: vec![EnvRef {
            container: "app".to_owned(),
            name: "A".to_owned(),
            kind: ConfigKind::ConfigMap,
            object: "cfg".to_owned(),
            key: "k".to_owned(),
            value: RefValue::Value {
                value: "v".to_owned(),
                truncated: false,
            },
        }],
        env_from: vec![EnvFromRef {
            container: "app".to_owned(),
            kind: ConfigKind::Secret,
            object: "db".to_owned(),
            prefix: String::new(),
            optional: true,
            keys: KeyList::Keys {
                keys: vec!["k".to_owned()],
                truncated: false,
            },
        }],
        volumes: vec![VolumeRef {
            volume: "v1".to_owned(),
            kind: ConfigKind::ConfigMap,
            object: "cfg".to_owned(),
            optional: false,
            keys: KeyList::NotFound,
        }],
        truncated: true,
    };
    assert_eq!(
        to_json(&dto),
        json!({
            "env": [{ "container": "app", "name": "A", "kind": "configMap", "object": "cfg", "key": "k",
                      "value": { "type": "value", "value": "v", "truncated": false } }],
            "envFrom": [{ "container": "app", "kind": "secret", "object": "db", "prefix": "",
                          "optional": true,
                          "keys": { "type": "keys", "keys": ["k"], "truncated": false } }],
            "volumes": [{ "volume": "v1", "kind": "configMap", "object": "cfg", "optional": false,
                          "keys": { "type": "notFound" } }],
            "truncated": true
        })
    );
    assert_eq!(to_json(&RefValue::NotFound), json!({ "type": "notFound" }));
    assert_eq!(to_json(&RefValue::Forbidden), json!({ "type": "forbidden" }));
    assert_eq!(to_json(&KeyList::Forbidden), json!({ "type": "forbidden" }));
}

#[test]
fn wire_config_data_k8s_403_and_404_cross_ipc_as_k8s_never_not_found() {
    for (code, want) in [(K8sErrorCode::Forbidden, 403), (K8sErrorCode::NotFound, 404)] {
        let err = IpcError::from(K8xError::K8s {
            code,
            reason: "Reason".to_owned(),
            hint: "static hint".to_owned(),
        });
        let v = to_json(&err);
        assert_eq!(v["kind"], json!("k8s"), "{v}");
        assert_eq!(v["code"], json!(want), "{v}");
    }
}

// ---- source guards (k8x-app has no test targets: read the sources) ---------

fn crate_src(krate: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(krate)
        .join("src")
}

/// Source with whole-line and trailing `//` comments removed.
fn code_of(path: &Path) -> String {
    let text = fs::read_to_string(path)
        .unwrap_or_else(|_| panic!("{} must exist (24-1)", path.display()))
        .replace("\r\n", "\n");
    // Production code only: drop an inline `#[cfg(test)]` module, if any.
    let text = text.split("#[cfg(test)]").next().unwrap_or_default().to_owned();
    text.lines()
        .map(|l| match l.find("//") {
            Some(i) if !l[..i].contains('"') => &l[..i],
            _ => l,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// (signature, body) of `pub async fn <name>` in `code`.
fn command_of<'a>(code: &'a str, name: &str) -> (&'a str, &'a str) {
    let marker = format!("pub async fn {name}(");
    let at = code
        .find(&marker)
        .unwrap_or_else(|| panic!("command `{name}` not found in config_data.rs"));
    let rest = &code[at..];
    let sig_end = rest.find("{\n").unwrap_or(rest.len());
    let body_end = rest[sig_end..].find("\n}\n").map_or(rest.len(), |i| sig_end + i);
    (&rest[..sig_end], &rest[sig_end..body_end])
}

const COMMANDS: &[&str] = &[
    "resource_configmap_data",
    "resource_secret_keys",
    "resource_pod_config_refs",
];

#[test]
fn wire_config_data_commands_are_window_bound_and_registered() {
    let app = code_of(&crate_src("k8x-app").join("config_data.rs"));
    let lib = code_of(&crate_src("k8x-app").join("lib.rs"));
    for name in COMMANDS {
        let (sig, body) = command_of(&app, name);
        assert!(
            sig.contains("WebviewWindow"),
            "{name}: must take the calling window"
        );
        assert!(sig.contains("cluster_id: String"), "{name}: cluster_id arg");
        assert!(sig.contains("namespace: String"), "{name}: namespace arg");
        let resolve = body
            .find("resolve_cluster(")
            .unwrap_or_else(|| panic!("{name}: must resolve the window binding"));
        for marker in ["connected(", "connections.lock("] {
            if let Some(lookup) = body.find(marker) {
                assert!(resolve < lookup, "{name}: resolve_cluster before `{marker}`");
            }
        }
        // 403/404 go through the shared 1-1 mapping, never a hand-built
        // "notFound" (connection-level) error.
        assert!(
            body.contains("IpcError::from") || body.contains("map_err(IpcError::from)"),
            "{name}: errors must use the shared K8xError -> IpcError mapping"
        );
        assert!(
            !body.contains("IpcError::NotFound"),
            "{name}: IpcError::NotFound means 'cluster not connected'"
        );
        assert!(
            lib.contains(&format!("config_data::{name}")),
            "{name}: must be registered in collect_commands!"
        );
    }
}

#[test]
fn wire_config_data_sources_never_log_or_reveal() {
    let forbidden = [
        "tracing::",
        "println!",
        "eprintln!",
        "dbg!",
        "log::",
        "unsafe ",
        ".unwrap()",
        ".expect(",
        "panic!",
        "secret_reveal",
        "read_secret_key",
        "audit_secret_reveal",
    ];
    for path in [
        crate_src("k8x-app").join("config_data.rs"),
        crate_src("k8x-kube").join("config_data.rs"),
    ] {
        let code = code_of(&path);
        for token in forbidden {
            assert!(
                !code.contains(token),
                "{}: must not contain `{token}`",
                path.file_name().expect("name").to_string_lossy()
            );
        }
    }
    // OQ-24-2: a ConfigMap is not a Secret — no key-name based redaction.
    let kube = code_of(&crate_src("k8x-kube").join("config_data.rs"));
    assert!(
        !kube.contains("is_sensitive_key"),
        "no key-name redaction for ConfigMap values"
    );
}
