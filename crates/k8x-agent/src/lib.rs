//! `k8x-agent` — AI agent runtime (PLAN §7, ADR-006; policy/approval = Zone A).
//!
//! P0 skeleton. Per DECISIONS #3 the provider library is **not locked**:
//! P0–P2 code only against the in-house [`provider::LlmProvider`] trait;
//! the concrete implementation (`rig-core` is the lead candidate) is chosen
//! by a spike at the start of P3.
//!
//! The agent loop, policy engine, approval gate, context builder and audit
//! integration always stay in this crate regardless of provider choice —
//! the LLM only ever *proposes* tool calls (PRINCIPLES R4).

pub mod provider;

pub use provider::{ChatMessage, LlmProvider, MessageRole, ProviderCapabilities, ToolSpec};
