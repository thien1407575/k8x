//! Production clients must NOT use kube 5's default retry layer.
//!
//! kube-client 5.0.0 enables `Config::default_retry` by default with
//! `RetryPolicy::server_retry()` — up to 15 retries, exponential backoff capped
//! at 1000 s — for every 429/503/504. One 503 from an unavailable aggregated API
//! (e.g. metrics-server down) would stall a k8x request for minutes and surface
//! as a generic timeout instead of the real cause. k8x bounds every operation
//! itself and the UI offers explicit Retry, so the client must answer a 503 at
//! once, after exactly one request.

use std::io::{Read, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use k8x_kube::auth::{self, BuildLimiter, ConnectOptions};
use kube::config::Kubeconfig;

/// Loopback API server that answers EVERY request with 503 and counts them.
fn always_503() -> (u16, Arc<AtomicUsize>) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let hits = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&hits);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let counter = Arc::clone(&counter);
            std::thread::spawn(move || {
                let mut stream = stream;
                let mut head = Vec::new();
                let mut buf = [0u8; 1024];
                while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                    match stream.read(&mut buf) {
                        Ok(0) | Err(_) => return,
                        Ok(n) => head.extend_from_slice(&buf[..n]),
                    }
                }
                counter.fetch_add(1, Ordering::SeqCst);
                let body = br#"{"kind":"Status","apiVersion":"v1","status":"Failure","reason":"ServiceUnavailable","code":503}"#;
                let reply = format!(
                    "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(reply.as_bytes());
                let _ = stream.write_all(body);
                let _ = stream.flush();
            });
        }
    });
    (port, hits)
}

fn kubeconfig(port: u16) -> Kubeconfig {
    let yaml = format!(
        "apiVersion: v1
kind: Config
current-context: token-ctx
clusters:
  - name: fake
    cluster:
      server: http://127.0.0.1:{port}
contexts:
  - name: token-ctx
    context: {{ cluster: fake, user: token-user }}
users:
  - name: token-user
    user:
      token: static-test-token
"
    );
    Kubeconfig::from_yaml(&yaml).expect("test-only: fixture kubeconfig is valid")
}

#[test]
fn a_503_is_answered_after_one_request_without_backoff() {
    let (port, hits) = always_503();
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .expect("test-only: runtime");
    let opts = ConnectOptions {
        timeout: Duration::from_secs(10),
        limiter: BuildLimiter::new(2),
    };
    let started = Instant::now();
    let result = rt.block_on(async {
        let conn = auth::connect_kubeconfig(kubeconfig(port), Some("token-ctx"), &opts, |_| {})
            .await
            .expect("token context connects without a request");
        tokio::time::timeout(Duration::from_secs(20), conn.client().apiserver_version()).await
    });
    rt.shutdown_background();
    let elapsed = started.elapsed();

    let inner = result.expect("must not hang behind kube's default retry backoff");
    assert!(inner.is_err(), "a 503 is an error");
    assert_eq!(
        hits.load(Ordering::SeqCst),
        1,
        "exactly one request — no automatic retry"
    );
    assert!(
        elapsed < Duration::from_secs(3),
        "answered promptly, took {elapsed:?}"
    );
}
