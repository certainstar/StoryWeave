//! 每本书独立的内容寻址快照库。时间标识 → 有序块清单 → 压缩数据块。
//! 清单不引用前一份快照，轮转或恢复旧版本后继续写作都不需要重放历史。

use super::{backup_err, backup_to, ApiError};
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::Path;

pub(super) const FILE: &str = "snapshots.swpack";
const BLOCK: usize = 16 * 1024;
type Hash = [u8; 32];

pub(super) fn open(dir: &Path, create: bool) -> Result<Connection, ApiError> {
    // 已有库允许 SQLite 回滚异常退出留下的热日志，但列举和恢复不得创建空库。
    let mut flags = OpenFlags::SQLITE_OPEN_READ_WRITE;
    if create {
        flags |= OpenFlags::SQLITE_OPEN_CREATE;
    }
    let db = Connection::open_with_flags(dir.join(FILE), flags).map_err(backup_err)?;
    let version: i64 = db
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(backup_err)?;
    match version {
        0 if create => db
            .execute_batch(
                "PRAGMA auto_vacuum = FULL;
             BEGIN IMMEDIATE;
             CREATE TABLE snapshots(stamp TEXT PRIMARY KEY, root BLOB NOT NULL);
             CREATE TABLE entries(root BLOB NOT NULL, pos INTEGER NOT NULL, hash BLOB NOT NULL,
                                  PRIMARY KEY(root, pos)) WITHOUT ROWID;
             CREATE TABLE blocks(hash BLOB PRIMARY KEY, data BLOB NOT NULL);
             PRAGMA user_version = 1;
             COMMIT;",
            )
            .map_err(backup_err)?,
        1 => (),
        _ => return Err(ApiError::backup()),
    }
    Ok(db)
}

fn decode(data: &[u8]) -> Result<Vec<u8>, ApiError> {
    let mut bytes = Vec::with_capacity(BLOCK);
    ZlibDecoder::new(data)
        .take(BLOCK as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(backup_err)?;
    if bytes.is_empty() || bytes.len() > BLOCK {
        return Err(ApiError::backup());
    }
    Ok(bytes)
}

fn store_blocks(db: &Connection, mut input: impl Read, size: u64) -> Result<Vec<Hash>, ApiError> {
    let mut lookup = db
        .prepare("SELECT data FROM blocks WHERE hash=?1")
        .map_err(backup_err)?;
    let mut put = db
        .prepare("INSERT OR REPLACE INTO blocks(hash,data) VALUES(?1,?2)")
        .map_err(backup_err)?;
    let mut hashes = Vec::new();
    let mut buffer = [0; BLOCK];
    let mut remaining = size;
    while remaining > 0 {
        let len = remaining.min(BLOCK as u64) as usize;
        let bytes = &mut buffer[..len];
        input.read_exact(bytes).map_err(backup_err)?;
        remaining -= len as u64;
        let hash: Hash = Sha256::digest(&*bytes).into();
        hashes.push(hash);
        // 复用前核对实际内容，不能让一次磁盘损坏悄悄传给新版本。
        let old: Option<Vec<u8>> = lookup
            .query_row([&hash[..]], |r| r.get(0))
            .optional()
            .map_err(backup_err)?;
        if old.is_some_and(|data| decode(&data).is_ok_and(|old| old == bytes)) {
            continue;
        }
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
        encoder.write_all(bytes).map_err(backup_err)?;
        let data = encoder.finish().map_err(backup_err)?;
        put.execute(params![&hash[..], data]).map_err(backup_err)?;
    }
    if hashes.is_empty() {
        return Err(ApiError::backup());
    }
    Ok(hashes)
}

pub(super) fn save(db: &Connection, source: &Connection, stamp: &str) -> Result<(), ApiError> {
    // 从 SQLite 获取一致性视图（含 WAL）。大库改用在线备份流式分块，限制内存峰值。
    let size: i64 = source
        .query_row(
            "SELECT page_count * page_size FROM pragma_page_count, pragma_page_size",
            [],
            |r| r.get(0),
        )
        .map_err(backup_err)?;
    let hashes = if size <= 64 * 1024 * 1024 {
        let image = source.serialize("main").map_err(backup_err)?;
        store_blocks(db, &image[..], image.len() as u64)?
    } else {
        let temp = tempfile::tempdir().map_err(backup_err)?;
        let file = temp.path().join("source.sqlite");
        backup_to(source, &file)?;
        let reader = std::fs::File::open(file).map_err(backup_err)?;
        let len = reader.metadata().map_err(backup_err)?.len();
        store_blocks(db, reader, len)?
    };
    let root: Hash = Sha256::digest(hashes.as_flattened()).into();
    let mut entry = db
        .prepare(
            "INSERT INTO entries(root,pos,hash) VALUES(?1,?2,?3)
                  ON CONFLICT(root,pos) DO UPDATE SET hash=excluded.hash WHERE hash<>excluded.hash",
        )
        .map_err(backup_err)?;
    for (pos, hash) in hashes.iter().enumerate() {
        entry
            .execute(params![&root[..], pos, &hash[..]])
            .map_err(backup_err)?;
    }
    db.execute(
        "INSERT INTO snapshots(stamp,root) VALUES(?1,?2)",
        params![stamp, &root[..]],
    )
    .map_err(backup_err)?;
    Ok(())
}

pub(super) fn prune(db: &Connection) -> Result<(), ApiError> {
    db.execute_batch(
        "DELETE FROM entries WHERE root NOT IN (SELECT root FROM snapshots);
         DELETE FROM blocks WHERE hash NOT IN (SELECT hash FROM entries);",
    )
    .map_err(backup_err)
}

pub(super) fn unpack(db: &Connection, stamp: &str, mut output: impl Write) -> Result<(), ApiError> {
    let root: Vec<u8> = db
        .query_row("SELECT root FROM snapshots WHERE stamp=?1", [stamp], |r| {
            r.get(0)
        })
        .map_err(backup_err)?;
    let mut stmt = db
        .prepare(
            "SELECT pos, entries.hash, data FROM entries JOIN blocks USING(hash)
         WHERE root=?1 ORDER BY pos",
        )
        .map_err(backup_err)?;
    let mut rows = stmt.query([&root]).map_err(backup_err)?;
    let mut digest = Sha256::new();
    let mut count = 0usize;
    while let Some(row) = rows.next().map_err(backup_err)? {
        let pos: usize = row.get(0).map_err(backup_err)?;
        let hash: Vec<u8> = row.get(1).map_err(backup_err)?;
        let data: Vec<u8> = row.get(2).map_err(backup_err)?;
        let bytes = decode(&data)?;
        if pos != count || Sha256::digest(&bytes)[..] != hash {
            return Err(ApiError::backup());
        }
        digest.update(hash);
        output.write_all(&bytes).map_err(backup_err)?;
        count += 1;
    }
    if count == 0 || digest.finalize()[..] != root {
        return Err(ApiError::backup());
    }
    output.flush().map_err(backup_err)
}
