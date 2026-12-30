//! 项目库快照与路径。

use super::support::{backup_err, storage};
use crate::error::ApiError;
use crate::models::Snapshot;
use rusqlite::{backup::Progress, Connection};
use std::fs;
use std::path::{Path, PathBuf};

mod pack;

const KEEP: usize = 10;

/// 仅供恢复回滚和大库临时中转，不作为长期快照保存。
pub fn backup_to(source: &Connection, dest: &Path) -> Result<(), ApiError> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(storage)?;
    }
    source.backup("main", dest, None).map_err(backup_err)?;
    Ok(())
}

/// 旧项目在执行任何 DDL 前生成快照。临时文件不参与恢复列表和快照轮转。
pub(super) fn backup_before_upgrade(conn: &Connection, version: i64) -> Result<(), ApiError> {
    let path = conn.path().ok_or_else(ApiError::backup)?;
    if path.is_empty() {
        return Ok(()); // 内存库
    }
    let path = Path::new(path);
    let parent = path.parent().ok_or_else(ApiError::backup)?;
    let id = path
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(ApiError::backup)?;
    let root = if parent.ends_with("projects") {
        parent.parent().ok_or_else(ApiError::backup)?
    } else {
        parent
    };
    let dir = backup_dir(root, id);
    save_snapshot(conn, &dir, Some(version)).map(|_| ())
}

fn legacy_files(dir: &Path) -> Result<Vec<Snapshot>, ApiError> {
    let mut files = Vec::new();
    if !dir.exists() {
        return Ok(files);
    }
    for item in fs::read_dir(dir).map_err(backup_err)? {
        let item = item.map_err(backup_err)?;
        let path = item.path();
        if path.extension().is_some_and(|ext| ext == "sqlite")
            && item.file_type().map_err(backup_err)?.is_file()
        {
            if let Some(name) = path.file_stem().and_then(|s| s.to_str()) {
                files.push(Snapshot {
                    snapshot_at: name.into(),
                    path: path.display().to_string(),
                });
            }
        }
    }
    Ok(files)
}

fn packed_files(db: &Connection, dir: &Path) -> Result<Vec<Snapshot>, ApiError> {
    let path = dir.join(pack::FILE).display().to_string();
    let mut query = db
        .prepare("SELECT stamp FROM snapshots")
        .map_err(backup_err)?;
    let rows = query
        .query_map([], |r| {
            Ok(Snapshot {
                snapshot_at: r.get(0)?,
                path: path.clone(),
            })
        })
        .map_err(backup_err)?;
    rows.collect::<Result<_, _>>().map_err(backup_err)
}

fn timestamp(snapshot: &Snapshot) -> &str {
    snapshot
        .snapshot_at
        .strip_prefix("before-")
        .unwrap_or(&snapshot.snapshot_at)
}

/// 列表只读。损坏的快照库不能阻止用户打开仍完好的项目或恢复旧版文件。
pub fn list_snapshots(dir: &Path) -> Vec<Snapshot> {
    let mut files = legacy_files(dir).unwrap_or_default();
    if dir.join(pack::FILE).is_file() {
        if let Ok(packed) = pack::open(dir, false).and_then(|db| packed_files(&db, dir)) {
            files.extend(packed);
        }
    }
    files.sort_by(|a, b| timestamp(b).cmp(timestamp(a)));
    files.truncate(KEEP);
    files
}

pub fn latest_snapshot(dir: &Path) -> Option<String> {
    // 恢复前备份只用于主动撤回，不能在下次启动时建议用户撤销刚完成的恢复。
    list_snapshots(dir)
        .into_iter()
        .next()
        .filter(|s| !s.snapshot_at.starts_with("before-"))
        .map(|s| s.snapshot_at)
}

pub fn save_snapshot(
    conn: &Connection,
    dir: &Path,
    upgrade: Option<i64>,
) -> Result<Snapshot, ApiError> {
    save(conn, dir, upgrade, false)
}

pub fn save_before_restore(conn: &Connection, dir: &Path) -> Result<Snapshot, ApiError> {
    save(conn, dir, None, true)
}

fn save(
    conn: &Connection,
    dir: &Path,
    upgrade: Option<i64>,
    before: bool,
) -> Result<Snapshot, ApiError> {
    fs::create_dir_all(dir).map_err(backup_err)?;
    let mut db = pack::open(dir, true)?;
    let tx = db.transaction().map_err(backup_err)?;
    let mut files = legacy_files(dir)?;
    files.extend(packed_files(&tx, dir)?);
    files.sort_by(|a, b| timestamp(b).cmp(timestamp(a)));
    let base = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let stamp = if let Some(version) = upgrade {
        format!("{base}-pre-v{version}-{}", super::support::new_id())
    } else if let Some(last) = files.iter().find(|s| timestamp(s).starts_with(&base)) {
        let n = timestamp(last)
            .strip_prefix(&format!("{base}-s"))
            .and_then(|n| n.parse::<u64>().ok())
            .unwrap_or(0);
        format!("{base}-s{:06}", n.saturating_add(1))
    } else {
        base
    };
    let stamp = if before {
        format!("before-{stamp}")
    } else {
        stamp
    };
    pack::save(&tx, conn, &stamp)?;
    let path = dir.join(pack::FILE).display().to_string();
    let expired = files.iter().skip(KEEP - 1);
    if files.len() >= KEEP {
        for old in expired.clone().filter(|s| s.path == path) {
            tx.execute("DELETE FROM snapshots WHERE stamp=?1", [&old.snapshot_at])
                .map_err(backup_err)?;
        }
        pack::prune(&tx)?;
    }
    tx.commit().map_err(backup_err)?;
    // 旧版独立文件不在事务内：只有新快照成功提交后才允许清理。
    for old in expired.filter(|s| s.path != path) {
        let _ = fs::remove_file(&old.path);
    }
    Ok(Snapshot {
        snapshot_at: stamp,
        path,
    })
}

/// 只把重建结果交给临时连接。后续迁移、项目归属与完整性检查均不改动原快照。
pub fn stage_snapshot(dir: &Path, stamp: &str) -> Result<Connection, ApiError> {
    if Path::new(stamp).file_name().and_then(|s| s.to_str()) != Some(stamp) {
        return Err(ApiError::backup());
    }
    let legacy = dir.join(format!("{stamp}.sqlite"));
    let temp;
    let source = if legacy.symlink_metadata().is_ok_and(|meta| meta.is_file()) {
        legacy
    } else {
        if !dir.join(pack::FILE).is_file() {
            return Err(ApiError::backup());
        }
        temp = tempfile::tempdir().map_err(backup_err)?;
        let path = temp.path().join("snapshot.sqlite");
        let output = fs::File::create(&path).map_err(backup_err)?;
        pack::unpack(&pack::open(dir, false)?, stamp, output)?;
        path
    };
    let mut staged = Connection::open("").map_err(backup_err)?;
    staged
        .restore("main", &source, None::<fn(Progress)>)
        .map_err(backup_err)?;
    Ok(staged)
}

/// 项目文件所在目录。
pub fn project_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("projects")
}

/// 某个项目的快照目录。
pub fn backup_dir(data_dir: &Path, project_id: &str) -> PathBuf {
    data_dir.join("backups").join(project_id)
}
