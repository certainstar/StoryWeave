use super::*;
use rusqlite::Connection;
use std::fs;

fn version(conn: &Connection) -> i64 {
    conn.query_row("SELECT MAX(version) FROM schema_migrations", [], |row| {
        row.get(0)
    })
    .unwrap()
}

fn legacy(conn: &Connection, version: i64) {
    // 直接构造旧版表结构，避免 Windows 的 CRLF 或 SQL 缩进影响测试。
    conn.execute_batch(include_str!("schema.sql")).unwrap();
    conn.execute_batch(
        "ALTER TABLE characters DROP COLUMN birth_date;
         ALTER TABLE chapters DROP COLUMN story_date;
         ALTER TABLE scenes DROP COLUMN story_date;
         DROP TABLE studio;",
    )
    .unwrap();
    conn.execute("INSERT INTO schema_migrations VALUES (?1,'old')", [version])
        .unwrap();
    conn.execute_batch(
        "INSERT INTO characters (id,name,created_at,updated_at) VALUES ('p','甲','a','b');
         INSERT INTO chapters (id,title,content,sort_order,created_at,updated_at)
           VALUES ('c','章','**原文**',1,'a','b');
         INSERT INTO chapter_characters VALUES ('c','p');
         INSERT INTO scenes (id,chapter_id,title,story_time,sort_order,created_at,updated_at)
           VALUES ('s','c','场','永宁三年',1,'a','b');",
    )
    .unwrap();
}

#[test]
fn upgrade_backs_up_before_any_change_and_is_idempotent() {
    let root = std::env::temp_dir().join(support::new_id());
    fs::create_dir_all(project_dir(&root)).unwrap();
    let conn = connect(&project_dir(&root).join("test.sqlite")).unwrap();
    legacy(&conn, 3);
    let dir = backup_dir(&root, "test");
    fs::write(root.join("backups"), b"blocked").unwrap();
    assert_eq!(migrate(&conn).unwrap_err().code, "BACKUP_ERROR");
    assert_eq!(version(&conn), 3);
    fs::remove_file(root.join("backups")).unwrap();
    migrate(&conn).unwrap();
    migrate(&conn).unwrap();
    assert_eq!(version(&conn), 5);
    assert_eq!(list_characters(&conn).unwrap()[0].birth_date, None);
    assert_eq!(list_chapters(&conn).unwrap()[0].story_date, None);
    assert_eq!(list_scenes(&conn, "c").unwrap()[0].story_date, None);
    let snapshots = list_snapshots(&dir);
    assert_eq!(snapshots.len(), 1);
    let old = stage_snapshot(&dir, &snapshots[0].snapshot_at).unwrap();
    assert_eq!(version(&old), 3);
    assert!(!old.table_exists(None, "studio").unwrap());
    assert!(old.prepare("SELECT birth_date FROM characters").is_err());
    assert!(old.prepare("SELECT story_date FROM chapters").is_err());
    assert!(old.prepare("SELECT story_date FROM scenes").is_err());
    let content: String = old
        .query_row("SELECT content FROM chapters", [], |r| r.get(0))
        .unwrap();
    assert_eq!(content, "**原文**");
    drop(old);
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn v4_upgrade_requires_a_backup_and_never_replaces_studio_rows_on_reopen() {
    let root = std::env::temp_dir().join(support::new_id());
    fs::create_dir_all(project_dir(&root)).unwrap();
    let conn = connect(&project_dir(&root).join("v4.sqlite")).unwrap();
    conn.execute_batch(include_str!("schema.sql")).unwrap();
    conn.execute_batch(
        "DROP TABLE studio;
         INSERT INTO schema_migrations VALUES (4,'old');
         INSERT INTO chapters (id,title,content,story_date,sort_order,created_at,updated_at)
           VALUES ('c','章','原文','2026',1,'a','b');",
    )
    .unwrap();
    fs::write(root.join("backups"), b"blocked").unwrap();
    assert_eq!(migrate(&conn).unwrap_err().code, "BACKUP_ERROR");
    assert_eq!(version(&conn), 4);
    assert!(!conn.table_exists(None, "studio").unwrap());
    fs::remove_file(root.join("backups")).unwrap();
    migrate(&conn).unwrap();
    assert!(studio::list(&conn).unwrap().is_empty());
    studio::put(&conn, "settings", "workspace", r#"{"views":[]}"#).unwrap();
    migrate(&conn).unwrap();
    assert_eq!(version(&conn), 5);
    assert_eq!(studio::list(&conn).unwrap().len(), 1);
    let dir = backup_dir(&root, "v4");
    let backups = list_snapshots(&dir);
    assert_eq!(backups.len(), 1);
    assert!(backups[0].snapshot_at.contains("-pre-v5-"));
    let old = stage_snapshot(&dir, &backups[0].snapshot_at).unwrap();
    assert_eq!(version(&old), 4);
    assert!(!old.table_exists(None, "studio").unwrap());
    for db in [&old, &conn] {
        let chapter = &list_chapters(db).unwrap()[0];
        assert_eq!(chapter.content, "原文");
        assert_eq!(chapter.story_date.as_deref(), Some("2026"));
    }
    drop(old);
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn upgrade_from_v2_preserves_links_and_free_text() {
    let conn = Connection::open_in_memory().unwrap();
    legacy(&conn, 2);
    migrate(&conn).unwrap();
    let chapter = &list_chapters(&conn).unwrap()[0];
    assert_eq!(chapter.character_ids, ["p"]);
    assert_eq!(chapter.content, "**原文**");
    assert_eq!(
        list_scenes(&conn, "c").unwrap()[0].story_time.as_deref(),
        Some("永宁三年")
    );
    delete_chapter(&conn, "c").unwrap();
    assert_eq!(
        conn.query_row("SELECT COUNT(*) FROM scenes", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn dates_validate_round_trip_and_clear_independently() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    let person = create_character(
        &conn,
        CharacterInput {
            name: Some("甲".into()),
            birth_date: Some("2000-02-29".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let chapter = create_chapter(
        &conn,
        ChapterInput {
            title: Some("章".into()),
            story_date: Some("2024".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let scene = create_scene(
        &conn,
        SceneInput {
            chapter_id: Some(chapter.id.clone()),
            title: Some("场".into()),
            story_time: Some("永宁三年".into()),
            story_date: Some("2025-01-01".into()),
            ..Default::default()
        },
    )
    .unwrap();
    for bad in ["1900-02-29", "0000", "2024-2-01", "2024-12", "永宁三年"] {
        let input = CharacterInput {
            birth_date: Some(bad.into()),
            ..Default::default()
        };
        assert_eq!(
            update_character(&conn, &person.id, input)
                .unwrap_err()
                .reason,
            Some("INVALID_DATE")
        );
    }
    assert_eq!(
        list_characters(&conn).unwrap()[0].birth_date.as_deref(),
        Some("2000-02-29")
    );
    assert_eq!(
        list_chapters(&conn).unwrap()[0].story_date.as_deref(),
        Some("2024")
    );
    assert_eq!(
        list_scenes(&conn, &chapter.id).unwrap()[0]
            .story_date
            .as_deref(),
        Some("2025-01-01")
    );
    let kept = update_chapter(&conn, &chapter.id, ChapterInput::default()).unwrap();
    assert_eq!(kept.story_date, chapter.story_date);
    let p = update_character(
        &conn,
        &person.id,
        CharacterInput {
            birth_date: Some("".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let c = update_chapter(
        &conn,
        &chapter.id,
        ChapterInput {
            story_date: Some("".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let s = update_scene(
        &conn,
        &scene.id,
        SceneInput {
            story_date: Some("".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        (p.birth_date, c.story_date, s.story_date),
        (None, None, None)
    );
    assert_eq!(s.story_time, scene.story_time);
}
