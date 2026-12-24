//! 进程内状态：应用库、按项目 ID 独占的窗口连接、插件宿主。

use crate::db;
use crate::error::ApiError;
use crate::models::{ProjectSummary, Recovery, Snapshot};
use crate::plugins::PluginHost;
use rusqlite::{backup::Progress, Connection, OptionalExtension};
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};

struct OpenProject {
    label: String,
    conn: Mutex<Connection>,
}

#[derive(Default)]
struct Projects {
    open: HashMap<String, OpenProject>,
    /// 启动恢复还没有项目连接锁，单独串行化，不阻塞其他项目的普通读写。
    unopened_backups: Mutex<()>,
    /// None 表示本次进程尚未开始会话；启动时固定上次异常退出的候选项。
    pending: Option<VecDeque<Recovery>>,
}

impl Projects {
    fn check_available(&self, label: &str, id: &str) -> Result<(), ApiError> {
        if self.open.get(id).is_some_and(|p| p.label != label) {
            return Err(ApiError::validation(
                "PROJECT_IN_USE",
                "项目已在其他窗口打开。",
            ));
        }
        Ok(())
    }

    /// 在修改内存映射前，先把变更后的项目集合一次写入应用库。
    fn remember(&self, app: &Connection, label: &str, next: Option<&str>) -> Result<(), ApiError> {
        let ids: Vec<_> = self
            .open
            .iter()
            .filter(|(_, p)| p.label != label)
            .map(|(id, _)| id.as_str())
            .chain(next)
            .collect();
        let value = serde_json::to_string(&ids).map_err(|_| ApiError::storage())?;
        app.execute(
            "INSERT OR REPLACE INTO preferences (key, value) VALUES ('open_projects', ?1)",
            [value],
        )
        .map_err(|_| ApiError::storage())?;
        Ok(())
    }

    fn start_session(&mut self, app: &Connection, data_dir: &Path) -> Result<bool, ApiError> {
        if let Some(pending) = &self.pending {
            return Ok(pending.is_empty());
        }
        let tx = app
            .unchecked_transaction()
            .map_err(|_| ApiError::storage())?;
        let clean = db::begin_session(&tx)?;
        let mut pending = VecDeque::new();
        if !clean {
            let saved: Option<String> = tx
                .query_row(
                    "SELECT value FROM preferences WHERE key = 'open_projects'",
                    [],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|_| ApiError::storage())?;
            let recent = db::list_projects(&tx)?;
            let ids: Vec<String> = match saved {
                Some(value) => serde_json::from_str(&value).map_err(|_| ApiError::storage())?,
                // 旧版没有记录窗口，只能按原来的最近一个项目恢复。
                None => recent.first().map(|p| p.id.clone()).into_iter().collect(),
            };
            let skip = db::recovery_skip(&tx)?;
            for project in recent.into_iter().filter(|p| ids.contains(&p.id)) {
                let Some(stamp) = db::latest_snapshot(&db::backup_dir(data_dir, &project.id))
                else {
                    continue;
                };
                // 快照使用紧凑 UTC 格式，项目摘要使用带分隔符的 UTC 格式。
                let updated = project.updated_at.replace(['-', ':'], "");
                // 两者都只精确到秒，项目创建后同秒生成的快照也可以恢复。
                if stamp < updated || skip == format!("{}:{stamp}", project.id) {
                    continue;
                }
                pending.push_back(Recovery {
                    needed: true,
                    project_id: Some(project.id),
                    snapshot_at: Some(stamp),
                });
            }
        }
        self.remember(&tx, "", None)?;
        tx.commit().map_err(|_| ApiError::storage())?;
        self.pending = Some(pending);
        Ok(clean)
    }
}

/// 锁顺序始终是项目表 → 单个项目连接 → 应用库。回调可锁 app，但不能重入项目表。
/// 普通读写共享项目表读锁，互不阻塞；切换、关闭、删除等操作等待在途读写结束。
pub struct AppState {
    pub app: Mutex<Connection>,
    projects: RwLock<Projects>,
    pub plugins: PluginHost,
    pub data_dir: PathBuf,
}

impl AppState {
    /// 装好应用库和插件宿主。项目库等到打开某个项目再连。
    ///
    /// * `app` - 已经迁移过的应用库。
    /// * `data_dir` - 应用数据目录。项目文件和快照都放在这里。
    pub fn new(app: Connection, data_dir: PathBuf) -> Self {
        Self {
            app: Mutex::new(app),
            projects: RwLock::new(Projects::default()),
            plugins: crate::plugins::install(),
            data_dir,
        }
    }

    /// 已被其他窗口认领时返回该窗口标签。只有新连接就绪才释放原项目。
    pub fn claim(&self, label: &str, id: &str) -> Result<Option<String>, ApiError> {
        let mut projects = self.projects.write().map_err(|_| ApiError::storage())?;
        if let Some(project) = projects.open.get(id) {
            return Ok((project.label != label).then(|| project.label.clone()));
        }
        let path = {
            let app = self.app.lock().map_err(|_| ApiError::storage())?;
            projects.start_session(&app, &self.data_dir)?;
            PathBuf::from(db::get_project(&app, id)?.path)
        };
        if !path.is_file() {
            return Err(ApiError::not_found());
        }
        let conn = db::connect(&path)?;
        verify_project(&conn, id).map_err(|_| ApiError::migration())?;
        db::migrate(&conn)?;
        let app = self.app.lock().map_err(|_| ApiError::storage())?;
        projects.remember(&app, label, Some(id))?;
        projects.open.retain(|_, p| p.label != label);
        projects.open.insert(
            id.into(),
            OpenProject {
                label: label.into(),
                conn: Mutex::new(conn),
            },
        );
        Ok(None)
    }

    pub fn release(&self, label: &str) -> Result<(), ApiError> {
        let mut projects = self.projects.write().map_err(|_| ApiError::storage())?;
        if projects.open.values().any(|p| p.label == label) {
            let app = self.app.lock().map_err(|_| ApiError::storage())?;
            projects.remember(&app, label, None)?;
            projects.open.retain(|_, p| p.label != label);
        }
        Ok(())
    }

    pub fn owner(&self, id: &str) -> Option<String> {
        self.projects
            .read()
            .ok()?
            .open
            .get(id)
            .map(|p| p.label.clone())
    }

    pub fn check_owner(&self, label: &str, id: &str) -> Result<(), ApiError> {
        let projects = self.projects.read().map_err(|_| ApiError::storage())?;
        projects.check_available(label, id)?;
        projects
            .open
            .get(id)
            .map(|_| ())
            .ok_or_else(ApiError::not_found)
    }

    pub fn delete(&self, label: &str, id: &str) -> Result<(), ApiError> {
        let mut projects = self.projects.write().map_err(|_| ApiError::storage())?;
        projects.check_available(label, id)?;
        let app = self.app.lock().map_err(|_| ApiError::storage())?;
        if projects.open.contains_key(id) {
            projects.remember(&app, label, None)?;
            projects.open.remove(id);
        }
        db::delete_project(&app, &self.data_dir, id)
    }

    /// 仅供已打开的项目使用，不会自动认领或切换。
    pub fn with_project<T>(
        &self,
        project_id: &str,
        f: impl FnOnce(&Connection) -> Result<T, ApiError>,
    ) -> Result<T, ApiError> {
        self.on_project(None, project_id, f)
    }

    /// 命令可用这个入口把鉴权与读写放在同一个临界区，防止期间发生窗口交接。
    pub fn with_owned_project<T>(
        &self,
        label: &str,
        id: &str,
        f: impl FnOnce(&Connection) -> Result<T, ApiError>,
    ) -> Result<T, ApiError> {
        self.on_project(Some(label), id, f)
    }

    fn on_project<T>(
        &self,
        label: Option<&str>,
        id: &str,
        f: impl FnOnce(&Connection) -> Result<T, ApiError>,
    ) -> Result<T, ApiError> {
        let projects = self.projects.read().map_err(|_| ApiError::storage())?;
        if let Some(label) = label {
            projects.check_available(label, id)?;
        }
        let project = projects.open.get(id).ok_or_else(ApiError::not_found)?;
        let conn = project.conn.lock().map_err(|_| ApiError::storage())?;
        f(&conn)
    }

    /// 为项目做一份快照，并只保留最近 10 份。
    ///
    /// * `project_id` - 项目 id。
    ///
    /// 返回快照时间和文件路径。
    pub fn create_backup(&self, project_id: &str) -> Result<Snapshot, ApiError> {
        self.with_project(project_id, |conn| {
            let dir = db::backup_dir(&self.data_dir, project_id);
            let base = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
            // 同秒编号排在迁移快照 "-pre-v4-" 之后，轮转删掉第一份也不会复用原名。
            let stamp = match db::latest_snapshot(&dir) {
                Some(latest) if latest.starts_with(&base) => {
                    let index = latest
                        .strip_prefix(&format!("{base}-s"))
                        .and_then(|s| s.parse::<u64>().ok())
                        .unwrap_or(0);
                    format!("{base}-s{:06}", index.saturating_add(1))
                }
                _ => base,
            };
            let dest = dir.join(format!("{stamp}.sqlite"));
            let temp = dest.with_extension("tmp");
            let result = db::backup_to(conn, &temp)
                .and_then(|_| fs::rename(&temp, &dest).map_err(|_| ApiError::backup()));
            if result.is_err() {
                let _ = fs::remove_file(temp);
            }
            result?;
            db::prune_snapshots(&dir)?;
            Ok(Snapshot {
                snapshot_at: stamp,
                path: dest.display().to_string(),
            })
        })
    }

    /// 列出项目的快照，新的在前。
    ///
    /// * `project_id` - 项目 id。
    pub fn list_backups(&self, project_id: &str) -> Result<Vec<Snapshot>, ApiError> {
        let projects = self.projects.read().map_err(|_| ApiError::storage())?;
        let conn = projects
            .open
            .get(project_id)
            .map(|p| p.conn.lock().map_err(|_| ApiError::storage()))
            .transpose()?;
        let _unopened;
        if conn.is_none() {
            _unopened = projects
                .unopened_backups
                .lock()
                .map_err(|_| ApiError::storage())?;
            let app = self.app.lock().map_err(|_| ApiError::storage())?;
            db::get_project(&app, project_id)?;
        }
        let dir = db::backup_dir(&self.data_dir, project_id);
        Ok(db::prune_snapshots(&dir)?
            .into_iter()
            .map(|stamp| Snapshot {
                path: dir.join(format!("{stamp}.sqlite")).display().to_string(),
                snapshot_at: stamp,
            })
            .collect())
    }

    /// 恢复本窗口的项目，或在启动时恢复无人持有的项目；不改变任何窗口的归属。
    pub fn restore_backup(
        &self,
        label: &str,
        project_id: &str,
        snapshot_at: &str,
    ) -> Result<ProjectSummary, ApiError> {
        let projects = self.projects.read().map_err(|_| ApiError::storage())?;
        projects.check_available(label, project_id)?;
        let mut conn = projects
            .open
            .get(project_id)
            .map(|p| p.conn.lock().map_err(|_| ApiError::storage()))
            .transpose()?;
        let _unopened;
        if conn.is_none() {
            _unopened = projects
                .unopened_backups
                .lock()
                .map_err(|_| ApiError::storage())?;
        }
        let summary = {
            let app = self.app.lock().map_err(|_| ApiError::storage())?;
            db::get_project(&app, project_id)?
        };
        let dir = db::backup_dir(&self.data_dir, project_id);
        if Path::new(snapshot_at).file_name().and_then(|s| s.to_str()) != Some(snapshot_at) {
            return Err(ApiError::backup());
        }
        let source = dir.join(format!("{snapshot_at}.sqlite"));
        if !source.is_file() {
            return Err(ApiError::backup());
        }

        // 先在临时 SQLite 库上校验、迁移，不能对原快照或当前库试写。
        let mut staged = Connection::open("").map_err(|_| ApiError::backup())?;
        staged
            .restore("main", &source, None::<fn(Progress)>)
            .map_err(|_| ApiError::backup())?;
        verify_project(&staged, project_id)?;
        db::migrate(&staged).map_err(|_| ApiError::backup())?;
        let check: String = staged
            .query_row("PRAGMA quick_check", [], |r| r.get(0))
            .map_err(|_| ApiError::backup())?;
        if check != "ok" {
            return Err(ApiError::backup());
        }
        let (name, description, updated): (String, String, String) = staged
            .query_row(
                "SELECT name, description, updated_at FROM project_meta WHERE id = ?1",
                [project_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(|_| ApiError::backup())?;
        let mut unopened;
        let current = if let Some(current) = conn.as_deref_mut() {
            current
        } else {
            unopened = db::connect(Path::new(&summary.path))?;
            &mut unopened
        };
        let safety = dir.join(format!("before-{}.tmp", ulid::Ulid::new()));
        let mut keep_safety = false;
        let result = (|| {
            db::backup_to(current, &safety)?;
            let app = self.app.lock().map_err(|_| ApiError::storage())?;
            let tx = app
                .unchecked_transaction()
                .map_err(|_| ApiError::storage())?;
            tx.execute(
                "UPDATE projects SET name = ?1, description = ?2, updated_at = ?3 WHERE id = ?4",
                [&name, &description, &updated, project_id],
            )
            .map_err(|_| ApiError::storage())?;
            let summary = db::mark_opened(&tx, project_id)?;
            // 在线备份 API 在 SQLite 事务内替换内容，保留原连接及其外键设置。
            let step = rusqlite::backup::Backup::new(&staged, current)
                .and_then(|backup| backup.step(-1))
                .map_err(|_| ApiError::backup())?;
            if !matches!(step, rusqlite::backup::StepResult::Done) {
                return Err(ApiError::backup());
            }
            if tx.commit().is_err() {
                keep_safety = true;
                current
                    .restore("main", &safety, None::<fn(Progress)>)
                    .map_err(|_| ApiError::backup())?;
                keep_safety = false;
                return Err(ApiError::storage());
            }
            Ok(summary)
        })();
        if !keep_safety {
            let _ = fs::remove_file(safety);
        }
        result
    }

    /// 每进程只调用一次 begin_session；多个窗口依次领取不同项目的恢复提示。
    pub fn take_previous_clean(&self) -> Result<bool, ApiError> {
        let mut projects = self.projects.write().map_err(|_| ApiError::storage())?;
        let app = self.app.lock().map_err(|_| ApiError::storage())?;
        projects.start_session(&app, &self.data_dir)
    }

    /// 保持单个 Recovery 返回值；已打开或已删除的项目不再弹出启动恢复提示。
    pub fn recovery(&self, previous_clean: bool) -> Result<Recovery, ApiError> {
        if !previous_clean {
            let mut projects = self.projects.write().map_err(|_| ApiError::storage())?;
            while let Some(item) = projects.pending.as_mut().and_then(VecDeque::pop_front) {
                let Some(id) = &item.project_id else { continue };
                if !projects.open.contains_key(id) {
                    let app = self.app.lock().map_err(|_| ApiError::storage())?;
                    if db::get_project(&app, id).is_ok() {
                        return Ok(item);
                    }
                }
            }
        }
        Ok(Recovery {
            needed: false,
            project_id: None,
            snapshot_at: None,
        })
    }
}

fn verify_project(conn: &Connection, id: &str) -> Result<(), ApiError> {
    let valid: bool = conn
        .query_row(
            "SELECT COUNT(*) = 1 AND MIN(id) = ?1 FROM project_meta",
            [id],
            |r| r.get(0),
        )
        .map_err(|_| ApiError::backup())?;
    valid.then_some(()).ok_or_else(ApiError::backup)
}

/// 应用数据目录下的应用库路径。
///
/// * `data_dir` - Tauri 给出的应用数据目录。
pub fn app_db_path(data_dir: &Path) -> PathBuf {
    data_dir.join("app.sqlite")
}

#[cfg(test)]
mod tests;
