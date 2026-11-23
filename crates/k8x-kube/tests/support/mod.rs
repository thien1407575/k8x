//! Shared loopback fake API server for the CS-13a-1 acceptance tests
//! (`discovery.rs`, `resource_table.rs`). `std::net` only — no new deps.
//!
//! Routes on the exact path (query ignored); unknown paths ⇒ plain-text 404.
//! A route key may also be `"<METHOD> <path>"` (CS-09: GET and PATCH of the
//! same object answer differently); a method-specific route wins over a
//! plain-path one. A key `"<METHOD> <path>?<query>"` matches the exact
//! request target and wins over both (CS-12: a dry-run and the real PATCH
//! of the same object differ only by `dryRun=All`).
//! Every request is logged as `Seen { method, target, accept, body,
//! content_type }` so tests can assert GET-only, the query string and the
//! content negotiation.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use k8x_kube::client::ClusterConnection;
use serde_json::Value;

#[derive(Clone)]
pub enum Reply {
    Respond {
        status: &'static str,
        content_type: &'static str,
        body: Vec<u8>,
    },
    Hang,
}

pub fn json_reply(status: &'static str, body: &Value) -> Reply {
    Reply::Respond {
        status,
        content_type: "application/json",
        body: body.to_string().into_bytes(),
    }
}

// Shared helper: not every test binary that includes `mod support;` uses it.
#[allow(dead_code)]
pub fn raw_reply(status: &'static str, body: Vec<u8>) -> Reply {
    Reply::Respond {
        status,
        content_type: "application/json",
        body,
    }
}

/// A Kubernetes `Status` error body whose `message` carries `marker`.
pub fn status_reply(status: &'static str, code: u16, reason: &str, marker: &str) -> Reply {
    json_reply(
        status,
        &serde_json::json!({
            "kind": "Status",
            "apiVersion": "v1",
            "metadata": {},
            "status": "Failure",
            "message": format!("{marker} server-side message must never be echoed"),
            "reason": reason,
            "code": code
        }),
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Seen {
    pub method: String,
    /// Path + query exactly as sent.
    pub target: String,
    /// `Accept` header value (empty when absent).
    pub accept: String,
    /// Request body (UTF-8 lossy, drained up to `Content-Length`, max 64 KiB)
    /// — CS-11: lets tests assert a POST body (SelfSubjectAccessReview).
    pub body: String,
    /// `Content-Type` header value (empty when absent) — CS-09: SSA PATCH
    /// must be `application/apply-patch+yaml`.
    pub content_type: String,
}

impl Seen {
    pub fn path(&self) -> &str {
        self.target.split('?').next().unwrap_or_default()
    }

    pub fn query(&self) -> &str {
        self.target.split_once('?').map(|(_, q)| q).unwrap_or_default()
    }
}

pub struct Fake {
    pub port: u16,
    seen: Arc<Mutex<Vec<Seen>>>,
}

impl Fake {
    pub fn seen(&self) -> Vec<Seen> {
        self.seen.lock().expect("lock").clone()
    }
}

pub fn fake_api(routes: Vec<(&'static str, Reply)>) -> Fake {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    let routes = Arc::new(routes);
    let hits = Arc::new(Mutex::new(HashMap::new()));
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let log = Arc::clone(&log);
            let routes = Arc::clone(&routes);
            let hits = Arc::clone(&hits);
            std::thread::spawn(move || serve(stream, &log, &routes, &hits));
        }
    });
    Fake { port, seen }
}

fn serve(
    mut stream: std::net::TcpStream,
    log: &Mutex<Vec<Seen>>,
    routes: &[(&'static str, Reply)],
    hits: &Mutex<HashMap<&'static str, usize>>,
) {
    let mut head = Vec::new();
    let mut buf = [0u8; 1024];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => return,
            Ok(n) => head.extend_from_slice(&buf[..n]),
        }
        if head.len() > 64 * 1024 {
            return;
        }
    }
    let text = String::from_utf8_lossy(&head);
    let mut lines = text.lines();
    let first = lines.next().unwrap_or_default().to_owned();
    let mut parts = first.split(' ');
    let method = parts.next().unwrap_or_default().to_owned();
    let target = parts.next().unwrap_or_default().to_owned();
    let headers: Vec<(String, String)> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_owned()))
        .collect();
    let header = |name: &str| {
        headers
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.clone())
            .unwrap_or_default()
    };
    let accept = header("accept");
    let content_type = header("content-type");
    let path = target.split('?').next().unwrap_or_default().to_owned();
    let keyed = format!("{method} {path}");
    let exact = format!("{method} {target}");
    let body = drain_body(&mut stream, &head);
    log.lock().expect("lock").push(Seen {
        method,
        target,
        accept,
        body,
        content_type,
    });
    // CS-22: several routes with the SAME key answer successive requests in
    // order (the last one repeats) — 429-then-201 flows. Unique keys behave as before.
    let found = routes
        .iter()
        .position(|(p, _)| p.contains('?') && *p == exact)
        .or_else(|| routes.iter().position(|(p, _)| *p == keyed))
        .or_else(|| routes.iter().position(|(p, _)| *p == path));
    let reply = found
        .map(|i| {
            let key = routes[i].0;
            let same: Vec<usize> = routes
                .iter()
                .enumerate()
                .filter(|(_, (k, _))| *k == key)
                .map(|(j, _)| j)
                .collect();
            let mut hits = hits.lock().expect("lock");
            let n = hits.entry(key).or_insert(0usize);
            let pick = same[(*n).min(same.len() - 1)];
            *n += 1;
            routes[pick].1.clone()
        })
        .unwrap_or(Reply::Respond {
            status: "404 Not Found",
            content_type: "text/plain",
            body: b"404 page not found".to_vec(),
        });
    match reply {
        Reply::Hang => std::thread::sleep(Duration::from_secs(30)),
        Reply::Respond {
            status,
            content_type,
            body,
        } => {
            let head = format!(
                "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body);
            let _ = stream.flush();
        }
    }
}

pub fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let mut config = kube::Config::new(uri);
    config.default_namespace = "team-a".to_owned();
    // Match production (auth/mod.rs): no hidden client retry, so fake-server
    // seq routes and always-429 routes are seen exactly once (IA-22-3-a).
    config.default_retry = false;
    let client = kube::Client::try_from(config).expect("client");
    ClusterConnection::from_client(client, "table-test")
}

// Shared helper: not every test binary that includes `mod support;` uses it.
#[allow(dead_code)]
pub fn e2e() -> bool {
    std::env::var("K8X_E2E").is_ok()
}

/// Read the request body up to `Content-Length` (max 64 KiB) so a reply is
/// never sent while request bytes are still unread (CS-11: POST bodies).
fn drain_body(stream: &mut std::net::TcpStream, head: &[u8]) -> String {
    let Some(end) = head.windows(4).position(|w| w == b"\r\n\r\n") else {
        return String::new();
    };
    let header = String::from_utf8_lossy(&head[..end]);
    let len = header
        .lines()
        .filter_map(|l| l.split_once(':'))
        .find(|(k, _)| k.trim().eq_ignore_ascii_case("content-length"))
        .and_then(|(_, v)| v.trim().parse::<usize>().ok())
        .unwrap_or(0)
        .min(64 * 1024);
    let mut body = head[end + 4..].to_vec();
    let mut buf = [0u8; 1024];
    while body.len() < len {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => body.extend_from_slice(&buf[..n]),
        }
    }
    body.truncate(len);
    String::from_utf8_lossy(&body).into_owned()
}
