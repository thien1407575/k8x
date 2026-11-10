//! `k8x-acp` — Agent Client Protocol host + bridge (PLAN §8.3, ADR-006).
//!
//! P0 skeleton. Populated in P3 with the official `agent-client-protocol`
//! crate (v5.x): spawn external agents (Claude/Codex/Gemini) over stdio
//! JSON-RPC into the chat panel; optionally expose the in-app agent as an
//! ACP agent (`k8x acp`).
