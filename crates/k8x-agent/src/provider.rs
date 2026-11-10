//! Provider-agnostic LLM abstraction (DECISIONS #3 — library not locked in P0).
//!
//! When the P3 spike picks an implementation (`rig-core` is the lead
//! candidate), it will implement [`LlmProvider`] and nothing above this
//! module should change. Async chat/streaming methods are deliberately
//! absent until the spike fixes their shape — adding them now would
//! pre-empt the decision.

use serde::{Deserialize, Serialize};

/// What a provider can do; drives UI capability gating and model routing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCapabilities {
    pub streaming: bool,
    pub tool_calling: bool,
    pub structured_output: bool,
    /// Context window in tokens, when known (used by the budget slider, DECISIONS #21).
    pub context_window: Option<u64>,
    /// Runs on the user's machine (Ollama / llama.cpp / candle) — data never leaves.
    pub local: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MessageRole {
    System,
    User,
    Assistant,
    Tool,
}

/// One conversation message. Tool results use [`MessageRole::Tool`] plus `tool_call_id`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub role: MessageRole,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
}

impl ChatMessage {
    #[must_use]
    pub fn system(content: impl Into<String>) -> Self {
        Self {
            role: MessageRole::System,
            content: content.into(),
            tool_call_id: None,
        }
    }

    #[must_use]
    pub fn user(content: impl Into<String>) -> Self {
        Self {
            role: MessageRole::User,
            content: content.into(),
            tool_call_id: None,
        }
    }
}

/// JSON-Schema-described tool exposed to the model. The same schema feeds
/// MCP `tools/list` (single source — ADR-006).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    /// JSON Schema object (generated from Rust via `schemars` when tools land in P3).
    pub input_schema: serde_json::Value,
    pub risk: k8x_core::Risk,
}

/// A configured model endpoint. Implementations: P3 spike.
pub trait LlmProvider: Send + Sync {
    /// Stable id used in settings + audit, e.g. `ollama/qwen3-coder`, `openai/gpt-5.5`.
    fn id(&self) -> &str;

    fn capabilities(&self) -> &ProviderCapabilities;
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FakeProvider {
        id: &'static str,
        caps: ProviderCapabilities,
    }

    impl LlmProvider for FakeProvider {
        fn id(&self) -> &str {
            self.id
        }
        fn capabilities(&self) -> &ProviderCapabilities {
            &self.caps
        }
    }

    #[test]
    fn trait_object_usable() {
        let p: Box<dyn LlmProvider> = Box::new(FakeProvider {
            id: "ollama/test",
            caps: ProviderCapabilities {
                streaming: true,
                tool_calling: true,
                structured_output: false,
                context_window: Some(32_000),
                local: true,
            },
        });
        assert_eq!(p.id(), "ollama/test");
        assert!(p.capabilities().local);
    }

    #[test]
    fn messages_serialize_camel_case() {
        let m = ChatMessage::user("why is my pod crashing?");
        let json = serde_json::to_value(&m).expect("test-only");
        assert_eq!(json["role"], "user");
        assert!(json.get("toolCallId").is_none()); // skipped when None
    }
}
