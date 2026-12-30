use super::*;
use crate::{db, state::app_db_path};
use serde_json::{json, Value};
use std::fs;

const ID: &str = "local.echo";
const OFFICIAL: &str = "storyweave.manuscript-tidy";

fn manifest(kind: &str) -> Value {
    let mut m = json!({
        "apiVersion": 1, "id": ID, "name": "测试插件", "version": "1.2.3",
        "kind": kind, "commands": [{"id":"run","title":"运行","scopes":["selection"]}]
    });
    if kind == "pipeline" {
        m["commands"][0]["steps"] = json!([{"module": "trim-line-ends"}]);
    }
    m
}

fn start(path: &Path) -> AppState {
    let conn = db::connect(&app_db_path(path)).unwrap();
    db::migrate_app(&conn).unwrap();
    AppState::new(conn, path.to_path_buf())
}

fn write_manifest(path: &Path, m: &Value) {
    fs::write(path, serde_json::to_vec(m).unwrap()).unwrap();
}

fn get(plugins: Vec<PluginInfo>, id: &str) -> PluginInfo {
    plugins
        .into_iter()
        .find(|info| info.manifest.id == id)
        .unwrap()
}

fn list(state: &AppState) -> Vec<PluginInfo> {
    state.plugins.list(&state.app.lock().unwrap()).unwrap()
}

fn set(state: &AppState, id: &str, enabled: bool) -> PluginInfo {
    get(
        state
            .plugins
            .set_enabled(&state.app.lock().unwrap(), id, enabled)
            .unwrap(),
        id,
    )
}

fn remove(state: &AppState, id: &str) -> Result<Vec<PluginInfo>, ApiError> {
    state.plugins.remove(&state.app.lock().unwrap(), id)
}

#[test]
fn import_cancellation_uses_a_success_envelope_with_null_data() {
    let response = crate::error::CommandResult::<Option<Vec<PluginInfo>>>::ok(None);
    assert_eq!(
        serde_json::to_value(response).unwrap(),
        json!({"ok": true, "data": null})
    );
}

#[test]
fn strictly_rejects_bad_manifests() {
    let m = manifest("pipeline");
    let mut invalid = Vec::new();
    for (field, value) in [
        ("apiVersion", json!(2)),
        ("id", json!("../bad/id")),
        ("name", json!(" ")),
        ("version", json!("1.2")),
        ("description", Value::Null),
        ("kind", json!("wasm")),
        ("commands", json!([])),
        ("main", json!("hidden.js")),
    ] {
        let mut bad = m.clone();
        bad[field] = value;
        invalid.push(bad);
    }
    for (field, value) in [
        ("id", json!("")),
        ("title", json!(" ")),
        ("scopes", json!([])),
        ("scopes", json!(["selection", "selection"])),
        ("scopes", json!(["project"])),
        ("prompt", Value::Null),
        ("steps", json!([])),
        ("steps", json!([{"module": "unknown"}])),
        ("steps", json!([{"module": "word-frequency"}])),
        (
            "steps",
            json!([{"module": "trim-line-ends", "path": "/tmp/other"}]),
        ),
    ] {
        let mut bad = m.clone();
        bad["commands"][0][field] = value;
        invalid.push(bad);
    }
    let mut bad = m.clone();
    bad["commands"] = json!([m["commands"][0], m["commands"][0]]);
    invalid.push(bad);
    let mut bad = m.clone();
    bad["commands"][0]["prompt"] = json!("输入词");
    bad["commands"][0]["steps"] =
        json!([{"module": "word-frequency"}, {"module": "trim-line-ends"}]);
    invalid.push(bad);
    let mut bad = m.clone();
    bad["commands"][0].as_object_mut().unwrap().remove("steps");
    invalid.push(bad);
    for steps in [Value::Null, json!([]), m["commands"][0]["steps"].clone()] {
        let mut bad = manifest("javascript");
        bad["commands"][0]["steps"] = steps;
        invalid.push(bad);
    }
    for bad in invalid {
        assert_eq!(
            Manifest::parse_imported(&serde_json::to_vec(&bad).unwrap())
                .unwrap_err()
                .reason,
            Some("PLUGIN_MANIFEST"),
            "{bad}"
        );
    }
    let duplicate = serde_json::to_string(&m).unwrap().replacen(
        "\"apiVersion\":1",
        "\"apiVersion\":2,\"apiVersion\":1",
        1,
    );
    assert!(Manifest::parse_imported(duplicate.as_bytes()).is_err());
    let mut valid = m;
    valid["commands"][0]["prompt"] = json!("输入词");
    valid["commands"][0]["steps"] =
        json!([{"module": "trim-line-ends"}, {"module": "word-frequency"}]);
    assert!(Manifest::parse_imported(&serde_json::to_vec(&valid).unwrap()).is_ok());
}

#[test]
fn management_persists_and_never_implicitly_enables_or_reuses_revisions() {
    let data = tempfile::tempdir().unwrap();
    let source = tempfile::tempdir().unwrap();
    let state = start(data.path());
    let other = start(data.path());
    let path = source.path().join("manifest.json");
    let m = manifest("pipeline");
    write_manifest(&path, &m);

    let official = get(list(&state), OFFICIAL);
    assert!(official.official && official.enabled);
    let official_disabled = set(&state, OFFICIAL, false);
    assert_ne!(official.revision, official_disabled.revision);
    assert!(!get(list(&other), OFFICIAL).enabled);
    assert_ne!(set(&other, OFFICIAL, true).revision, official.revision);
    assert_eq!(
        remove(&state, OFFICIAL).unwrap_err().reason,
        Some("PLUGIN_RESERVED_ID")
    );

    let mut reserved = m.clone();
    for id in [OFFICIAL, "storyweave.new"] {
        reserved["id"] = json!(id);
        write_manifest(&path, &reserved);
        assert_eq!(
            import_file(&state, &path).unwrap_err().reason,
            Some("PLUGIN_RESERVED_ID")
        );
    }
    write_manifest(&path, &m);
    let installed = get(import_file(&state, &path).unwrap(), ID);
    assert!(!installed.enabled && !installed.official);
    assert_eq!(get(list(&other), ID).revision, installed.revision);
    let enabled = set(&other, ID, true);
    assert_ne!(enabled.revision, installed.revision);
    assert_eq!(set(&state, ID, true).revision, enabled.revision);
    let disabled = set(&state, ID, false);
    assert_ne!(disabled.revision, enabled.revision);
    let again = set(&other, ID, true);
    assert_ne!(again.revision, enabled.revision);

    let reinstalled = get(import_file(&state, &path).unwrap(), ID);
    assert!(!reinstalled.enabled);
    assert_ne!(reinstalled.revision, again.revision);
    drop(state);
    let reopened = start(data.path());
    assert_eq!(get(list(&reopened), ID).revision, reinstalled.revision);
    assert!(remove(&reopened, ID)
        .unwrap()
        .iter()
        .all(|info| info.manifest.id != ID));
    assert!(list(&other).iter().all(|info| info.manifest.id != ID));
    assert_ne!(
        get(import_file(&other, &path).unwrap(), ID).revision,
        reinstalled.revision
    );
}

#[test]
fn import_is_bounded_and_an_incomplete_reinstall_keeps_the_old_plugin() {
    let data = tempfile::tempdir().unwrap();
    let source = tempfile::tempdir().unwrap();
    let state = start(data.path());
    let path = source.path().join("manifest.json");
    let js = source.path().join("main.js");
    write_manifest(&path, &manifest("javascript"));
    write_manifest(
        &source.path().join("Manifest.json"),
        &manifest("javascript"),
    );
    assert!(import_file(&state, &source.path().join("Manifest.json")).is_err());
    assert!(import_file(&state, &path).is_err());
    fs::create_dir(&js).unwrap();
    assert!(import_file(&state, &path).is_err());
    fs::remove_dir(&js).unwrap();
    fs::write(&js, [0xff]).unwrap();
    assert!(import_file(&state, &path).is_err());
    fs::write(&js, vec![b' '; import::SCRIPT_MAX as usize + 1]).unwrap();
    assert!(import_file(&state, &path).is_err());
    // 安装不校验语法或执行脚本。
    let poison = "throw new Error('not called during import'); {{{";
    fs::write(&js, poison).unwrap();
    assert!(!get(import_file(&state, &path).unwrap(), ID).enabled);
    let enabled = set(&state, ID, true);
    fs::remove_file(&js).unwrap();
    assert!(import_file(&state, &path).is_err());
    fs::write(&path, vec![b' '; import::MANIFEST_MAX as usize + 1]).unwrap();
    assert!(import_file(&state, &path).is_err());
    assert_eq!(get(list(&state), ID).revision, enabled.revision);

    write_manifest(&path, &manifest("javascript"));
    fs::write(&js, "function run() {}").unwrap();
    let conn = state.app.lock().unwrap();
    conn.execute_batch(
        "CREATE TRIGGER fail_script BEFORE UPDATE ON preferences
         WHEN NEW.key = 'plugins.v1.script.local.echo' BEGIN SELECT RAISE(ABORT, 'disk error'); END;",
    ).unwrap();
    drop(conn);
    assert!(import_file(&state, &path).is_err());
    let conn = state.app.lock().unwrap();
    assert_eq!(state.plugins.script(&conn, ID).unwrap(), poison);
    drop(conn);
    assert_eq!(get(list(&state), ID).revision, enabled.revision);
}

#[cfg(unix)]
#[test]
fn import_rejects_file_symlinks_for_manifest_and_script() {
    use std::os::unix::fs::symlink;
    let data = tempfile::tempdir().unwrap();
    let source = tempfile::tempdir().unwrap();
    let state = start(data.path());
    let path = source.path().join("manifest.json");
    let hidden = source.path().join("other.json");
    write_manifest(&hidden, &manifest("javascript"));
    symlink(hidden, &path).unwrap();
    assert_eq!(
        import_file(&state, &path).unwrap_err().reason,
        Some("PLUGIN_FILE")
    );
    fs::remove_file(&path).unwrap();
    write_manifest(&path, &manifest("javascript"));
    let real_script = source.path().join("other.js");
    fs::write(&real_script, "function run() {}").unwrap();
    symlink(real_script, source.path().join("main.js")).unwrap();
    assert_eq!(
        import_file(&state, &path).unwrap_err().reason,
        Some("PLUGIN_FILE")
    );
}

fn project(state: &AppState, label: &str) -> (String, String) {
    let p = db::create_project(
        &state.app.lock().unwrap(),
        &db::project_dir(&state.data_dir),
        "插件测试",
        "",
    )
    .unwrap();
    state.claim(label, &p.id).unwrap();
    let chapter = state
        .with_owned_project(label, &p.id, |conn| {
            db::create_chapter(
                conn,
                db::ChapterInput {
                    title: Some("一".into()),
                    content: Some("该文本不应交给插件".into()),
                    ..Default::default()
                },
            )
        })
        .unwrap();
    (p.id, chapter.id)
}

fn install_js(state: &AppState, path: &Path, with_prompt: bool) -> String {
    let mut m = manifest("javascript");
    if with_prompt {
        m["commands"][0]["prompt"] = json!("输入");
    }
    write_manifest(path, &m);
    fs::write(path.with_file_name("main.js"), "function run() {}").unwrap();
    import_file(state, path).unwrap();
    set(state, ID, true).revision
}

fn request(project: &str, chapter: &str, revision: &str) -> RunRequest {
    RunRequest {
        project_id: project.into(),
        chapter_id: chapter.into(),
        id: ID.into(),
        revision: revision.into(),
        command_id: "run".into(),
        scope: "selection".into(),
        text: "所选正文".into(),
        value: String::new(),
    }
}

#[test]
fn documented_javascript_example_installs_and_runs_only_when_enabled() {
    let data = tempfile::tempdir().unwrap();
    let state = start(data.path());
    let (project_id, chapter_id) = project(&state, "main");
    let id = "example.paragraph-prefix";
    let installed = get(import_example(&state, id).unwrap(), id);
    assert!(!installed.enabled);

    let make_request = |revision: &str| RunRequest {
        project_id: project_id.clone(),
        chapter_id: chapter_id.clone(),
        id: id.into(),
        revision: revision.into(),
        command_id: "prefix".into(),
        scope: "selection".into(),
        text: "第一段🌙\n\n第二段".into(),
        value: "批注：".into(),
    };
    let disabled = run(&state, "main", make_request(&installed.revision));
    assert_eq!(disabled.err().unwrap().reason, Some("PLUGIN_DISABLED"));
    let enabled = set(&state, id, true);
    let preview = run(&state, "main", make_request(&enabled.revision)).unwrap();
    assert_eq!(preview.kind, "replace");
    assert_eq!(preview.text, "批注：第一段🌙\n\n批注：第二段");

    let disabled = set(&state, id, false);
    let result = run(&state, "main", make_request(&disabled.revision));
    assert_eq!(result.err().unwrap().reason, Some("PLUGIN_DISABLED"));
    remove(&state, id).unwrap();
    assert!(!list(&state).iter().any(|info| info.manifest.id == id));
}

#[test]
fn import_example_accepts_only_packaged_ids_and_preserves_a_users_copy() {
    let data = tempfile::tempdir().unwrap();
    let source = tempfile::tempdir().unwrap();
    let state = start(data.path());
    let id = "example.clean-spacing";
    let installed = get(import_example(&state, id).unwrap(), id);
    assert_eq!(installed.manifest.kind, Kind::Pipeline);
    assert!(!installed.enabled);

    let path = source.path().join("manifest.json");
    let mut edited = manifest("pipeline");
    edited["id"] = json!(id);
    edited["name"] = json!("我的清理步骤");
    write_manifest(&path, &edited);
    import_file(&state, &path).unwrap();
    let enabled = set(&state, id, true);
    let again = get(import_example(&state, id).unwrap(), id);
    assert!(again.enabled);
    assert_eq!(
        serde_json::to_value(&again.manifest).unwrap()["name"],
        "我的清理步骤"
    );
    assert_eq!(again.revision, enabled.revision);
    assert!(import_example(&state, "../manifest.json").is_err());
}

#[test]
fn run_checks_window_chapter_command_scope_revision_and_byte_limits() {
    let data = tempfile::tempdir().unwrap();
    let source = tempfile::tempdir().unwrap();
    let state = start(data.path());
    let (a, chapter) = project(&state, "main");
    let (b, other_chapter) = project(&state, "project-b");
    let path = source.path().join("manifest.json");
    let revision = install_js(&state, &path, false);
    let req = || request(&a, &chapter, &revision);
    let fail = |label, req| {
        run_with(&state, label, req, |_, _, _, _| panic!("未授权，不应执行")).unwrap_err()
    };
    assert_eq!(fail("project-b", req()).reason, Some("PROJECT_IN_USE"));
    assert_eq!(
        fail("main", request(&a, &other_chapter, &revision)).code,
        "NOT_FOUND"
    );
    assert_eq!(
        fail("main", request(&b, &other_chapter, &revision)).reason,
        Some("PROJECT_IN_USE")
    );
    assert_eq!(
        fail("main", request(&a, &chapter, "stale")).reason,
        Some("PLUGIN_REVISION")
    );
    assert_eq!(
        fail(
            "main",
            RunRequest {
                command_id: "other".into(),
                ..req()
            }
        )
        .code,
        "NOT_FOUND"
    );
    assert_eq!(
        fail(
            "main",
            RunRequest {
                scope: "chapter".into(),
                ..req()
            }
        )
        .reason,
        Some("PLUGIN_SCOPE")
    );
    assert_eq!(
        fail(
            "main",
            RunRequest {
                value: "私密信息".into(),
                ..req()
            }
        )
        .reason,
        Some("PLUGIN_VALUE")
    );
    assert_eq!(
        fail(
            "main",
            RunRequest {
                text: "文".repeat(TEXT_MAX / 3 + 1),
                ..req()
            }
        )
        .reason,
        Some("INPUT_TOO_LARGE")
    );
    assert_eq!(
        fail(
            "main",
            RunRequest {
                value: "文".repeat(VALUE_MAX / 3 + 1),
                ..req()
            }
        )
        .reason,
        Some("PARAMETER_TOO_LARGE")
    );
    assert_eq!(
        fail(
            "main",
            RunRequest {
                id: OFFICIAL.into(),
                ..req()
            }
        )
        .reason,
        Some("PLUGIN_KIND")
    );
    let disabled = set(&state, ID, false);
    assert_eq!(
        fail("main", request(&a, &chapter, &disabled.revision)).reason,
        Some("PLUGIN_DISABLED")
    );

    let revision = install_js(&state, &path, true);
    let req = || RunRequest {
        value: "明确输入".into(),
        ..request(&a, &chapter, &revision)
    };
    let result = run_with(&state, "main", req(), |script, text, scope, value| {
        assert_eq!(script, "function run() {}");
        assert_eq!((text, scope, value), ("所选正文", "selection", "明确输入"));
        Ok(RunResult {
            kind: "replace",
            text: "结果".into(),
        })
    })
    .unwrap();
    assert_eq!(result.text, "结果");
    let overflow = run_with(&state, "main", req(), |_, _, _, _| {
        Ok(RunResult {
            kind: "report",
            text: "文".repeat(TEXT_MAX / 3 + 1),
        })
    })
    .unwrap_err();
    assert_eq!(overflow.reason, Some("OUTPUT_TOO_LARGE"));
}

#[test]
fn run_rechecks_permissions_after_unlocked_execution() {
    let data = tempfile::tempdir().unwrap();
    let source = tempfile::tempdir().unwrap();
    let state = start(data.path());
    let other = start(data.path());
    let (a, chapter) = project(&state, "main");
    let (b, _) = project(&state, "project-b");
    state.release("project-b").unwrap();
    let path = source.path().join("manifest.json");
    let revision = install_js(&state, &path, false);
    let output = || {
        Ok(RunResult {
            kind: "report",
            text: "不应返回的结果".into(),
        })
    };

    let stale = run_with(
        &state,
        "main",
        request(&a, &chapter, &revision),
        |_, _, _, _| {
            // 应用库操作甚至可以经同一个 AppState 在执行期间完成。
            set(&state, ID, false);
            set(&other, ID, true);
            output()
        },
    )
    .unwrap_err();
    assert_eq!(stale.reason, Some("PLUGIN_REVISION"));
    let revision = get(list(&state), ID).revision;
    let switched = run_with(
        &state,
        "main",
        request(&a, &chapter, &revision),
        |_, _, _, _| {
            state.claim("main", &b).unwrap();
            state.claim("main", &a).unwrap();
            output()
        },
    )
    .unwrap_err();
    assert_eq!(switched.reason, Some("PROJECT_CHANGED"));
    let handed_off = run_with(
        &state,
        "main",
        request(&a, &chapter, &revision),
        |_, _, _, _| {
            state.release("main").unwrap();
            state.claim("project-b", &a).unwrap();
            output()
        },
    )
    .unwrap_err();
    assert_eq!(handed_off.reason, Some("PROJECT_IN_USE"));
    let deleted = run_with(
        &state,
        "project-b",
        request(&a, &chapter, &revision),
        |_, _, _, _| {
            state
                .with_owned_project("project-b", &a, |conn| db::delete_chapter(conn, &chapter))
                .unwrap();
            output()
        },
    )
    .unwrap_err();
    assert_eq!(deleted.code, "NOT_FOUND");
}
