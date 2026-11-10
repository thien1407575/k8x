//! CS-01 acceptance tests — kubeconfig loading (Zone A security acceptance included).
//! Fixture: `tests/fixtures/kubeconfig-sample.yaml` (fake data with markers).

use std::path::PathBuf;

use k8x_kube::kubeconfig::list_contexts_from;

fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/kubeconfig-sample.yaml")
}

#[test]
fn lists_all_contexts_with_resolved_fields() {
    let list = list_contexts_from(&fixture()).expect("fixture must load");
    let names: Vec<&str> = list.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(names, ["prod-eu-west", "staging-eu-west", "broken-ref"]);

    let prod = &list[0];
    assert!(prod.current, "current-context must be flagged");
    assert_eq!(prod.cluster, "prod-eu");
    assert_eq!(prod.server.as_deref(), Some("https://prod.example.com:6443"));
    assert_eq!(prod.namespace.as_deref(), Some("checkout"));
    assert_eq!(prod.user.as_deref(), Some("alice"));

    let staging = &list[1];
    assert!(!staging.current);
    assert_eq!(staging.namespace, None, "context without namespace → None");
}

#[test]
fn unresolved_cluster_reference_yields_none_server_not_error() {
    let list = list_contexts_from(&fixture()).expect("fixture must load");
    let broken = list
        .iter()
        .find(|c| c.name == "broken-ref")
        .expect("present in fixture");
    assert_eq!(broken.server, None);
}

#[test]
fn missing_file_is_empty_list_not_error() {
    let missing = fixture().with_file_name("definitely-not-here.yaml");
    let list = list_contexts_from(&missing).expect("missing file → empty list (kubectl parity)");
    assert!(list.is_empty());
}

#[test]
fn invalid_yaml_is_config_error_containing_path() {
    let dir = std::env::temp_dir().join("k8x-cs01-invalid");
    std::fs::create_dir_all(&dir).expect("temp dir");
    let bad = dir.join("broken-kubeconfig.yaml");
    std::fs::write(&bad, "contexts: [ this is not yaml :::\n").expect("write temp fixture");

    let err = list_contexts_from(&bad).expect_err("broken YAML must fail");
    let msg = err.to_string();
    assert!(
        msg.contains("broken-kubeconfig.yaml"),
        "error must name the file: {msg}"
    );

    std::fs::remove_file(&bad).ok();
}

// ---- Security acceptance (design.md): credentials must never leak ----

const SECRET_MARKERS: &[&str] = &[
    "FAKE-TOKEN-MARKER-CS01",       // user token (plain)
    "RkFLRS1LRVktTUFSS0VSLUNTMDE=", // client-key-data (base64)
    "RkFLRS1DQS1NQVJLRVItQ1MwMQ==", // certificate-authority-data (base64)
];

#[test]
fn credentials_never_appear_in_output_debug_or_json() {
    let list = list_contexts_from(&fixture()).expect("fixture must load");

    let debug = format!("{list:?}");
    let json = serde_json::to_string(&list).expect("serializable");

    for marker in SECRET_MARKERS {
        assert!(!debug.contains(marker), "marker leaked into Debug: {marker}");
        assert!(!json.contains(marker), "marker leaked into JSON: {marker}");
    }
    // user NAMES are allowed (they are references, not credentials)
    assert!(json.contains("alice"));
}

#[test]
fn pure_mapping_matches_file_loading() {
    let yaml = std::fs::read_to_string(fixture()).expect("fixture readable");
    let kc = kube::config::Kubeconfig::from_yaml(&yaml).expect("valid yaml");
    let pure = k8x_kube::kubeconfig::context_infos(&kc);
    let via_file = list_contexts_from(&fixture()).expect("fixture must load");
    assert_eq!(pure, via_file);
}
