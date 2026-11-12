//! CS-08a security-review hardening (finding M1): credentials embedded in URL
//! userinfo and secret-ish env/annotation NAMES missed by the shared fragment
//! list must never reach the Inspector DTO.

use k8s_openapi::api::core::v1::Pod;
use k8x_kube::describe::{EnvSource, describe_of};
use serde_json::{Value, json};

const PW: &str = "S3cr3tPw-CS08A";

fn pod_from(v: Value) -> Pod {
    serde_json::from_value(v).expect("valid pod fixture")
}

fn pod() -> Pod {
    pod_from(json!({
        "metadata": {
            "name": "api-0",
            "namespace": "web",
            "annotations": {
                "ci.example/build-url": format!("https://bot:{PW}@git.example.com/org/repo"),
                "plain.example/url": "https://git.example.com/org/repo"
            },
            "labels": { "app": "api" }
        },
        "spec": {
            "containers": [{
                "name": "app",
                "image": "example/app:1",
                "env": [
                    { "name": "DATABASE_URL", "value": format!("postgres://app:{PW}@db:5432/app") },
                    { "name": "REDIS_URL", "value": format!("redis://:{PW}@redis:6379/0") },
                    { "name": "SENTRY_DSN", "value": format!("https://{PW}@o1.ingest.example.io/1") },
                    { "name": "DB_PASS", "value": PW },
                    { "name": "DB_PWD", "value": PW },
                    { "name": "JWT", "value": PW },
                    { "name": "STRIPE_KEY", "value": PW },
                    { "name": "SIGNING_KEY", "value": PW },
                    { "name": "UPSTREAM", "value": "https://api.example.com/v1?x=1" },
                    { "name": "LOG_LEVEL", "value": "debug" }
                ]
            }]
        }
    }))
}

fn env_value(d: &k8x_kube::describe::PodDescribe, name: &str) -> String {
    match d.containers[0]
        .env
        .iter()
        .find(|e| e.name == name)
        .map(|e| e.from.clone())
    {
        Some(EnvSource::Value { value, .. }) => value,
        other => panic!("{name}: expected literal value, got {other:?}"),
    }
}

#[test]
fn credentials_never_reach_the_describe_dto() {
    let d = describe_of(&pod());
    let json = serde_json::to_string(&d).expect("serialize");
    assert!(!json.contains(PW), "a credential reached the DTO: {json}");
}

#[test]
fn url_userinfo_is_masked_but_the_rest_of_the_url_is_kept() {
    let d = describe_of(&pod());
    let db = env_value(&d, "DATABASE_URL");
    assert!(db.starts_with("postgres://"), "{db}");
    assert!(db.contains("@db:5432/app"), "host/path kept: {db}");
    assert!(!db.contains(PW), "{db}");
    let ann = d
        .annotations
        .iter()
        .find(|kv| kv.key == "ci.example/build-url")
        .map(|kv| kv.value.clone())
        .unwrap_or_default();
    assert!(ann.contains("@git.example.com/org/repo"), "{ann}");
    assert!(!ann.contains(PW), "{ann}");
}

#[test]
fn urls_without_userinfo_and_plain_values_are_unchanged() {
    let d = describe_of(&pod());
    assert_eq!(env_value(&d, "UPSTREAM"), "https://api.example.com/v1?x=1");
    assert_eq!(env_value(&d, "LOG_LEVEL"), "debug");
    let plain = d
        .annotations
        .iter()
        .find(|kv| kv.key == "plain.example/url")
        .map(|kv| kv.value.clone());
    assert_eq!(plain.as_deref(), Some("https://git.example.com/org/repo"));
}

#[test]
fn secretish_env_names_are_redacted() {
    let d = describe_of(&pod());
    for name in ["DB_PASS", "DB_PWD", "JWT", "STRIPE_KEY", "SIGNING_KEY"] {
        match d.containers[0]
            .env
            .iter()
            .find(|e| e.name == name)
            .map(|e| e.from.clone())
        {
            Some(EnvSource::Value { redacted, .. }) => assert!(redacted, "{name} must be redacted"),
            other => panic!("{name}: {other:?}"),
        }
    }
}

#[test]
fn userinfo_with_slash_query_or_hash_is_still_masked() {
    let pod = pod_from(json!({
        "metadata": { "name": "api-1", "namespace": "web" },
        "spec": { "containers": [{
            "name": "app",
            "image": "example/app:1",
            "env": [
                { "name": "REGISTRY", "value": format!("https://bot:ab/cd+{PW}==@registry.example.com/app") },
                { "name": "MIRROR", "value": format!("https://bot:x?{PW}#y@mirror.example.com") }
            ]
        }]}
    }));
    let d = describe_of(&pod);
    let json = serde_json::to_string(&d).expect("serialize");
    assert!(!json.contains(PW), "credential leaked: {json}");
    assert!(!json.contains("bot:ab"), "userinfo prefix leaked: {json}");
    assert!(
        json.contains("@registry.example.com/app"),
        "host/path kept: {json}"
    );
}
