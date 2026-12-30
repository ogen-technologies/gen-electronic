use gen_adapters::local_assistant::{LocalEndpoint, answer_schema, decode_http, parse_answer};
use serde_json::json;
#[test]
fn assistant_endpoint_is_loopback_only_without_dns_redirects_or_url_credentials() {
    for url in [
        "http://127.0.0.1:8080",
        "http://localhost:1234/",
        "http://[::1]:8080",
    ] {
        assert!(LocalEndpoint::parse(url).is_ok(), "{url}");
    }
    for url in [
        "https://example.com",
        "http://192.168.1.1:8080",
        "http://0.0.0.0:8080",
        "http://localhost.evil:8080",
        "http://127.0.0.1:8080/v1",
        "http://user:pw@127.0.0.1:8080",
        "http://127.0.0.1:8080\r\nHost: remote",
        "http://127.0.0.1:0",
    ] {
        assert!(LocalEndpoint::parse(url).is_err(), "{url}");
    }
}
#[test]
fn local_http_parser_checks_complete_lengths_chunking_and_size_budgets() {
    let body = b"{\"choices\":[]}";
    let response = format!(
        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}",
        body.len(),
        std::str::from_utf8(body).unwrap()
    );
    for i in 0..response.len() {
        assert!(
            decode_http(&response.as_bytes()[..i], false)
                .unwrap()
                .is_none()
        );
    }
    assert_eq!(
        decode_http(response.as_bytes(), true).unwrap(),
        Some(json!({"choices":[]}))
    );
    let chunked =
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"a\"\r\n3\r\n:1}\r\n0\r\n\r\n";
    assert_eq!(
        decode_http(chunked.as_bytes(), false).unwrap(),
        Some(json!({"a":1}))
    );
    for response in [
        "HTTP/1.1 302 Found\r\nLocation: https://remote.test\r\n\r\n",
        "HTTP/1.1 200 OK\r\nContent-Length: 99999999\r\n\r\n",
        "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nContent-Length: 2\r\n\r\n{}",
        "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nTransfer-Encoding: chunked\r\n\r\n{}",
    ] {
        assert!(decode_http(response.as_bytes(), true).is_err());
    }
}
#[test]
fn model_response_must_be_complete_data_and_may_not_invoke_tools() {
    let answer=json!({"summary":"Adapter R1","commands":[{"type":"setParameter","id":"load","key":"resistance","value":24}]}).to_string();
    let valid = json!({"choices":[{"finish_reason":"stop","message":{"content":answer}}]});
    assert_eq!(parse_answer(&valid).unwrap().commands.len(), 1);
    let mut truncated = valid.clone();
    truncated["choices"][0]["finish_reason"] = "length".into();
    assert!(parse_answer(&truncated).is_err());
    let mut tool = valid.clone();
    tool["choices"][0]["message"]["tool_calls"] = json!([{"function":{"name":"shell"}}]);
    assert!(parse_answer(&tool).is_err());
    let malicious = json!({"choices":[{"finish_reason":"stop","message":{"content":"{\"summary\":\"bad\",\"commands\":[{\"type\":\"shell\",\"command\":\"anything\"}]}"}}]});
    assert!(parse_answer(&malicious).is_err());
    let schema = answer_schema().unwrap();
    assert!(schema["$defs"]["ProjectCommand"].is_object());
    assert!(schema["$defs"]["SimulationSettings"].is_object());
    assert!(schema["$defs"].get("ToolResult").is_none());
}

#[test]
fn catalog_context_is_bounded_and_keeps_actual_project_and_relevant_parts() {
    let catalog = gen_domain::catalog::builtin_catalog();
    let p = gen_domain::generator::demo(&catalog);
    let context = gen_adapters::local_assistant::build_context(
        "ajouter une TVS 24 V au moteur",
        &p,
        &catalog,
    );
    assert_eq!(
        context["project"]["components"],
        serde_json::to_value(&p.components).unwrap()
    );
    assert_eq!(
        context["project"]["nets"],
        serde_json::to_value(&p.nets).unwrap()
    );
    assert!(context["project"].get("definitions").is_none());
    assert!(context["project"].get("traces").is_none());
    assert_eq!(context["project"]["firmware"]["complete"], false);
    assert!(context["catalogDetails"].as_array().unwrap().len() <= 20);
    assert!(
        context["catalogDetails"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["id"] == "tvs-24v")
    );
    // Undetailed references cannot be used; listing them only distracts the model.
    assert!(context.get("catalogIndex").is_none());
    assert!(context.to_string().len() < 64_000);
}
