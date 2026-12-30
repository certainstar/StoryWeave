use super::import::Bundle;
use super::manifest::{read_official, reserved_id, Manifest, OFFICIAL_PREFIX};
use super::PluginInfo;
use crate::error::ApiError;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::sync::OnceLock;
use ulid::Ulid;

const LOCAL: &str = "plugins.v1.local.";
const SCRIPT: &str = "plugins.v1.script.";
const OFFICIAL_STATE: &str = "plugins.v1.official.";

#[derive(Debug, Clone, Deserialize, Serialize)]
struct Status {
    enabled: bool,
    revision: String,
}

impl Status {
    fn new(enabled: bool) -> Self {
        Self {
            enabled,
            revision: Ulid::new().to_string(),
        }
    }

    fn info(self, manifest: Manifest, official: bool) -> PluginInfo {
        PluginInfo {
            manifest,
            official,
            enabled: self.enabled,
            revision: self.revision,
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
struct LocalPlugin {
    manifest: Manifest,
    status: Status,
}

/// 只缓存随应用发布的固定清单；许可状态和用户安装内容每次都读应用库。
#[derive(Default)]
pub(crate) struct PluginHost {
    official: OnceLock<Result<Vec<Manifest>, ApiError>>,
}

impl PluginHost {
    fn official(&self) -> Result<&[Manifest], ApiError> {
        self.official
            .get_or_init(read_official)
            .as_deref()
            .map_err(Clone::clone)
    }

    fn official_info(conn: &Connection, manifest: &Manifest) -> Result<PluginInfo, ApiError> {
        let official: Option<Status> = get_json(conn, &format!("{OFFICIAL_STATE}{}", manifest.id))?;
        let status = match official {
            Some(status) => Status {
                enabled: status.enabled,
                revision: format!("official:{}:{}", manifest.version, status.revision),
            },
            None => Status {
                enabled: true,
                revision: format!("official:{}", manifest.version),
            },
        };
        Ok(status.info(manifest.clone(), true))
    }

    pub(crate) fn list(&self, conn: &Connection) -> Result<Vec<PluginInfo>, ApiError> {
        // 单窗口和其他 AppState 使用同一个 SQLite 快照。
        let tx = conn
            .unchecked_transaction()
            .map_err(|_| ApiError::storage())?;
        self.list_in(&tx)
    }

    fn list_in(&self, conn: &Connection) -> Result<Vec<PluginInfo>, ApiError> {
        let mut plugins = self
            .official()?
            .iter()
            .map(|manifest| Self::official_info(conn, manifest))
            .collect::<Result<Vec<_>, _>>()?;
        let mut stmt = conn
            .prepare("SELECT value FROM preferences WHERE key GLOB ?1 ORDER BY key")
            .map_err(|_| ApiError::storage())?;
        let rows = stmt
            .query_map([format!("{LOCAL}*")], |row| row.get::<_, String>(0))
            .map_err(|_| ApiError::storage())?;
        for row in rows {
            let local: LocalPlugin = decode(&row.map_err(|_| ApiError::storage())?)?;
            if local.manifest.id.starts_with(OFFICIAL_PREFIX) {
                return Err(ApiError::storage());
            }
            plugins.push(local.status.info(local.manifest, false));
        }
        Ok(plugins)
    }

    pub(super) fn install(
        &self,
        conn: &Connection,
        bundle: Bundle,
        keep_existing: bool,
    ) -> Result<Vec<PluginInfo>, ApiError> {
        if bundle.manifest.id.starts_with(OFFICIAL_PREFIX) {
            return Err(reserved_id());
        }
        let local_key = format!("{LOCAL}{}", bundle.manifest.id);
        let script_key = format!("{SCRIPT}{}", bundle.manifest.id);
        // 重装也是一次新的权限决策：不沿用旧代码的启用状态。
        let local = LocalPlugin {
            manifest: bundle.manifest,
            status: Status::new(false),
        };
        self.update(conn, |tx| {
            if keep_existing && get_json::<LocalPlugin>(tx, &local_key)?.is_some() {
                return Ok(());
            }
            put_json(tx, &local_key, &local)?;
            if let Some(script) = bundle.script {
                put_value(tx, &script_key, &script)
            } else {
                delete(tx, &script_key).map(drop)
            }
        })
    }

    pub(crate) fn set_enabled(
        &self,
        conn: &Connection,
        id: &str,
        enabled: bool,
    ) -> Result<Vec<PluginInfo>, ApiError> {
        self.update(conn, |tx| {
            if id.starts_with(OFFICIAL_PREFIX) {
                let manifest = self
                    .official()?
                    .iter()
                    .find(|m| m.id == id)
                    .ok_or_else(ApiError::not_found)?;
                if Self::official_info(tx, manifest)?.enabled != enabled {
                    put_json(tx, &format!("{OFFICIAL_STATE}{id}"), &Status::new(enabled))?;
                }
            } else {
                let key = format!("{LOCAL}{id}");
                let mut local =
                    get_json::<LocalPlugin>(tx, &key)?.ok_or_else(ApiError::not_found)?;
                if local.status.enabled != enabled {
                    local.status = Status::new(enabled);
                    put_json(tx, &key, &local)?;
                }
            }
            Ok(())
        })
    }

    pub(crate) fn remove(&self, conn: &Connection, id: &str) -> Result<Vec<PluginInfo>, ApiError> {
        if id.starts_with(OFFICIAL_PREFIX) {
            return Err(reserved_id());
        }
        self.update(conn, |tx| {
            if delete(tx, &format!("{LOCAL}{id}"))? == 0 {
                return Err(ApiError::not_found());
            }
            delete(tx, &format!("{SCRIPT}{id}")).map(drop)
        })
    }

    // 构建成功结果也在事务内；任何读写错误都不会留下半安装的状态。
    fn update(
        &self,
        conn: &Connection,
        change: impl FnOnce(&Connection) -> Result<(), ApiError>,
    ) -> Result<Vec<PluginInfo>, ApiError> {
        let tx = rusqlite::Transaction::new_unchecked(conn, TransactionBehavior::Immediate)
            .map_err(|_| ApiError::storage())?;
        change(&tx)?;
        let plugins = self.list_in(&tx)?;
        tx.commit().map_err(|_| ApiError::storage())?;
        Ok(plugins)
    }

    pub(super) fn local(
        &self,
        conn: &Connection,
        id: &str,
    ) -> Result<Option<PluginInfo>, ApiError> {
        get_json::<LocalPlugin>(conn, &format!("{LOCAL}{id}"))
            .map(|value| value.map(|item| item.status.info(item.manifest, false)))
    }

    pub(super) fn script(&self, conn: &Connection, id: &str) -> Result<String, ApiError> {
        get_value(conn, &format!("{SCRIPT}{id}"))?.ok_or_else(ApiError::storage)
    }
}

fn get_value(conn: &Connection, key: &str) -> Result<Option<String>, ApiError> {
    conn.query_row(
        "SELECT value FROM preferences WHERE key = ?1",
        [key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|_| ApiError::storage())
}

fn get_json<T: DeserializeOwned>(conn: &Connection, key: &str) -> Result<Option<T>, ApiError> {
    get_value(conn, key)?.as_deref().map(decode).transpose()
}

fn decode<T: DeserializeOwned>(json: &str) -> Result<T, ApiError> {
    serde_json::from_str(json).map_err(|_| ApiError::storage())
}

fn put_json(conn: &Connection, key: &str, value: &impl Serialize) -> Result<(), ApiError> {
    let json = serde_json::to_string(value).map_err(|_| ApiError::storage())?;
    put_value(conn, key, &json)
}

fn put_value(conn: &Connection, key: &str, value: &str) -> Result<(), ApiError> {
    conn.execute(
        "INSERT INTO preferences(key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [key, value],
    )
    .map(drop)
    .map_err(|_| ApiError::storage())
}

fn delete(conn: &Connection, key: &str) -> Result<usize, ApiError> {
    conn.execute("DELETE FROM preferences WHERE key = ?1", [key])
        .map_err(|_| ApiError::storage())
}
