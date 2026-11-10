//! `k8x-mcp` — MCP server + client manager (PLAN §8, ADR-004/006).
//!
//! P0 skeleton. Populated in P3 with `rmcp` 3.9+ (approved dependency in that change):
//! - server: stdio + Streamable HTTP, spec 2026-07-28, read-only default;
//! - client manager: `mcp.json` servers, tool namespacing, health, allowlist,
//!   description-diff re-approve (tool-poisoning defence).
//!
//! All tools route through the same policy engine + audit as UI and agent.
