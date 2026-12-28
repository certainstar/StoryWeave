//! JSON 项目包。预览只读内存；确认时重新校验，始终创建一份独立项目。

mod format;
#[cfg(test)]
mod tests;

use crate::{db, models::ProjectSummary, strict_json::StrictJson};
use format::{field, Table, META, STUDIO, TABLES};
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params, params_from_iter, Connection, Transaction, TransactionBehavior};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use ulid::Ulid;

pub const MAX_BYTES: u64 = 64 * 1024 * 1024;

fn storage_error<T>(_: T) -> String {
    "无法读写项目，请检查磁盘空间和文件权限后重试。".into()
}

/// 在同一个 SQLite 读快照内取出所有表，不访问应用库、路径或偏好。
pub fn export(conn: &Connection) -> Result<Vec<u8>, String> {
    let tx = conn.unchecked_transaction().map_err(storage_error)?;
    let mut doc = format::envelope();
    // 在读取大批底图前检查下界。最后仍须对含转义和正文的实际编码字节数设限。
    let has_studio = tx.table_exists(None, STUDIO.sql).map_err(storage_error)?;
    if has_studio {
        let size: u64 = tx
            .query_row(
                "SELECT COALESCE(SUM(octet_length(data)), 0) FROM studio",
                [],
                |r| r.get(0),
            )
            .map_err(storage_error)?;
        if size > MAX_BYTES {
            return Err(format::TOO_LARGE.into());
        }
    } else {
        // 仅未迁移的旧库允许缺表。不能把工作台损坏的 v5 库当成空项目导出。
        let version: i64 = tx
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
                [],
                |r| r.get(0),
            )
            .map_err(storage_error)?;
        if version >= 5 {
            return Err("项目缺少工作台资料，请先检查快照。".into());
        }
    }
    let mut projects = read_table(&tx, &META)?;
    if projects.len() != 1 {
        return Err("项目基本信息缺失或重复。".into());
    }
    doc[META.key] = projects.remove(0);
    for table in TABLES {
        doc[table.key] = Value::Array(read_table(&tx, table)?);
    }
    doc[STUDIO.key] = Value::Array(if has_studio {
        read_table(&tx, &STUDIO)?
    } else {
        vec![]
    });
    tx.commit().map_err(storage_error)?;

    // 删除人物不会清掉布局缓存。只在导出副本中过滤失效坐标，导入则严格拒绝。
    let people: HashSet<_> = doc["characters"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|c| c["id"].as_str().map(str::to_owned))
        .collect();
    for layout in doc["layouts"].as_array_mut().unwrap() {
        if let Some(nodes) = layout["nodes"].as_object_mut() {
            nodes.retain(|id, _| people.contains(id));
        }
    }
    format::validate(&doc)?;
    let bytes = serde_json::to_vec(&doc).map_err(|_| "项目包编码失败。")?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(format::TOO_LARGE.into());
    }
    Ok(bytes)
}

fn read_table(conn: &Connection, table: &Table) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare(&format!("SELECT * FROM {} ORDER BY rowid", table.sql))
        .map_err(storage_error)?;
    let mut cursor = stmt.query([]).map_err(storage_error)?;
    let mut rows = Vec::new();
    while let Some(row) = cursor.next().map_err(storage_error)? {
        let mut item = json!({});
        for col in table.columns() {
            let date = matches!(col, "birth_date" | "story_date");
            let raw = match row.get_ref(col) {
                // 未迁移的旧库没有三个日期列，不能为了导出而改写它。
                Err(rusqlite::Error::InvalidColumnName(_)) if date => ValueRef::Null,
                other => other.map_err(storage_error)?,
            };
            item[field(col)] = match raw {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(n @ (0 | 1)) if col == "is_directional" => Value::Bool(n == 1),
                ValueRef::Integer(n) => Value::from(n),
                ValueRef::Text(b) if col.ends_with("_json") => {
                    serde_json::from_slice::<StrictJson>(b)
                        .map_err(|_| "项目内的 JSON 数据损坏。")?
                        .0
                }
                ValueRef::Text(b) if date && b.is_empty() => Value::Null,
                ValueRef::Text(b) => std::str::from_utf8(b).map_err(storage_error)?.into(),
                _ => return Err("项目中存在无法导出的字段类型。".into()),
            };
        }
        rows.push(item);
    }
    Ok(rows)
}

pub fn preview(bytes: &[u8]) -> Result<Value, String> {
    let doc = format::parse(bytes)?;
    let mut result = json!({"name": doc["project"]["name"]});
    for key in [
        "characters",
        "chapters",
        "events",
        "relations",
        "arcs",
        "notes",
        "scenes",
    ] {
        result[key] = Value::from(doc[key].as_array().unwrap().len());
    }
    if let Some(rows) = doc[STUDIO.key].as_array() {
        for (key, kind) in [
            ("worlds", "world"),
            ("threads", "thread"),
            ("maps", "map"),
            ("assets", "asset"),
        ] {
            result[key] = Value::from(rows.iter().filter(|row| row["kind"] == kind).count());
        }
    }
    Ok(result)
}

/// 仅在项目库事务完整提交、关闭并发布之后登记。登记失败时撤销本次发布。
pub fn import(app: &Connection, data_dir: &Path, bytes: &[u8]) -> Result<ProjectSummary, String> {
    let doc = format::parse(bytes)?;
    create_and_register(app, data_dir, &doc, Ulid::new())
}

fn create_and_register(
    app: &Connection,
    data_dir: &Path,
    doc: &Value,
    id: Ulid,
) -> Result<ProjectSummary, String> {
    let dir = db::project_dir(data_dir);
    let path = dir.join(format!("{id}.sqlite"));
    let meta = &doc["project"];
    // 在同一个应用库写事务内选择名称和登记，避免并发导入选中相同后缀。
    let tx =
        Transaction::new_unchecked(app, TransactionBehavior::Immediate).map_err(storage_error)?;
    let summary = ProjectSummary {
        id: id.to_string(),
        name: available_name(&tx, meta["name"].as_str().unwrap())?,
        description: meta["description"].as_str().unwrap().to_owned(),
        path: path.to_str().ok_or("项目目录路径无效。")?.to_owned(),
        updated_at: meta["updated_at"].as_str().unwrap().to_owned(),
        last_opened_at: chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string(),
    };
    fs::create_dir_all(&dir).map_err(storage_error)?;
    let staging = dir.join(format!(".{}.import", summary.id));
    fs::create_dir(&staging).map_err(storage_error)?;
    let temporary = staging.join("project.sqlite");
    let published = write_project(&temporary, &summary, doc).and_then(|()| {
        // 同一文件系统内原子发布。与 rename 不同，目标已存在时绝不会替换它。
        fs::hard_link(&temporary, &path).map_err(storage_error)
    });
    // 目录由本次导入独占，失败时也一并移除 SQLite 可能留下的日志。
    let cleaned = fs::remove_dir_all(&staging);
    published?;
    let registered = cleaned.map_err(storage_error).and_then(|()| {
        let count = tx
            .execute(
                "INSERT INTO projects (id, name, description, path, updated_at, last_opened_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    summary.id,
                    summary.name,
                    summary.description,
                    summary.path,
                    summary.updated_at,
                    summary.last_opened_at
                ],
            )
            .map_err(storage_error)?;
        if count != 1 {
            return Err("新项目未能登记。".into());
        }
        tx.commit().map_err(storage_error)
    });
    if let Err(err) = registered {
        fs::remove_file(&path).map_err(storage_error)?;
        return Err(err);
    }
    Ok(summary)
}

fn available_name(app: &Connection, name: &str) -> Result<String, String> {
    let mut stmt = app
        .prepare("SELECT name FROM projects")
        .map_err(storage_error)?;
    let names = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(storage_error)?
        .collect::<rusqlite::Result<HashSet<_>>>()
        .map_err(storage_error)?;
    let name = name.trim();
    if !names.contains(name) {
        return Ok(name.to_owned());
    }
    let mut candidate = format!("{name}（导入）");
    let mut n = 2;
    while names.contains(&candidate) {
        candidate = format!("{name}（导入 {n}）");
        n += 1;
    }
    Ok(candidate)
}

fn write_project(path: &Path, summary: &ProjectSummary, doc: &Value) -> Result<(), String> {
    let mut conn = db::connect(path).map_err(storage_error)?;
    db::migrate(&conn).map_err(storage_error)?;
    let tx = conn.transaction().map_err(storage_error)?;
    tx.execute(
        "INSERT INTO project_meta (id, name, description, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            summary.id,
            summary.name,
            summary.description,
            doc["project"]["created_at"].as_str(),
            summary.updated_at
        ],
    )
    .map_err(storage_error)?;
    let studio = doc.get(STUDIO.key).map(|_| &STUDIO);
    for table in TABLES.iter().chain(studio) {
        let cols: Vec<_> = table.columns().collect();
        let sql = format!(
            "INSERT INTO {} ({}) VALUES ({})",
            table.sql,
            cols.join(","),
            vec!["?"; cols.len()].join(",")
        );
        let mut stmt = tx.prepare(&sql).map_err(storage_error)?;
        for row in doc[table.key].as_array().unwrap() {
            let values = cols.iter().map(|col| match &row[field(col)] {
                Value::Null => SqlValue::Null,
                Value::Bool(b) => SqlValue::Integer(i64::from(*b)),
                Value::Number(n) => SqlValue::Integer(n.as_i64().unwrap()),
                Value::String(s) => SqlValue::Text(s.clone()),
                structured => SqlValue::Text(structured.to_string()),
            });
            stmt.execute(params_from_iter(values))
                .map_err(storage_error)?;
        }
    }
    tx.commit().map_err(storage_error)?;
    conn.close().map_err(storage_error)
}
