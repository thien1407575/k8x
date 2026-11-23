//! CS-33 slice 33-1 acceptance tests — pure topology graph builder
//! (openspec/changes/cs-33-helm-topology/design.md §4, module contract in
//! `crates/k8x-kube/src/topology.rs`). Planner-owned — READ-ONLY for
//! implementers. Pure: no cluster, no network. Contracts and invariants only
//! (no exhaustive node lists beyond the small named scenarios).

use std::collections::{BTreeMap, BTreeSet};

use k8x_core::K8xError;
use k8x_kube::topology::{
    MAX_TOPOLOGY_EDGES, MAX_TOPOLOGY_NODES, TopoEdge, TopoEdgeKind, TopoHealth, TopoIngress, TopoKind,
    TopoMeta, TopoOwner, TopoPod, TopoService, TopoWorkload, Topology, TopologyInput, TopologyRoot,
    build_topology,
};

type Owner<'a> = Option<(&'a str, &'a str, &'a str)>;

fn labels(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect()
}

fn meta(uid: &str, name: &str, l: &[(&str, &str)], owner: Owner<'_>) -> TopoMeta {
    TopoMeta {
        uid: uid.to_owned(),
        name: name.to_owned(),
        labels: labels(l),
        owners: owner
            .into_iter()
            .map(|(kind, name, uid)| TopoOwner {
                kind: kind.to_owned(),
                name: name.to_owned(),
                uid: uid.to_owned(),
            })
            .collect(),
    }
}

fn pod(uid: &str, name: &str, l: &[(&str, &str)], owner: Owner<'_>, phase: &str, ready: bool) -> TopoPod {
    TopoPod {
        meta: meta(uid, name, l, owner),
        phase: phase.to_owned(),
        ready,
    }
}

fn wl(kind: TopoKind, uid: &str, name: &str, owner: Owner<'_>) -> TopoWorkload {
    TopoWorkload {
        kind,
        meta: meta(uid, name, &[], owner),
    }
}

fn svc(uid: &str, name: &str, selector: &[(&str, &str)]) -> TopoService {
    TopoService {
        meta: meta(uid, name, &[], None),
        selector: labels(selector),
    }
}

fn ing(uid: &str, name: &str, backends: &[&str]) -> TopoIngress {
    TopoIngress {
        meta: meta(uid, name, &[], None),
        backends: backends.iter().map(|b| (*b).to_owned()).collect(),
    }
}

fn root(kind: TopoKind, name: &str) -> TopologyRoot {
    TopologyRoot {
        kind,
        name: name.to_owned(),
    }
}

const RS_WEB: (&str, &str, &str) = ("ReplicaSet", "web-7d9", "rs-web");

/// shop: Ingress web-ing → Service web → (app=web) pods of Deployment web
/// (ReplicaSets web-7d9 [two pods] and web-5c1); an unrelated Deployment
/// `batch` with a pod and a Service.
fn shop() -> TopologyInput {
    let d_web = Some(("Deployment", "web", "d-web"));
    TopologyInput {
        namespace: "shop".to_owned(),
        workloads: vec![
            wl(TopoKind::Deployment, "d-web", "web", None),
            wl(TopoKind::ReplicaSet, "rs-web", "web-7d9", d_web),
            wl(TopoKind::ReplicaSet, "rs-old", "web-5c1", d_web),
            wl(TopoKind::Deployment, "d-batch", "batch", None),
            wl(
                TopoKind::ReplicaSet,
                "rs-batch",
                "batch-1",
                Some(("Deployment", "batch", "d-batch")),
            ),
        ],
        pods: vec![
            pod(
                "p1",
                "web-7d9-aaa",
                &[("app", "web")],
                Some(RS_WEB),
                "Running",
                true,
            ),
            pod(
                "p2",
                "web-7d9-bbb",
                &[("app", "web")],
                Some(RS_WEB),
                "Running",
                true,
            ),
            pod(
                "p3",
                "batch-1-ccc",
                &[("app", "batch")],
                Some(("ReplicaSet", "batch-1", "rs-batch")),
                "Running",
                true,
            ),
        ],
        services: vec![
            svc("s-web", "web", &[("app", "web")]),
            svc("s-batch", "batch", &[("app", "batch")]),
        ],
        ingresses: vec![ing("i-web", "web-ing", &["web"])],
    }
}

fn ids(t: &Topology) -> BTreeSet<String> {
    t.nodes.iter().map(|n| n.id.clone()).collect()
}

fn has_edge(t: &Topology, from: &str, to: &str, kind: TopoEdgeKind) -> bool {
    t.edges
        .iter()
        .any(|e| e.from == from && e.to == to && e.kind == kind)
}

fn node<'a>(t: &'a Topology, id: &str) -> &'a k8x_kube::topology::TopoNode {
    t.nodes
        .iter()
        .find(|n| n.id == id)
        .unwrap_or_else(|| panic!("no node {id}"))
}

fn assert_invariants(t: &Topology) {
    let all = ids(t);
    assert_eq!(all.len(), t.nodes.len(), "node ids are unique");
    assert!(all.contains(&t.root), "root is a node");
    assert!(t.nodes.len() <= MAX_TOPOLOGY_NODES && t.edges.len() <= MAX_TOPOLOGY_EDGES);
    let mut seen = BTreeSet::new();
    for TopoEdge { from, to, kind } in &t.edges {
        assert!(
            all.contains(from) && all.contains(to),
            "edge endpoints exist: {from} -> {to}"
        );
        assert!(seen.insert((from.clone(), to.clone(), *kind)), "edges are unique");
        assert!(
            node(t, from).layer < node(t, to).layer,
            "edges flow to a higher layer: {from} -> {to}"
        );
    }
    for n in &t.nodes {
        assert_eq!(n.layer, n.kind.layer());
        assert_eq!(n.id, format!("{:?}/{}", n.kind, n.name));
    }
}

#[test]
fn layers_follow_the_documented_columns() {
    assert_eq!(TopoKind::Ingress.layer(), 0);
    assert_eq!(TopoKind::Service.layer(), 1);
    for k in [
        TopoKind::Deployment,
        TopoKind::StatefulSet,
        TopoKind::DaemonSet,
        TopoKind::CronJob,
    ] {
        assert_eq!(k.layer(), 2, "{k:?}");
    }
    assert_eq!(TopoKind::ReplicaSet.layer(), 3);
    assert_eq!(TopoKind::Job.layer(), 3);
    assert_eq!(TopoKind::Pod.layer(), 4);
}

#[test]
fn deployment_root_shows_owner_chain_service_and_ingress() {
    let t = build_topology(&shop(), &root(TopoKind::Deployment, "web")).expect("ok");
    assert_invariants(&t);
    assert_eq!(t.namespace, "shop");
    assert_eq!(t.root, "Deployment/web");
    for id in [
        "Deployment/web",
        "ReplicaSet/web-7d9",
        "ReplicaSet/web-5c1",
        "Pod/web-7d9-aaa",
        "Pod/web-7d9-bbb",
        "Service/web",
        "Ingress/web-ing",
    ] {
        assert!(ids(&t).contains(id), "missing {id}");
    }
    assert!(has_edge(
        &t,
        "Deployment/web",
        "ReplicaSet/web-7d9",
        TopoEdgeKind::Owns
    ));
    assert!(has_edge(
        &t,
        "ReplicaSet/web-7d9",
        "Pod/web-7d9-aaa",
        TopoEdgeKind::Owns
    ));
    assert!(has_edge(
        &t,
        "Service/web",
        "Pod/web-7d9-aaa",
        TopoEdgeKind::Selects
    ));
    assert!(has_edge(
        &t,
        "Service/web",
        "Pod/web-7d9-bbb",
        TopoEdgeKind::Selects
    ));
    assert!(has_edge(
        &t,
        "Ingress/web-ing",
        "Service/web",
        TopoEdgeKind::Routes
    ));
}

#[test]
fn unrelated_workloads_and_services_are_not_included() {
    let t = build_topology(&shop(), &root(TopoKind::Deployment, "web")).expect("ok");
    for id in [
        "Deployment/batch",
        "ReplicaSet/batch-1",
        "Pod/batch-1-ccc",
        "Service/batch",
    ] {
        assert!(!ids(&t).contains(id), "unexpected {id}");
    }
    assert!(!t.truncated);
    assert_eq!(t.omitted, 0);
}

#[test]
fn replicaset_root_walks_up_to_its_deployment_but_not_to_sibling_replicasets() {
    let t = build_topology(&shop(), &root(TopoKind::ReplicaSet, "web-7d9")).expect("ok");
    assert_invariants(&t);
    assert!(ids(&t).contains("Deployment/web"));
    assert!(ids(&t).contains("Pod/web-7d9-aaa"));
    assert!(
        !ids(&t).contains("ReplicaSet/web-5c1"),
        "sibling revision is not part of this graph"
    );
}

#[test]
fn pod_root_walks_up_and_finds_services_and_ingresses() {
    let t = build_topology(&shop(), &root(TopoKind::Pod, "web-7d9-aaa")).expect("ok");
    assert_invariants(&t);
    assert!(ids(&t).contains("ReplicaSet/web-7d9") && ids(&t).contains("Deployment/web"));
    assert!(ids(&t).contains("Service/web") && ids(&t).contains("Ingress/web-ing"));
    assert!(
        !ids(&t).contains("Pod/web-7d9-bbb"),
        "a sibling pod is not shown for a pod root"
    );
}

#[test]
fn service_root_shows_selected_pods_their_owners_and_ingresses() {
    let t = build_topology(&shop(), &root(TopoKind::Service, "web")).expect("ok");
    assert_invariants(&t);
    for id in [
        "Service/web",
        "Pod/web-7d9-aaa",
        "Pod/web-7d9-bbb",
        "ReplicaSet/web-7d9",
        "Deployment/web",
        "Ingress/web-ing",
    ] {
        assert!(ids(&t).contains(id), "missing {id}");
    }
    assert!(!ids(&t).contains("Pod/batch-1-ccc"));
}

#[test]
fn ingress_root_follows_backends_to_pods() {
    let t = build_topology(&shop(), &root(TopoKind::Ingress, "web-ing")).expect("ok");
    assert_invariants(&t);
    assert!(has_edge(
        &t,
        "Ingress/web-ing",
        "Service/web",
        TopoEdgeKind::Routes
    ));
    assert!(ids(&t).contains("Pod/web-7d9-aaa") && ids(&t).contains("Deployment/web"));
}

#[test]
fn ingress_backend_naming_a_missing_service_adds_no_dangling_edge() {
    let mut input = shop();
    input.ingresses = vec![ing("i-x", "x-ing", &["web", "ghost"])];
    let t = build_topology(&input, &root(TopoKind::Ingress, "x-ing")).expect("ok");
    assert_invariants(&t);
    assert!(!ids(&t).contains("Service/ghost"));
}

#[test]
fn selector_semantics_empty_selects_nothing_superset_labels_match_mismatch_does_not() {
    let mut input = shop();
    input.services = vec![
        svc("s-empty", "headless", &[]),
        svc("s-multi", "multi", &[("app", "web"), ("tier", "front")]),
        svc("s-sup", "sup", &[("app", "web")]),
    ];
    input.pods[0].meta.labels = labels(&[("app", "web"), ("tier", "front"), ("extra", "1")]);
    input.pods[1].meta.labels = labels(&[("app", "web")]);
    let t = build_topology(&input, &root(TopoKind::Deployment, "web")).expect("ok");
    assert!(
        !ids(&t).contains("Service/headless"),
        "an empty selector selects nothing"
    );
    assert!(has_edge(
        &t,
        "Service/multi",
        "Pod/web-7d9-aaa",
        TopoEdgeKind::Selects
    ));
    assert!(
        !has_edge(&t, "Service/multi", "Pod/web-7d9-bbb", TopoEdgeKind::Selects),
        "missing label"
    );
    assert!(has_edge(
        &t,
        "Service/sup",
        "Pod/web-7d9-bbb",
        TopoEdgeKind::Selects
    ));
}

#[test]
fn dangling_owner_references_are_ignored() {
    let mut input = shop();
    input.pods[0].meta.owners = vec![TopoOwner {
        kind: "ReplicaSet".to_owned(),
        name: "gone".to_owned(),
        uid: "no-such-uid".to_owned(),
    }];
    let t = build_topology(&input, &root(TopoKind::Service, "web")).expect("ok");
    assert_invariants(&t);
    assert!(ids(&t).contains("Pod/web-7d9-aaa"));
    assert!(
        !t.edges
            .iter()
            .any(|e| e.to == "Pod/web-7d9-aaa" && e.kind == TopoEdgeKind::Owns)
    );
}

#[test]
fn owners_match_by_uid_not_by_name() {
    let mut input = shop();
    // Same name, different uid: must NOT link.
    input.pods[0].meta.owners = vec![TopoOwner {
        kind: "ReplicaSet".to_owned(),
        name: "web-7d9".to_owned(),
        uid: "other-uid".to_owned(),
    }];
    let t = build_topology(&input, &root(TopoKind::Deployment, "web")).expect("ok");
    assert!(!has_edge(
        &t,
        "ReplicaSet/web-7d9",
        "Pod/web-7d9-aaa",
        TopoEdgeKind::Owns
    ));
}

#[test]
fn cronjob_chain_is_supported() {
    let input = TopologyInput {
        namespace: "ops".to_owned(),
        workloads: vec![
            wl(TopoKind::CronJob, "c1", "nightly", None),
            wl(
                TopoKind::Job,
                "j1",
                "nightly-1",
                Some(("CronJob", "nightly", "c1")),
            ),
        ],
        pods: vec![pod(
            "p1",
            "nightly-1-x",
            &[],
            Some(("Job", "nightly-1", "j1")),
            "Succeeded",
            false,
        )],
        ..TopologyInput::default()
    };
    let t = build_topology(&input, &root(TopoKind::CronJob, "nightly")).expect("ok");
    assert_invariants(&t);
    assert!(has_edge(
        &t,
        "CronJob/nightly",
        "Job/nightly-1",
        TopoEdgeKind::Owns
    ));
    assert!(has_edge(
        &t,
        "Job/nightly-1",
        "Pod/nightly-1-x",
        TopoEdgeKind::Owns
    ));
}

#[test]
fn health_is_worst_of_descendant_pods_and_unknown_without_pods() {
    let mut input = shop();
    input.pods[1] = pod(
        "p2",
        "web-7d9-bbb",
        &[("app", "web")],
        Some(RS_WEB),
        "Failed",
        false,
    );
    let t = build_topology(&input, &root(TopoKind::Deployment, "web")).expect("ok");
    assert_eq!(node(&t, "Pod/web-7d9-aaa").health, TopoHealth::Ok);
    assert_eq!(node(&t, "Pod/web-7d9-bbb").health, TopoHealth::Bad);
    assert_eq!(node(&t, "Deployment/web").health, TopoHealth::Bad);
    assert_eq!(node(&t, "ReplicaSet/web-7d9").health, TopoHealth::Bad);
    assert_eq!(node(&t, "Service/web").health, TopoHealth::Bad);
    assert_eq!(node(&t, "Ingress/web-ing").health, TopoHealth::Bad);
    assert_eq!(
        node(&t, "ReplicaSet/web-5c1").health,
        TopoHealth::Unknown,
        "no pods"
    );
}

#[test]
fn pod_health_mapping() {
    let mk = |phase: &str, ready: bool| {
        let mut input = shop();
        input.pods[0] = pod("p1", "web-7d9-aaa", &[("app", "web")], Some(RS_WEB), phase, ready);
        let t = build_topology(&input, &root(TopoKind::Pod, "web-7d9-aaa")).expect("ok");
        node(&t, "Pod/web-7d9-aaa").health
    };
    assert_eq!(mk("Running", true), TopoHealth::Ok);
    assert_eq!(mk("Succeeded", false), TopoHealth::Ok);
    assert_eq!(mk("Running", false), TopoHealth::Warn);
    assert_eq!(mk("Pending", false), TopoHealth::Warn);
    assert_eq!(mk("Failed", false), TopoHealth::Bad);
    assert_eq!(mk("Unknown", false), TopoHealth::Bad);
}

#[test]
fn many_pods_are_capped_pods_first_and_flagged() {
    let mut input = shop();
    for i in 0..300 {
        input.pods.push(pod(
            &format!("px{i}"),
            &format!("web-7d9-x{i:03}"),
            &[("app", "web")],
            Some(RS_WEB),
            "Running",
            true,
        ));
    }
    let t = build_topology(&input, &root(TopoKind::Deployment, "web")).expect("ok");
    assert_invariants(&t);
    assert!(t.truncated);
    assert!(t.omitted > 0);
    assert_eq!(t.nodes.len(), MAX_TOPOLOGY_NODES);
    for id in [
        "Deployment/web",
        "ReplicaSet/web-7d9",
        "Service/web",
        "Ingress/web-ing",
    ] {
        assert!(ids(&t).contains(id), "non-pod node {id} survives the cap");
    }
    let pods_total = 302u32; // 2 original web pods + 300 added
    let kept = u32::try_from(t.nodes.iter().filter(|n| n.kind == TopoKind::Pod).count()).expect("small");
    assert_eq!(
        kept + t.omitted,
        pods_total,
        "omitted counts exactly the dropped pods"
    );
}

#[test]
fn output_is_deterministic_and_independent_of_input_order() {
    let a = build_topology(&shop(), &root(TopoKind::Deployment, "web")).expect("ok");
    let mut reversed = shop();
    reversed.workloads.reverse();
    reversed.pods.reverse();
    reversed.services.reverse();
    reversed.ingresses.reverse();
    let b = build_topology(&reversed, &root(TopoKind::Deployment, "web")).expect("ok");
    assert_eq!(a, b);
    assert_eq!(
        a,
        build_topology(&shop(), &root(TopoKind::Deployment, "web")).expect("ok")
    );
}

#[test]
fn root_errors_name_root_and_never_echo_the_name() {
    let input = shop();
    let long = "a".repeat(300);
    for bad in ["nopeX-missing", "../etc/passwd", "UPPER-case", "", long.as_str()] {
        match build_topology(&input, &root(TopoKind::Deployment, bad)) {
            Err(K8xError::IpcValidation(m)) => {
                assert!(m.contains("root"), "names `root`: {m}");
                if bad.len() > 2 {
                    assert!(!m.contains(bad), "never echoes the name: {m}");
                }
            }
            other => panic!("expected IpcValidation for {bad:?}, got {other:?}"),
        }
    }
    // Right name, wrong kind.
    assert!(matches!(
        build_topology(&input, &root(TopoKind::Service, "batch-1")),
        Err(K8xError::IpcValidation(_))
    ));
}

#[test]
fn wire_shape_is_camel_case_with_kubernetes_kind_strings() {
    let t = build_topology(&shop(), &root(TopoKind::Service, "web")).expect("ok");
    let v = serde_json::to_value(&t).expect("serialize");
    for key in ["namespace", "root", "nodes", "edges", "truncated", "omitted"] {
        assert!(v.get(key).is_some(), "missing {key}");
    }
    let n = &v["nodes"][0];
    for key in ["id", "kind", "name", "layer", "health"] {
        assert!(n.get(key).is_some(), "node missing {key}");
    }
    assert!(
        v["nodes"]
            .as_array()
            .expect("array")
            .iter()
            .any(|n| n["kind"] == "ReplicaSet")
    );
    let e = &v["edges"][0];
    for key in ["from", "to", "kind"] {
        assert!(e.get(key).is_some(), "edge missing {key}");
    }
    assert!(["owns", "selects", "routes"].contains(&e["kind"].as_str().expect("str")));
    assert!(["ok", "warn", "bad", "unknown"].contains(&n["health"].as_str().expect("str")));
}

#[test]
fn topology_root_rejects_unknown_fields_and_kinds_on_the_wire() {
    let ok: Result<TopologyRoot, _> = serde_json::from_str(r#"{"kind":"Deployment","name":"web"}"#);
    assert!(ok.is_ok());
    let bad: Result<TopologyRoot, _> =
        serde_json::from_str(r#"{"kind":"Deployment","name":"web","namespace":"x"}"#);
    assert!(bad.is_err(), "the namespace is a separate, validated argument");
    let bad_kind: Result<TopologyRoot, _> = serde_json::from_str(r#"{"kind":"Node","name":"n"}"#);
    assert!(bad_kind.is_err());
}
