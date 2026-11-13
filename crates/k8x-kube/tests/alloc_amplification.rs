//! CS-H1c acceptance tests — memory amplification measured with a counting
//! global allocator (openspec/changes/cs-h1c-error-body-cap/design.md §3;
//! DECISIONS #31: `unsafe` allowed in test files only, each block with a
//! `// SAFETY:` comment).
//!
//! Method:
//! - this binary installs [`Counting`] (a thin wrapper over `System`) as its
//!   `#[global_allocator]`; it only counts while the CURRENT thread's
//!   measuring flag is on (`measure`), so allocations of other threads (fake
//!   servers, the test harness) are never attributed to the code under test;
//! - measured futures run on a `current_thread` tokio runtime driven by the
//!   measuring thread, so kube/hyper connection tasks are counted too;
//! - `peak` = highest live-byte delta since the window opened; `total` = sum
//!   of all bytes requested in the window. `realloc` is counted
//!   conservatively as "new block allocated, then old block freed" (the peak
//!   includes both — what a moving realloc really costs);
//! - hostile bodies, clients and connections are built BEFORE the window and
//!   kept alive after it (a pre-window block freed inside the window would
//!   lower the live delta and hide allocations);
//! - every test holds [`LOCK`] so the shared counters are never mixed.
//!
//! Thresholds (design.md §3 table): each is placed between today's measured
//! value and the post-fix floor and is stated as a multiple of the body.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicIsize, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ApiResourceInfo, ClusterDiscovery, discover, parse_aggregated};
use k8x_kube::events::{MAX_EVENT_MESSAGE_BYTES, pod_events, sanitize_event_text};
use k8x_kube::metrics::{ContainerMetrics, MAX_LIST_SAMPLE_CONTAINERS, PodMetricsList, usage_summary_of};
use k8x_kube::sanitize::sanitize_capped;
use k8x_kube::table::{MAX_CELL_CHARS, TableListRequest, TablePlan, list_table, parse_table};

// ===========================================================================
// Counting allocator
// ===========================================================================

struct Counting;

static LIVE: AtomicIsize = AtomicIsize::new(0);
static PEAK: AtomicIsize = AtomicIsize::new(0);
static TOTAL: AtomicUsize = AtomicUsize::new(0);

thread_local! {
    /// Const-initialised, no destructor: reading it never allocates.
    static MEASURING: Cell<bool> = const { Cell::new(false) };
}

fn measuring() -> bool {
    MEASURING.try_with(Cell::get).unwrap_or(false)
}

fn note_alloc(size: usize) {
    if measuring() {
        TOTAL.fetch_add(size, Ordering::Relaxed);
        let size = isize::try_from(size).unwrap_or(isize::MAX);
        let live = LIVE.fetch_add(size, Ordering::Relaxed).saturating_add(size);
        PEAK.fetch_max(live, Ordering::Relaxed);
    }
}

fn note_free(size: usize) {
    if measuring() {
        LIVE.fetch_sub(isize::try_from(size).unwrap_or(isize::MAX), Ordering::Relaxed);
    }
}

// SAFETY: every method forwards its arguments unchanged to `System`, which
// upholds all `GlobalAlloc` contracts; the bookkeeping only touches lock-free
// atomics and a const-initialised thread-local `Cell<bool>` (no allocation,
// no re-entrancy into the allocator, no unwinding).
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        // SAFETY: the caller upholds `GlobalAlloc::alloc`'s contract (non-zero
        // size layout); it is passed to `System` unchanged.
        let ptr = unsafe { System.alloc(layout) };
        if !ptr.is_null() {
            note_alloc(layout.size());
        }
        ptr
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        // SAFETY: same contract as `alloc`, forwarded unchanged.
        let ptr = unsafe { System.alloc_zeroed(layout) };
        if !ptr.is_null() {
            note_alloc(layout.size());
        }
        ptr
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        note_free(layout.size());
        // SAFETY: the caller guarantees `ptr` was allocated by this allocator
        // (i.e. by `System`, see above) with `layout`.
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        // SAFETY: the caller guarantees `ptr`/`layout` describe a live block of
        // this allocator (= `System`) and `new_size` is valid for `layout`'s
        // alignment; forwarded unchanged.
        let new_ptr = unsafe { System.realloc(ptr, layout, new_size) };
        if !new_ptr.is_null() {
            // Conservative: the new block exists before the old one is gone.
            note_alloc(new_size);
            note_free(layout.size());
        }
        new_ptr
    }
}

#[global_allocator]
static GLOBAL: Counting = Counting;

/// Serialises every test of this binary (shared counters).
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Copy)]
struct Usage {
    /// Highest live-byte delta inside the window.
    peak: usize,
    /// Bytes requested inside the window.
    total: usize,
}

/// Run `f` with counting ON for the current thread only.
fn measure<R>(f: impl FnOnce() -> R) -> (R, Usage) {
    LIVE.store(0, Ordering::Relaxed);
    PEAK.store(0, Ordering::Relaxed);
    TOTAL.store(0, Ordering::Relaxed);
    MEASURING.with(|m| m.set(true));
    let out = f();
    MEASURING.with(|m| m.set(false));
    let usage = Usage {
        peak: usize::try_from(PEAK.load(Ordering::Relaxed)).unwrap_or(0),
        total: TOTAL.load(Ordering::Relaxed),
    };
    // Outside the window: printed for the evidence log (`--no-capture`).
    eprintln!("measured: peak {} B, total {} B", usage.peak, usage.total);
    (out, usage)
}

const KI: usize = 1024;
const MI: usize = 1024 * 1024;

fn mib(n: usize) -> String {
    format!("{:.2} MiB", n as f64 / MI as f64)
}

/// U+0085 (NEL, a C1 control) — 2 bytes of raw UTF-8, legal unescaped in
/// JSON, neutralized to U+FFFD (3 bytes): the L5 amplification case.
const C1: char = '\u{85}';

fn c1_string(bytes: usize) -> String {
    std::iter::repeat_n(C1, bytes / 2).collect()
}

fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("runtime")
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let mut config = kube::Config::new(uri);
    config.default_namespace = "shop".to_owned();
    let client = kube::Client::try_from(config).expect("client");
    ClusterConnection::from_client(client, "h1c-alloc")
}

fn read_head(stream: &mut TcpStream) -> bool {
    let mut head = Vec::new();
    let mut buf = [0u8; 1024];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => return false,
            Ok(n) => head.extend_from_slice(&buf[..n]),
        }
        if head.len() > 64 * 1024 {
            return false;
        }
    }
    true
}

/// Loopback server: every request gets `status` + `body` (sent from a shared
/// buffer — no per-request copy; its thread is never measured anyway).
fn reply_server(status: &'static str, body: Arc<Vec<u8>>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let body = Arc::clone(&body);
            std::thread::spawn(move || {
                if !read_head(&mut stream) {
                    return;
                }
                let head = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                for chunk in body.chunks(64 * KI) {
                    if stream.write_all(chunk).is_err() {
                        return;
                    }
                }
                let _ = stream.flush();
            });
        }
    });
    port
}

fn lock() -> std::sync::MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(PoisonError::into_inner)
}

// ===========================================================================
// Positive control — the counter sees the measured thread, only it
// ===========================================================================

#[test]
fn counting_allocator_sees_only_the_measured_thread() {
    let _guard = lock();
    let (v, usage) = measure(|| std::hint::black_box(vec![1u8; 8 * MI]));
    assert!(
        usage.peak >= 8 * MI,
        "peak {} must see the 8 MiB vec",
        mib(usage.peak)
    );
    assert!(usage.total >= 8 * MI, "total {}", mib(usage.total));
    drop(v);

    // An 8 MiB allocation on ANOTHER thread is never attributed.
    let ((), usage) = measure(|| {
        std::thread::spawn(|| {
            std::hint::black_box(vec![1u8; 8 * MI]);
        })
        .join()
        .expect("join");
    });
    assert!(
        usage.peak < MI,
        "other threads leaked into the count: {}",
        mib(usage.peak)
    );
}

// ===========================================================================
// 6A — a 64 MiB 403 body is never buffered (CS-H1c §1)
// ===========================================================================

#[test]
fn error_body_of_64_mib_is_never_buffered() {
    let _guard = lock();
    let body = Arc::new(vec![b'x'; 64 * MI]);
    let port = reply_server("403 Forbidden", Arc::clone(&body));
    let rt = runtime();
    let conn = rt.block_on(async { conn_for(port) });
    let (got, usage) = measure(|| rt.block_on(pod_events(&conn, "shop", "web-1", Duration::from_secs(20))));
    let err = got.expect_err("403");
    assert!(
        matches!(&err, K8xError::K8s { code: K8sErrorCode::Forbidden, reason, .. } if reason == "http 403"),
        "{err:?}"
    );
    // Post-fix floor: ≤ 64 KiB + 1 read by k8x + hyper's read buffer
    // (≤ ~400 KiB) + request plumbing. Today: kube collects the whole body,
    // copies it to a `String` and again into `Status.message` (≥ 3 × 64 MiB).
    assert!(usage.peak <= 4 * MI, "peak {} (body 64 MiB)", mib(usage.peak));
    assert!(usage.total <= 16 * MI, "total {} (body 64 MiB)", mib(usage.total));
}

// ===========================================================================
// L5 — sanitize AFTER cap (table cells, row names, event text)
// ===========================================================================

#[test]
fn sanitize_capped_allocates_only_its_output() {
    let _guard = lock();
    let input = c1_string(16 * MI);
    let (out, usage) = measure(|| sanitize_capped(&input, MAX_CELL_CHARS));
    assert_eq!(out.chars().count(), MAX_CELL_CHARS);
    // Floor: one String of ≤ 257 chars × 4 bytes (+ growth). Today: the whole
    // 16 MiB input is neutralized first (24 MiB String + growth).
    assert!(usage.peak <= 4 * KI, "peak {} bytes (input 16 MiB)", usage.peak);
    assert!(
        usage.total <= 8 * KI,
        "total {} bytes (input 16 MiB)",
        usage.total
    );
}

#[test]
fn event_text_is_capped_before_it_is_sanitized() {
    let _guard = lock();
    let input = c1_string(16 * MI);
    let (out, usage) = measure(|| sanitize_event_text(&input, MAX_EVENT_MESSAGE_BYTES));
    assert!(out.len() <= MAX_EVENT_MESSAGE_BYTES + 32, "{}", out.len());
    // Floor: a bounded scan window (design.md §4: ≤ 4 × max + 4 chars) and the
    // capped output. Today: 16 MiB → 24 MiB neutralized copy first.
    assert!(usage.peak <= 64 * KI, "peak {} bytes (input 16 MiB)", usage.peak);
    assert!(
        usage.total <= 256 * KI,
        "total {} bytes (input 16 MiB)",
        usage.total
    );
}

fn table_plan() -> TablePlan {
    TablePlan {
        path: "/apis/cert-manager.io/v1/namespaces/shop/certificates".into(),
        gvr: "cert-manager.io/v1/certificates".into(),
        namespaced: true,
        namespace: Some("shop".into()),
    }
}

/// One-column, one-row Table: `cells` is the raw JSON of the row's cells
/// array content, `name` the raw JSON of `metadata.name`.
fn table_body(cells: &str, name: &str) -> Vec<u8> {
    format!(
        "{{\"kind\":\"Table\",\"apiVersion\":\"meta.k8s.io/v1\",\"metadata\":{{\"resourceVersion\":\"7\"}},\
         \"columnDefinitions\":[{{\"name\":\"Name\",\"type\":\"string\",\"format\":\"name\",\"priority\":0,\"description\":\"d\"}}],\
         \"rows\":[{{\"cells\":[{cells}],\"object\":{{\"metadata\":{{\"name\":{name},\"namespace\":\"shop\",\"uid\":\"u1\"}}}}}}]}}"
    )
    .into_bytes()
}

#[test]
fn table_c1_heavy_string_cell_is_capped_before_it_is_sanitized() {
    let _guard = lock();
    // ~15 MiB string cell (under MAX_TABLE_BYTES), raw UTF-8 ⇒ borrowed by
    // serde (no escape scratch buffer).
    let body = table_body(&format!("\"{}\"", c1_string(15 * MI)), "\"a\"");
    let (page, usage) = measure(|| parse_table(&body, &table_plan(), "h1c", 500));
    let page = page.expect("page");
    let cell = page.rows[0].cells[0].as_deref().expect("cell");
    assert_eq!(cell.chars().count(), MAX_CELL_CHARS);
    // Floor: the page + one capped cell (a few KiB). Today: the 15 MiB cell is
    // neutralized whole (≈ 22.5 MiB String + growth) before the cap.
    assert!(
        usage.peak <= MI,
        "peak {} (body {})",
        mib(usage.peak),
        mib(body.len())
    );
}

#[test]
fn table_c1_heavy_row_name_costs_at_most_its_own_copy() {
    let _guard = lock();
    let body = table_body("\"x\"", &format!("\"{}\"", c1_string(15 * MI)));
    let (page, usage) = measure(|| parse_table(&body, &table_plan(), "h1c", 500));
    let page = page.expect("page");
    assert!(page.rows[0].name.chars().count() <= 253);
    // Floor: the decoded owned `metadata.name` (1 × body — accepted residual,
    // design.md §3) + the capped name. Today: + the whole neutralized copy.
    assert!(
        usage.peak <= body.len() + MI,
        "peak {} (body {})",
        mib(usage.peak),
        mib(body.len())
    );
}

#[test]
fn regression_table_huge_cell_array_and_cell_count_stay_bounded() {
    let _guard = lock();
    // Cell 0 = [0 × 5M] (~10 MiB); then 500k extra cells beyond the columns.
    let cells = format!("[{}0],{}0", "0,".repeat(5_000_000), "0,".repeat(500_000));
    let body = table_body(&cells, "\"a\"");
    let (page, usage) = measure(|| parse_table(&body, &table_plan(), "h1c", 500));
    let page = page.expect("page");
    assert_eq!(page.rows[0].cells.len(), 1);
    assert!(
        usage.peak <= MI,
        "peak {} (body {})",
        mib(usage.peak),
        mib(body.len())
    );
}

// ===========================================================================
// L6 — one container budget per metrics list
// ===========================================================================

fn metrics_list_body(items: usize, containers_per_item: usize) -> Vec<u8> {
    let containers = vec!["{}"; containers_per_item].join(",");
    let ts = Timestamp::now().to_string();
    let items: Vec<String> = (0..items)
        .map(|i| {
            format!(
                "{{\"metadata\":{{\"name\":\"p{i}\",\"namespace\":\"shop\"}},\"timestamp\":\"{ts}\",\
                 \"window\":\"15s\",\"containers\":[{containers}]}}"
            )
        })
        .collect();
    format!("{{\"kind\":\"PodMetricsList\",\"items\":[{}]}}", items.join(",")).into_bytes()
}

#[test]
fn metrics_list_containers_share_one_budget() {
    let _guard = lock();
    // 2000 items × 256 empty containers ≈ 1.5 MiB body (under the 8 MiB cap).
    let body = metrics_list_body(2000, 256);
    let now = Timestamp::now();
    let ((list, summaries), usage) = measure(|| {
        let list: PodMetricsList = serde_json::from_slice(&body).expect("decodes");
        let summaries = list.items.iter().filter_map(|i| usage_summary_of(i, now)).count();
        (list, summaries)
    });
    assert!(summaries <= list.items.len());
    // Floor: the budget of decoded containers (+ Vec growth and the items).
    // Today: 512 000 containers decoded ≈ 37 MiB from a 1.5 MiB body.
    let budget_bytes = MAX_LIST_SAMPLE_CONTAINERS * size_of::<ContainerMetrics>();
    assert!(
        usage.peak <= 2 * budget_bytes + MI,
        "peak {} (body {}, budget {})",
        mib(usage.peak),
        mib(body.len()),
        mib(budget_bytes)
    );
}

// ===========================================================================
// Regressions — discovery and events decode stay bounded
// ===========================================================================

const CORE_DOC: &str = "{\"kind\":\"APIGroupDiscoveryList\",\"apiVersion\":\"apidiscovery.k8s.io/v2\",\"items\":[{\"metadata\":{},\"versions\":[{\"version\":\"v1\",\"resources\":[{\"resource\":\"pods\",\"responseKind\":{\"kind\":\"Pod\"},\"scope\":\"Namespaced\",\"verbs\":[\"get\",\"list\"]}]}]}]}";

#[test]
fn regression_discovery_huge_verbs_and_short_names_stay_bounded() {
    let _guard = lock();
    let verbs = format!("[{}\"list\"]", "\"get\",".repeat(1_000_000));
    let short_names = format!("[{}\"w\"]", "\"s\",".repeat(1_000_000));
    let apis = format!(
        "{{\"kind\":\"APIGroupDiscoveryList\",\"items\":[{{\"metadata\":{{\"name\":\"example.com\"}},\
         \"versions\":[{{\"version\":\"v1\",\"resources\":[{{\"resource\":\"widgets\",\
         \"responseKind\":{{\"kind\":\"Widget\"}},\"scope\":\"Cluster\",\"verbs\":{verbs},\
         \"shortNames\":{short_names}}}]}}]}}]}}"
    )
    .into_bytes();
    let fetched: Timestamp = "2026-11-12T10:00:00Z".parse().expect("ts");
    let (d, usage) = measure(|| parse_aggregated(CORE_DOC.as_bytes(), &apis, fetched));
    let d = d.expect("parses");
    assert!(d.resources.iter().any(|r| r.resource == "widgets"));
    assert!(
        usage.peak <= MI,
        "peak {} (body {})",
        mib(usage.peak),
        mib(apis.len())
    );
}

#[test]
fn regression_events_managed_fields_are_never_materialised() {
    let _guard = lock();
    // 40 events, each with ~45 KiB of nested managedFields (~1.8 MiB body,
    // under MAX_EVENTS_LIST_BYTES).
    let managed = format!("[{}{{}}]", "{\"f:x\":[[0],[0],[0]]},".repeat(2_000));
    let items: Vec<String> = (0..40)
        .map(|i| {
            format!(
                "{{\"metadata\":{{\"name\":\"e{i}\",\"namespace\":\"shop\",\"creationTimestamp\":\"2026-11-13T11:00:00Z\",\
                 \"managedFields\":{managed}}},\"involvedObject\":{{\"kind\":\"Pod\",\"name\":\"web-1\",\"namespace\":\"shop\"}},\
                 \"type\":\"Normal\",\"reason\":\"Pulled\",\"message\":\"ok\",\"count\":1}}"
            )
        })
        .collect();
    let body = Arc::new(
        format!(
            "{{\"apiVersion\":\"v1\",\"kind\":\"EventList\",\"metadata\":{{}},\"items\":[{}]}}",
            items.join(",")
        )
        .into_bytes(),
    );
    let body_len = body.len();
    let port = reply_server("200 OK", Arc::clone(&body));
    let rt = runtime();
    let conn = rt.block_on(async { conn_for(port) });
    let (got, usage) = measure(|| rt.block_on(pod_events(&conn, "shop", "web-1", Duration::from_secs(20))));
    assert_eq!(got.expect("events").events.len(), 40);
    // The capped body buffer (≤ 2 × body with growth, counted conservatively)
    // + hyper buffers + the reduced events; never a managedFields tree.
    assert!(
        usage.peak <= 3 * body_len + MI,
        "peak {} (body {})",
        mib(usage.peak),
        mib(body_len)
    );
}

/// Loopback server routing on the exact path (query ignored); unknown paths
/// get a 404. Bodies are shared, never copied per request.
fn route_server(routes: Vec<(&'static str, Arc<Vec<u8>>)>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let routes = Arc::new(routes);
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let routes = Arc::clone(&routes);
            std::thread::spawn(move || {
                let mut head = Vec::new();
                let mut buf = [0u8; 1024];
                while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                    match stream.read(&mut buf) {
                        Ok(0) | Err(_) => return,
                        Ok(n) => head.extend_from_slice(&buf[..n]),
                    }
                }
                let text = String::from_utf8_lossy(&head);
                let target = text.split_whitespace().nth(1).unwrap_or_default();
                let path = target.split('?').next().unwrap_or_default();
                let (status, body) = routes
                    .iter()
                    .find(|(p, _)| *p == path)
                    .map_or(("404 Not Found", Arc::new(b"not found".to_vec())), |(_, b)| {
                        ("200 OK", Arc::clone(b))
                    });
                let head = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body);
                let _ = stream.flush();
            });
        }
    });
    port
}

#[test]
fn regression_small_2xx_bodies_never_preallocate_the_cap() {
    // The 2xx read buffer must grow from the bytes actually received — never
    // `with_capacity(cap)` / Content-Length (design.md §1): a ~1 KiB table
    // page or discovery document must not cost MAX_TABLE_BYTES (16 MiB) or
    // 2 × MAX_DISCOVERY_BYTES.
    let _guard = lock();
    let table = Arc::new(table_body("\"x\"", "\"a\""));
    let apis = Arc::new(
        b"{\"kind\":\"APIGroupDiscoveryList\",\"apiVersion\":\"apidiscovery.k8s.io/v2\",\"items\":[]}"
            .to_vec(),
    );
    let port = route_server(vec![
        ("/apis/cert-manager.io/v1/namespaces/shop/certificates", table),
        ("/api", Arc::new(CORE_DOC.as_bytes().to_vec())),
        ("/apis", apis),
    ]);
    let rt = runtime();
    let conn = rt.block_on(async { conn_for(port) });
    let discovery = ClusterDiscovery {
        resources: vec![ApiResourceInfo {
            group: "cert-manager.io".into(),
            version: "v1".into(),
            resource: "certificates".into(),
            kind: "Certificate".into(),
            singular: "certificate".into(),
            namespaced: true,
            verbs: vec!["list".into()],
            short_names: vec![],
            categories: vec![],
            preferred: true,
        }],
        stale_group_versions: vec![],
        skipped: 0,
        truncated: false,
        fetched_at: "2026-11-12T10:00:00Z".into(),
    };
    let req = TableListRequest {
        cluster_id: "h1c".into(),
        group: "cert-manager.io".into(),
        version: "v1".into(),
        resource: "certificates".into(),
        namespace: Some("shop".into()),
        ..Default::default()
    };
    let (page, usage) = measure(|| rt.block_on(list_table(&conn, &discovery, &req, Duration::from_secs(20))));
    assert_eq!(page.expect("page").rows.len(), 1);
    assert!(usage.peak <= MI, "table peak {}", mib(usage.peak));

    let (d, usage) = measure(|| rt.block_on(discover(&conn, Duration::from_secs(20))));
    assert!(
        d.expect("discovery")
            .resources
            .iter()
            .any(|r| r.resource == "pods")
    );
    assert!(usage.peak <= MI, "discovery peak {}", mib(usage.peak));
}
