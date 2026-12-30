//! 插件安装与授权。用户内容只由显式运行请求交给 JavaScript 运行时。

mod catalog;
mod import;
mod manifest;
pub(crate) mod runtime;

use crate::error::ApiError;
use crate::state::AppState;
pub(crate) use catalog::PluginHost;
use import::Bundle;
use manifest::{Kind, Manifest, Scope, OFFICIAL_PREFIX};
use runtime::RunResult;
use rusqlite::Connection;
use serde::Serialize;
use std::path::Path;

const TEXT_MAX: usize = 512 * 1024;
const VALUE_MAX: usize = 1024;

#[derive(Debug, Clone, Serialize)]
pub struct PluginInfo {
    pub manifest: Manifest,
    pub official: bool,
    pub enabled: bool,
    pub revision: String,
}

pub(crate) fn import_file(state: &AppState, path: &Path) -> Result<Vec<PluginInfo>, ApiError> {
    let bundle = Bundle::read(path)?;
    let conn = state.app.lock().map_err(|_| ApiError::storage())?;
    state.plugins.install(&conn, bundle, false)
}

pub(crate) fn import_example(state: &AppState, id: &str) -> Result<Vec<PluginInfo>, ApiError> {
    let bundle = Bundle::example(id)?;
    let conn = state.app.lock().map_err(|_| ApiError::storage())?;
    state.plugins.install(&conn, bundle, true)
}

pub(crate) struct RunRequest {
    pub project_id: String,
    pub chapter_id: String,
    pub id: String,
    pub revision: String,
    pub command_id: String,
    pub scope: String,
    pub text: String,
    pub value: String,
}

pub(crate) fn run(
    state: &AppState,
    label: &str,
    request: RunRequest,
) -> Result<RunResult, ApiError> {
    run_with(state, label, request, runtime::run)
}

fn run_with(
    state: &AppState,
    label: &str,
    request: RunRequest,
    execute: impl FnOnce(&str, &str, &str, &str) -> Result<RunResult, ApiError>,
) -> Result<RunResult, ApiError> {
    if request.text.len() > TEXT_MAX {
        return Err(ApiError::validation(
            "INPUT_TOO_LARGE",
            "交给插件的文本不能超过 512 KiB。",
        ));
    }
    if request.value.len() > VALUE_MAX {
        return Err(ApiError::validation(
            "PARAMETER_TOO_LARGE",
            "插件的输入参数不能超过 1024 字节。",
        ));
    }
    let scope = Scope::parse(&request.scope).ok_or_else(scope_error)?;
    let (claim_id, script) = state.with_owned_chapter(
        label,
        &request.project_id,
        &request.chapter_id,
        None,
        |claim_id| {
            let conn = state.app.lock().map_err(|_| ApiError::storage())?;
            let tx = conn
                .unchecked_transaction()
                .map_err(|_| ApiError::storage())?;
            authorize(&state.plugins, &tx, &request, scope)?;
            Ok((claim_id, state.plugins.script(&tx, &request.id)?))
        },
    )?;

    // 执行期间不持有项目、章节连接或应用库的锁。只传用户确认的三个值。
    let result = execute(&script, &request.text, &request.scope, &request.value);

    // 包括运行失败在内，结束后才重新获取当前归属、章节和授权状态。
    state.with_owned_chapter(
        label,
        &request.project_id,
        &request.chapter_id,
        Some(claim_id),
        |_| {
            let conn = state.app.lock().map_err(|_| ApiError::storage())?;
            authorize(&state.plugins, &conn, &request, scope)?;
            let result = result?;
            if result.text.len() > TEXT_MAX {
                return Err(ApiError::validation(
                    "OUTPUT_TOO_LARGE",
                    "插件结果不能超过 512 KiB。",
                ));
            }
            Ok(result)
        },
    )
}

fn authorize(
    host: &PluginHost,
    conn: &Connection,
    request: &RunRequest,
    scope: Scope,
) -> Result<(), ApiError> {
    let only_js = || ApiError::validation("PLUGIN_KIND", "此命令只运行 JavaScript 插件。");
    if request.id.starts_with(OFFICIAL_PREFIX) {
        return Err(only_js());
    }
    let info = host
        .local(conn, &request.id)?
        .ok_or_else(ApiError::not_found)?;
    if info.manifest.kind != Kind::Javascript {
        return Err(only_js());
    }
    if info.revision != request.revision {
        return Err(ApiError::validation(
            "PLUGIN_REVISION",
            "插件已变更，请重新选择命令并预览。",
        ));
    }
    if !info.enabled {
        return Err(ApiError::validation(
            "PLUGIN_DISABLED",
            "请在设置中启用此插件。",
        ));
    }
    let command = info
        .manifest
        .commands
        .iter()
        .find(|cmd| cmd.id == request.command_id)
        .ok_or_else(ApiError::not_found)?;
    if !command.scopes.contains(&scope) {
        return Err(scope_error());
    }
    if command.prompt.is_none() && !request.value.is_empty() {
        return Err(ApiError::validation(
            "PLUGIN_VALUE",
            "此插件命令没有声明输入参数。",
        ));
    }
    Ok(())
}

fn scope_error() -> ApiError {
    ApiError::validation("PLUGIN_SCOPE", "此插件命令不支持指定范围。")
}

#[cfg(test)]
mod tests;
