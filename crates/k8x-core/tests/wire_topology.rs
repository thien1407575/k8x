//! CS-33 33-2a wire-contract tests — `topology_get` boundary + DTO shapes
//! (openspec/changes/cs-33-helm-topology/design.md §4). Lives in `k8x-core`
//! because `k8x-app` has no test targets (tauri#14580); mirrors
//! `wire_prometheus.rs`.

use k8x_app_lib::ipc_error::IpcError;
use k8x_app_lib::topology::validate_topology_request;
use k8x_kube::topology::{
    TopoEdge, TopoEdgeKind, TopoHealth, TopoKind, TopoNode, Topology, TopologyResult, TopologyRoot,
};
use serde_json::json;

fn assert_specta_type<T: specta::Type>() {}

fn invalid_message(r: Result<(), IpcError>) -> String {
    match r {
        Err(IpcError::Invalid { message }) => message,
        other => panic!("expected IpcError::Invalid, got {other:?}"),
    }
}

#[test]
fn types_are_specta_types() {
    assert_specta_type::<TopologyRoot>();
    assert_specta_type::<TopologyResult>();
    assert_specta_type::<TopoKind>();
}

#[test]
fn accepts_a_valid_request() {
    assert!(validate_topology_request("kind-k8x-test", "shop").is_ok());
    assert!(validate_topology_request(&"c".repeat(253), "a").is_ok());
}

#[test]
fn cluster_id_is_checked_first_and_named() {
    for id in ["", "   "] {
        let m = invalid_message(validate_topology_request(id, "BAD NS"));
        assert!(m.contains("clusterId"), "{id:?}: {m}");
    }
    let m = invalid_message(validate_topology_request(&"c".repeat(254), "shop"));
    assert!(m.contains("clusterId"), "{m}");
}

#[test]
fn namespace_must_be_a_dns_label() {
    for ns in ["", "Shop", "a/b", "a b", "../x", "a?b=c", &"n".repeat(64)] {
        assert!(
            validate_topology_request("c", ns).is_err(),
            "{ns:?} must be rejected"
        );
    }
}

#[test]
fn root_wire_shape_is_strict() {
    let ok: TopologyRoot =
        serde_json::from_value(json!({ "kind": "Deployment", "name": "web" })).expect("json");
    assert_eq!(ok.kind, TopoKind::Deployment);
    assert!(
        serde_json::from_value::<TopologyRoot>(json!({ "kind": "Deployment", "name": "w", "x": 1 })).is_err()
    );
    assert!(serde_json::from_value::<TopologyRoot>(json!({ "kind": "Secret", "name": "w" })).is_err());
    assert!(serde_json::from_value::<TopologyRoot>(json!({ "kind": "deployment", "name": "w" })).is_err());
}

#[test]
fn result_wire_shape_is_camel_case_with_kubernetes_kind_strings() {
    let result = TopologyResult {
        topology: Topology {
            namespace: "shop".to_owned(),
            root: "Deployment/web".to_owned(),
            nodes: vec![TopoNode {
                id: "Deployment/web".to_owned(),
                kind: TopoKind::Deployment,
                name: "web".to_owned(),
                layer: 2,
                health: TopoHealth::Ok,
            }],
            edges: vec![TopoEdge {
                from: "Service/web".to_owned(),
                to: "Pod/web-1".to_owned(),
                kind: TopoEdgeKind::Selects,
            }],
            truncated: true,
            omitted: 3,
        },
        unavailable: vec![TopoKind::Ingress],
    };
    assert_eq!(
        serde_json::to_value(&result).expect("ser"),
        json!({
            "topology": {
                "namespace": "shop",
                "root": "Deployment/web",
                "nodes": [{ "id": "Deployment/web", "kind": "Deployment", "name": "web", "layer": 2, "health": "ok" }],
                "edges": [{ "from": "Service/web", "to": "Pod/web-1", "kind": "selects" }],
                "truncated": true,
                "omitted": 3
            },
            "unavailable": ["Ingress"]
        })
    );
}
