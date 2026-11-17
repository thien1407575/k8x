//! Pod port-forward over the API server WebSocket (CS-11-1, Zone B).
//!
//! Frozen contract: `openspec/changes/cs-11-port-forward/design.md` §3.1 —
//! pinned by `crates/k8x-kube/tests/port_forward.rs`. Implementers MUST NOT
//! change signatures, constants or wire names.
//!
//! Rules (implementer):
//! - the client is the window's existing [`ClusterConnection`] — never a new
//!   client, never kubeconfig `current-context`, never a `kubectl` child;
//! - ONE WebSocket per accepted TCP connection: `open_port_forward` calls
//!   `Api::<Pod>::portforward(pod, &[remote_port])` exactly once (no retry)
//!   and hands back that port's stream (kube-rs gives one stream per port per
//!   call);
//! - kube's `Portforwarder` has NO `Drop` that stops its task — the
//!   [`PortForwardStream::abort`] closure MUST own the forwarder and call
//!   `abort()` (no orphan WebSocket on any teardown path);
//! - `preflight_port_forward`: one capped pod GET (via
//!   `discovery::fetch_capped`, never a typed uncapped `Api<Pod>::get`), then
//!   one SelfSubjectAccessReview POST for `create pods/portforward` with a
//!   capped response read; an SSAR that cannot be evaluated fails OPEN (the
//!   handshake itself is authorized by the API server);
//! - every await bounded by the caller's `timeout` (static `timeout` error);
//! - errors are static / token-based: never the server `Status.message`, the
//!   request URL, headers, tokens, or the kubelet error-channel text;
//! - nothing here logs forwarded bytes.

use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

use http_body::Body as _;
use k8s_openapi::api::core::v1::Pod;
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::{Api, PostParams};
use tokio::io::DuplexStream;

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, FetchError, fetch_capped};
use crate::error::status_reason_token;

/// Bound on one per-connection WebSocket handshake (`open_port_forward`).
pub const PORT_FORWARD_OPEN_TIMEOUT: Duration = Duration::from_secs(30);

/// Bound on the whole start preflight (pod GET + SSAR).
pub const PORT_FORWARD_PREFLIGHT_TIMEOUT: Duration = Duration::from_secs(15);

/// Lowest accepted non-ephemeral local port (privileged ports are refused;
/// `0` = let the OS pick a free port).
pub const MIN_LOCAL_PORT: u16 = 1024;

/// Max pod name length (RFC 1123 subdomain).
pub const MAX_POD_NAME_LEN: usize = 253;

/// Cap on the pod GET body read by the preflight (only `status.phase` is used).
pub const PREFLIGHT_POD_BODY_CAP: usize = 1024 * 1024;

/// Cap on the SelfSubjectAccessReview response body.
pub const PREFLIGHT_SSAR_BODY_CAP: usize = 64 * 1024;

/// A validated port-forward target. Construct only via [`PortForwardTarget::new`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PortForwardTarget {
    namespace: String,
    pod: String,
    remote_port: u16,
}

impl PortForwardTarget {
    /// Validate and build. `namespace` = RFC 1123 label
    /// (`resources::validate_namespace`); `pod` = RFC 1123 subdomain
    /// (≤ [`MAX_POD_NAME_LEN`]); `remote_port` = 1..=65535 (any port: the
    /// spec's `containerPort` list is informational — design §2 D2).
    /// Rejections are `K8xError::IpcValidation` naming the field
    /// (`namespace` / `pod` / `remotePort`), never echoing control characters.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] on any invalid value.
    pub fn new(namespace: &str, pod: &str, remote_port: u16) -> Result<PortForwardTarget, K8xError> {
        // kube-core builds `/namespaces/{ns}/pods/{pod}/portforward` WITHOUT
        // percent-encoding — validate before any request is built (T1).
        crate::resources::validate_namespace(namespace)?;
        validate_subdomain("pod", pod, MAX_POD_NAME_LEN)?;
        if remote_port == 0 {
            return Err(K8xError::IpcValidation(
                "invalid remotePort 0: must be between 1 and 65535 (the pod port to forward to)".to_owned(),
            ));
        }
        Ok(PortForwardTarget {
            namespace: namespace.to_owned(),
            pod: pod.to_owned(),
            remote_port,
        })
    }

    #[must_use]
    pub fn namespace(&self) -> &str {
        &self.namespace
    }

    #[must_use]
    pub fn pod(&self) -> &str {
        &self.pod
    }

    #[must_use]
    pub fn remote_port(&self) -> u16 {
        self.remote_port
    }
}

/// Local port rule: `0` (ephemeral) or `MIN_LOCAL_PORT..=65535`. Returns the
/// port unchanged. Rejection = `IpcValidation` naming `localPort`.
///
/// # Errors
/// [`K8xError::IpcValidation`] for `1..MIN_LOCAL_PORT`.
pub fn validate_local_port(port: u16) -> Result<u16, K8xError> {
    if port != 0 && port < MIN_LOCAL_PORT {
        return Err(K8xError::IpcValidation(format!(
            "invalid localPort {port}: use 0 (any free port) or an unprivileged port \
             (1024–65535, minimum {MIN_LOCAL_PORT})"
        )));
    }
    Ok(port)
}

/// Resolves when the port's error channel closes: `None` = closed without an
/// error (normal end), `Some(_)` = the kubelet reported an error (e.g. the
/// container port refused). The text is for classification ONLY — never
/// echoed, logged or sent over IPC.
pub type PortForwardErrorFuture = Pin<Box<dyn Future<Output = Option<String>> + Send>>;

/// One forwarded TCP connection's remote side. Never crosses IPC; never logged.
pub struct PortForwardStream {
    /// Bytes to/from the pod port (kube's per-port duplex).
    pub io: DuplexStream,
    /// See [`PortForwardErrorFuture`].
    pub error: PortForwardErrorFuture,
    /// Stops the WebSocket task. Owns the kube `Portforwarder`; MUST be called
    /// exactly once on every teardown path (kube has no abort-on-drop).
    pub abort: Box<dyn FnOnce() + Send>,
}

impl std::fmt::Debug for PortForwardStream {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PortForwardStream").finish_non_exhaustive()
    }
}

/// Map a kube error from the pod GET / SSAR / handshake to a static
/// `K8xError` (design §3.1 table): 403/401 ⇒ `Forbidden` + hint naming
/// `pods/portforward`, the namespace and
/// `kubectl auth can-i create pods/portforward -n <ns>`; 404 ⇒ `NotFound` +
/// hint naming pod and namespace; other ⇒ `Unknown` with static text.
#[must_use]
pub fn map_port_forward_error(err: &kube::Error, target: &PortForwardTarget) -> K8xError {
    match err {
        kube::Error::Api(status) => {
            // Unparseable 4xx bodies arrive as a reconstructed `Status` whose
            // reason is not a token — classify by the HTTP code alone (§3.1).
            // The design table maps BOTH 403 and 401 to `Forbidden` (an
            // unauthenticated handshake is the same RBAC failure class).
            let code = match K8sErrorCode::from_u16(status.code) {
                K8sErrorCode::Unauthorized => K8sErrorCode::Forbidden,
                other => other,
            };
            let reason = status_reason_token(&status.reason)
                .map_or_else(|| format!("http {}", status.code), str::to_owned);
            let ns = target.namespace();
            let hint = match code {
                K8sErrorCode::Forbidden => portforward_rbac_hint(ns),
                K8sErrorCode::NotFound => format!(
                    "pod `{}` was not found in namespace `{ns}` — verify the pod name and namespace, then retry",
                    target.pod()
                ),
                _ => format!(
                    "unexpected API response for `pods/portforward` in namespace `{ns}` — retry; \
                     if it persists, check cluster health"
                ),
            };
            K8xError::K8s { code, reason, hint }
        }
        // Static text only below: the source error's Display can carry the
        // port-forward URL, headers, bearer tokens or exec-plugin output (T5).
        kube::Error::Auth(_) => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "authentication failed".to_owned(),
            hint: "credentials were rejected or the exec plugin failed — re-run the cluster's login command, then reconnect".to_owned(),
        },
        kube::Error::UpgradeConnection(_) => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "websocket upgrade failed".to_owned(),
            hint: "the API server or a proxy rejected the port-forward WebSocket upgrade — check cluster connectivity and any proxy in front of the API server".to_owned(),
        },
        kube::Error::SerdeError(_) | kube::Error::FromUtf8(_) => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "invalid response".to_owned(),
            hint: "the API server returned an unreadable response — retry; if it persists, check the server version".to_owned(),
        },
        _ => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "request failed".to_owned(),
            hint: "cluster unreachable or request failed — check server URL, VPN/proxy and TLS settings in kubeconfig".to_owned(),
        },
    }
}

/// The `pods/portforward` RBAC hint shared by the handshake and the SSAR
/// denial (design §3.1 table).
fn portforward_rbac_hint(ns: &str) -> String {
    format!(
        "check RBAC: port-forward needs `create` on `pods/portforward` in namespace `{ns}` — \
         verify with `kubectl auth can-i create pods/portforward -n {ns}` or ask the cluster admin"
    )
}

/// Start preflight (design §3.1): capped pod GET (404 ⇒ `NotFound`; phase not
/// `Running` ⇒ `K8s{Unknown, "PodNotRunning"}`), then SSAR `create
/// pods/portforward` in the namespace (`allowed: false` ⇒ `Forbidden`; any
/// SSAR failure ⇒ fail open). Bounded by `timeout`. Exactly 2 requests on the
/// happy path, 1 when the pod GET fails.
///
/// # Errors
/// Mapped, static [`K8xError`]s only.
pub async fn preflight_port_forward(
    conn: &ClusterConnection,
    target: &PortForwardTarget,
    timeout: Duration,
) -> Result<(), K8xError> {
    // ONE timeout bounds the pod GET AND the SSAR (send + capped body read).
    let run = async {
        // (1) Capped pod GET — never a typed uncapped `Api<Pod>::get` (D5).
        let path = format!("/api/v1/namespaces/{}/pods", target.namespace());
        let body = fetch_capped(
            conn.client(),
            &path,
            CappedGet::Get(target.pod()),
            None,
            PREFLIGHT_POD_BODY_CAP,
        )
        .await
        .map_err(|err| map_preflight_get_error(err, target))?;
        // Only `status.phase` is read; the phase value is compared, never echoed.
        if pod_phase_of(&body).as_deref() != Some("Running") {
            return Err(K8xError::K8s {
                code: K8sErrorCode::Unknown,
                reason: "PodNotRunning".to_owned(),
                hint: format!(
                    "pod `{}` in namespace `{}` is not Running — port-forward needs a running pod; \
                     wait for it to start, then retry",
                    target.pod(),
                    target.namespace()
                ),
            });
        }
        // (2) SSAR `create pods/portforward` — an explicit denial is Forbidden;
        // any failure to evaluate fails OPEN (the handshake is authoritative).
        if ssar_allowed(conn.client(), target).await == Some(false) {
            return Err(K8xError::K8s {
                code: K8sErrorCode::Forbidden,
                reason: "Forbidden".to_owned(),
                hint: portforward_rbac_hint(target.namespace()),
            });
        }
        Ok(())
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| timeout_error("port-forward preflight"))?
}

/// Map a capped pod-GET failure. 403/401 here means the preflight itself was
/// denied: the hint names BOTH verbs port-forward needs (design §3.1 table).
fn map_preflight_get_error(err: FetchError, target: &PortForwardTarget) -> K8xError {
    match err {
        FetchError::Kube(err) => match map_port_forward_error(&err, target) {
            K8xError::K8s {
                code: code @ K8sErrorCode::Forbidden,
                reason,
                ..
            } => {
                let ns = target.namespace();
                K8xError::K8s {
                    code,
                    reason,
                    hint: format!(
                        "check RBAC: port-forward needs `get pods` and `create pods/portforward` in \
                         namespace `{ns}` — verify with `kubectl auth can-i get pods -n {ns}` and \
                         `kubectl auth can-i create pods/portforward -n {ns}` or ask the cluster admin"
                    ),
                }
            }
            other => other,
        },
        FetchError::TooLarge => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "response too large".to_owned(),
            hint: "the pod description is larger than 1 MiB — retry; if it persists, check cluster health"
                .to_owned(),
        },
        FetchError::Read => K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "invalid response".to_owned(),
            hint: "the pod could not be read — check cluster connectivity, then retry".to_owned(),
        },
    }
}

/// Narrow decode: ONLY `status.phase` (everything else is drained by serde).
fn pod_phase_of(body: &[u8]) -> Option<String> {
    #[derive(serde::Deserialize)]
    struct WirePod {
        #[serde(default)]
        status: Option<WirePodStatus>,
    }
    #[derive(serde::Deserialize)]
    struct WirePodStatus {
        #[serde(default)]
        phase: Option<String>,
    }
    serde_json::from_slice::<WirePod>(body).ok()?.status?.phase
}

/// POST one SelfSubjectAccessReview and read `status.allowed` through a capped
/// body read (like `fetch_capped` — never `Client::request`/typed `Api::create`,
/// which are uncapped and log bodies on decode errors). `None` = the review
/// could not be evaluated (any failure) ⇒ the caller fails open. The SSAR
/// `reason`/`evaluationError` fields are drained, never read into a String.
async fn ssar_allowed(client: &kube::Client, target: &PortForwardTarget) -> Option<bool> {
    let body = serde_json::json!({
        "apiVersion": "authorization.k8s.io/v1",
        "kind": "SelfSubjectAccessReview",
        "spec": {
            "resourceAttributes": {
                "namespace": target.namespace(),
                "verb": "create",
                "resource": "pods",
                "subresource": "portforward",
                "name": target.pod(),
            }
        }
    });
    let bytes = serde_json::to_vec(&body).ok()?;
    let req = kube::core::Request::new("/apis/authorization.k8s.io/v1/selfsubjectaccessreviews")
        .create(&PostParams::default(), bytes)
        .ok()?;
    let res = client.send(req.map(kube::client::Body::from)).await.ok()?;
    if !res.status().is_success() {
        return None;
    }
    let mut body = res.into_body();
    let limit = PREFLIGHT_SSAR_BODY_CAP.saturating_add(1);
    let mut buf: Vec<u8> = Vec::new();
    while buf.len() < limit {
        // `None` = end of body (the server may close the connection) — keep
        // what was read, exactly like `fetch_capped`.
        let Some(frame) = std::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx)).await else {
            break;
        };
        match frame {
            Ok(frame) => {
                if let Ok(data) = frame.into_data() {
                    let take = data.len().min(limit - buf.len());
                    buf.extend_from_slice(&data[..take]);
                }
            }
            Err(_) => return None,
        }
    }
    drop(body);
    if buf.len() > PREFLIGHT_SSAR_BODY_CAP {
        return None;
    }
    #[derive(serde::Deserialize)]
    struct WireSsar {
        #[serde(default)]
        status: Option<WireSsarStatus>,
    }
    #[derive(serde::Deserialize)]
    struct WireSsarStatus {
        #[serde(default)]
        allowed: Option<bool>,
    }
    serde_json::from_slice::<WireSsar>(&buf).ok()?.status?.allowed
}

/// Open ONE port-forward WebSocket to `target` (one request, no retry),
/// bounded by `timeout`. Wire: `GET …/pods/<pod>/portforward?ports=<remote>`.
///
/// # Errors
/// Mapped, static [`K8xError`]s only (see [`map_port_forward_error`]).
pub async fn open_port_forward(
    conn: &ClusterConnection,
    target: &PortForwardTarget,
    timeout: Duration,
) -> Result<PortForwardStream, K8xError> {
    // Exactly ONE request (no retry); the window's existing client — never a
    // new client, never kubeconfig current-context (T2). kube-rs returns one
    // stream per port per call, so each TCP connection calls this once (D4).
    let handshake = async {
        let pods: Api<Pod> = Api::namespaced(conn.client().clone(), target.namespace());
        pods.portforward(target.pod(), &[target.remote_port()]).await
    };
    let mut forwarder = match tokio::time::timeout(timeout, handshake).await {
        Ok(Ok(forwarder)) => forwarder,
        Ok(Err(err)) => return Err(map_port_forward_error(&err, target)),
        Err(_) => return Err(timeout_error("port-forward handshake")),
    };

    let port = target.remote_port();
    let (Some(io), Some(error)) = (forwarder.take_stream(port), forwarder.take_error(port)) else {
        // The kube contract changed — fail closed. The forwarder is aborted
        // here too: kube has no abort-on-drop (T7).
        forwarder.abort();
        drop(forwarder);
        return Err(K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "port-forward stream unavailable".to_owned(),
            hint: "the port-forward connection could not be opened — retry".to_owned(),
        });
    };

    // `forwarder` MUST be aborted explicitly on every teardown path: its
    // `Drop` does NOT stop the WebSocket task. The closure owns it, so taking
    // and calling the closure once always tears the connection down (T7).
    let abort = Box::new(move || {
        forwarder.abort();
        drop(forwarder);
    });

    Ok(PortForwardStream {
        io,
        error: Box::pin(error),
        abort,
    })
}

// ---------------------------------------------------------------------------
// Private helpers (same file only — tasks.md)
// ---------------------------------------------------------------------------

fn timeout_error(what: &str) -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "timeout".to_owned(),
        hint: format!("the {what} timed out — check cluster connectivity, then retry"),
    }
}

fn is_alnum(b: u8) -> bool {
    b.is_ascii_lowercase() || b.is_ascii_digit()
}

/// Escaped, truncated preview — never echoes raw control characters (T1).
fn preview(value: &str) -> String {
    value.chars().take(64).flat_map(char::escape_default).collect()
}

/// RFC 1123 subdomain: labels separated by '.', overall ≤ `max_len`,
/// start/end alphanumeric. Rejects empty labels (`web..0`), path characters
/// and traversal (`../secrets`). Same shape as `exec::validate_subdomain`
/// (private there; helpers stay same-file — tasks.md).
pub(crate) fn validate_subdomain(field: &str, value: &str, max_len: usize) -> Result<(), K8xError> {
    let bytes = value.as_bytes();
    let valid = !bytes.is_empty()
        && bytes.len() <= max_len
        && bytes.iter().all(|&b| is_alnum(b) || b == b'-' || b == b'.')
        && bytes.first().is_some_and(|&b| is_alnum(b))
        && bytes.last().is_some_and(|&b| is_alnum(b))
        && value.split('.').all(|label| {
            let lb = label.as_bytes();
            !lb.is_empty()
                && is_alnum(lb[0])
                && is_alnum(lb[lb.len() - 1])
                && lb.iter().all(|&b| is_alnum(b) || b == b'-')
        });
    if valid {
        return Ok(());
    }
    Err(K8xError::IpcValidation(format!(
        "invalid {field} \"{}\": must be a lowercase RFC 1123 subdomain \
         (a-z, 0-9, '-', '.', start/end alphanumeric, max {max_len} chars)",
        preview(value)
    )))
}

// ---------------------------------------------------------------------------
// CS-25-1 — Service port-forward resolution (Zone B).
// Contract: `openspec/changes/cs-25-service-port-forward/design.md` §1-§2,
// pinned by `crates/k8x-kube/tests/service_port_forward*.rs`.
// STUBS: the planner committed signatures only; the implementer fills bodies.
// ---------------------------------------------------------------------------

use k8s_openapi::api::core::v1::Service;
use k8s_openapi::api::discovery::v1::EndpointSlice;
use k8s_openapi::apimachinery::pkg::util::intstr::IntOrString;
use kube::api::ListParams;

use crate::port_forward_session::ServicePortForwardRequest;

/// Cap on the Service GET body.
pub const SERVICE_BODY_CAP: usize = 1024 * 1024;
/// Cap on each capped LIST body (EndpointSlices, pods by selector).
pub const SERVICE_LIST_BODY_CAP: usize = 4 * 1024 * 1024;
/// `limit` sent on the EndpointSlice and pod lists (bounded candidate set).
pub const SERVICE_LIST_LIMIT: u32 = 500;

/// Pod + pod port a Service port resolves to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedTarget {
    pub pod: String,
    pub pod_port: u16,
}

/// Why a Service cannot be forwarded at all.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotForwardableReason {
    ExternalName,
    NoSelector,
}

/// Pure-resolution failure. Mapped to wire errors by [`ServiceForwardError::to_k8x_error`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ServiceForwardError {
    NotForwardable(NotForwardableReason),
    /// `service_port` is not in `spec.ports`.
    PortNotDeclared,
    /// Declared, but the protocol is not TCP (`protocol` = e.g. `UDP`, `SCTP`).
    NotTcp {
        protocol: String,
    },
    NoReadyEndpoints,
}

impl ServiceForwardError {
    /// Wire mapping (all `K8xError::IpcValidation`, exact texts pinned by tests).
    #[must_use]
    pub fn to_k8x_error(&self, service_port: u16) -> K8xError {
        let text = match self {
            ServiceForwardError::NotForwardable(NotForwardableReason::ExternalName) => {
                "ExternalName services cannot be port-forwarded".to_owned()
            }
            ServiceForwardError::NotForwardable(NotForwardableReason::NoSelector) => {
                "Service has no selector, so there are no pods to forward to".to_owned()
            }
            ServiceForwardError::PortNotDeclared => {
                format!("Port {service_port} is not declared on this Service")
            }
            ServiceForwardError::NotTcp { protocol } => {
                // Token-only (review CS-25-1 LOW): never echo an unknown
                // server-supplied protocol string.
                let shown = match protocol.as_str() {
                    "UDP" => "UDP",
                    "SCTP" => "SCTP",
                    _ => "not TCP",
                };
                format!("Port {service_port} is {shown}; only TCP can be forwarded")
            }
            ServiceForwardError::NoReadyEndpoints => "No ready endpoints".to_owned(),
        };
        K8xError::IpcValidation(text)
    }
}

/// Pure target choice (design §2 rules 1-3). No I/O.
///
/// # Errors
/// [`ServiceForwardError`].
pub fn pick_target(
    svc: &Service,
    slices: &[EndpointSlice],
    pods: &[Pod],
    service_port: u16,
) -> Result<ResolvedTarget, ServiceForwardError> {
    // Rule 1: the Service gate (order is pinned).
    let spec = svc.spec.as_ref();
    if spec.and_then(|s| s.type_.as_deref()) == Some("ExternalName") {
        return Err(ServiceForwardError::NotForwardable(
            NotForwardableReason::ExternalName,
        ));
    }
    let selector = spec
        .and_then(|s| s.selector.as_ref())
        .filter(|sel| !sel.is_empty())
        .ok_or(ServiceForwardError::NotForwardable(
            NotForwardableReason::NoSelector,
        ))?;
    let port = spec
        .and_then(|s| s.ports.as_ref())
        .and_then(|ports| ports.iter().find(|p| p.port == i32::from(service_port)))
        .ok_or(ServiceForwardError::PortNotDeclared)?;
    if let Some(protocol) = port.protocol.as_deref()
        && protocol != "TCP"
    {
        return Err(ServiceForwardError::NotTcp {
            protocol: protocol.to_owned(),
        });
    }

    // Rule 2: ready EndpointSlice endpoints.
    if let Some(found) = pick_from_slices(svc, slices, port.name.as_deref().unwrap_or_default()) {
        return Ok(found);
    }
    // Rule 3: selector fallback.
    pick_from_pods(pods, selector, port, service_port).ok_or(ServiceForwardError::NoReadyEndpoints)
}

fn pick_from_slices(svc: &Service, slices: &[EndpointSlice], port_name: &str) -> Option<ResolvedTarget> {
    let svc_name = svc.metadata.name.as_deref();
    let svc_ns = svc.metadata.namespace.as_deref();
    let mut best: Option<ResolvedTarget> = None;
    for slice in slices {
        let labelled = slice
            .metadata
            .labels
            .as_ref()
            .and_then(|l| l.get("kubernetes.io/service-name"))
            .map(String::as_str);
        if labelled.is_none() || labelled != svc_name {
            continue;
        }
        let Some(pod_port) = slice
            .ports
            .iter()
            .flatten()
            .find(|p| p.name.as_deref().unwrap_or_default() == port_name)
            .and_then(|p| p.port)
            .and_then(|p| u16::try_from(p).ok())
            .filter(|p| *p != 0)
        else {
            continue;
        };
        for endpoint in slice.endpoints.iter().flatten() {
            if endpoint.conditions.as_ref().and_then(|c| c.ready) == Some(false) {
                continue;
            }
            let Some(target_ref) = endpoint.target_ref.as_ref() else {
                continue;
            };
            let Some(name) = target_ref.name.as_deref() else {
                continue;
            };
            if target_ref.kind.as_deref() != Some("Pod")
                || target_ref
                    .namespace
                    .as_deref()
                    .is_some_and(|ns| Some(ns) != svc_ns)
                || validate_subdomain("pod", name, MAX_POD_NAME_LEN).is_err()
            {
                continue;
            }
            if best.as_ref().is_none_or(|b| name < b.pod.as_str()) {
                best = Some(ResolvedTarget {
                    pod: name.to_owned(),
                    pod_port,
                });
            }
        }
    }
    best
}

fn pick_from_pods(
    pods: &[Pod],
    selector: &std::collections::BTreeMap<String, String>,
    port: &k8s_openapi::api::core::v1::ServicePort,
    service_port: u16,
) -> Option<ResolvedTarget> {
    let mut best: Option<ResolvedTarget> = None;
    for pod in pods {
        let Some(name) = pod.metadata.name.as_deref() else {
            continue;
        };
        if pod.metadata.deletion_timestamp.is_some()
            || validate_subdomain("pod", name, MAX_POD_NAME_LEN).is_err()
            || best.as_ref().is_some_and(|b| name >= b.pod.as_str())
        {
            continue;
        }
        let status = pod.status.as_ref();
        let ready = status
            .and_then(|s| s.conditions.as_ref())
            .is_some_and(|cs| cs.iter().any(|c| c.type_ == "Ready" && c.status == "True"));
        if status.and_then(|s| s.phase.as_deref()) != Some("Running") || !ready {
            continue;
        }
        let labels = pod.metadata.labels.as_ref();
        if !selector
            .iter()
            .all(|(k, v)| labels.and_then(|l| l.get(k)) == Some(v))
        {
            continue;
        }
        let pod_port = match port.target_port.as_ref() {
            None => Some(service_port),
            Some(IntOrString::Int(n)) => u16::try_from(*n).ok().filter(|p| *p != 0),
            Some(IntOrString::String(named)) => pod
                .spec
                .iter()
                .flat_map(|s| s.containers.iter())
                .flat_map(|c| c.ports.iter().flatten())
                .find(|p| p.name.as_deref() == Some(named.as_str()))
                .and_then(|p| u16::try_from(p.container_port).ok())
                .filter(|p| *p != 0),
        };
        if let Some(pod_port) = pod_port {
            best = Some(ResolvedTarget {
                pod: name.to_owned(),
                pod_port,
            });
        }
    }
    best
}

/// Narrow list wrapper: only `items` is read (capped body already in memory).
#[derive(serde::Deserialize)]
struct WireItems<T> {
    #[serde(default = "Vec::new")]
    items: Vec<T>,
}

/// Capped list GET + narrow decode; `None` on any failure (callers fall back).
async fn list_capped<T: serde::de::DeserializeOwned>(
    client: &kube::Client,
    path: &str,
    params: &ListParams,
) -> Option<Vec<T>> {
    let body = fetch_capped(client, path, CappedGet::List(params), None, SERVICE_LIST_BODY_CAP)
        .await
        .ok()?;
    serde_json::from_slice::<WireItems<T>>(&body)
        .ok()
        .map(|w| w.items)
}

fn service_read_error(hint: &str) -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid response".to_owned(),
        hint: hint.to_owned(),
    }
}

/// Capped GETs (Service, EndpointSlices, selector pods) + [`pick_target`].
///
/// # Errors
/// Mapped, static [`K8xError`]s only.
pub async fn resolve_service_target(
    client: &kube::Client,
    req: &ServicePortForwardRequest,
) -> Result<ResolvedTarget, K8xError> {
    // Names are re-validated before any request path is built (kube-core does
    // not percent-encode path segments).
    req.validate()?;
    let ns = req.namespace.as_str();
    let run = async {
        let path = format!("/api/v1/namespaces/{ns}/services");
        let body = fetch_capped(
            client,
            &path,
            CappedGet::Get(&req.service),
            None,
            SERVICE_BODY_CAP,
        )
        .await
        .map_err(|err| match err {
            FetchError::Kube(err) => crate::error::map_kube_error(&err, "get", "services", Some(ns)),
            FetchError::TooLarge => {
                crate::discovery::response_too_large("service description", SERVICE_BODY_CAP)
            }
            FetchError::Read => {
                service_read_error("the Service could not be read — check cluster connectivity, then retry")
            }
        })?;
        let svc: Service = serde_json::from_slice(&body).map_err(|_| {
            service_read_error(
                "the API server returned an unreadable Service — retry; if it persists, check the server version",
            )
        })?;
        // Gate first: Service-level refusals need no list requests.
        match pick_target(&svc, &[], &[], req.service_port) {
            Err(ServiceForwardError::NoReadyEndpoints) => {}
            Err(err) => return Err(err.to_k8x_error(req.service_port)),
            Ok(found) => return Ok(found),
        }
        let slice_params = ListParams::default()
            .labels(&format!("kubernetes.io/service-name={}", req.service))
            .limit(SERVICE_LIST_LIMIT);
        let slice_path = format!("/apis/discovery.k8s.io/v1/namespaces/{ns}/endpointslices");
        let slices: Vec<EndpointSlice> = list_capped(client, &slice_path, &slice_params)
            .await
            .unwrap_or_default();
        match pick_target(&svc, &slices, &[], req.service_port) {
            Err(ServiceForwardError::NoReadyEndpoints) => {}
            Err(err) => return Err(err.to_k8x_error(req.service_port)),
            Ok(found) => return Ok(found),
        }
        // Selector fallback (design rule 3).
        let mut pairs: Vec<(&String, &String)> = svc
            .spec
            .as_ref()
            .and_then(|s| s.selector.as_ref())
            .map(|sel| sel.iter().collect())
            .unwrap_or_default();
        pairs.sort();
        let selector = pairs
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join(",");
        let pod_params = ListParams::default().labels(&selector).limit(SERVICE_LIST_LIMIT);
        let pod_path = format!("/api/v1/namespaces/{ns}/pods");
        let pods: Vec<Pod> = list_capped(client, &pod_path, &pod_params)
            .await
            .unwrap_or_default();
        pick_target(&svc, &slices, &pods, req.service_port).map_err(|err| err.to_k8x_error(req.service_port))
    };
    tokio::time::timeout(PORT_FORWARD_PREFLIGHT_TIMEOUT, run)
        .await
        .map_err(|_| timeout_error("service port-forward resolution"))?
}
