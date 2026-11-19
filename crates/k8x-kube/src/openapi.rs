//! OpenAPI v3 -> bounded JSON Schema for one kind (CS-13, Zone B).
//!
//! Signatures and constants are frozen by
//! `openspec/changes/cs-13-monaco-schema/design.md` section 3. Slice 13-1
//! implements [`parse_index`] and [`schema_for_gvk`]; slice 13-2 implements
//! [`fetch_kind_schema`] (capped GETs, folding, one shared timeout).
//!
//! Cluster-served schemas are untrusted (CRD authors): the output is an
//! allowlisted, size-bounded, self-contained draft-07 document with only
//! `#/definitions/...` references. Nothing from the document is logged or
//! echoed into errors (static reason tokens only).

use std::collections::{HashSet, VecDeque};
use std::time::Duration;

use kube::api::ListParams;
use serde::Serialize;
use serde_json::{Map, Value};

use k8x_core::{K8sErrorCode, K8xError};

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, FetchError, fetch_capped};
use crate::error::map_kube_error;

/// Whole fetch (index + one group-version document).
pub const SCHEMA_TIMEOUT: Duration = Duration::from_secs(20);
/// Body cap of `/openapi/v3`.
pub const MAX_OPENAPI_INDEX_BYTES: usize = 1024 * 1024;
/// Body cap of one `/openapi/v3/<group-version>` document.
pub const MAX_OPENAPI_DOC_BYTES: usize = 16 * 1024 * 1024;
/// Cap of the emitted `schema_json` (UTF-8 bytes).
pub const MAX_SCHEMA_BYTES: usize = 2 * 1024 * 1024;
/// Structural nesting cap (`$ref` edges are not followed inline).
pub const MAX_SCHEMA_DEPTH: usize = 64;
/// Cap of reachable `definitions`.
pub const MAX_SCHEMA_DEFINITIONS: usize = 512;
/// Cap of keys under one `properties`.
pub const MAX_SCHEMA_PROPERTIES: usize = 512;
/// Char cap of every emitted `description`.
pub const MAX_DESCRIPTION_CHARS: usize = 600;
/// Char cap of an emitted `pattern` (longer is dropped).
pub const MAX_PATTERN_CHARS: usize = 256;
/// `enum` with more values is dropped.
pub const MAX_ENUM_VALUES: usize = 256;

/// Outcome class of one schema request (wire, camelCase).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SchemaStatus {
    Available,
    Unavailable,
    TooLarge,
}

/// Why no schema is available (static tokens, never server text).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SchemaReason {
    /// Server has no OpenAPI v3 (pre-1.24) or the group-version is absent.
    NoOpenapi,
    /// The kind has no schema in the group-version document.
    KindNotFound,
    Forbidden,
    Timeout,
    /// Unparseable document.
    Invalid,
}

/// Self-contained schema of one kind (wire, camelCase).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct KindSchema {
    pub status: SchemaStatus,
    pub reason: Option<SchemaReason>,
    /// Draft-07 JSON text; `Some` only when `status == Available`.
    pub schema_json: Option<String>,
    /// `true` when the schema name does not start with `io.k8s.` (a CRD or
    /// aggregated API).
    pub crd: bool,
    pub group: String,
    pub version: String,
    pub kind: String,
}

/// One entry of `/openapi/v3`: key such as `apis/apps/v1` and the validated
/// server-relative URL (`/openapi/v3/apis/apps/v1?hash=<alnum>`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenApiPath {
    pub key: String,
    pub url: String,
}

/// Key of a group-version in the index: core `api/v1`, else `apis/<g>/<v>`.
#[must_use]
pub fn gv_index_key(group: &str, version: &str) -> String {
    if group.is_empty() {
        format!("api/{version}")
    } else {
        format!("apis/{group}/{version}")
    }
}

/// Parse the `/openapi/v3` index. Entries whose URL is not a server-relative
/// `/openapi/v3/...` path (absolute URL, other prefix, `..`, hash outside
/// `[A-Za-z0-9]{1,128}`) are skipped.
///
/// # Errors
/// `K8s { Unknown, "invalid openapi response" }` on unparseable JSON.
pub fn parse_index(body: &[u8]) -> Result<Vec<OpenApiPath>, K8xError> {
    let parsed = parse_json_bounded(body, MAX_JSON_DEPTH).map_err(|_| invalid_openapi())?;
    let Some(paths) = parsed.get("paths").and_then(Value::as_object) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for (key, entry) in paths {
        let Some(url) = entry.get("serverRelativeURL").and_then(Value::as_str) else {
            continue;
        };
        if is_valid_index_url(url) {
            out.push(OpenApiPath {
                key: key.clone(),
                url: url.to_owned(),
            });
        }
    }
    Ok(out)
}

/// Build the bounded schema of `group/version/kind` from one group-version
/// document. A missing kind is `Ok(Unavailable { KindNotFound })`, a result
/// over the caps is `Ok(TooLarge)`; only unparseable documents are `Err`.
///
/// # Errors
/// `K8s { Unknown, "invalid openapi response" }`.
pub fn schema_for_gvk(doc: &[u8], group: &str, version: &str, kind: &str) -> Result<KindSchema, K8xError> {
    let mut result = KindSchema {
        status: SchemaStatus::Unavailable,
        reason: None,
        schema_json: None,
        crd: false,
        group: group.to_owned(),
        version: version.to_owned(),
        kind: kind.to_owned(),
    };
    if doc.len() > MAX_OPENAPI_DOC_BYTES {
        result.status = SchemaStatus::TooLarge;
        return Ok(result);
    }
    let parsed = match parse_json_bounded(doc, MAX_JSON_DEPTH) {
        Ok(v) => v,
        Err(JsonFail::TooDeep) => {
            result.status = SchemaStatus::TooLarge;
            return Ok(result);
        }
        Err(JsonFail::Invalid) => return Err(invalid_openapi()),
    };
    let Some(schemas) = parsed
        .get("components")
        .and_then(|c| c.get("schemas"))
        .and_then(Value::as_object)
    else {
        result.reason = Some(SchemaReason::NoOpenapi);
        return Ok(result);
    };
    let root = schemas
        .iter()
        .find(|(_, schema)| matches_gvk(schema, group, version, kind))
        .map(|(name, _)| name.clone());
    let Some(root_name) = root else {
        result.reason = Some(SchemaReason::KindNotFound);
        return Ok(result);
    };
    match build_schema(&root_name, schemas) {
        Ok(json) if json.len() <= MAX_SCHEMA_BYTES => {
            result.status = SchemaStatus::Available;
            result.schema_json = Some(json);
            result.crd = !root_name.starts_with("io.k8s.");
            Ok(result)
        }
        Ok(_) | Err(OverCap) => {
            result.status = SchemaStatus::TooLarge;
            Ok(result)
        }
    }
}

/// Fetch index + document through `fetch_capped` and convert (slice 13-2).
///
/// Exactly two GETs: `/openapi/v3` (cap [`MAX_OPENAPI_INDEX_BYTES`]), then the
/// validated server-relative URL of [`gv_index_key`] (cap
/// [`MAX_OPENAPI_DOC_BYTES`]); an index entry that is absent or fails
/// [`parse_index`] validation is never requested. The whole call (index +
/// document) shares one `timeout`. Folding keeps the editor error-path-free:
/// 403 -> `Ok(Unavailable { Forbidden })`, 404 / missing index entry ->
/// `Ok(Unavailable { NoOpenapi })`, over-cap body -> `Ok(TooLarge)`, timeout
/// -> `Ok(Unavailable { Timeout })`.
///
/// # Errors
/// Mapped transport/server errors (static reasons, never server text) and
/// `K8s { Unknown, "invalid openapi response" }` for an unparseable document.
pub async fn fetch_kind_schema(
    conn: &ClusterConnection,
    group: &str,
    version: &str,
    kind: &str,
    timeout: Duration,
) -> Result<KindSchema, K8xError> {
    let base = KindSchema {
        status: SchemaStatus::Unavailable,
        reason: None,
        schema_json: None,
        crd: false,
        group: group.to_owned(),
        version: version.to_owned(),
        kind: kind.to_owned(),
    };
    let unavailable = |reason: SchemaReason| KindSchema {
        reason: Some(reason),
        ..base.clone()
    };
    let too_large = || KindSchema {
        status: SchemaStatus::TooLarge,
        ..base.clone()
    };
    // Fold a capped-GET failure (design §3). The hint path is the static
    // endpoint name: the validated document URL is cluster data and is never
    // echoed into errors (T8).
    let fold = |err: FetchError| -> Result<KindSchema, K8xError> {
        match err {
            FetchError::Kube(kube::Error::Api(status)) if status.code == 403 => {
                Ok(unavailable(SchemaReason::Forbidden))
            }
            FetchError::Kube(kube::Error::Api(status)) if status.code == 404 => {
                Ok(unavailable(SchemaReason::NoOpenapi))
            }
            FetchError::TooLarge => Ok(too_large()),
            FetchError::Kube(e) => Err(map_kube_error(&e, "get", "/openapi/v3", None)),
            FetchError::Read => Err(invalid_openapi()),
        }
    };
    let run = async {
        let lp = ListParams::default();
        let index = match fetch_capped(
            conn.client(),
            "/openapi/v3",
            CappedGet::List(&lp),
            Some("application/json"),
            MAX_OPENAPI_INDEX_BYTES,
        )
        .await
        {
            Ok(body) => body,
            Err(e) => return fold(e),
        };
        let paths = parse_index(&index)?;
        let key = gv_index_key(group, version);
        let Some(entry) = paths.iter().find(|p| p.key == key) else {
            return Ok(unavailable(SchemaReason::NoOpenapi));
        };
        // `entry.url` passed `is_valid_index_url` in `parse_index`: only a
        // server-relative `/openapi/v3/...?hash=<alnum>` — never an absolute
        // URL or another host (T5). The GET must be byte-exact: the URL
        // already carries the validated query, and `CappedGet::List` would
        // append another `?` (kube-core `Request::list` formats `"{path}?"`),
        // corrupting the hash to `X?` (G2 M1). `Plain` keeps the 16 MiB body
        // cap and the shared timeout; nothing is appended to the target.
        let doc = match fetch_capped(
            conn.client(),
            &entry.url,
            CappedGet::Plain,
            Some("application/json"),
            MAX_OPENAPI_DOC_BYTES,
        )
        .await
        {
            Ok(body) => body,
            Err(e) => return fold(e),
        };
        schema_for_gvk(&doc, group, version, kind)
    };
    match tokio::time::timeout(timeout, run).await {
        Ok(res) => res,
        Err(_) => Ok(unavailable(SchemaReason::Timeout)),
    }
}

/// Boundary decision of `resource_schema` (CS-13-3, Opus ruling 6): GVR
/// validation (the exact rules of [`crate::manifest::ResourceRef::validate`])
/// plus the Secrets refusal (threat model T6). Pure — no lock, no network;
/// pinned by `crates/k8x-kube/tests/schema_gate.rs`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SchemaGate {
    /// Valid, non-Secret GVR: resolve the kind from discovery and fetch.
    Fetch,
    /// Core `v1/secrets`: static refusal — no schema is ever sent for
    /// Secrets (no discovery run, no fetch, no object data).
    Refuse(KindSchema),
}

/// Validate an untrusted GVR and decide whether a schema may be fetched.
///
/// # Errors
/// [`K8xError::IpcValidation`] naming the first invalid field
/// (`group` | `version` | `resource`); never echoes control characters.
pub fn schema_gate(group: &str, version: &str, resource: &str) -> Result<SchemaGate, K8xError> {
    // Reuse the frozen GVR validation verbatim through a probe ref with a
    // constant valid name: only group/version/resource are untrusted here,
    // and the name field is validated last (it can never fail or be used).
    let probe = crate::manifest::ResourceRef {
        group: group.to_owned(),
        version: version.to_owned(),
        resource: resource.to_owned(),
        namespace: None,
        name: "schema".to_owned(),
    };
    probe.validate()?;
    if probe.is_secret() {
        return Ok(SchemaGate::Refuse(KindSchema {
            status: SchemaStatus::Unavailable,
            reason: Some(SchemaReason::KindNotFound),
            schema_json: None,
            crd: false,
            group: group.to_owned(),
            version: version.to_owned(),
            kind: String::new(),
        }));
    }
    Ok(SchemaGate::Fetch)
}

/// The kind of one exact GVR in a discovery run (`None` = unknown GVR).
/// Discovery already deduplicated `(group, version, resource)` (first wins),
/// so at most one entry matches. Pure — tested in `tests/schema_gate.rs`.
#[must_use]
pub fn kind_for_gvr<'a>(
    discovery: &'a crate::discovery::ClusterDiscovery,
    group: &str,
    version: &str,
    resource: &str,
) -> Option<&'a str> {
    discovery
        .resources
        .iter()
        .find(|r| r.group == group && r.version == version && r.resource == resource)
        .map(|r| r.kind.as_str())
}

// ---------------------------------------------------------------------------
// Bounded input parsing
// ---------------------------------------------------------------------------

/// Structural JSON nesting cap of the *input document* (private). Far above
/// any real OpenAPI document, far below any memory risk: the parser below is
/// iterative (frames live in a heap `Vec`, never on the call stack), so a
/// hostile 16 MiB of `[` ends in `TooDeep`, not a stack overflow.
const MAX_JSON_DEPTH: usize = 512;

/// Why [`parse_json_bounded`] refused a document.
enum JsonFail {
    /// Not valid JSON (static error outward; never carries server text).
    Invalid,
    /// Deeper than [`MAX_JSON_DEPTH`] — a cap, reported as `TooLarge`.
    TooDeep,
}

/// One open container of the iterative parser.
enum Frame {
    Array(Vec<Value>),
    /// Map plus the key whose value is being parsed next.
    Object(Map<String, Value>, Option<String>),
}

/// Iterative, depth-bounded JSON parser. Structure is walked with an explicit
/// frame stack; only scalar tokens (strings, numbers) are handed to
/// `serde_json`, which keeps escape/UTF-8/number grammar handling on the
/// battle-tested path. `serde_json`'s own 128-level recursion limit would
/// reject legitimately deep OpenAPI documents (and its `unbounded_depth`
/// feature is not enabled in this crate's dependency graph), so the depth
/// bound is enforced here instead — without any call-stack recursion.
fn parse_json_bounded(bytes: &[u8], max_depth: usize) -> Result<Value, JsonFail> {
    let mut p = Scanner { b: bytes, i: 0 };
    let mut stack: Vec<Frame> = Vec::new();
    let mut pending: Option<Value> = None;
    loop {
        // Parse one value, or reuse a container that just closed.
        let value = match pending.take() {
            Some(v) => v,
            None => {
                p.ws();
                match p.peek() {
                    Some(b'{') => {
                        if stack.len() >= max_depth {
                            return Err(JsonFail::TooDeep);
                        }
                        p.i += 1;
                        p.ws();
                        if p.peek() == Some(b'}') {
                            p.i += 1;
                            Value::Object(Map::new())
                        } else {
                            let key = p.parse_string()?;
                            p.ws();
                            if p.peek() != Some(b':') {
                                return Err(JsonFail::Invalid);
                            }
                            p.i += 1;
                            stack.push(Frame::Object(Map::new(), Some(key)));
                            continue;
                        }
                    }
                    Some(b'[') => {
                        if stack.len() >= max_depth {
                            return Err(JsonFail::TooDeep);
                        }
                        p.i += 1;
                        p.ws();
                        if p.peek() == Some(b']') {
                            p.i += 1;
                            Value::Array(Vec::new())
                        } else {
                            stack.push(Frame::Array(Vec::new()));
                            continue;
                        }
                    }
                    Some(b'"') => Value::String(p.parse_string()?),
                    Some(b't') => p.parse_lit("true", Value::Bool(true))?,
                    Some(b'f') => p.parse_lit("false", Value::Bool(false))?,
                    Some(b'n') => p.parse_lit("null", Value::Null)?,
                    Some(c) if c == b'-' || c.is_ascii_digit() => p.parse_number()?,
                    _ => return Err(JsonFail::Invalid),
                }
            }
        };
        // Attach the value to its parent container (or finish).
        let closed: Option<Value> = match stack.last_mut() {
            None => {
                p.ws();
                return if p.i == p.b.len() {
                    Ok(value)
                } else {
                    Err(JsonFail::Invalid)
                };
            }
            Some(Frame::Array(items)) => {
                items.push(value);
                p.ws();
                match p.peek() {
                    Some(b',') => {
                        p.i += 1;
                        None
                    }
                    Some(b']') => {
                        p.i += 1;
                        Some(Value::Array(std::mem::take(items)))
                    }
                    _ => return Err(JsonFail::Invalid),
                }
            }
            Some(Frame::Object(map, key)) => {
                let Some(k) = key.take() else {
                    return Err(JsonFail::Invalid);
                };
                map.insert(k, value);
                p.ws();
                match p.peek() {
                    Some(b',') => {
                        p.i += 1;
                        p.ws();
                        let next_key = p.parse_string()?;
                        p.ws();
                        if p.peek() != Some(b':') {
                            return Err(JsonFail::Invalid);
                        }
                        p.i += 1;
                        *key = Some(next_key);
                        None
                    }
                    Some(b'}') => {
                        p.i += 1;
                        Some(Value::Object(std::mem::take(map)))
                    }
                    _ => return Err(JsonFail::Invalid),
                }
            }
        };
        if let Some(v) = closed {
            stack.pop();
            pending = Some(v);
        }
    }
}

/// Byte cursor over the document (ASCII structure tokens only; string and
/// number payloads are decoded by `serde_json`).
struct Scanner<'a> {
    b: &'a [u8],
    i: usize,
}

impl Scanner<'_> {
    fn peek(&self) -> Option<u8> {
        self.b.get(self.i).copied()
    }

    fn ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.i += 1;
        }
    }

    fn parse_lit(&mut self, lit: &str, value: Value) -> Result<Value, JsonFail> {
        if self.b[self.i..].starts_with(lit.as_bytes()) {
            self.i += lit.len();
            Ok(value)
        } else {
            Err(JsonFail::Invalid)
        }
    }

    /// Scan one quoted string (escape-aware) and let `serde_json` decode it
    /// (escapes, `\uXXXX` surrogate pairs, UTF-8 validity, no raw controls).
    fn parse_string(&mut self) -> Result<String, JsonFail> {
        if self.peek() != Some(b'"') {
            return Err(JsonFail::Invalid);
        }
        let start = self.i;
        self.i += 1;
        loop {
            match self.peek() {
                None => return Err(JsonFail::Invalid),
                Some(b'\\') => self.i += 2,
                Some(b'"') => {
                    self.i += 1;
                    break;
                }
                Some(_) => self.i += 1,
            }
        }
        serde_json::from_slice::<String>(&self.b[start..self.i]).map_err(|_| JsonFail::Invalid)
    }

    /// Scan one number token and let `serde_json` validate the grammar.
    fn parse_number(&mut self) -> Result<Value, JsonFail> {
        let start = self.i;
        while matches!(self.peek(), Some(b'-' | b'+' | b'.' | b'e' | b'E' | b'0'..=b'9')) {
            self.i += 1;
        }
        let n: serde_json::Number =
            serde_json::from_slice(&self.b[start..self.i]).map_err(|_| JsonFail::Invalid)?;
        Ok(Value::Number(n))
    }
}

/// Static error for an unusable OpenAPI payload (never carries server text).
fn invalid_openapi() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid openapi response".to_owned(),
        hint: "the API server returned an unusable OpenAPI v3 document — retry; if it \
               persists, check the cluster's /openapi/v3 endpoint"
            .to_owned(),
    }
}

/// Only server-relative `/openapi/v3/<gv>?hash=<alnum 1..128>` URLs pass:
/// no absolute URL or other host, no `..`, no extra query parameters, no
/// control/space/backslash bytes (threat T5).
fn is_valid_index_url(url: &str) -> bool {
    if url.bytes().any(|b| b <= 0x20 || b == 0x7f || b == b'\\') {
        return false;
    }
    let Some((path, query)) = url.split_once('?') else {
        return false;
    };
    if !path.starts_with("/openapi/v3/") || path.contains("..") {
        return false;
    }
    let Some(hash) = query.strip_prefix("hash=") else {
        return false;
    };
    !hash.is_empty() && hash.len() <= 128 && hash.bytes().all(|b| b.is_ascii_alphanumeric())
}

// ---------------------------------------------------------------------------
// Conversion (allowlist + caps)
// ---------------------------------------------------------------------------

/// A conversion cap was exceeded; always surfaced as `SchemaStatus::TooLarge`
/// (never an error, never a partial schema).
struct OverCap;

/// `true` when the schema's `x-kubernetes-group-version-kind` list contains
/// exactly this group/version/kind.
fn matches_gvk(schema: &Value, group: &str, version: &str, kind: &str) -> bool {
    schema
        .get("x-kubernetes-group-version-kind")
        .and_then(Value::as_array)
        .is_some_and(|gvks| {
            gvks.iter().any(|e| {
                e.get("group").and_then(Value::as_str) == Some(group)
                    && e.get("version").and_then(Value::as_str) == Some(version)
                    && e.get("kind").and_then(Value::as_str) == Some(kind)
            })
        })
}

/// Convert the root schema plus every schema reachable through local `$ref`
/// edges into `{"$ref":"#/definitions/<root>","definitions":{...}}`.
/// Refs are rewritten, never inlined, so recursion terminates; only reachable
/// definitions are emitted.
fn build_schema(root: &str, schemas: &Map<String, Value>) -> Result<String, OverCap> {
    let mut conv = Converter {
        schemas,
        seen: HashSet::new(),
        queue: VecDeque::new(),
    };
    conv.enqueue(root)?;
    let mut definitions = Map::new();
    let mut total_bytes: usize = 0;
    while let Some(name) = conv.queue.pop_front() {
        let Some(src) = schemas.get(&name) else {
            continue;
        };
        let converted = conv.convert(src, 0)?;
        // Early byte-cap abort: a hostile document must not make us build
        // (and serialize) an unbounded output before the final check.
        let len = serde_json::to_string(&converted).map_err(|_| OverCap)?.len();
        total_bytes = total_bytes.saturating_add(len);
        if total_bytes > MAX_SCHEMA_BYTES {
            return Err(OverCap);
        }
        definitions.insert(name, converted);
    }
    let mut out = Map::new();
    out.insert("$ref".to_owned(), Value::String(format!("#/definitions/{root}")));
    out.insert("definitions".to_owned(), Value::Object(definitions));
    serde_json::to_string(&Value::Object(out)).map_err(|_| OverCap)
}

/// Worklist converter: `seen`/`queue` collect `$ref` targets while each
/// definition is converted independently at depth 0 (refs are not inlined).
struct Converter<'a> {
    schemas: &'a Map<String, Value>,
    seen: HashSet<String>,
    queue: VecDeque<String>,
}

impl Converter<'_> {
    /// Register a reachable definition (deduplicated, capped).
    fn enqueue(&mut self, name: &str) -> Result<(), OverCap> {
        if self.seen.contains(name) {
            return Ok(());
        }
        if self.seen.len() >= MAX_SCHEMA_DEFINITIONS {
            return Err(OverCap);
        }
        self.seen.insert(name.to_owned());
        self.queue.push_back(name.to_owned());
        Ok(())
    }

    /// Convert one schema node with the keyword allowlist of design §3.
    /// Everything not allowlisted (`$id`, `$schema`, `externalDocs`,
    /// `markdownDescription`, all `x-*` except the two translations below)
    /// is dropped. Recursion is bounded by [`MAX_SCHEMA_DEPTH`].
    fn convert(&mut self, schema: &Value, depth: usize) -> Result<Value, OverCap> {
        if depth > MAX_SCHEMA_DEPTH {
            return Err(OverCap);
        }
        let Some(m) = schema.as_object() else {
            // Non-object schema nodes become `{}` (any).
            return Ok(Value::Object(Map::new()));
        };
        let mut out = Map::new();

        // $ref: only `#/components/schemas/<existing name>` survives,
        // rewritten to `#/definitions/<name>`. Anything else (external URL,
        // other document, dangling name) is dropped, leaving `{}` (any) —
        // the WebView never fetches a remote schema (T4).
        if let Some(name) = m
            .get("$ref")
            .and_then(Value::as_str)
            .and_then(|r| r.strip_prefix("#/components/schemas/"))
            && self.schemas.contains_key(name)
        {
            self.enqueue(name)?;
            out.insert("$ref".to_owned(), Value::String(format!("#/definitions/{name}")));
        }

        // type (+ `nullable: true` -> `type: [T, "null"]`).
        let nullable = m.get("nullable") == Some(&Value::Bool(true));
        match m.get("type") {
            Some(Value::String(t)) => {
                let value = if nullable {
                    Value::Array(vec![Value::String(t.clone()), Value::String("null".to_owned())])
                } else {
                    Value::String(t.clone())
                };
                out.insert("type".to_owned(), value);
            }
            Some(Value::Array(ts)) if ts.iter().all(Value::is_string) => {
                let mut types = ts.clone();
                if nullable && !types.iter().any(|t| t.as_str() == Some("null")) {
                    types.push(Value::String("null".to_owned()));
                }
                out.insert("type".to_owned(), Value::Array(types));
            }
            _ => {}
        }

        // format: advisory string, kept verbatim.
        if let Some(f) = m.get("format").and_then(Value::as_str) {
            out.insert("format".to_owned(), Value::String(f.to_owned()));
        }

        // description/title: plain text only (T3 — hovers render text).
        for key in ["description", "title"] {
            if let Some(d) = m.get(key).and_then(Value::as_str) {
                let clean = sanitize_text(d, MAX_DESCRIPTION_CHARS);
                if !clean.is_empty() {
                    out.insert(key.to_owned(), Value::String(clean));
                }
            }
        }

        // pattern: dropped above the char cap (ReDoS budget, T2).
        if let Some(p) = m.get("pattern").and_then(Value::as_str)
            && p.chars().count() <= MAX_PATTERN_CHARS
        {
            out.insert("pattern".to_owned(), Value::String(p.to_owned()));
        }

        // enum: dropped above the value cap (T9); only scalar values survive
        // — a nested object/array could smuggle dropped keywords past the
        // allowlist.
        if let Some(a) = m.get("enum").and_then(Value::as_array)
            && a.len() <= MAX_ENUM_VALUES
        {
            let vals: Vec<Value> = a.iter().filter(|v| is_scalar(v)).cloned().collect();
            if !vals.is_empty() {
                out.insert("enum".to_owned(), Value::Array(vals));
            }
        }

        // default: scalars only (same smuggling argument as enum).
        if let Some(d) = m.get("default")
            && is_scalar(d)
        {
            out.insert("default".to_owned(), d.clone());
        }

        // Numeric bounds (draft-07 numbers; OpenAPI 3.0 boolean exclusives
        // are not numbers and drop).
        for key in [
            "minimum",
            "maximum",
            "exclusiveMinimum",
            "exclusiveMaximum",
            "minLength",
            "maxLength",
            "minItems",
            "maxItems",
        ] {
            if let Some(n) = m.get(key).and_then(Value::as_number) {
                out.insert(key.to_owned(), Value::Number(n.clone()));
            }
        }
        if let Some(b) = m.get("uniqueItems").and_then(Value::as_bool) {
            out.insert("uniqueItems".to_owned(), Value::Bool(b));
        }

        // required: property names (strings) only.
        if let Some(a) = m.get("required").and_then(Value::as_array) {
            let req: Vec<Value> = a.iter().filter(|v| v.is_string()).cloned().collect();
            if !req.is_empty() {
                out.insert("required".to_owned(), Value::Array(req));
            }
        }

        // properties: per-object key cap.
        if let Some(p) = m.get("properties").and_then(Value::as_object) {
            if p.len() > MAX_SCHEMA_PROPERTIES {
                return Err(OverCap);
            }
            let mut props = Map::new();
            for (k, sub) in p {
                props.insert(k.clone(), self.convert(sub, depth + 1)?);
            }
            out.insert("properties".to_owned(), Value::Object(props));
        }

        // items: OpenAPI 3.0 single schema (non-object forms drop).
        if let Some(items) = m.get("items").filter(|v| v.is_object()) {
            out.insert("items".to_owned(), self.convert(items, depth + 1)?);
        }

        // Combinators. `x-kubernetes-int-or-string` needs no special case:
        // the server's `anyOf` (integer|string) passes through the allowlist
        // and the `x-*` keyword itself drops.
        for key in ["allOf", "anyOf", "oneOf"] {
            if let Some(a) = m.get(key).and_then(Value::as_array) {
                let mut parts = Vec::with_capacity(a.len());
                for sub in a {
                    parts.push(self.convert(sub, depth + 1)?);
                }
                if !parts.is_empty() {
                    out.insert(key.to_owned(), Value::Array(parts));
                }
            }
        }
        if let Some(n) = m.get("not").filter(|v| v.is_object()) {
            out.insert("not".to_owned(), self.convert(n, depth + 1)?);
        }

        // additionalProperties (+ `x-kubernetes-preserve-unknown-fields`).
        if m.get("x-kubernetes-preserve-unknown-fields") == Some(&Value::Bool(true)) {
            out.insert("additionalProperties".to_owned(), Value::Bool(true));
        } else {
            match m.get("additionalProperties") {
                Some(Value::Bool(b)) => {
                    out.insert("additionalProperties".to_owned(), Value::Bool(*b));
                }
                Some(v) if v.is_object() => {
                    out.insert("additionalProperties".to_owned(), self.convert(v, depth + 1)?);
                }
                _ => {}
            }
        }

        // Input-level `definitions` (rare, allowlisted): same per-object cap
        // and recursive conversion as `properties`.
        if let Some(d) = m.get("definitions").and_then(Value::as_object) {
            if d.len() > MAX_SCHEMA_PROPERTIES {
                return Err(OverCap);
            }
            let mut defs = Map::new();
            for (k, sub) in d {
                defs.insert(k.clone(), self.convert(sub, depth + 1)?);
            }
            out.insert("definitions".to_owned(), Value::Object(defs));
        }

        Ok(Value::Object(out))
    }
}

/// JSON scalar (string/number/bool/null) — the only values copied verbatim.
fn is_scalar(v: &Value) -> bool {
    v.is_string() || v.is_number() || v.is_boolean() || v.is_null()
}

/// Plain-text sanitization of `description`/`title` (design §3, T3): strip
/// control/bidi/invisible characters, URL-like tokens (`scheme://...`) and
/// `command:` tokens, and `<`/`>`, then cap at `max_chars` characters.
fn sanitize_text(s: &str, max_chars: usize) -> String {
    let stripped: String = s.chars().filter(|c| !is_invisible(*c)).collect();
    let mut out = String::with_capacity(stripped.len().min(max_chars * 4));
    let mut rest = stripped.as_str();
    while !rest.is_empty() {
        if rest.starts_with("://") {
            // Remove the scheme already copied, then skip the whole URL
            // token up to the next whitespace.
            while out
                .chars()
                .last()
                .is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
            {
                out.pop();
            }
            rest = token_tail(&rest[3..]);
        } else if rest.starts_with("command:") {
            rest = token_tail(&rest[8..]);
        } else {
            let Some(c) = rest.chars().next() else {
                break;
            };
            if c != '<' && c != '>' {
                out.push(c);
            }
            rest = &rest[c.len_utf8()..];
        }
    }
    out.chars().take(max_chars).collect()
}

/// Suffix starting at the first ASCII whitespace (the token boundary).
fn token_tail(s: &str) -> &str {
    match s.find(|c: char| c.is_ascii_whitespace()) {
        Some(i) => &s[i..],
        None => "",
    }
}

/// Control (Cc), format/bidi/invisible (Cf) and line/paragraph separator
/// (Zl/Zp) characters — none of them may reach a rendered hover.
fn is_invisible(c: char) -> bool {
    c.is_control()
        || matches!(c,
            '\u{00AD}' | '\u{0600}'..='\u{0605}' | '\u{061C}' | '\u{06DD}' | '\u{070F}'
            | '\u{08E2}' | '\u{180E}' | '\u{200B}'..='\u{200F}' | '\u{2028}' | '\u{2029}'
            | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206F}'
            | '\u{FEFF}' | '\u{FFF9}'..='\u{FFFB}' | '\u{110BD}' | '\u{110CD}'
            | '\u{13430}'..='\u{1343F}' | '\u{1BCA0}'..='\u{1BCA3}' | '\u{1D173}'..='\u{1D17A}'
            | '\u{E0001}' | '\u{E0020}'..='\u{E007F}')
}
