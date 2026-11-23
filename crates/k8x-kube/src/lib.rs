//! `k8x-kube` — Kubernetes client layer (PLAN §5.2, Zone A/B split).
//!
//! Implemented so far (OpenSpec changes):
//! - **CS-01**: [`kubeconfig`] — kubeconfig load/merge + context listing (Zone A);
//! - **CS-02**: [`client`] connect, [`resources`] pod listing, [`error`] mapping (Zone B);
//! - **CS-03**: [`watch`] — pod watcher on `kube::runtime` (Zone B);
//! - **CS-04**: [`logs`] — pod log streaming (Zone B).
//! - **CS-06**: [`pod_table`] — live pods table feed (row deltas, size gate) (Zone B).
//! - **CS-18a**: [`version`] — sanitized `/version` probe for the banner (Zone B).
//! - **CS-15**: [`log_stream`] — async log lines + pod containers for the UI viewer (Zone B).
//! - **CS-08a**: [`describe`] — bounded, sanitized pod describe for the Inspector (Zone B).
//! - **CS-17**: [`metrics`] — pod usage via metrics-server (`metrics.k8s.io`) (Zone B).
//! - **CS-13a-1**: [`discovery`] (aggregated discovery + cache) and [`table`]
//!   (server-side Table API page for any GVR) — generic resource table (Zone B).
//! - **CS-08b-1**: [`events`] — bounded, sanitized pod Events for the Inspector (Zone B).
//! - **CS-08b-2**: [`pod_spec`] — bounded, sanitized pod volumes/mounts/probes/scheduling (Zone B).
//! - **CS-18b**: [`auth`] — exec-plugin aware connect (timeout, cancel, limiter) (Zone A).
//! - **CS-10b-1**: [`exec`] — pod exec over the API server WebSocket (Zone B).
//! - **CS-11-1**: [`port_forward`] (kube WebSocket adapter) and
//!   [`port_forward_session`] (127.0.0.1 listeners, caps, window ownership) (Zone B).
//! - **CS-09-1**: [`manifest`] — capped object view (Secrets masked), SSA
//!   dry-run + single-use apply tickets, conflict owners (Zone B).
//!
//! Planned modules (added by their own changes):
//! - `mutation` delete/scale/restart + RBAC preflight (CS-12).
//!
//! Security invariants (DEV-WORKFLOW §4.2):
//! never log request bodies, tokens or Secret values; exec-plugin credentials
//! stay in memory and are zeroized; every stream has timeout + buffer caps.
//!
//! NOTE: this crate references `k8s_openapi` types but (per the k8s-openapi
//! rule) does NOT enable a version feature — binary crates pin `v1_36`.
//! Build via workspace (`just check`), not `cargo build -p k8x-kube`.

pub mod auth;
pub mod client;
pub mod config_data;
pub mod describe;
pub mod discovery;
pub mod drain;
pub mod error;
pub mod events;
pub mod exec;
pub mod kubeconfig;
pub mod log_stream;
pub mod logs;
pub mod manifest;
pub mod metrics;
pub mod multidoc;
pub mod mutation;
pub mod node_metrics;
pub mod object_view;
pub mod openapi;
pub mod pod_env;
pub mod pod_spec;
pub mod pod_table;
pub mod port_forward;
pub mod port_forward_session;
pub mod prometheus;
pub mod resources;
pub mod rollout;
pub mod sanitize;
pub mod secret_reveal;
pub mod service_endpoints;
pub mod table;
pub mod topology;
pub mod version;
pub mod watch;
