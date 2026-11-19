//! CS-13 slice 13-1 acceptance tests — OpenAPI v3 -> bounded draft-07 schema
//! (openspec/changes/cs-13-monaco-schema/design.md section 3; contract in
//! `crates/k8x-kube/src/openapi.rs`). Pure: no cluster, no network.

use k8x_kube::openapi::{
    KindSchema, MAX_DESCRIPTION_CHARS, MAX_PATTERN_CHARS, MAX_SCHEMA_BYTES, MAX_SCHEMA_DEFINITIONS,
    SchemaReason, SchemaStatus, gv_index_key, parse_index, schema_for_gvk,
};
use serde_json::{Value, json};

const DEP: &str = "io.k8s.api.apps.v1.Deployment";

fn doc(schemas: &Value) -> Vec<u8> {
    serde_json::to_vec(&json!({ "openapi": "3.0.0", "components": { "schemas": schemas } })).unwrap()
}

fn gvk(g: &str, v: &str, k: &str) -> Value {
    json!([{ "group": g, "version": v, "kind": k }])
}

fn deployment_doc() -> Vec<u8> {
    doc(&json!({
        (DEP): {
            "type": "object",
            "description": "Deployment enables declarative updates.",
            "x-kubernetes-group-version-kind": gvk("apps", "v1", "Deployment"),
            "properties": {
                "apiVersion": { "type": "string" },
                "spec": { "allOf": [{ "$ref": "#/components/schemas/io.k8s.api.apps.v1.DeploymentSpec" }] }
            }
        },
        "io.k8s.api.apps.v1.DeploymentSpec": {
            "type": "object",
            "required": ["selector"],
            "properties": {
                "replicas": { "type": "integer", "format": "int32" },
                "port": { "x-kubernetes-int-or-string": true, "anyOf": [{ "type": "integer" }, { "type": "string" }] }
            }
        },
        "io.k8s.api.apps.v1.DeploymentList": {
            "type": "object",
            "x-kubernetes-group-version-kind": gvk("apps", "v1", "DeploymentList")
        },
        "io.k8s.api.apps.v1.Unused": { "type": "object" }
    }))
}

fn ok(doc: &[u8], g: &str, v: &str, k: &str) -> (KindSchema, Value) {
    let s = schema_for_gvk(doc, g, v, k).expect("document parses");
    assert_eq!(s.status, SchemaStatus::Available, "{s:?}");
    let v: Value = serde_json::from_str(s.schema_json.as_deref().expect("schema_json")).unwrap();
    (s, v)
}

/// Every object key and string value in the tree.
fn walk(v: &Value, keys: &mut Vec<String>, strings: &mut Vec<String>) {
    match v {
        Value::Object(m) => {
            for (k, c) in m {
                keys.push(k.clone());
                walk(c, keys, strings);
            }
        }
        Value::Array(a) => a.iter().for_each(|c| walk(c, keys, strings)),
        Value::String(s) => strings.push(s.clone()),
        _ => {}
    }
}

fn all(v: &Value) -> (Vec<String>, Vec<String>) {
    let (mut k, mut s) = (vec![], vec![]);
    walk(v, &mut k, &mut s);
    (k, s)
}

#[test]
fn index_key_and_validated_urls() {
    assert_eq!(gv_index_key("", "v1"), "api/v1");
    assert_eq!(gv_index_key("apps", "v1"), "apis/apps/v1");
    let body = serde_json::to_vec(&json!({ "paths": {
        "api/v1": { "serverRelativeURL": "/openapi/v3/api/v1?hash=ABC123" },
        "apis/apps/v1": { "serverRelativeURL": "/openapi/v3/apis/apps/v1?hash=DEF456" },
        "apis/evil/v1": { "serverRelativeURL": "https://evil.example/openapi/v3/apis/evil/v1?hash=A" },
        "apis/other/v1": { "serverRelativeURL": "/api/v1/secrets?hash=A" },
        "apis/dots/v1": { "serverRelativeURL": "/openapi/v3/../../x?hash=A" },
        "apis/hash/v1": { "serverRelativeURL": "/openapi/v3/apis/hash/v1?hash=A&x=../" }
    }}))
    .unwrap();
    let mut got = parse_index(&body).expect("index parses");
    got.sort_by(|a, b| a.key.cmp(&b.key));
    let keys: Vec<&str> = got.iter().map(|p| p.key.as_str()).collect();
    assert_eq!(keys, ["api/v1", "apis/apps/v1"]);
    assert_eq!(got[1].url, "/openapi/v3/apis/apps/v1?hash=DEF456");
    assert!(parse_index(b"not json").is_err());
}

#[test]
fn builds_self_contained_schema_with_only_reachable_definitions() {
    let (s, v) = ok(&deployment_doc(), "apps", "v1", "Deployment");
    assert!(!s.crd);
    assert_eq!(
        (s.group.as_str(), s.version.as_str(), s.kind.as_str()),
        ("apps", "v1", "Deployment")
    );
    assert_eq!(v["$ref"], json!(format!("#/definitions/{DEP}")));
    let defs = v["definitions"].as_object().unwrap();
    assert!(defs.contains_key(DEP));
    assert!(defs.contains_key("io.k8s.api.apps.v1.DeploymentSpec"));
    assert!(!defs.contains_key("io.k8s.api.apps.v1.Unused"));
    assert!(!defs.contains_key("io.k8s.api.apps.v1.DeploymentList"));
    let text = v.to_string();
    assert!(!text.contains("#/components"), "refs rewritten to #/definitions");
}

#[test]
fn recursive_types_terminate() {
    let d = doc(&json!({
        "io.x.v1.Node": {
            "type": "object",
            "x-kubernetes-group-version-kind": gvk("x.io", "v1", "Node"),
            "properties": { "child": { "$ref": "#/components/schemas/io.x.v1.Node" } }
        }
    }));
    let (_, v) = ok(&d, "x.io", "v1", "Node");
    assert_eq!(v["definitions"].as_object().unwrap().len(), 1);
}

#[test]
fn extensions_are_translated_or_dropped() {
    let d = doc(&json!({
        "io.example.v1.Widget": {
            "type": "object",
            "x-kubernetes-group-version-kind": gvk("example.io", "v1", "Widget"),
            "x-kubernetes-validations": [{ "rule": "self.a > 1" }],
            "$id": "https://evil.example/schema", "$schema": "https://evil.example/meta",
            "externalDocs": { "url": "https://evil.example" },
            "markdownDescription": "[x](command:foo)",
            "properties": {
                "blob": { "type": "object", "x-kubernetes-preserve-unknown-fields": true },
                "port": { "x-kubernetes-int-or-string": true, "anyOf": [{ "type": "integer" }, { "type": "string" }] },
                "maybe": { "type": "string", "nullable": true }
            }
        }
    }));
    let (s, v) = ok(&d, "example.io", "v1", "Widget");
    assert!(s.crd, "name outside io.k8s. is a CRD");
    let (keys, strings) = all(&v);
    for bad in ["$id", "$schema", "externalDocs", "markdownDescription"] {
        assert!(!keys.iter().any(|k| k == bad), "{bad} must be dropped");
    }
    assert!(!keys.iter().any(|k| k.starts_with("x-")), "no x- keys survive");
    assert!(!strings.iter().any(|s| s.contains("evil.example")));
    let w = &v["definitions"]["io.example.v1.Widget"]["properties"];
    assert_eq!(w["blob"]["additionalProperties"], json!(true));
    assert!(w["port"]["anyOf"].is_array());
    assert_eq!(w["maybe"]["type"], json!(["string", "null"]));
}

#[test]
fn external_and_malformed_refs_become_any() {
    let d = doc(&json!({
        "io.x.v1.Thing": {
            "type": "object",
            "x-kubernetes-group-version-kind": gvk("x.io", "v1", "Thing"),
            "properties": {
                "a": { "$ref": "http://evil.example/s.json" },
                "b": { "$ref": "other.json#/components/schemas/Y" },
                "c": { "$ref": "#/components/schemas/does.not.Exist" }
            }
        }
    }));
    let (_, v) = ok(&d, "x.io", "v1", "Thing");
    let (_, strings) = all(&v);
    assert!(
        !strings
            .iter()
            .any(|s| s.contains("evil.example") || s.contains("other.json"))
    );
    let p = &v["definitions"]["io.x.v1.Thing"]["properties"];
    for k in ["a", "b", "c"] {
        assert!(p[k].get("$ref").is_none(), "{k}: dangling/external ref replaced");
    }
}

#[test]
fn pattern_enum_and_description_are_bounded_plain_text() {
    let long_pattern = "a".repeat(MAX_PATTERN_CHARS + 1);
    let many: Vec<String> = (0..300).map(|i| format!("v{i}")).collect();
    let desc = format!(
        "ok <script>alert(1)</script> see https://evil.example/x and [click](command:foo)\u{202e}\u{0007} {}",
        "z".repeat(MAX_DESCRIPTION_CHARS * 2)
    );
    let d = doc(&json!({
        "io.x.v1.Bounds": {
            "type": "object",
            "x-kubernetes-group-version-kind": gvk("x.io", "v1", "Bounds"),
            "description": desc,
            "properties": {
                "short": { "type": "string", "pattern": "^[a-z]+$" },
                "long": { "type": "string", "pattern": long_pattern },
                "many": { "type": "string", "enum": many },
                "few": { "type": "string", "enum": ["a", "b"] }
            }
        }
    }));
    let (_, v) = ok(&d, "x.io", "v1", "Bounds");
    let b = &v["definitions"]["io.x.v1.Bounds"];
    assert_eq!(b["properties"]["short"]["pattern"], json!("^[a-z]+$"));
    assert!(b["properties"]["long"].get("pattern").is_none());
    assert!(b["properties"]["many"].get("enum").is_none());
    assert_eq!(b["properties"]["few"]["enum"], json!(["a", "b"]));
    let d = b["description"].as_str().unwrap();
    assert!(
        d.chars().count() <= MAX_DESCRIPTION_CHARS,
        "{}",
        d.chars().count()
    );
    for bad in ["https://", "command:", "<", ">", "\u{202e}", "\u{0007}"] {
        assert!(!d.contains(bad), "description still contains {bad:?}");
    }
    assert!(d.starts_with("ok"));
}

#[test]
fn kind_lookup_uses_group_version_kind_and_misses_are_not_errors() {
    let (_, v) = ok(&deployment_doc(), "apps", "v1", "DeploymentList");
    assert_eq!(
        v["$ref"],
        json!("#/definitions/io.k8s.api.apps.v1.DeploymentList")
    );
    for (g, ver, k) in [
        ("apps", "v1", "Nope"),
        ("batch", "v1", "Deployment"),
        ("apps", "v2", "Deployment"),
    ] {
        let s = schema_for_gvk(&deployment_doc(), g, ver, k).expect("miss is Ok");
        assert_eq!(s.status, SchemaStatus::Unavailable);
        assert_eq!(s.reason, Some(SchemaReason::KindNotFound));
        assert!(s.schema_json.is_none());
    }
    assert!(schema_for_gvk(b"{", "apps", "v1", "Deployment").is_err());
    assert!(schema_for_gvk(b"{\"components\":{}}", "apps", "v1", "Deployment").is_ok());
}

#[test]
fn definition_cap_yields_too_large_without_a_schema() {
    let n = MAX_SCHEMA_DEFINITIONS + 88;
    let mut schemas = serde_json::Map::new();
    for i in 0..n {
        let mut node = json!({ "type": "object" });
        if i == 0 {
            node["x-kubernetes-group-version-kind"] = gvk("x.io", "v1", "Chain");
        }
        if i + 1 < n {
            node["properties"] =
                json!({ "next": { "$ref": format!("#/components/schemas/io.x.v1.D{}", i + 1) } });
        }
        schemas.insert(format!("io.x.v1.D{i}"), node);
    }
    let s = schema_for_gvk(&doc(&Value::Object(schemas)), "x.io", "v1", "Chain").expect("Ok");
    assert_eq!(s.status, SchemaStatus::TooLarge);
    assert!(s.schema_json.is_none());
}

#[test]
fn depth_cap_yields_too_large() {
    let mut node = json!({ "type": "string" });
    for _ in 0..100 {
        node = json!({ "type": "object", "properties": { "n": node } });
    }
    node["x-kubernetes-group-version-kind"] = gvk("x.io", "v1", "Deep");
    let s = schema_for_gvk(&doc(&json!({ "io.x.v1.Deep": node })), "x.io", "v1", "Deep").expect("Ok");
    assert_eq!(s.status, SchemaStatus::TooLarge);
}

#[test]
fn output_never_exceeds_the_byte_cap() {
    // Many fat (but individually legal) definitions: the result is either
    // TooLarge or within MAX_SCHEMA_BYTES, never above.
    let fat = "d".repeat(MAX_DESCRIPTION_CHARS);
    let mut props = serde_json::Map::new();
    let mut schemas = serde_json::Map::new();
    for i in 0..400 {
        props.insert(
            format!("p{i}"),
            json!({ "$ref": format!("#/components/schemas/io.x.v1.F{i}") }),
        );
        let mut f = serde_json::Map::new();
        for j in 0..40 {
            f.insert(format!("f{j}"), json!({ "type": "string", "description": fat }));
        }
        schemas.insert(
            format!("io.x.v1.F{i}"),
            json!({ "type": "object", "properties": f }),
        );
    }
    schemas.insert(
        "io.x.v1.Fat".into(),
        json!({ "type": "object", "x-kubernetes-group-version-kind": gvk("x.io", "v1", "Fat"), "properties": props }),
    );
    let s = schema_for_gvk(&doc(&Value::Object(schemas)), "x.io", "v1", "Fat").expect("Ok");
    match s.status {
        SchemaStatus::TooLarge => assert!(s.schema_json.is_none()),
        SchemaStatus::Available => assert!(s.schema_json.unwrap().len() <= MAX_SCHEMA_BYTES),
        SchemaStatus::Unavailable => panic!("unexpected {s:?}"),
    }
}
