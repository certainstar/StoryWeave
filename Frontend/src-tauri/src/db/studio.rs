//! 工作台资料和底图各自按行保存。人物、章节、设定等软引用不参与级联删除。

#[cfg(test)]
pub(crate) mod tests;
mod validate;

use super::support::storage;
use crate::error::ApiError;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
pub(crate) use validate::check_data;

#[derive(Debug, Serialize)]
pub struct Row {
    kind: String,
    id: String,
    data: String,
}

pub fn list(conn: &Connection) -> Result<Vec<Row>, ApiError> {
    let mut stmt = conn
        .prepare("SELECT kind, id, data FROM studio WHERE kind <> 'asset' ORDER BY rowid")
        .map_err(storage)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Row {
                kind: r.get(0)?,
                id: r.get(1)?,
                data: r.get(2)?,
            })
        })
        .map_err(storage)?;
    rows.collect::<rusqlite::Result<_>>().map_err(storage)
}

pub fn get(conn: &Connection, kind: &str, id: &str) -> Result<Option<String>, ApiError> {
    validate::check_key(kind, id)?;
    conn.query_row(
        "SELECT data FROM studio WHERE kind=?1 AND id=?2",
        [kind, id],
        |r| r.get(0),
    )
    .optional()
    .map_err(storage)
}

pub fn put(conn: &Connection, kind: &str, id: &str, data: &str) -> Result<(), ApiError> {
    check_data(kind, id, data)?;
    // 底图必须归属于一张地图。把归属检查与写入合成一条语句，避免孤立的图片。
    let changed = conn
        .execute(
            "INSERT INTO studio (kind, id, data)
             SELECT ?1, ?2, ?3 WHERE ?1 <> 'asset'
                OR EXISTS (SELECT 1 FROM studio WHERE kind='map' AND id=?2)
             ON CONFLICT(kind, id) DO UPDATE SET data=excluded.data",
            params![kind, id, data],
        )
        .map_err(storage)?;
    if changed == 0 {
        return Err(ApiError::not_found());
    }
    Ok(())
}

pub fn delete(conn: &Connection, kind: &str, id: &str) -> Result<(), ApiError> {
    validate::check_key(kind, id)?;
    conn.execute(
        "DELETE FROM studio WHERE id=?2 AND (kind=?1 OR (?1='map' AND kind='asset'))",
        [kind, id],
    )
    .map_err(storage)?;
    Ok(())
}

/// 恢复时先逐行检查临时库，不把所有底图读入内存，也不受项目包大小限制。
pub fn validate_snapshot(conn: &Connection) -> Result<(), ApiError> {
    let mut stmt = conn
        .prepare(
            "SELECT kind, id, data, kind='asset' AND NOT EXISTS (
                SELECT 1 FROM studio m WHERE m.kind='map' AND m.id=s.id
             ) FROM studio s",
        )
        .map_err(storage)?;
    let mut rows = stmt.query([]).map_err(storage)?;
    while let Some(row) = rows.next().map_err(storage)? {
        if row.get::<_, bool>(3).map_err(storage)? {
            return Err(ApiError::backup());
        }
        let field = |i: usize| row.get_ref(i).map_err(storage)?.as_str().map_err(storage);
        check_data(field(0)?, field(1)?, field(2)?)?;
    }
    Ok(())
}
