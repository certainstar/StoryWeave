use super::*;
use crate::models::{EventParticipant, NodePos, Viewport};
use std::sync::Barrier;
use std::thread;

struct Workspace(PathBuf);

impl Workspace {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(ulid::Ulid::new().to_string());
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn start(&self) -> AppState {
        let conn = db::connect(&app_db_path(&self.0)).unwrap();
        db::migrate_app(&conn).unwrap();
        AppState::new(conn, self.0.clone())
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn create(state: &AppState) -> String {
    db::create_project(
        &state.app.lock().unwrap(),
        &db::project_dir(&state.data_dir),
        "同名小说",
        "",
    )
    .unwrap()
    .id
}

fn write(state: &AppState, id: &str, title: &str) {
    state
        .with_project(id, |conn| {
            db::create_note(
                conn,
                db::NoteInput {
                    title: Some(title.into()),
                    ..Default::default()
                },
            )
        })
        .unwrap();
}

fn titles(state: &AppState, id: &str) -> Vec<String> {
    state
        .with_project(id, db::list_notes)
        .unwrap()
        .into_iter()
        .map(|n| n.title)
        .collect()
}

#[test]
fn claim_switch_and_delete_are_exclusive() {
    let root = Workspace::new();
    let state = root.start();
    let a = create(&state);
    let b = create(&state);
    assert!(state.with_project(&a, db::list_notes).is_err());
    let start = Barrier::new(2);
    let claim = |label| {
        start.wait();
        state.claim(label, &a).unwrap()
    };
    let (left, right) = thread::scope(|s| {
        let left = s.spawn(|| claim("left"));
        let right = claim("right");
        (left.join().unwrap(), right)
    });
    let owner = state.owner(&a).unwrap();
    let other = if owner == "left" { "right" } else { "left" };
    assert_eq!(left.is_none(), owner == "left");
    assert_eq!(right.is_none(), owner == "right");
    assert_eq!(left.or(right), Some(owner.clone()));
    assert_eq!(state.claim(&owner, &a).unwrap(), None);
    state.claim(other, &b).unwrap();
    assert_eq!(state.claim(other, &a).unwrap(), Some(owner.clone()));
    assert!(state.claim(other, "missing").is_err());
    state.check_owner(other, &b).unwrap();
    assert!(state.check_owner(other, &a).is_err());
    assert!(state.with_owned_project(other, &a, db::list_notes).is_err());
    assert_eq!(
        state.delete(other, &a).unwrap_err().reason,
        Some("PROJECT_IN_USE")
    );
    state.release(&owner).unwrap();
    state.release(&owner).unwrap();
    state.claim(other, &a).unwrap();
    assert!(state.owner(&b).is_none());
    assert!(state.with_project(&b, db::list_notes).is_err());
    state.delete(other, &b).unwrap();
    state.check_owner(other, &a).unwrap();
    state.delete(other, &a).unwrap();
    assert!(state.owner(&a).is_none());
    assert!(state.claim("new", &a).is_err());
}

#[test]
fn same_name_projects_allow_parallel_writes_and_reopen_independently() {
    let root = Workspace::new();
    let state = root.start();
    let a = create(&state);
    let b = create(&state);
    state.claim("left", &a).unwrap();
    state.claim("right", &b).unwrap();
    for n in 0..2 {
        write(&state, &a, &format!("左{n}"));
        write(&state, &b, &format!("右{n}"));
    }
    let barrier = Barrier::new(2);
    let edit = |label: &str, id: &str, prefix: &str| {
        state
            .with_owned_project(label, id, |conn| {
                // 两个回调必须可以同时进入，回调中还可以按锁序更新应用库。
                barrier.wait();
                let app = state.app.lock().unwrap();
                db::update_project(&app, conn, id, None, Some(prefix))
            })
            .unwrap();
        for n in 2..10 {
            write(&state, id, &format!("{prefix}{n}"));
        }
    };
    thread::scope(|s| {
        s.spawn(|| edit("left", &a, "左"));
        s.spawn(|| edit("right", &b, "右"));
    });
    state.release("left").unwrap();
    write(&state, &b, "右10");
    state.release("right").unwrap();
    db::mark_clean(&state.app.lock().unwrap()).unwrap();
    drop(state);
    let state = root.start();
    assert!(state.take_previous_clean().unwrap());
    for (id, prefix, count) in [(&b, "右", 11), (&a, "左", 10)] {
        state.claim("reopened", id).unwrap();
        assert_eq!(
            titles(&state, id),
            (0..count)
                .map(|n| format!("{prefix}{n}"))
                .collect::<Vec<_>>()
        );
        assert_eq!(
            db::get_project(&state.app.lock().unwrap(), id)
                .unwrap()
                .description,
            prefix
        );
    }
}

#[test]
fn snapshots_validate_project_identity_and_preserve_other_windows() {
    let root = Workspace::new();
    let state = root.start();
    let a = create(&state);
    let b = create(&state);
    state.claim("left", &a).unwrap();
    state.claim("right", &b).unwrap();
    write(&state, &a, "初稿");
    write(&state, &b, "另一部");
    let first = state.create_backup(&a).unwrap();
    state.create_backup(&b).unwrap();
    write(&state, &a, "续写");
    let second = state.create_backup(&a).unwrap();
    assert_ne!(first.snapshot_at, second.snapshot_at);
    assert_eq!(state.list_backups(&a).unwrap().len(), 2);
    assert_eq!(state.list_backups(&b).unwrap().len(), 1);
    assert!(state
        .restore_backup("right", &a, &first.snapshot_at)
        .is_err());
    let dir = db::backup_dir(&root.0, &a);
    state
        .with_project(&b, |c| db::backup_to(c, &dir.join("wrong.sqlite")))
        .unwrap();
    fs::write(dir.join("broken.sqlite"), b"broken").unwrap();
    for stamp in ["wrong", "broken", "../other"] {
        assert_eq!(
            state.restore_backup("left", &a, stamp).unwrap_err().code,
            "BACKUP_ERROR"
        );
    }
    assert_eq!(titles(&state, &a), ["初稿", "续写"]);
    state
        .restore_backup("left", &a, &first.snapshot_at)
        .unwrap();
    state.check_owner("left", &a).unwrap();
    assert_eq!(titles(&state, &a), ["初稿"]);
    state.release("left").unwrap();
    state
        .restore_backup("startup", &a, &second.snapshot_at)
        .unwrap();
    assert!(state.owner(&a).is_none());
    state.check_owner("right", &b).unwrap();
    assert_eq!(titles(&state, &b), ["另一部"]);
    state.claim("startup", &a).unwrap();
    assert_eq!(titles(&state, &a), ["初稿", "续写"]);
    for _ in 0..12 {
        let snapshot = state.create_backup(&b).unwrap();
        assert_eq!(
            state.list_backups(&b).unwrap()[0].snapshot_at,
            snapshot.snapshot_at
        );
    }
    assert_eq!(state.list_backups(&b).unwrap().len(), 10);
    assert!(Path::new(&first.path).is_file());
}

#[test]
fn preview_is_read_only_window_scoped_and_rechecked_before_restore() {
    let root = Workspace::new();
    let state = root.start();
    let id = create(&state);
    state.claim("editor", &id).unwrap();
    state
        .with_project(&id, |db| {
            db.execute_batch(
                "INSERT INTO chapters(id,title,content,sort_order,created_at,updated_at)
            VALUES ('a','起','旧 稿',1,'',''), ('b','承','',2,'','');",
            )
            .unwrap();
            Ok(())
        })
        .unwrap();
    let stamp = state.create_backup(&id).unwrap().snapshot_at;
    state
        .with_project(&id, |db| {
            db.execute_batch(
                "UPDATE chapters SET content='后来',sort_order=3 WHERE id='a';
                          DELETE FROM chapters WHERE id='b';",
            )
            .unwrap();
            Ok(())
        })
        .unwrap();
    write(&state, &id, "批注");
    assert!(state.preview_backup("other", &id, &stamp).is_err());
    let preview = state.preview_backup("editor", &id, &stamp).unwrap();
    let dto = serde_json::to_value(&preview).unwrap();
    assert_eq!(dto["matchesLatest"], false);
    assert!(dto["current"]["savedAt"].is_string());
    assert_eq!(dto["target"]["chapters"][0]["words"], 2);
    assert!(!dto.to_string().contains("旧 稿"));
    assert_eq!(dto["changes"]["chapters"]["modified"][0], "a");
    assert_eq!(dto["changes"]["chapters"]["added"][0], "b");
    assert_eq!(
        dto["changes"]["notes"]["removed"].as_array().unwrap().len(),
        1
    );
    let read = |chapter| state.preview_chapter("editor", &id, &stamp, &preview.token, chapter);
    let pair = read("a").unwrap();
    assert_eq!(pair.current.as_deref(), Some("后来"));
    assert_eq!(pair.target.as_deref(), Some("旧 稿"));
    let blank = read("b").unwrap();
    assert_eq!(blank.current, None);
    assert_eq!(blank.target.as_deref(), Some(""));
    assert_eq!(state.list_backups(&id).unwrap().len(), 1);
    write(&state, &id, "预览后修改");
    assert!(read("a").is_err());
    assert!(state
        .restore_checked("editor", &id, &stamp, Some(&preview.token))
        .is_err());
    assert_eq!(state.list_backups(&id).unwrap().len(), 1);
    assert_eq!(titles(&state, &id).len(), 2);
    let current = state.preview_backup("editor", &id, &stamp).unwrap();
    state.close_preview("editor", &id, &current.token).unwrap();
    assert!(state
        .preview_chapter("editor", &id, &stamp, &current.token, "a")
        .is_err());
    let restored = state
        .restore_checked("editor", &id, &stamp, Some(&current.token))
        .unwrap();
    let undo = state
        .preview_backup("editor", &id, &restored.before_snapshot_at)
        .unwrap();
    assert_eq!(
        serde_json::to_value(undo).unwrap()["current"]["savedAt"],
        dto["target"]["savedAt"]
    );
}

#[test]
fn legacy_preview_keeps_unknown_save_time_and_rejects_replaced_file() {
    let root = Workspace::new();
    let state = root.start();
    let id = create(&state);
    state.claim("editor", &id).unwrap();
    let stamp = "20250101T100000Z";
    let path = db::backup_dir(&root.0, &id).join(format!("{stamp}.sqlite"));
    state
        .with_project(&id, |conn| db::backup_to(conn, &path))
        .unwrap();
    {
        let old = Connection::open(&path).unwrap();
        old.execute_batch(
            "DROP TABLE content_clock; DELETE FROM schema_migrations WHERE version=5;",
        )
        .unwrap();
    }
    let preview = state.preview_backup("editor", &id, stamp).unwrap();
    let data = serde_json::to_value(&preview).unwrap();
    assert!(data["target"]["savedAt"].is_null());
    assert_eq!(state.list_backups(&id).unwrap().len(), 1);
    // 暂存库迁移不回写旧文件。即使时间标识相同，换掉内容也不能沿用确认。
    let old = Connection::open(&path).unwrap();
    assert!(old.prepare("SELECT * FROM content_clock").is_err());
    old.execute_batch(
        "DROP TRIGGER clock_project_meta_UPDATE; UPDATE project_meta SET name='另一版';",
    )
    .unwrap();
    drop(old);
    let failure = state
        .restore_checked("editor", &id, stamp, Some(&preview.token))
        .unwrap_err();
    assert_eq!(failure.reason, Some("STALE_PREVIEW"));
    assert_eq!(state.list_backups(&id).unwrap().len(), 1);
}

#[test]
fn incremental_snapshots_share_blocks_and_survive_pruning_and_corruption() {
    let root = Workspace::new();
    let state = root.start();
    let id = create(&state);
    state.claim("editor", &id).unwrap();
    let dir = db::backup_dir(&root.0, &id);
    state
        .with_project(&id, |c| {
            c.execute_batch("CREATE TABLE payload AS SELECT randomblob(1048576) AS bytes;")
                .unwrap();
            db::backup_to(c, &dir.join("20200101T000000Z.sqlite"))
        })
        .unwrap();
    let first = state.create_backup(&id).unwrap();
    let pack = Connection::open(&first.path).unwrap();
    let counts = || {
        pack.query_row(
            "SELECT count(*), sum(length(data)), (SELECT count(*) FROM entries) FROM blocks",
            [],
            |r| {
                Ok((
                    r.get::<_, usize>(0)?,
                    r.get::<_, usize>(1)?,
                    r.get::<_, usize>(2)?,
                ))
            },
        )
        .unwrap()
    };
    let initial = counts();
    let legacy = state
        .preview_backup("editor", &id, "20200101T000000Z")
        .unwrap();
    assert_eq!(serde_json::to_value(legacy).unwrap()["matchesLatest"], true);
    state.create_backup(&id).unwrap();
    assert_eq!(counts(), initial);
    write(&state, &id, "改动");
    state.create_backup(&id).unwrap();
    let changed = counts();
    assert!(changed.0 > initial.0 && changed.1 - initial.1 < 128 * 1024);
    println!(
        "首份压缩块 {} B，新增笔记后增加 {} B",
        initial.1,
        changed.1 - initial.1
    );
    state
        .restore_backup("editor", &id, "20200101T000000Z")
        .unwrap();
    assert!(titles(&state, &id).is_empty());
    for i in 0..12 {
        write(&state, &id, &format!("第{i}条"));
        state.create_backup(&id).unwrap();
    }
    let snapshots = state.list_backups(&id).unwrap();
    assert_eq!(snapshots.len(), 10);
    assert!(!dir.join("20200101T000000Z.sqlite").exists());
    assert_eq!(
        pack.query_row(
            "SELECT count(*) FROM blocks WHERE hash NOT IN (SELECT hash FROM entries)",
            [],
            |r| r.get::<_, usize>(0)
        )
        .unwrap(),
        0
    );
    let oldest = &snapshots[9].snapshot_at;
    let preview = state.preview_backup("editor", &id, oldest).unwrap();
    let restored = state
        .restore_checked("editor", &id, oldest, Some(&preview.token))
        .unwrap();
    assert_eq!(titles(&state, &id).len(), 3);
    let after = state.list_backups(&id).unwrap();
    assert_eq!(after.len(), 10);
    assert_eq!(after[0].snapshot_at, restored.before_snapshot_at);
    assert!(after[0].snapshot_at.starts_with("before-"));
    assert!(db::latest_snapshot(&dir).is_none());
    state
        .restore_backup("editor", &id, &restored.before_snapshot_at)
        .unwrap();
    assert_eq!(titles(&state, &id).len(), 12);
    pack.execute(
        "UPDATE blocks SET data=x'00' WHERE hash IN (SELECT hash FROM entries WHERE pos=0)",
        [],
    )
    .unwrap();
    assert!(state
        .restore_backup("editor", &id, &snapshots[0].snapshot_at)
        .is_err());
    assert_eq!(titles(&state, &id).len(), 12);
}

#[test]
fn failed_snapshot_commit_preserves_existing_versions_and_wal_content() {
    let root = Workspace::new();
    let state = root.start();
    let id = create(&state);
    state.claim("editor", &id).unwrap();
    state
        .with_project(&id, |conn| {
            conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;")
                .unwrap();
            Ok(())
        })
        .unwrap();
    write(&state, &id, "只在 WAL 中");
    let first = state.create_backup(&id).unwrap();
    let pack = Connection::open(&first.path).unwrap();
    let blocks = || {
        pack.query_row("SELECT count(*) FROM blocks", [], |r| r.get::<_, i64>(0))
            .unwrap()
    };
    let original = blocks();
    pack.execute_batch(
        "CREATE TRIGGER fail_snapshot BEFORE INSERT ON snapshots
         BEGIN SELECT RAISE(ABORT, 'test abort'); END;",
    )
    .unwrap();
    write(&state, &id, "不应留下未提交的块");
    assert_eq!(state.create_backup(&id).unwrap_err().code, "BACKUP_ERROR");
    assert_eq!(blocks(), original);
    assert_eq!(state.list_backups(&id).unwrap().len(), 1);
    assert!(state
        .restore_backup("editor", &id, &first.snapshot_at)
        .is_err());
    assert_eq!(titles(&state, &id).len(), 2);
    assert_eq!(state.list_backups(&id).unwrap().len(), 1);
    pack.execute_batch("DROP TRIGGER fail_snapshot").unwrap();
    state
        .restore_backup("editor", &id, &first.snapshot_at)
        .unwrap();
    assert_eq!(titles(&state, &id), ["只在 WAL 中"]);
}

#[test]
fn workspace_creation_is_atomic_and_settings_are_project_local() {
    let root = Workspace::new();
    let state = root.start();
    let dir = db::project_dir(&root.0);
    let create_with = |views: &[String]| {
        db::create_project_with_views(&state.app.lock().unwrap(), &dir, "工作台", "", Some(views))
    };
    assert!(create_with(&["unknown".into()]).is_err());
    assert!(db::list_projects(&state.app.lock().unwrap())
        .unwrap()
        .is_empty());
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
    let a = create_with(&["overview".into(), "world".into()])
        .unwrap()
        .id;
    let b = create(&state);
    state.claim("left", &a).unwrap();
    state.claim("right", &b).unwrap();
    let settings = |conn: &Connection| db::studio::get(conn, "settings", "workspace");
    assert_eq!(
        state
            .with_owned_project("left", &a, settings)
            .unwrap()
            .unwrap(),
        r#"{"views":["overview","world"]}"#
    );
    assert!(state.with_owned_project("right", &a, settings).is_err());
    assert_eq!(
        state.with_owned_project("right", &b, settings).unwrap(),
        None
    );
}

#[test]
fn studio_snapshots_round_trip_and_failed_restore_does_not_overwrite() {
    let root = Workspace::new();
    let state = root.start();
    let id = create(&state);
    state.claim("editor", &id).unwrap();
    state
        .with_project(&id, db::studio::tests::populate)
        .unwrap();
    let export = || {
        state
            .with_project(&id, |conn| Ok(crate::transfer::export(conn).unwrap()))
            .unwrap()
    };
    let before = export();
    let snapshot = state.create_backup(&id).unwrap();
    state
        .with_project(&id, |conn| db::studio::delete(conn, "map", "m"))
        .unwrap();
    assert_ne!(export(), before);
    state
        .restore_backup("editor", &id, &snapshot.snapshot_at)
        .unwrap();
    assert_eq!(export(), before);
    // 用旧版独立文件模拟损坏的底图与缺表；不能直接改共享快照库。
    let legacy = db::backup_dir(&root.0, &id).join("20200101T000000Z.sqlite");
    state
        .with_project(&id, |c| db::backup_to(c, &legacy))
        .unwrap();
    let copy = db::connect(&legacy).unwrap();
    copy.execute("UPDATE studio SET data='{}' WHERE kind='asset'", [])
        .unwrap();
    assert!(state
        .restore_backup("editor", &id, "20200101T000000Z")
        .is_err());
    assert_eq!(export(), before);
    copy.execute_batch("DROP TABLE studio").unwrap();
    assert!(state
        .restore_backup("editor", &id, "20200101T000000Z")
        .is_err());
    assert_eq!(export(), before);
    // 未升级的旧快照只在临时库上迁移，原快照保持原版本。
    copy.execute_batch("DELETE FROM schema_migrations WHERE version=5;")
        .unwrap();
    state
        .restore_backup("editor", &id, "20200101T000000Z")
        .unwrap();
    assert!(!copy.table_exists(None, "studio").unwrap());
    assert!(state
        .with_project(&id, db::studio::list)
        .unwrap()
        .is_empty());
}

#[test]
fn recovery_only_offers_projects_open_at_crash_once_each() {
    let root = Workspace::new();
    let state = root.start();
    let a = create(&state);
    let b = create(&state);
    let closed = create(&state);
    for (label, id) in [("one", &a), ("two", &b), ("closed", &closed)] {
        state.claim(label, id).unwrap();
        state.create_backup(id).unwrap();
    }
    state.release("closed").unwrap();
    drop(state);
    let state = root.start();
    let next = || {
        state
            .recovery(state.take_previous_clean().unwrap())
            .unwrap()
    };
    let mut ids = [next().project_id.unwrap(), next().project_id.unwrap()];
    ids.sort();
    let mut expected = [a, b];
    expected.sort();
    assert_eq!(ids, expected);
    assert!(!next().needed);
}

#[test]
fn kr2_full_story_survives_close_and_restart() {
    let root = Workspace::new();
    let state = root.start();
    let id = create(&state);
    state.claim("editor", &id).unwrap();
    let body = "# 渡口\n\n他留下了一封**没有署名**的信。\n";
    let (a, b, arrival, departure) = state
        .with_project(&id, |conn| {
            let character = |name: &str| {
                db::create_character(
                    conn,
                    db::CharacterInput {
                        name: Some(name.into()),
                        background: Some("摆渡人".into()),
                        ..Default::default()
                    },
                )
            };
            let a = character("甲")?.id;
            let b = character("乙")?.id;
            db::create_relation(
                conn,
                db::RelationInput {
                    source_id: Some(a.clone()),
                    target_id: Some(b.clone()),
                    r#type: Some("同门".into()),
                    ..Default::default()
                },
            )?;
            db::save_layout(
                conn,
                Viewport {
                    x: 12.0,
                    y: -2.0,
                    zoom: 1.25,
                },
                [(a.clone(), NodePos { x: -30.0, y: 88.5 })].into(),
            )?;
            let event = |title: &str| {
                db::create_event(
                    conn,
                    db::EventInput {
                        title: Some(title.into()),
                        participants: Some(vec![EventParticipant {
                            character_id: a.clone(),
                            role: "在场".into(),
                        }]),
                        ..Default::default()
                    },
                )
            };
            let departure = event("离开")?.id;
            let arrival = event("抵达")?.id;
            db::reorder_events(conn, &[arrival.clone(), departure.clone()])?;
            let chapter = db::create_chapter(
                conn,
                db::ChapterInput {
                    title: Some("第一章".into()),
                    ..Default::default()
                },
            )?;
            db::update_chapter(
                conn,
                &chapter.id,
                db::ChapterInput {
                    content: Some(body.into()),
                    character_ids: Some(vec![a.clone()]),
                    event_ids: Some(vec![arrival.clone()]),
                    ..Default::default()
                },
            )?;
            Ok((a, b, arrival, departure))
        })
        .unwrap();
    state.release("editor").unwrap();
    db::mark_clean(&state.app.lock().unwrap()).unwrap();
    drop(state);
    let state = root.start();
    state.claim("new", &id).unwrap();
    state
        .with_project(&id, |conn| {
            let people = db::list_characters(conn)?;
            assert_eq!(people.len(), 2);
            let person = people.iter().find(|p| p.id == a).unwrap();
            assert_eq!(person.name, "甲");
            assert_eq!(person.background, "摆渡人");
            let relations = db::list_relations(conn)?;
            assert_eq!(relations[0].source_id, a);
            assert_eq!(relations[0].target_id, b);
            assert_eq!(relations[0].r#type, "同门");
            let layout = db::get_layout(conn)?;
            assert_eq!(layout.viewport.zoom, 1.25);
            assert_eq!((layout.nodes[&a].x, layout.nodes[&a].y), (-30.0, 88.5));
            let events = db::list_events(conn)?;
            assert_eq!(events[0].id, arrival);
            assert_eq!(events[1].id, departure);
            assert_eq!(events[0].participants[0].character_id, a);
            let chapters = db::list_chapters(conn)?;
            assert_eq!(chapters[0].content, body);
            assert_eq!(chapters[0].character_ids, [a]);
            assert_eq!(chapters[0].event_ids, [arrival]);
            Ok(())
        })
        .unwrap();
}
