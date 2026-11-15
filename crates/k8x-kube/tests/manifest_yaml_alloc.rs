//! CS-09b acceptance test — an alias/anchor bomb costs bounded memory
//! (openspec/changes/cs-09b-yaml-text/design.md §4). Own test binary because
//! it installs a counting `#[global_allocator]` (DECISIONS #31: `unsafe` is
//! allowed in test files only, each block with a `// SAFETY:` comment; same
//! method as `alloc_amplification.rs`). Planner-owned — READ-ONLY.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::sync::atomic::{AtomicIsize, Ordering};

use k8x_core::K8xError;
use k8x_kube::manifest::parse_manifest_text;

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
        // SAFETY: the caller upholds `GlobalAlloc::alloc`'s contract; the
        // layout is passed to `System` unchanged.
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
        // (i.e. by `System`) with `layout`.
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        // SAFETY: the caller guarantees `ptr`/`layout` describe a live block of
        // this allocator (= `System`) and `new_size` is valid; forwarded as is.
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

/// Peak live bytes allocated by `f` on THIS thread (single test in this binary).
fn peak_of<T>(f: impl FnOnce() -> T) -> (T, isize) {
    LIVE.store(0, Ordering::Relaxed);
    PEAK.store(0, Ordering::Relaxed);
    MEASURING.with(|m| m.set(true));
    let out = f();
    MEASURING.with(|m| m.set(false));
    (out, PEAK.load(Ordering::Relaxed))
}

#[test]
fn alias_bomb_costs_bounded_memory() {
    // ~1 KiB of text; honoring the aliases would expand to 9^9 (~387 million)
    // scalars — gigabytes. The decision (anchors/aliases unsupported) must be
    // taken at the first anchor, so the peak stays tiny.
    let mut bomb = String::from("l0: &l0 [x,x,x,x,x,x,x,x,x]\n");
    for i in 1..9 {
        bomb.push_str(&format!(
            "l{i}: &l{i} [{}]\n",
            vec![format!("*l{}", i - 1); 9].join(",")
        ));
    }
    let (result, peak) = peak_of(|| parse_manifest_text(&bomb));
    let msg = match result {
        Err(K8xError::IpcValidation(m)) => m,
        other => panic!("bomb must be a validation error, got {other:?}"),
    };
    assert!(msg.contains("anchor"), "pinned static phrase: {msg}");
    let limit: isize = 8 * 1024 * 1024;
    assert!(
        peak < limit,
        "peak {peak} bytes for a ~1 KiB bomb (limit {limit})"
    );
}
