//! CS-08b-2 acceptance tests — `pod_spec_of` caps every list WHILE decoding
//! (openspec/changes/cs-08b-2-pod-spec/design.md §Frozen interfaces "Decode";
//! same method as CS-H1c `alloc_amplification.rs`; DECISIONS #31: `unsafe`
//! allowed in test files only, each block with a `// SAFETY:` comment).
//!
//! A body under `MAX_POD_SPEC_BYTES` can hold ~100k tiny list elements. An
//! implementation that decodes them into an unbounded `Vec`/`BTreeMap` and
//! truncates afterwards passes `pod_spec.rs` (it only sees the output) but
//! allocates megabytes here; a bounded decode (elements past the cap drained
//! with `IgnoredAny`) stays far below [`PEAK_LIMIT`]. The hostile body is
//! built BEFORE the measuring window; only the current thread is counted.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Mutex, PoisonError};

use k8x_core::K8xError;
use k8x_kube::pod_spec::{
    MAX_AFFINITY_TERMS, MAX_MOUNTS_PER_CONTAINER, MAX_NODE_SELECTOR, MAX_POD_SPEC_BYTES, MAX_PROBE_HEADERS,
    MAX_PROJECTED_SOURCES, MAX_TOLERATIONS, MAX_VOLUMES, PodSpecDescribe, ProbeHandler, VolumeSourceInfo,
    pod_spec_of,
};

// ===========================================================================
// Counting allocator (copy of the CS-H1c harness — that file is READ-ONLY)
// ===========================================================================

struct Counting;

static LIVE: AtomicIsize = AtomicIsize::new(0);
static PEAK: AtomicIsize = AtomicIsize::new(0);

thread_local! {
    /// Const-initialised, no destructor: reading it never allocates.
    static MEASURING: Cell<bool> = const { Cell::new(false) };
}

fn measuring() -> bool {
    MEASURING.try_with(Cell::get).unwrap_or(false)
}

fn note_alloc(size: usize) {
    if measuring() {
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

/// Peak live bytes allowed while decoding one hostile body. A bounded decode
/// keeps ≤ the list caps (a few hundred small structs); the unbounded
/// variant of any case below allocates several MiB.
const PEAK_LIMIT: usize = 1024 * 1024;

/// Elements per hostile list (far above every cap, body well under the cap).
const N: usize = 100_000;

/// Peak live bytes of `pod_spec_of(body)` on this thread + its result.
fn measure(body: &[u8]) -> (Result<PodSpecDescribe, K8xError>, usize) {
    let _guard = LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    assert!(
        body.len() < MAX_POD_SPEC_BYTES,
        "hostile body must fit the transport cap"
    );
    LIVE.store(0, Ordering::Relaxed);
    PEAK.store(0, Ordering::Relaxed);
    MEASURING.with(|m| m.set(true));
    let out = pod_spec_of(body);
    MEASURING.with(|m| m.set(false));
    let peak = usize::try_from(PEAK.load(Ordering::Relaxed)).unwrap_or(0);
    eprintln!("measured: peak {peak} B for a {} B body", body.len());
    (out, peak)
}

/// `{"apiVersion":"v1","kind":"Pod","spec":{<spec_head><N × item joined by ','><spec_tail>}}`
fn hostile(spec_head: &str, item: impl Fn(usize) -> String, spec_tail: &str) -> Vec<u8> {
    let mut s = String::with_capacity(N * 40);
    s.push_str(r#"{"apiVersion":"v1","kind":"Pod","spec":{"#);
    s.push_str(spec_head);
    for i in 0..N {
        if i > 0 {
            s.push(',');
        }
        s.push_str(&item(i));
    }
    s.push_str(spec_tail);
    s.push_str("}}");
    s.into_bytes()
}

/// Decodes (a valid pod — an early decode error would trivially stay small),
/// stays under [`PEAK_LIMIT`], reports `truncated`; returns the payload.
fn bounded(case: &str, body: &[u8]) -> PodSpecDescribe {
    let (out, peak) = measure(body);
    let spec = match out {
        Ok(spec) => spec,
        Err(e) => panic!("{case}: hostile but valid pod must decode, got {e:?}"),
    };
    assert!(
        peak < PEAK_LIMIT,
        "{case}: decode allocated {peak} B (limit {PEAK_LIMIT} B) — lists must be capped while deserializing"
    );
    assert!(spec.truncated, "{case}: dropped entries must set truncated");
    spec
}

#[test]
fn volumes_are_capped_while_decoding() {
    let body = hostile(
        r#""containers":[],"volumes":["#,
        |_| r#"{"name":"v","emptyDir":{}}"#.to_owned(),
        "]",
    );
    assert_eq!(bounded("volumes", &body).volumes.len(), MAX_VOLUMES);
}

#[test]
fn mounts_are_capped_while_decoding() {
    let body = hostile(
        r#""containers":[{"name":"api","volumeMounts":["#,
        |_| r#"{"name":"v","mountPath":"/m"}"#.to_owned(),
        "]}]",
    );
    assert_eq!(
        bounded("volumeMounts", &body).containers[0].mounts.len(),
        MAX_MOUNTS_PER_CONTAINER
    );
}

#[test]
fn tolerations_are_capped_while_decoding() {
    let body = hostile(
        r#""containers":[],"tolerations":["#,
        |_| r#"{"key":"k","operator":"Exists"}"#.to_owned(),
        "]",
    );
    assert_eq!(bounded("tolerations", &body).tolerations.len(), MAX_TOLERATIONS);
}

#[test]
fn node_selector_is_capped_while_decoding() {
    // Keys in DESCENDING order: the smallest keys arrive last.
    let body = hostile(
        r#""containers":[],"nodeSelector":{"#,
        |i| format!(r#""k{:06}":"v""#, N - 1 - i),
        "}",
    );
    let spec = bounded("nodeSelector", &body);
    assert_eq!(spec.node_selector.len(), MAX_NODE_SELECTOR);
    assert_eq!(
        spec.node_selector[0].key, "k000000",
        "the smallest keys are kept, whatever the document order"
    );
}

#[test]
fn exec_argv_is_not_collected() {
    let body = hostile(
        r#""containers":[{"name":"api","livenessProbe":{"exec":{"command":["sh","#,
        |_| r#""--flag""#.to_owned(),
        "]}}}]",
    );
    let (out, peak) = measure(&body);
    let spec = match out {
        Ok(spec) => spec,
        Err(e) => panic!("exec.command: hostile but valid pod must decode, got {e:?}"),
    };
    assert!(
        peak < PEAK_LIMIT,
        "exec.command: decode allocated {peak} B — only argv[0] may be decoded"
    );
    assert_eq!(
        spec.containers[0].liveness.as_ref().map(|p| p.handler.clone()),
        Some(ProbeHandler::Exec {
            command: Some("sh".to_owned())
        })
    );
}

#[test]
fn probe_headers_are_capped_while_decoding() {
    let body = hostile(
        r#""containers":[{"name":"api","readinessProbe":{"httpGet":{"port":80,"httpHeaders":["#,
        |_| r#"{"name":"H","value":"v"}"#.to_owned(),
        "]}}}]",
    );
    let spec = bounded("httpHeaders", &body);
    match spec.containers[0].readiness.as_ref().map(|p| &p.handler) {
        Some(ProbeHandler::HttpGet { headers, .. }) => assert_eq!(headers.len(), MAX_PROBE_HEADERS),
        other => panic!("httpGet expected, got {other:?}"),
    }
}

#[test]
fn affinity_terms_are_only_counted() {
    let body = hostile(
        r#""containers":[],"affinity":{"podAntiAffinity":{"preferredDuringSchedulingIgnoredDuringExecution":["#,
        |_| r#"{"weight":1}"#.to_owned(),
        "]}}",
    );
    let spec = bounded("affinity terms", &body);
    assert_eq!(
        spec.affinity.map(|a| a.pod_anti_affinity_preferred),
        Some(MAX_AFFINITY_TERMS)
    );
}

#[test]
fn projected_sources_are_capped_while_decoding() {
    let body = hostile(
        r#""containers":[],"volumes":[{"name":"p","projected":{"sources":["#,
        |_| r#"{"downwardAPI":{}}"#.to_owned(),
        "]}}]",
    );
    match &bounded("projected.sources", &body).volumes[0].source {
        VolumeSourceInfo::Projected { sources } => assert_eq!(sources.len(), MAX_PROJECTED_SOURCES),
        other => panic!("projected expected, got {other:?}"),
    }
}
