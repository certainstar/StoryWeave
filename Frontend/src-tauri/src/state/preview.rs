//! 对比只返回每条资料的变化和章节目录。正文按章读，底图不离开本机数据库。
use super::{verify_project, AppState};
use crate::{db, error::ApiError};
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::Path};

type Records = BTreeMap<String, BTreeMap<String, [u8; 32]>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Chapter {
    id: String,
    title: String,
    sort_order: i64,
    words: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Version {
    name: String,
    saved_at: Option<String>,
    chapters: Vec<Chapter>,
    #[serde(skip)]
    revision: i64,
    #[serde(skip)]
    records: Records,
}

#[derive(Default, Serialize)]
struct Changes {
    added: Vec<String>,
    removed: Vec<String>,
    modified: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    project_id: String,
    snapshot_at: String,
    pub(super) token: String,
    current: Version,
    target: Version,
    latest_at: Option<String>,
    matches_latest: Option<bool>,
    changes: BTreeMap<String, Changes>,
}

#[derive(Serialize)]
pub struct ChapterPair {
    pub current: Option<String>,
    pub target: Option<String>,
}

// 一个打开的项目最多保留一个临时库，翻章时不用反复解压整套地图。
pub(super) struct Reader {
    token: String,
    stamp: String,
    revision: i64,
    target: Connection,
}

pub(super) fn stage(dir: &Path, id: &str, stamp: &str) -> Result<Connection, ApiError> {
    let staged = db::stage_snapshot(dir, stamp)?;
    verify_project(&staged, id)?;
    db::migrate(&staged).map_err(|_| ApiError::backup())?;
    let check: String = staged
        .query_row("PRAGMA quick_check", [], |r| r.get(0))
        .map_err(|_| ApiError::backup())?;
    if check != "ok" {
        return Err(ApiError::backup());
    }
    db::studio::validate_snapshot(&staged).map_err(|_| ApiError::backup())?;
    Ok(staged)
}

fn clock(db: &Connection) -> rusqlite::Result<(Option<String>, i64)> {
    db.query_row(
        "SELECT saved_at, revision FROM content_clock WHERE id=1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
}

// 按稳定 ID 比对业务字段，不把 updated_at 变化计作修改；关联和顺序属于所属记录。
fn version(db: &Connection) -> rusqlite::Result<Version> {
    let (saved_at, revision) = clock(db)?;
    let name = db.query_row("SELECT name FROM project_meta", [], |r| r.get(0))?;
    let mut records = Records::new();
    let mut chapters = Vec::new();
    for (kind, sql) in [
        ("project", "SELECT id, json_array(name,description) FROM project_meta"),
        ("characters", "SELECT id, json_array(name,aliases_json,birth_date,role,appearance,personality,goal,background,notes,status) FROM characters"),
        ("relations", "SELECT id, json_array(source_id,target_id,type,description,is_directional,span) FROM relations"),
        ("events", "SELECT id, json_array(title,description,story_time,sort_order) FROM events"),
        ("arcs", "SELECT id, json_array(title,kind,summary,sort_order) FROM story_arcs"),
        ("chapters", "SELECT id, json_array(title,status,summary,story_date,sort_order),title,sort_order,content FROM chapters ORDER BY sort_order,id"),
        ("scenes", "SELECT id, json_array(chapter_id,title,summary,story_time,story_date,sort_order) FROM scenes"),
        ("notes", "SELECT id, json_array(title,content,tags_json,sort_order) FROM notes"),
        ("layout", "SELECT id, json_array(viewport_json,nodes_json) FROM graph_layouts"),
        ("vocab", "SELECT json_array(category,label),json_array(sort_order) FROM project_vocab"),
        ("studio", "SELECT id,data,kind FROM studio"),
    ] {
        let mut stmt = db.prepare(sql)?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let mut hash = Sha256::new();
            hash.update(row.get_ref(1)?.as_bytes()?);
            if kind == "chapters" {
                let text = row.get_ref(4)?.as_str()?;
                hash.update(text.as_bytes());
                chapters.push(Chapter {
                    id: id.clone(), title: row.get(2)?, sort_order: row.get(3)?,
                    words: text.chars().filter(|c| !c.is_whitespace() && *c != '\u{feff}').count(),
                });
            }
            let group = if kind == "studio" { row.get(2)? } else { kind.to_string() };
            records.entry(group).or_default().insert(id, hash.finalize().into());
        }
    }
    for (kind, sql) in [
        ("events", "SELECT event_id,json_array(character_id,role) FROM event_participants ORDER BY event_id,character_id"),
        ("arcs", "SELECT arc_id,json_array(event_id,sort_order) FROM arc_events ORDER BY arc_id,event_id"),
        ("chapters", "SELECT chapter_id,json_array('character',character_id) FROM chapter_characters ORDER BY chapter_id,character_id"),
        ("chapters", "SELECT chapter_id,json_array('event',event_id) FROM chapter_events ORDER BY chapter_id,event_id"),
    ] {
        let mut stmt = db.prepare(sql)?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let id = row.get_ref(0)?.as_str()?;
            let digest = records.get_mut(kind).and_then(|group| group.get_mut(id))
                .ok_or(rusqlite::Error::InvalidQuery)?;
            *digest = Sha256::new().chain_update(*digest)
                .chain_update(row.get_ref(1)?.as_bytes()?).finalize().into();
        }
    }
    Ok(Version {
        name,
        saved_at,
        revision,
        chapters,
        records,
    })
}

fn changes(current: &Records, target: &Records) -> BTreeMap<String, Changes> {
    let mut result = BTreeMap::<String, Changes>::new();
    for (kind, entries) in current {
        for (id, hash) in entries {
            match target.get(kind).and_then(|rows| rows.get(id)) {
                None => result
                    .entry(kind.clone())
                    .or_default()
                    .removed
                    .push(id.clone()),
                Some(other) if other != hash => result
                    .entry(kind.clone())
                    .or_default()
                    .modified
                    .push(id.clone()),
                _ => (),
            }
        }
    }
    for (kind, entries) in target {
        for id in entries.keys() {
            if !current.get(kind).is_some_and(|rows| rows.contains_key(id)) {
                result
                    .entry(kind.clone())
                    .or_default()
                    .added
                    .push(id.clone());
            }
        }
    }
    result
}

fn token(id: &str, stamp: &str, current: &Version, target: &Version) -> Result<String, ApiError> {
    // 版本号防止同秒保存或先改再撤销；摘要还能识别被替换的旧版独立文件。
    let mut hash = Sha256::new();
    serde_json::to_writer(
        &mut hash,
        &(
            id,
            stamp,
            current.revision,
            &current.saved_at,
            &current.records,
            target.revision,
            &target.saved_at,
            &target.records,
        ),
    )
    .map_err(|_| ApiError::backup())?;
    Ok(format!("{:x}", hash.finalize()))
}

fn stale() -> ApiError {
    ApiError::validation("STALE_PREVIEW", "项目或快照已变化，请刷新对比后再恢复。")
}

pub(super) fn verify_token(
    id: &str,
    stamp: &str,
    current: &Connection,
    target: &Connection,
    expected: &str,
) -> Result<(), ApiError> {
    let current = version(current).map_err(|_| ApiError::backup())?;
    let target = version(target).map_err(|_| ApiError::backup())?;
    if token(id, stamp, &current, &target)? != expected {
        return Err(stale());
    }
    Ok(())
}

impl AppState {
    pub fn close_preview(&self, label: &str, id: &str, token: &str) -> Result<(), ApiError> {
        let projects = self.projects.read().map_err(|_| ApiError::storage())?;
        projects.check_available(label, id)?;
        if let Some(project) = projects.open.get(id) {
            let mut reader = project.preview.lock().map_err(|_| ApiError::storage())?;
            if reader.as_ref().is_some_and(|p| p.token == token) {
                *reader = None;
            }
        }
        Ok(())
    }

    pub fn preview_backup(
        &self,
        label: &str,
        id: &str,
        stamp: &str,
    ) -> Result<Comparison, ApiError> {
        let projects = self.projects.read().map_err(|_| ApiError::storage())?;
        projects.check_available(label, id)?;
        let project = projects.open.get(id).ok_or_else(ApiError::not_found)?;
        let conn = project.conn.lock().map_err(|_| ApiError::storage())?;
        let dir = db::backup_dir(&self.data_dir, id);
        let staged = stage(&dir, id, stamp)?;
        let current = version(&conn).map_err(|_| ApiError::backup())?;
        let target = version(&staged).map_err(|_| ApiError::backup())?;
        let latest_at = db::list_snapshots(&dir)
            .into_iter()
            .next()
            .map(|s| s.snapshot_at);
        let matches_latest = latest_at.as_deref().and_then(|latest| {
            if latest == stamp {
                Some(current.records == target.records)
            } else {
                let db = stage(&dir, id, latest).ok()?;
                Some(current.records == version(&db).ok()?.records)
            }
        });
        let token = token(id, stamp, &current, &target)?;
        let changes = changes(&current.records, &target.records);
        *project.preview.lock().map_err(|_| ApiError::storage())? = Some(Reader {
            token: token.clone(),
            stamp: stamp.into(),
            revision: current.revision,
            target: staged,
        });
        Ok(Comparison {
            project_id: id.into(),
            snapshot_at: stamp.into(),
            token,
            current,
            target,
            latest_at,
            matches_latest,
            changes,
        })
    }

    pub fn preview_chapter(
        &self,
        label: &str,
        id: &str,
        stamp: &str,
        token: &str,
        chapter: &str,
    ) -> Result<ChapterPair, ApiError> {
        let projects = self.projects.read().map_err(|_| ApiError::storage())?;
        projects.check_available(label, id)?;
        let project = projects.open.get(id).ok_or_else(ApiError::not_found)?;
        let conn = project.conn.lock().map_err(|_| ApiError::storage())?;
        let preview = project.preview.lock().map_err(|_| ApiError::storage())?;
        let reader = preview.as_ref().ok_or_else(stale)?;
        if reader.token != token
            || reader.stamp != stamp
            || clock(&conn).map_err(|_| ApiError::backup())?.1 != reader.revision
        {
            return Err(stale());
        }
        let text = |db: &Connection| {
            db.query_row(
                "SELECT content FROM chapters WHERE id=?1",
                [chapter],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| ApiError::backup())
        };
        Ok(ChapterPair {
            current: text(&conn)?,
            target: text(&reader.target)?,
        })
    }
}
