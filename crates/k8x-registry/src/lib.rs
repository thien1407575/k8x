//! `k8x-registry` — API discovery, CRD catalog, OpenAPI v3 schema cache (PLAN §5.3).
//!
//! P0 skeleton. Populated in CS-02/P1:
//! - discovery cache per cluster (`/api`, `/apis`, `/apis/<g>/<v>`), TTL + CRD-event invalidation;
//! - OpenAPI v3 → JSON Schema per GVR (feeds Monaco via `k8x-app`, and `explain`);
//! - CRD `additionalPrinterColumns` → table columns; resource aliases (k9s-style).
