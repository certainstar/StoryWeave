use super::*;
use serde_json::{json, to_value};

const ECHO: &str = "function run({ text }) { return { kind: 'replace', text }; }";

fn evaluate(script: &str, text: &str, scope: &str, value: &str) -> Result<RunResult, ApiError> {
    // 每个测试有独立计数器，不会被并行运行的计时用例抢占名额。
    run_with_slots(&AtomicUsize::new(0), script, text, scope, value)
}

fn rejects(script: &str, reason: &str) {
    let error = evaluate(script, "", "selection", "").unwrap_err();
    assert_eq!(error.code, "PLUGIN_RUNTIME_ERROR");
    assert_eq!(error.reason, Some(reason));
}

#[test]
fn serializes_text_scope_and_option_without_interpreting_text() {
    let script = r#"
        function run({ text, scope, options }) {
            return { text: `${text}|${scope}|${options.value}🌟`, kind: "replace" };
        }
    "#;
    let input = "中文😀\0${not_js()}\n\"";
    let result = run(script, input, "selection", "繁體🧵").unwrap();
    assert_eq!(
        to_value(result).unwrap(),
        json!({ "kind": "replace", "text": format!("{input}|selection|繁體🧵🌟") })
    );
    let result = evaluate(
        "function run() { return { kind: 'report', text: '' }; }",
        "",
        "chapter",
        "",
    )
    .unwrap();
    assert_eq!(
        to_value(result).unwrap(),
        json!({ "kind": "report", "text": "" })
    );
}

#[test]
fn applies_size_limits_in_utf8_bytes() {
    let boundary_input = "🧵".repeat(MAX_TEXT_BYTES / 4);
    let boundary_value = "😀".repeat(MAX_PARAMETER_BYTES / 4);
    let boundary_script = format!("{ECHO}{}", " ".repeat(MAX_SCRIPT_BYTES - ECHO.len()));

    let result = evaluate(
        &boundary_script,
        &boundary_input,
        "chapter",
        &boundary_value,
    )
    .unwrap();
    assert_eq!(result.text, boundary_input);
    for (script, text, scope, value, reason) in [
        (
            format!("{boundary_script} "),
            String::new(),
            "chapter",
            String::new(),
            "SCRIPT_TOO_LARGE",
        ),
        (
            ECHO.into(),
            format!("{boundary_input} "),
            "chapter",
            String::new(),
            "INPUT_TOO_LARGE",
        ),
        (
            ECHO.into(),
            String::new(),
            "chapter",
            format!("{boundary_value} "),
            "PARAMETER_TOO_LARGE",
        ),
    ] {
        let error = evaluate(&script, &text, scope, &value).unwrap_err();
        assert_eq!(error.code, "VALIDATION_ERROR");
        assert_eq!(error.reason, Some(reason));
    }

    rejects(
        "function run() { return { kind: 'report', text: '😄'.repeat(131073) }; }",
        "OUTPUT_TOO_LARGE",
    );
}

#[test]
fn rejects_missing_entry_async_and_nonconforming_results() {
    rejects("const otherFunction = () => null;", "MISSING_RUN");
    rejects("const run = 1;", "MISSING_RUN");
    rejects(
        "async function run() { return {kind: 'replace', text: ''}; }",
        "ASYNC_RESULT",
    );
    rejects(
        "function run() { return Promise.resolve('ok'); }",
        "ASYNC_RESULT",
    );
    for expression in [
        "undefined",
        "null",
        "'report'",
        "Object.assign([], {kind: 'report', text: ''})",
        "{kind: 'ignore', text: 'ok'}",
        "{kind: 'report'}",
        "{kind: 'report', text: 10}",
        "{kind: 'report', text: new String('boxed')}",
        "{kind: new String('report'), text: ''}",
        "{kind: 'report', text: { toString() { return 'coerced'; } }}",
        "{kind: 'report', text: '', extra: true}",
        "{kind: 'report', text: '', [Symbol()]: true}",
        "Object.create({kind: 'report', text: 'inherited'})",
        "new Proxy({kind: 'report', text: ''}, {})",
        r#"{kind: 'report', text: '\ud800'}"#,
    ] {
        rejects(
            &format!("function run() {{ return ({expression}); }}"),
            "INVALID_RESULT",
        );
    }
}

#[test]
fn keeps_errors_free_of_plugin_source_input_and_output() {
    const SCRIPT_SECRET: &str = "SCRIPT_PRIVATE_MARKER";
    const TEXT_SECRET: &str = "TEXT_PRIVATE_MARKER";
    const VALUE_SECRET: &str = "VALUE_PRIVATE_MARKER";
    for script in [
        format!("function ({SCRIPT_SECRET}"),
        format!("throw new Error('{SCRIPT_SECRET}');"),
        format!("function run({{text, options}}) {{ throw text + options.value + '{SCRIPT_SECRET}'; }}"),
        format!("function run() {{ return {{kind: 'report', get text() {{ throw '{SCRIPT_SECRET}'; }}}}; }}"),
    ] {
        let error = evaluate(&script, TEXT_SECRET, "chapter", VALUE_SECRET).unwrap_err();
        assert_eq!(error.reason, Some("EXECUTION_FAILED"));
        let encoded = serde_json::to_string(&error).unwrap();
        for secret in [SCRIPT_SECRET, TEXT_SECRET, VALUE_SECRET] {
            assert!(!encoded.contains(secret), "{encoded}");
        }
    }
}

#[test]
fn interrupts_top_level_entry_and_result_property_reads() {
    for script in [
        "while (true) {}",
        "function run() { while (true) {} }",
        "Object.defineProperty(globalThis, 'run', { get() { while (true) {} } });",
        "function run() { return {get kind() { while (true) {} }, text: ''}; }",
        "function run() { return {kind: 'report', get text() { while (true) {} }}; }",
    ] {
        let start = Instant::now();
        rejects(script, "TIMEOUT");
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    // 返回值由 Rust 重建，JavaScript 的序列化钩子不会执行。
    let result = evaluate(
        "Object.prototype.toJSON = () => { while (true) {} };
         function run() { return {kind: 'report', text: 'ok'}; }",
        "",
        "chapter",
        "",
    )
    .unwrap();
    assert_eq!(
        to_value(result).unwrap(),
        json!({"kind": "report", "text": "ok"})
    );
}

#[test]
fn limits_heap_and_stack() {
    rejects(
        "function run() {
            const buffer = new Uint8Array(32 * 1024 * 1024);
            return { kind: 'report', text: String(buffer.byteLength) };
        }",
        "EXECUTION_FAILED",
    );
    rejects(
        "function run() {
            function recurse() { return 1 + recurse(); }
            return { kind: 'report', text: String(recurse()) };
        }",
        "EXECUTION_FAILED",
    );
}

#[test]
fn provides_no_host_globals_modules_or_previous_context() {
    let result = evaluate(
        r#"
            globalThis.previousRunMarker = 'run-local';
            function run() {
                const names = [
                    'fetch', 'XMLHttpRequest', 'WebSocket', 'require', 'module', 'process',
                    'Deno', 'Bun', 'std', 'os', 'readFile', 'loadScript', 'Worker',
                    '__TAURI__', '__TAURI_INTERNALS__', 'window', 'document', 'WebAssembly',
                    'SharedArrayBuffer', 'Atomics'
                ];
                return { kind: 'report', text: names.filter(name => name in globalThis).join(',') };
            }
        "#,
        "",
        "chapter",
        "",
    )
    .unwrap();
    assert!(
        result.text.is_empty(),
        "unexpected globals: {}",
        result.text
    );
    rejects(
        "import * as os from 'os'; function run() {}",
        "EXECUTION_FAILED",
    );
    rejects("function run() { return import('std'); }", "ASYNC_RESULT");
    let result = evaluate(
        "function run() {
            return {kind: 'report', text: typeof previousRunMarker};
        }",
        "",
        "chapter",
        "",
    )
    .unwrap();
    assert_eq!(result.text, "undefined");
}

#[test]
fn refuses_to_queue_and_releases_slots_after_failure() {
    let slots = AtomicUsize::new(0);
    let permits = (0..MAX_CONCURRENT_RUNS)
        .map(|_| RunSlot::acquire(&slots).unwrap())
        .collect::<Vec<_>>();
    std::thread::scope(|scope| {
        scope.spawn(|| {
            let error = run_with_slots(&slots, ECHO, "", "chapter", "").unwrap_err();
            assert_eq!(error.reason, Some("BUSY"));
        });
    });
    drop(permits);
    let error = run_with_slots(&slots, "throw 1;", "", "chapter", "").unwrap_err();
    assert_eq!(error.reason, Some("EXECUTION_FAILED"));
    let result = run_with_slots(&slots, ECHO, "恢复", "chapter", "").unwrap();
    assert_eq!(result.text, "恢复");
    assert_eq!(slots.load(Ordering::Relaxed), 0);
}
