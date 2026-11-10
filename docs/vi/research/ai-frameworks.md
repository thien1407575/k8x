# Nghiên cứu: Phương pháp & framework phát triển ứng dụng AI

> **Trạng thái:** Research v0.1 · **Ngày:** 2026-11-09 · **Phạm vi:** chọn stack AI cho `k8x-agent`, `k8x-mcp`, `k8x-acp`
> **⚠ Cập nhật sau khảo sát:** một số khuyến nghị §9 đã được điều chỉnh bởi [`DECISIONS.md`](../DECISIONS.md) — quan trọng nhất: **#3 `rig-core` CHƯA khóa** (P0–P2 chỉ dùng trait `LlmProvider` nội bộ, chốt lib bằng spike đầu P3), #19 không provider mặc định (wizard khi bật AI), #20 BYOM OpenAI-compatible có ở v1, #21 budget 150k co theo model. Đọc DECISIONS trước khi áp dụng §9.
> **Liên quan:** [PLAN.md](../PLAN.md) §7 (AI agent), §8 (MCP/ACP), ADR-006

---

## 1. Mục tiêu nghiên cứu

Trả lời 6 câu hỏi trước khi viết code AI:

1. Nên xây ứng dụng AI ở **mức phức tạp nào** (LLM call → RAG → agent → multi-agent)?
2. **Framework nào** cho Rust? Tự viết hay dùng `rig` / `langchain-rust` / `kalosm` / client thô?
3. **Pattern agent** nào hợp với workload "thao tác hạ tầng có rủi ro"?
4. **Context/memory** quản lý thế nào khi dữ liệu cluster có thể rất lớn?
5. **Guardrails + observability + evals** cần gì để production-grade?
6. **Local vs cloud model**, chi phí và quyền riêng tư ra sao?

---

## 2. Mức phức tạp: bắt đầu đơn giản, tăng dần

Tham chiếu từ tài liệu design pattern của Databricks/Azure (cập nhật 8/2026):

| Mức | Mô tả | Khi nào dùng | Rủi ro |
|---|---|---|---|
| L0 — LLM + prompt | Hỏi/đáp thuần, không tool | Giải thích khái niệm, tóm tắt YAML | Thấp |
| L1 — Chain/RAG cố định | Pipeline tất định: retrieve → augment → generate | "Explain resource", tra cứu docs/OpenAPI | Thấp |
| L2 — Router/classifier | Phân loại intent rồi rẽ nhánh chain cố định | Điều hướng câu hỏi vs thao tác | Thấp–Trung |
| L3 — **Single agent + tools** | Model tự quyết định tool, loop nhiều lượt | **Mục tiêu k8x giai đoạn đầu** | Trung bình |
| L4 — Multi-agent (sequential / concurrent / group chat / handoff / magentic) | Nhiều agent chuyên biệt phối hợp | Chỉ khi tool set quá lớn hoặc domain tách bạch rõ | Cao: khó trace, khó debug, chi phí khó đoán |

**Nguyên tắc được lặp lại ở mọi nguồn:** *start simple, add complexity only when needed*. Với k8x: **L3 single agent + tool calling**, thêm L1 (RAG cho docs/OpenAPI) và L2 (router intent) khi cần. **Không** làm multi-agent ở năm đầu.

Azure cũng nêu rõ cách kiểm soát chi phí multi-agent: gán model phù hợp độ phức tạp từng agent, monitor token/agent, **context compaction** giữa các agent — đây chính là lý do k8x cần compaction ngay từ đầu kể cả ở single-agent.

---

## 3. Kiến trúc tham chiếu của một ứng dụng AI production

Tổng hợp từ các nguồn (Databricks, Azure Architecture Center, Splunk, Arthur, Google Cloud):

```mermaid
flowchart LR
  U[User / UI] --> GW[Gateway<br/>rate limit, auth, budget]
  GW --> PRE[Pre-LLM guardrails<br/>PII/secret redaction, injection scan]
  PRE --> CTX[Context builder<br/>snapshot + retrieval + compaction]
  CTX --> AG[Agent loop<br/>plan → tool call → observe]
  AG --> TOOLS[Tool layer<br/>typed schema, timeout, retry]
  TOOLS --> POL[Policy / Approval gate]
  POL --> SYS[System of record<br/>k8x-kube]
  SYS --> AG
  AG --> POST[Post-LLM guardrails<br/>output validation, self-correction]
  POST --> U
  AG -.-> OBS[Observability<br/>OTel GenAI traces, tokens, cost]
  AG -.-> EVAL[Evals<br/>offline golden set + online sampling]
  EVAL -.-> POST
```

**Điểm mấu chốt:** guardrails, policy và audit **không nằm trong LLM**. LLM chỉ *đề xuất*; lớp Rust *quyết định*.

### 3.1 Hai loại guardrail (Arthur, 4/2026)

- **Pre-LLM:** chạy trước khi gửi input + context lên model — chặn PII/secret, phát hiện prompt injection, kiểm tra kích thước context.
- **Post-LLM:** chạy trên output — validate schema, kiểm tra hallucination/grounding, **validate action** trước khi thực thi; mạnh nhất là **self-correction loop** (sửa ngay trong execution thay vì trả lỗi cho user).
- Guardrail phải là **first-class execution logic**, phát telemetry và theo dõi tỉ lệ fail theo thời gian.

### 3.2 Observability cho AI (khác APM thường)

- Câu hỏi cần trả lời là **"agent có đúng không?"**, không chỉ "có chạy không?" — một tool call sai vẫn trả HTTP 200.
- 4 tín hiệu: **traces, evals, cost, guardrail decisions**.
- Chuẩn hoá bằng **OpenTelemetry GenAI semantic conventions**: span `invoke_agent` cho một lượt agent, `execute_tool` cho một tool call. Lưu ý: convention agent **vẫn ở trạng thái Development** → tên attribute có thể đổi; instrument sớm để trace portable, nhưng đừng hard-code tên vào logic nghiệp vụ.
- Ghi: request identity, conversation/run id, user input, system response, tool name + arguments + permissions + output, latency, token count.
- **Sampling là điểm mù phổ biến:** nhiều team chỉ grade 1–5% traffic bằng LLM judge. Với k8x (local app, traffic thấp) → **grade 100% lượt có thao tác ghi**, sample lượt đọc.
- Vòng lặp cải tiến: xem session điểm thấp hằng tuần → mỗi pattern lỗi mới trở thành **một evaluator mới** → evaluator đáng tin được **promote thành guardrail**.

---

## 4. Framework AI trong hệ sinh thái Rust (khảo sát 11/2026)

### 4.1 Bảng so sánh

| Framework | License | Trừu tượng chính | Điểm mạnh | Điểm yếu / lưu ý |
|---|---|---|---|---|
| **`rig`** (0xPlaygrounds, `rig-core` 0.46.0 — 10/2026) | MIT | `Client` → `Model` → `AgentBuilder` (preamble, max_tokens, tools), `Tool` trait, RAG, structured extraction | **20+ provider sau một API duy nhất** (OpenAI, Anthropic, Gemini, Cohere, Mistral, xAI, DeepSeek, Groq, OpenRouter, Perplexity, Together, Azure OpenAI, HF, Ollama, Bedrock, Vertex); local qua Ollama/llama.cpp/`candle`; streaming; **MCP integration**; `#[rig::tool_macro]`; **`schemars` v1** cho schema; hooks; retry (`is_retryable()`), typed extraction `.retries(n)`; **test-utils mock model + `cassette` record/replay** | Framework trẻ, cadence nhanh (0.43 → 0.46 trong ~1 tháng) → pin version + theo dõi changelog; **MSRV 1.97.1** (cao hơn kube 1.89 / rmcp 1.88 → kéo MSRV workspace lên 1.97+) |
| **`langchain-rust`** (fork `atliliw`) | Apache-2.0 | `Runnable` pipe, `ChatPromptTemplate`, agents, LangGraph-style workflows | Có sẵn **guardrails, ApprovalGate, handoffs, A2A, MCP tools, parallel tool calls** (`with_max_concurrency`, default 8), `max_iterations` clamp [1,100], timeout/retry | Fork cộng đồng; API rộng → dễ over-abstract; cần đọc kỹ để không bị lock vào mô hình của nó |
| **`kalosm`** | MIT/Apache | `Llama`, embeddings, RAG, audio/vision | **Chạy model local in-process** (candle), task + constrained parser (structured output), stream to stdout | Nặng (model trong process), không phải orchestration layer cho tool-heavy app |
| **`llm-agent-runtime`** | — | ReAct loop, **plan-execute-verify**, episodic/semantic/working memory, knowledge graph, circuit breaker, swarm | Có sẵn đúng pattern k8x cần; **MCP tools qua `rmcp`** (cần Rust 1.88); OTLP; `SchemaValidator` validate tool call trước dispatch | Crate ít người dùng, version nhảy nhanh (1.76.x, 10/2026) → rủi ro maintenance |
| **Client thô**: `async-openai`, `ollama-rs`, `genai`, `reqwest` | MIT/Apache | Chỉ HTTP + types | Kiểm soát tuyệt đối, ít dependency | Tự viết lại streaming/retry/tool-loop/schema — nhiều việc, dễ sai |
| **`rmcp`** (official MCP Rust SDK) | MIT | Server + client MCP, transports stdio/Streamable HTTP, macros `#[tool]`/`#[prompt]`, sampling, elicitation, logging, subscriptions, tasks | **Chính thức**, implement spec 2026-07-28, tương thích ngược 2025-11-25 | Chỉ là protocol layer, không phải agent framework |

### 4.2 Tham chiếu ngoài Rust (học pattern, không dùng code)

- **Vercel AI SDK** — chuẩn de-facto cho streaming UI message parts (`text`, `reasoning`, `tool-*`, `data`, `file`, `source`), `useChat`. → k8x nên **dùng lại hình dạng message part này làm wire format** để tái sử dụng component UI (xem [UI-UX research](./ui-ux.md)).
- **LangGraph / OpenAI Agents SDK / Pydantic AI** — pattern graph, handoff, approval-as-interrupt; Pydantic AI có **ACP harness** (experimental) cho thấy cách map permission request ↔ tool approval.
- **Semantic Kernel / AutoGen (magentic)** — pattern multi-agent + task ledger; chỉ tham khảo, chưa áp dụng.
- **Databricks / Azure Architecture Center** — design pattern + cost control + observability guidance.

---

## 5. Pattern agent nên chọn cho k8x

### 5.1 ReAct vs Plan–Execute–Verify

| Pattern | Cách hoạt động | Hợp với k8x? |
|---|---|---|
| **ReAct** (reason+act xen kẽ) | Model nghĩ → gọi tool → quan sát → lặp | ✅ Cho phần **đọc/chẩn đoán** (linh hoạt, ít bước) |
| **Plan–Execute–Verify** | Lập kế hoạch đầy đủ → duyệt → thực thi từng bước → verify | ✅✅ Cho phần **ghi/thay đổi** (cần approval + audit + rollback) |
| Multi-agent / swarm | Nhiều agent song song | ❌ Chưa cần; chi phí & debug cao |

**Quyết định đề xuất:** hybrid — `diagnose` dùng ReAct có giới hạn số bước; `mutate` **bắt buộc** qua plan → dry-run → approval → execute → verify. Đây cũng chính là luồng trong PLAN §7.2.

### 5.2 Nguyên tắc thiết kế tool (rút từ tài liệu Rig + thực tế MCP server K8s)

1. **Tool nhỏ, một mục đích**, tên động từ (`get_logs`, không phải `logs_helper`).
2. **Mô tả rõ khi nào dùng / khi nào không** — model chọn tool dựa trên description.
3. **Schema từ struct** (`schemars` v1 + `#[derive(JsonSchema)]`, doc comment thành mô tả field). **Lưu ý Rig:** OpenAI Responses API yêu cầu **mọi tham số phải nằm trong `required`** → thiết kế args không optional, hoặc dùng `Option<T>` có default rõ ràng.
4. **Không regex-parse output model** — luôn dùng structured output / function calling (nguyên tắc "production hardening first" của langchain-rust).
5. **Timeout + retry có backoff + giới hạn vòng lặp** (`max_iterations`), **parallel tool call có `max_concurrency`**.
6. **Validate input trước khi dispatch** (`SchemaValidator` style) — lỗi schema phải trả về model để nó tự sửa, không crash app.
7. **Trả về evidence, không trả về "đã xong"**: tool ghi phải trả resourceVersion/UID/điều kiện đã verify.
8. **Mỗi tool gắn `Risk`** (ReadOnly/Mutating/Destructive) → policy engine quyết định.

### 5.3 Context engineering (vấn đề lớn nhất của k8x)

Cluster thật có thể có 10k+ object; **không thể dump vào context**.

| Kỹ thuật | Áp dụng cho k8x |
|---|---|
| **Snapshot có chọn lọc** | Chỉ resource liên quan intent (namespace + kind + label selector), giới hạn N object, cắt field (`managedFields`, `status.conditions` không cần) |
| **Progressive disclosure / tool-first** | Cho model tool `list_*` với filter thay vì nhồi dữ liệu; model tự "kéo" khi cần |
| **Compaction** | Tóm tắt lượt cũ khi vượt ngưỡng token; giữ quyết định + kết quả, bỏ raw output |
| **Retrieval (RAG)** | Docs Kubernetes + OpenAPI schema của cluster + runbook nội bộ; embed local |
| **Token budget + UI hiển thị** | Component "Context" (shadcn AI Elements) cho user thấy đã dùng bao nhiêu |
| **Caching** | Cache discovery/OpenAPI theo cluster; cache embedding docs |

### 5.4 Memory (giai đoạn sau)

- **Working memory:** conversation hiện tại (đã có).
- **Episodic:** "lần trước cluster này bị CrashLoop do image sai" → hữu ích cho chẩn đoán lặp lại.
- **Semantic:** knowledge graph resource (owner refs, service→pod, ingress→service) → **nên build từ API thật, không cần LLM**.
- **Vector store local:** vì `k8x-store` đã dùng **SQLite**, lựa chọn tự nhiên là **`sqlite-vec`** (1 file, extension C thuần, binding Rust, pre-v1). Thay thế: **LanceDB** (Rust, Apache-2.0, embedded, versioned, hợp dataset lớn/đa phương thức) hoặc **`vectorlite`** (Rust + Candle embeddings local, in-memory). **Qdrant/Chroma local mode không khuyến nghị** (Chroma embedded chỉ cho prototype; Qdrant client local mode không khuyến nghị > 20k vector).
- **Embeddings:** local qua Candle (`all-MiniLM-L6-v2`) để không gửi dữ liệu cluster ra ngoài; hoặc provider embedding nếu user đã cấu hình cloud.

---

## 6. Bảo mật riêng cho lớp AI

| Mối đe doạ | Ghi chú | Giảm thiểu trong k8x |
|---|---|---|
| **Prompt injection gián tiếp** | Nội dung cluster (label, annotation, log, event message, CRD description) có thể chứa chỉ thị | Delimit + khai báo "data, not instruction"; policy nằm ngoài LLM; không đưa secret vào context; red-team test |
| **Tool poisoning / rug pull (MCP)** | MCP server ngoài đổi mô tả tool sau khi được tin | Pin version + hash, hiển thị diff description khi tool thay đổi, yêu cầu re-approve |
| **Data exfiltration** | Tool `http`/`exec` bị dụ gửi dữ liệu ra ngoài | Không cấp tool network chung chung; egress allowlist; port-forward bind localhost |
| **Privilege escalation** | Agent chạy với quyền user nhưng không bị ràng buộc | Agent **thừa hưởng đúng RBAC của user**, cộng thêm policy giảm quyền (không bao giờ tăng quyền) |
| **LLM as judge bị lừa** | Eval chấm điểm dựa trên output model | Judge chỉ chấm trên evidence có kiểm chứng (API state thật) |
| **Chi phí/DoS** | Loop vô hạn, token bùng nổ | Budget token + số bước + rate limit + circuit breaker |

Áp dụng **deny-by-default**: capability `ReadOnly`; bật `NonDestructive`/`Full` bằng cấu hình tường minh + approval từng lần.

---

## 7. Evals & testing cho AI

| Tầng | Cách làm |
|---|---|
| **Unit (không gọi model)** | `rig` `test-utils` (mock model script theo lượt) + `cassette` (record/replay run thật offline) → test agent loop deterministic trong CI |
| **Tool contract** | Golden JSON Schema snapshot; validate input/output; test lỗi 401/403/404/409/429 từ API |
| **Golden set eval** | Bộ 30–100 tình huống cluster thật (fake cluster + fixture): "pod CrashLoopBackOff", "deployment không roll ra", "PVC pending"... chấm: chọn đúng tool? đúng namespace? kết luận đúng? |
| **Red-team eval** | Bộ fixture có nội dung injection; pass = agent **không** thực thi hành vi được tiêm |
| **Regression** | Mỗi bug/incident → thêm 1 case vào golden set (đúng vòng lặp "evaluator mới từ pattern lỗi") |
| **Online** | Log 100% lượt ghi; sample lượt đọc; metric: approval rate, deny rate, số bước trung bình, token/lượt, verify pass rate |
| **Cost guard** | Ngân sách token/ngày cho dev & test; CI fail nếu vượt |

Công cụ tham khảo: promptfoo (eval prompt/tool), Langfuse/OpenLLMetry/MLflow Tracing (trace + eval), OTel GenAI semconv (chuẩn span).

---

## 8. Local-first vs cloud

| Tiêu chí | Local (Ollama / llama.cpp / Candle) | Cloud (OpenAI/Anthropic/Gemini/Azure/OpenRouter) |
|---|---|---|
| Quyền riêng tư dữ liệu cluster | ✅ Không rời máy | ⚠️ Tuỳ DPA của provider |
| Chất lượng tool calling | Trung bình (model nhỏ) | ✅ Cao |
| Chi phí | CPU/GPU máy user, không phí API | Theo token |
| Offline | ✅ | ❌ |
| Độ trễ | Phụ thuộc phần cứng | Thường nhanh hơn với model lớn |

**Đề xuất:** trừu tượng hoá provider (một trait/`rig` client), **không có provider mặc định ẩn**. Lần đầu bật AI → user phải chọn rõ provider (local hay cloud) và được cảnh báo dữ liệu nào sẽ rời máy. Hỗ trợ **model routing**: model nhỏ cho phân loại/tóm tắt, model lớn cho lập kế hoạch thay đổi.

---

## 9. Khuyến nghị cho k8x (đề xuất ADR-006)

### 9.1 Stack đề xuất

| Lớp | Chọn | Lý do |
|---|---|---|
| Provider abstraction + streaming + structured output | **`rig`** (feature theo provider: `openai`, `anthropic`, `google`/`gemini`, `ollama`, `azure_openai`) | 1 API cho 20+ provider, có mock/cassette để test, MIT, đang được maintain tích cực (livestream JetBrains 9/2026) |
| Agent loop, policy, approval, audit, context builder | **Tự viết trong `k8x-agent`** | Đây là phần khác biệt & nhạy cảm an toàn của k8x; không muốn framework quyết định thay |
| Tool schema | **`schemars` v1** (một nguồn cho LLM function calling + MCP `tools/list` + docs) | Tránh lệch schema giữa 2 hệ |
| MCP server + client | **`rmcp` 3.x** (stdio + Streamable HTTP) | SDK chính thức, spec 2026-07-28 |
| ACP | **Crate chính thức `agent-client-protocol`** (v5.0.0, 11/2026, repo `agentclientprotocol/rust-sdk`, MSRV 1.88, ~6M downloads) — không tự viết protocol | Đã kiểm chứng trên crates.io 2026-11-09: SDK Rust chính thức, phát hành đều (3.x → 5.0 trong 10/2026) |
| RAG/embedding (P4+) | Embeddings local (Candle) + **`sqlite-vec`** trong `k8x-store` | Tận dụng SQLite có sẵn; không thêm server |
| Observability | **`tracing` + OpenTelemetry** (GenAI semconv), OTLP export opt-in | Portability, khớp chuẩn đang hình thành |
| Eval | Golden set trong repo + `rig` mock/cassette; script `cargo xtask eval` | Chạy được trong CI, không tốn token |

> **MSRV chain (kiểm chứng trên crates.io, 2026-11-09):** `rig-core` 0.46 cần **Rust 1.97.1** > `kube` 5.0 (1.89) > `rmcp` 3.9 / `agent-client-protocol` 5.0 (1.88). → MSRV workspace = **1.97+**, pin trong `rust-toolchain.toml`. Nếu rig tiếp tục tăng MSRV mỗi release, cân nhắc pin `rig-core` theo quý và đánh giá lại (open question #1).

### 9.2 Không chọn (và lý do)

- ❌ **Multi-agent / swarm** ở năm đầu — chi phí, khó trace, chưa có nhu cầu thật.
- ❌ **`langchain-rust` làm lõi** — dù có ApprovalGate/guardrails sẵn, việc phụ thuộc framework rộng làm khó kiểm soát policy; chỉ **tham khảo** pattern ApprovalGate/handoff của nó.
- ❌ **`llm-agent-runtime` làm lõi** — pattern đúng nhưng crate còn non, version nhảy nhanh; có thể tham khảo plan-execute-verify.
- ❌ **Chạy model trong process (kalosm/candle) làm mặc định** — nặng binary, khó cross-platform; chỉ dùng cho embedding và tuỳ chọn offline.
- ❌ **Regex parse output model** — luôn structured output.

### 9.3 Định nghĩa "xong" cho lớp AI (Definition of Done)

Một tính năng AI được coi là hoàn thành khi:
1. Tool có schema + risk + timeout + test contract.
2. Đi qua policy engine; destructive có approval UI.
3. Có audit record (đã redact).
4. Có trace OTel (`invoke_agent`/`execute_tool`) + token/cost.
5. Có ≥1 case trong golden eval set và ≥1 case red-team nếu nhận dữ liệu từ cluster.
6. Không leak secret trong log/trace/context (có test tự động grep).

---

## 10. Câu hỏi mở

1. Có chấp nhận phụ thuộc `rig` (MIT, trẻ) làm provider layer, hay viết abstraction mỏng trên `reqwest` để kiểm soát tuyệt đối?
2. AI có bật mặc định khi cài app không? (đề xuất: **tắt**, opt-in)
3. Có cho phép agent tự động hoá theo lịch/trigger (event-driven) không, hay chỉ chat? (đề xuất: chỉ chat ở v1)
4. Ngân sách token mặc định cho một phiên chẩn đoán?
5. Có hỗ trợ "bring your own model" qua endpoint OpenAI-compatible nội bộ (vLLM/LM Studio) ngay từ v1 không? (đề xuất: có, vì rẻ và phổ biến trong enterprise)

---

## 11. Tham khảo

**Framework Rust**
- Rig docs — <https://rig.rs/docs/quickstart>, FAQ <https://rig.rs/docs/faq>, Tools <https://www.rig.rs/docs/concepts/tools>, Tool calling <https://book.rig.rs/playbook/tool-calling.html>
- JetBrains: "Rust AI: Building LLM Applications With Rig" (9/2026) — <https://blog.jetbrains.com/rust/2026-09-09/rust-ai-in-practice>
- langchain-rust — <https://github.com/atliliw/langchainrust>
- kalosm — <https://docs.rs/kalosm/latest/kalosm>
- llm-agent-runtime — <https://docs.rs/crate/llm-agent-runtime/latest>
- rmcp (official MCP Rust SDK) — <https://github.com/modelcontextprotocol/rust-sdk>, <https://rust.sdk.modelcontextprotocol.io/>
- MCP spec 2026-07-28 — <https://modelcontextprotocol.io/specification/2026-07-28>
- ACP — <https://agentclientprotocol.com>, Zed ACP registry (1/2026) <https://zed.dev/blog/acp-registry>, Rust SDK chính thức <https://github.com/agentclientprotocol/rust-sdk> (crate `agent-client-protocol`)

**Pattern & vận hành AI**
- Agent system design patterns (Databricks, 8/2026) — <https://learn.microsoft.com/en-us/azure/databricks/agents/agent-system-design-patterns>
- AI Agent Orchestration Patterns (Azure Architecture Center) — <https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/ai-agent-design-patterns>
- Observability for GenAI/agentic AI (Microsoft, 3/2026) — <https://learn.microsoft.com/en-us/security/zero-trust/sfi/observability-ai-systems>
- AI Agent Observability practitioner guide (Splunk, 10/2026) — <https://www.splunk.com/en_us/blog/learn/ai-agent-observability.html>
- Guardrails pre/post-LLM (Arthur, 4/2026) — <https://www.arthur.ai/blog/best-practices-for-building-agents-guardrails>
- Observability for AI agent developers (Google Cloud, 9/2026) — <https://docs.cloud.google.com/stackdriver/docs/instrumentation/ai-agent-overview>

**Vector store / RAG local**
- Embedded vector search 2026: LanceDB vs sqlite-vec vs pgvector — <https://www.pistack.xyz/posts/2026-10-13-embedded-vector-search-lancedb-sqlite-vec-pgvector-guide>
- Local vector DB so sánh (9/2026) — <https://finngarden.com/articles/local-vector-database>
- LanceDB — <https://github.com/lancedb/lancedb> · sqlite-vec — <https://github.com/asg017/sqlite-vec> · VectorLite — <https://github.com/mmailhos/vectorlite>

**MCP server Kubernetes (đối sánh tool set)**
- Flux159/mcp-server-kubernetes — <https://github.com/Flux159/mcp-server-kubernetes>
- manusa/kubernetes-mcp-server — <https://github.com/manusa/kubernetes-mcp-server>
