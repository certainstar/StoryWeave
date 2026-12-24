use super::*;
use std::path::PathBuf;

struct Fixture {
    dir: PathBuf,
    app: Connection,
    source: ProjectSummary,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

impl Fixture {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("storyweave-test-{}", Ulid::new()));
        let app = Connection::open_in_memory().unwrap();
        db::migrate_app(&app).unwrap();
        let source = db::create_project(&app, &db::project_dir(&dir), "长夜", "项目简介").unwrap();
        let conn = db::connect(Path::new(&source.path)).unwrap();
        conn.execute_batch(r#"
            INSERT INTO characters (id,name,aliases_json,role,appearance,personality,goal,background,notes,status,birth_date,created_at,updated_at)
            VALUES ('a','甲','["阿甲","一"]','主角','白衣','慎重','归乡','渔民','人物笔记','失联','1992-02-29','2026-01-01T00:00:00Z','2026-01-02T00:00:00Z'),
                   ('b','乙','[]','','','','','','','在场',NULL,'2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');
            INSERT INTO relations VALUES ('r','a','b','师友','关系描述',0,'多年','2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');
            INSERT INTO events VALUES ('e','分别','河畔','甲子冬',9,'2026-01-01T00:00:00Z','2026-01-02T00:00:00Z'),
                                      ('f','相逢','河中',NULL,3,'2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');
            INSERT INTO event_participants VALUES ('e','b','见证者'),('e','a','当事人');
            INSERT INTO story_arcs VALUES ('t','归途','成长','故事线',5,'2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');
            INSERT INTO arc_events VALUES ('t','f',8),('t','e',2);
            INSERT INTO chapters (id,title,status,summary,content,sort_order,story_date,created_at,updated_at)
            VALUES ('c','第一章','定稿','章摘要','# 标题

**原文** & ''引号'' 🌙  ',7,'2020','2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');
            INSERT INTO chapter_characters VALUES ('c','a');
            INSERT INTO chapter_events VALUES ('c','e');
            INSERT INTO scenes (id,chapter_id,title,summary,story_time,sort_order,story_date,created_at,updated_at)
            VALUES ('s','c','场景','雨','入夜',4,'2020-02-29','2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');
            INSERT INTO notes (id,title,content,tags_json,sort_order,created_at,updated_at)
            VALUES ('n','提纲','笔记正文','["草记","世界观"]',12,'2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');
            INSERT INTO project_vocab VALUES ('character_status','失联',-3),('chapter_status','定稿',-1),
                ('relation_types','师友',-4),('relation_spans','多年',-2),('arc_kinds','成长',-5),
                ('arc_kinds','未使用的词条',-9);
            UPDATE graph_layouts SET viewport_json='{"x":10,"y":-1,"zoom":1.25}',
                nodes_json='{"a":{"x":-20.5,"y":7},"b":{"x":9,"y":0}}';
        "#).unwrap();
        Self { dir, app, source }
    }

    fn export(&self) -> Vec<u8> {
        export(&db::connect(Path::new(&self.source.path)).unwrap()).unwrap()
    }

    fn unchanged(&self, before: &[u8]) {
        assert_eq!(fs::read(&self.source.path).unwrap(), before);
        let projects = db::list_projects(&self.app).unwrap();
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].id, self.source.id);
        assert_eq!(projects[0].name, self.source.name);
        assert_eq!(fs::read_dir(db::project_dir(&self.dir)).unwrap().count(), 1);
    }
}

#[test]
fn round_trip_keeps_content_links_order_vocab_and_layout_without_local_state() {
    let fixture = Fixture::new();
    let before = fs::read(&fixture.source.path).unwrap();
    let bytes = fixture.export();
    let text = std::str::from_utf8(&bytes).unwrap();
    for forbidden in [
        &fixture.source.id[..],
        &fixture.source.path,
        "preferences",
        "last_opened_at",
        "schema_migrations",
    ] {
        assert!(!text.contains(forbidden));
    }
    assert_eq!(
        preview(&bytes).unwrap(),
        json!({
            "name":"长夜", "characters":2, "chapters":1, "events":2, "relations":1,
            "arcs":1, "notes":1, "scenes":1
        })
    );
    fixture.unchanged(&before);

    let mut expected: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(
        expected["chapters"][0]["content"],
        "# 标题\n\n**原文** & '引号' 🌙  "
    );
    assert_eq!(expected["characters"][0]["birth_date"], "1992-02-29");
    assert_eq!(expected["scenes"][0]["story_date"], "2020-02-29");
    assert_eq!(expected["chapters"][0]["story_date"], "2020");
    assert_eq!(expected["relations"][0]["is_directional"], false);
    assert_eq!(expected["vocab"].as_array().unwrap().len(), 6);
    for name in ["长夜（导入）", "长夜（导入 2）"] {
        let new = import(&fixture.app, &fixture.dir, &bytes).unwrap();
        assert_eq!(new.name, name);
        assert_ne!(new.id, fixture.source.id);
        assert_ne!(new.path, fixture.source.path);
        assert_eq!(
            db::get_project(&fixture.app, &new.id).unwrap().path,
            new.path
        );
        let conn = db::connect(Path::new(&new.path)).unwrap();
        let id: String = conn
            .query_row("SELECT id FROM project_meta", [], |r| r.get(0))
            .unwrap();
        assert_eq!(id, new.id);
        expected["project"]["name"] = name.into();
        assert_eq!(
            serde_json::from_slice::<Value>(&export(&conn).unwrap()).unwrap(),
            expected
        );
        assert_eq!(db::list_arcs(&conn).unwrap()[0].event_ids, ["e", "f"]);
        assert_eq!(db::list_events(&conn).unwrap()[0].id, "f");
        assert_eq!(db::get_layout(&conn).unwrap().nodes["a"].x, -20.5);
        assert_eq!(db::list_notes(&conn).unwrap()[0].tags, ["草记", "世界观"]);
    }
    assert_eq!(db::list_projects(&fixture.app).unwrap().len(), 3);
    assert_eq!(fs::read(&fixture.source.path).unwrap(), before);
}

#[test]
fn old_dates_absent_or_null_and_stale_layout_cache_are_supported() {
    let fixture = Fixture::new();
    let conn = db::connect(Path::new(&fixture.source.path)).unwrap();
    conn.execute_batch(
        "
        ALTER TABLE characters DROP COLUMN birth_date;
        ALTER TABLE scenes DROP COLUMN story_date;
        UPDATE chapters SET story_date='';
        DELETE FROM characters WHERE id='b';
    ",
    )
    .unwrap();
    let before = fs::read(&fixture.source.path).unwrap();
    let mut doc: Value = serde_json::from_slice(&export(&conn).unwrap()).unwrap();
    assert_eq!(doc["layouts"][0]["nodes"], json!({"a":{"x":-20.5,"y":7}}));
    assert!(db::get_layout(&conn).unwrap().nodes.contains_key("b"));
    for (key, date) in [
        ("characters", "birth_date"),
        ("scenes", "story_date"),
        ("chapters", "story_date"),
    ] {
        assert_eq!(
            doc[key][0].as_object_mut().unwrap().remove(date),
            Some(Value::Null)
        );
    }
    let app = Connection::open_in_memory().unwrap();
    db::migrate_app(&app).unwrap();
    let new = import(&app, &fixture.dir, &serde_json::to_vec(&doc).unwrap()).unwrap();
    assert_eq!(new.name, "长夜");
    let copy = db::connect(Path::new(&new.path)).unwrap();
    assert_eq!(export(&copy).unwrap(), export(&conn).unwrap());
    assert_eq!(fs::read(&fixture.source.path).unwrap(), before);
}

#[test]
fn rejects_truncated_oversize_unknown_and_duplicate_fields() {
    let fixture = Fixture::new();
    let before = fs::read(&fixture.source.path).unwrap();
    let bytes = fixture.export();
    let duplicate = String::from_utf8(bytes.clone()).unwrap().replacen(
        "\"version\":1",
        "\"version\":2,\"version\":1",
        1,
    );
    let oversized = vec![0; MAX_BYTES as usize + 1];
    assert_eq!(preview(&oversized).unwrap_err(), format::TOO_LARGE);
    for bad in [
        &bytes[..bytes.len() - 1],
        b"",
        b"[]",
        b"{}",
        &[0xff],
        duplicate.as_bytes(),
        &oversized,
    ] {
        assert!(preview(bad).is_err());
        assert!(import(&fixture.app, &fixture.dir, bad).is_err());
    }
    fixture.unchanged(&before);
}

#[test]
fn preview_and_import_enforce_the_same_schema_and_all_foreign_keys() {
    let fixture = Fixture::new();
    let before = fs::read(&fixture.source.path).unwrap();
    let doc: Value = serde_json::from_slice(&fixture.export()).unwrap();
    let reject = |bad: &Value| {
        let bytes = serde_json::to_vec(bad).unwrap();
        assert!(preview(&bytes).is_err(), "{bad}");
        assert!(import(&fixture.app, &fixture.dir, &bytes).is_err());
    };
    for (pointer, value) in [
        ("/format", json!("other")),
        ("/version", json!(2)),
        ("/version", json!("1")),
        ("/project/name", json!("  ")),
        ("/characters/0/name", json!(" ")),
        ("/characters/0/id", json!("../a")),
        ("/characters/0/aliases", json!([true])),
        ("/characters/0/status", json!("")),
        ("/characters/0/birth_date", json!("1900-02-29")),
        ("/chapters/0/story_date", json!("2020-2-01")),
        ("/scenes/0/story_date", json!("2020-02")),
        ("/chapters/0/story_date", json!("0000")),
        ("/scenes/0/story_date", json!("三年")),
        ("/events/0/created_at", json!("yesterday")),
        ("/notes/0/id", json!("a")),
        ("/scenes/0/chapter_id", json!("e")),
        ("/events/0/sort_order", json!(1.5)),
        ("/events/0/story_time", json!({})),
        ("/chapters/0/content", Value::Null),
        ("/notes/0/tags", json!("[]")),
        ("/notes", json!({})),
        ("/layouts/0/viewport/zoom", json!(0)),
        ("/layouts/0/nodes/a/x", json!("1")),
        ("/layouts/0/nodes", json!({"unknown":{"x":0,"y":0}})),
        ("/relations/0/is_directional", json!(1)),
        ("/relations/0/source_id", json!("b")),
        ("/relations/0/source_id", json!("missing")),
        ("/relations/0/target_id", json!("missing")),
        ("/event_participants/0/event_id", json!("missing")),
        ("/event_participants/0/character_id", json!("missing")),
        ("/arc_events/0/arc_id", json!("missing")),
        ("/arc_events/0/event_id", json!("missing")),
        ("/chapter_characters/0/chapter_id", json!("missing")),
        ("/chapter_characters/0/character_id", json!("missing")),
        ("/chapter_events/0/chapter_id", json!("missing")),
        ("/chapter_events/0/event_id", json!("missing")),
        ("/scenes/0/chapter_id", json!("missing")),
        ("/vocab/0/category", json!("unknown")),
        ("/vocab/0/label", json!("12345678901234567")),
    ] {
        let mut bad = doc.clone();
        *bad.pointer_mut(pointer).unwrap() = value;
        reject(&bad);
    }
    for table in TABLES {
        let mut bad = doc.clone();
        let rows = bad[table.key].as_array_mut().unwrap();
        rows.push(rows[0].clone());
        reject(&bad);
    }
    for pointer in ["", "/project", "/notes/0", "/layouts/0/nodes/a"] {
        let mut bad = doc.clone();
        bad.pointer_mut(pointer).unwrap()["path"] = json!("../original.sqlite");
        reject(&bad);
    }
    let mut bad = doc;
    bad["events"][0]
        .as_object_mut()
        .unwrap()
        .remove("story_time");
    reject(&bad);
    fixture.unchanged(&before);
}

#[test]
fn target_collision_and_mid_transaction_failure_leave_no_files() {
    let fixture = Fixture::new();
    let before = fs::read(&fixture.source.path).unwrap();
    let mut doc = format::parse(&fixture.export()).unwrap();

    // 强制生成与原库完全相同的目标名，验证文件系统层面也不会覆盖。
    let collision = fixture.source.id.parse::<Ulid>().unwrap();
    assert!(create_and_register(&fixture.app, &fixture.dir, &doc, collision).is_err());
    fixture.unchanged(&before);

    // 绕过预检强制触发最后一张表的主键冲突，覆盖真实的临时库写入失败路径。
    let rows = doc["vocab"].as_array_mut().unwrap();
    rows.push(rows[0].clone());
    assert!(create_and_register(&fixture.app, &fixture.dir, &doc, Ulid::new()).is_err());
    fixture.unchanged(&before);
}

#[test]
fn app_registration_failure_removes_published_file_and_staging() {
    let fixture = Fixture::new();
    let before = fs::read(&fixture.source.path).unwrap();
    let bytes = fixture.export();
    fixture
        .app
        .execute_batch(
            "
        CREATE TRIGGER fail_registration BEFORE INSERT ON projects
        BEGIN SELECT RAISE(ABORT, '模拟登记失败'); END;
    ",
        )
        .unwrap();
    assert!(import(&fixture.app, &fixture.dir, &bytes).is_err());
    fixture.unchanged(&before);
    fixture
        .app
        .execute_batch("DROP TRIGGER fail_registration")
        .unwrap();
    assert_eq!(
        import(&fixture.app, &fixture.dir, &bytes).unwrap().name,
        "长夜（导入）"
    );
}
