//! CS-33 slice 33-2a acceptance tests — G2-33-1 carry-overs F1 (build time of
//! a worst-case namespace) and N2 (node ids from an explicit kind string, not
//! `{:?}`). Planner-owned — READ-ONLY for implementers. Pure.
//!
//! F1 reasoning (see tasks.md "Red status — 33-2 planner pass"): the fixture is
//! one Deployment → one ReplicaSet → 500 Pods, plus 500 Services that ALL
//! select those pods ⇒ ~250 000 `Selects` edges before the caps. The shipped
//! O(N·E) health scan + per-victim `edges.retain` is hundreds of millions of
//! edge visits; an O(N+E) build is a few hundred thousand map operations. The
//! bound is measured on the dev profile (opt-level 0, what `just check` uses)
//! and set far above the linear cost and far below the quadratic one, so it
//! is robust to a slow CI box without being vacuous.

use std::collections::{BTreeMap, BTreeSet};
use std::time::{Duration, Instant};

use k8x_kube::topology::{
    MAX_TOPOLOGY_EDGES, MAX_TOPOLOGY_NODES, TopoKind, TopoMeta, TopoOwner, TopoPod, TopoService,
    TopoWorkload, TopologyInput, TopologyRoot, build_topology,
};

/// Wall-clock budget for the worst-case build (dev profile). See module docs.
const BUILD_BUDGET: Duration = Duration::from_secs(4);

fn labels(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect()
}

fn meta(uid: &str, name: &str, l: &[(&str, &str)], owner: Option<(&str, &str, &str)>) -> TopoMeta {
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

fn worst_case(services: usize, pods: usize) -> TopologyInput {
    let mut input = TopologyInput {
        namespace: "shop".to_owned(),
        ..TopologyInput::default()
    };
    input.workloads.push(TopoWorkload {
        kind: TopoKind::Deployment,
        meta: meta("d-web", "web", &[], None),
    });
    input.workloads.push(TopoWorkload {
        kind: TopoKind::ReplicaSet,
        meta: meta("rs-web", "web-1", &[], Some(("Deployment", "web", "d-web"))),
    });
    for i in 0..pods {
        input.pods.push(TopoPod {
            meta: meta(
                &format!("p{i}"),
                &format!("web-1-{i:04}"),
                &[("app", "web")],
                Some(("ReplicaSet", "web-1", "rs-web")),
            ),
            phase: "Running".to_owned(),
            ready: i % 7 != 0,
        });
    }
    for i in 0..services {
        input.services.push(TopoService {
            meta: meta(&format!("s{i}"), &format!("svc-{i:04}"), &[], None),
            selector: labels(&[("app", "web")]),
        });
    }
    input
}

// ---- F1 ------------------------------------------------------------------------------

#[test]
fn five_hundred_services_by_five_hundred_pods_builds_within_budget_and_caps() {
    let input = worst_case(500, 500);
    let root = TopologyRoot {
        kind: TopoKind::Deployment,
        name: "web".to_owned(),
    };
    let started = Instant::now();
    let topo = build_topology(&input, &root).expect("root exists");
    let elapsed = started.elapsed();
    eprintln!("F1 build_topology(500 svc x 500 pods): {elapsed:?}");

    // Output contract (must hold for any implementation):
    assert!(
        topo.nodes.len() <= MAX_TOPOLOGY_NODES,
        "{} nodes",
        topo.nodes.len()
    );
    assert!(
        topo.edges.len() <= MAX_TOPOLOGY_EDGES,
        "{} edges",
        topo.edges.len()
    );
    assert!(topo.truncated);
    assert_eq!(
        topo.omitted, 500,
        "`omitted` counts dropped PODS only (G2-33-1 F2)"
    );
    assert_eq!(topo.root, "Deployment/web", "the root is never dropped");
    let ids: BTreeSet<&str> = topo.nodes.iter().map(|n| n.id.as_str()).collect();
    assert_eq!(ids.len(), topo.nodes.len(), "ids unique");
    assert!(ids.contains("Deployment/web"));
    for e in &topo.edges {
        assert!(
            ids.contains(e.from.as_str()) && ids.contains(e.to.as_str()),
            "dangling edge {e:?}"
        );
    }

    // Performance contract (F1):
    assert!(
        elapsed < BUILD_BUDGET,
        "build_topology took {elapsed:?} (budget {BUILD_BUDGET:?}): the health scan and cap loop must be O(N+E)"
    );
}

#[test]
fn a_realistic_busy_namespace_is_instant() {
    // 60 services x 150 pods: ~9 000 edges, well under the quadratic cliff.
    let input = worst_case(60, 150);
    let root = TopologyRoot {
        kind: TopoKind::Deployment,
        name: "web".to_owned(),
    };
    let started = Instant::now();
    let topo = build_topology(&input, &root).expect("root exists");
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "{:?}",
        started.elapsed()
    );
    assert!(topo.nodes.len() <= MAX_TOPOLOGY_NODES && topo.edges.len() <= MAX_TOPOLOGY_EDGES);
}

// ---- N2 ------------------------------------------------------------------------------

#[test]
fn as_str_is_the_kubernetes_kind_string_for_every_kind() {
    for (kind, want) in [
        (TopoKind::Ingress, "Ingress"),
        (TopoKind::Service, "Service"),
        (TopoKind::Deployment, "Deployment"),
        (TopoKind::StatefulSet, "StatefulSet"),
        (TopoKind::DaemonSet, "DaemonSet"),
        (TopoKind::CronJob, "CronJob"),
        (TopoKind::ReplicaSet, "ReplicaSet"),
        (TopoKind::Job, "Job"),
        (TopoKind::Pod, "Pod"),
    ] {
        assert_eq!(kind.as_str(), want);
        assert_eq!(
            serde_json::to_value(kind).expect("ser"),
            serde_json::json!(want),
            "as_str must equal the serde wire name"
        );
    }
}

#[test]
fn node_ids_are_built_from_as_str() {
    let input = worst_case(2, 3);
    for (kind, name) in [
        (TopoKind::Deployment, "web"),
        (TopoKind::ReplicaSet, "web-1"),
        (TopoKind::Pod, "web-1-0001"),
        (TopoKind::Service, "svc-0000"),
    ] {
        let root = TopologyRoot {
            kind,
            name: name.to_owned(),
        };
        let topo = build_topology(&input, &root).expect("root exists");
        assert_eq!(topo.root, format!("{}/{name}", kind.as_str()));
        for n in &topo.nodes {
            assert_eq!(n.id, format!("{}/{}", n.kind.as_str(), n.name), "{n:?}");
        }
    }
}
