//! 原生对话框是唯一的文件路径来源。预览只返回摘要和一次性凭据，不经 IPC 传正文。

use crate::error::{ApiError, CommandResult};
use crate::models::ProjectSummary;
use crate::state::AppState;
use crate::transfer;
use serde::Serialize;
use serde_json::Value;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use ulid::Ulid;

fn import_error(message: impl Into<String>) -> ApiError {
    ApiError {
        code: "IMPORT_ERROR",
        reason: None,
        message: message.into(),
    }
}

fn export_error(message: impl Into<String>) -> ApiError {
    ApiError {
        code: "EXPORT_ERROR",
        reason: None,
        message: message.into(),
    }
}

// 对话框、磁盘和 SQLite 都可能阻塞。只在工作线程等待，不占用 UI 或异步运行时。
async fn run<T: Serialize + Send + 'static>(
    task: impl FnOnce() -> Result<T, ApiError> + Send + 'static,
) -> CommandResult<T> {
    CommandResult::from_result(
        tauri::async_runtime::spawn_blocking(task)
            .await
            .unwrap_or_else(|_| Err(ApiError::storage())),
    )
}

fn save_new(path: &Path, bytes: &[u8]) -> Result<(), ApiError> {
    save_export(path, "json", "项目包", bytes)
}

/// 项目包和书稿共用独占创建与失败清理；格式与名称由各自命令白名单给出。
pub(crate) fn save_export(
    path: &Path,
    extension: &str,
    label: &str,
    bytes: &[u8],
) -> Result<(), ApiError> {
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case(extension))
    {
        return Err(export_error(format!(
            "请使用 .{extension} 扩展名保存{label}。"
        )));
    }
    // 不先判断 exists 再写入。即使用户在系统对话框中选了替换，也不截断已有文件或链接。
    let mut file = File::create_new(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            export_error("同名文件已存在，请换一个文件名。")
        } else {
            export_error(format!("无法创建{label}，请换一个保存位置。"))
        }
    })?;
    if file.write_all(bytes).and_then(|_| file.sync_all()).is_err() {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(export_error(format!(
            "{label}未写完，请检查磁盘空间后重试。"
        )));
    }
    Ok(())
}

#[tauri::command]
pub async fn project_export(window: WebviewWindow, project_id: String) -> CommandResult<bool> {
    run(move || {
        let state = window.state::<AppState>();
        state.check_owner(window.label(), &project_id)?;
        let Some(file) = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("导出 JSON 项目包")
            .add_filter("墨织项目包", &["json"])
            .set_file_name(format!(
                "墨织-{}.json",
                chrono::Local::now().format("%Y%m%d-%H%M%S")
            ))
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let mut path = file
            .into_path()
            .map_err(|_| export_error("请选择本机保存位置。"))?;
        if path.extension().is_none() {
            path.set_extension("json");
        }
        // 对话框打开期间可能已关闭项目，读取前再核对归属。
        let bytes = state.with_owned_project(window.label(), &project_id, |conn| {
            transfer::export(conn).map_err(export_error)
        })?;
        save_new(&path, &bytes)?;
        Ok(true)
    })
    .await
}

struct Pending {
    window: String,
    token: String,
    created: Instant,
    bytes: Box<[u8]>,
}

// 每个窗口只留最后一次预览，所有窗口合计不超过一个最大项目包。
static PREVIEWS: Mutex<Vec<Pending>> = Mutex::new(Vec::new());
const LIFETIME: Duration = Duration::from_secs(10 * 60);

fn read_package(path: &Path) -> Result<Vec<u8>, ApiError> {
    let unreadable = |_| import_error("无法读取项目包，请重新选择本机 JSON 文件。");
    let info = fs::metadata(path).map_err(unreadable)?;
    if !info.is_file() {
        return Err(import_error("请选择一个 JSON 文件。"));
    }
    if info.len() > transfer::MAX_BYTES {
        return Err(import_error("项目包超过 64 MiB，请缩小后重试。"));
    }
    // 文件可能在获取元数据后增长，实际读取同样设限。
    let mut bytes = Vec::with_capacity(info.len() as usize + 1);
    File::open(path)
        .map_err(unreadable)?
        .take(transfer::MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(unreadable)?;
    Ok(bytes)
}

fn preview_file(queue: &Mutex<Vec<Pending>>, window: &str, path: &Path) -> Result<Value, ApiError> {
    let mut pending = queue.lock().map_err(|_| ApiError::storage())?;
    pending.retain(|p| p.created.elapsed() < LIFETIME && p.window != window);
    let bytes = read_package(path)?;
    let used = pending.iter().map(|p| p.bytes.len()).sum::<usize>();
    if bytes.len() as u64 > transfer::MAX_BYTES {
        return Err(import_error("项目包超过 64 MiB，请缩小后重试。"));
    }
    if pending.len() >= 8 || (used + bytes.len()) as u64 > transfer::MAX_BYTES {
        return Err(import_error("请先完成或取消其他窗口的项目导入。"));
    }
    let mut summary = transfer::preview(&bytes).map_err(import_error)?;
    let token = Ulid::new().to_string();
    summary["token"] = Value::String(token.clone());
    pending.push(Pending {
        window: window.into(),
        token,
        created: Instant::now(),
        bytes: bytes.into_boxed_slice(),
    });
    Ok(summary)
}

fn take_preview(
    queue: &Mutex<Vec<Pending>>,
    window: &str,
    token: &str,
) -> Result<Box<[u8]>, ApiError> {
    let mut pending = queue.lock().map_err(|_| ApiError::storage())?;
    pending.retain(|p| p.created.elapsed() < LIFETIME);
    let index = pending
        .iter()
        .position(|p| p.window == window && p.token == token)
        .ok_or_else(|| import_error("预览已失效，请重新选择项目包。"))?;
    Ok(pending.swap_remove(index).bytes)
}

#[tauri::command]
pub async fn project_import_preview(window: WebviewWindow) -> CommandResult<Option<Value>> {
    run(move || {
        let Some(file) = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("选择 JSON 项目包")
            .add_filter("墨织项目包", &["json"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = file
            .into_path()
            .map_err(|_| import_error("请选择本机 JSON 文件。"))?;
        preview_file(&PREVIEWS, window.label(), &path).map(Some)
    })
    .await
}

#[tauri::command]
pub async fn project_import_confirm(
    window: WebviewWindow,
    token: String,
) -> CommandResult<ProjectSummary> {
    run(move || {
        let app = window.app_handle().clone();
        let state = app.state::<AppState>();
        let summary = {
            let db = state.app.lock().map_err(|_| ApiError::storage())?;
            let bytes = take_preview(&PREVIEWS, window.label(), &token)?;
            transfer::import(&db, &state.data_dir, &bytes).map_err(import_error)?
        };
        crate::windows::refresh(&app);
        Ok(summary)
    })
    .await
}

#[tauri::command]
pub async fn project_import_cancel(window: WebviewWindow, token: String) -> CommandResult<()> {
    run(move || take_preview(&PREVIEWS, window.label(), &token).map(drop)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use rusqlite::Connection;

    #[test]
    fn export_never_replaces_existing_files_even_through_a_link() {
        let dir = std::env::temp_dir().join(Ulid::new().to_string());
        fs::create_dir(&dir).unwrap();
        let db = dir.join("app.sqlite");
        let json = dir.join("copy.json");
        fs::write(&db, b"original").unwrap();
        fs::hard_link(&db, &json).unwrap();
        assert!(save_new(&db, b"bad").is_err());
        assert!(save_new(&json, b"bad").is_err());
        assert_eq!(fs::read(&db).unwrap(), b"original");
        assert!(save_new(&dir.join("new.db"), b"bad").is_err());
        let fresh = dir.join("new.JSON");
        save_new(&fresh, b"first").unwrap();
        assert!(save_new(&fresh, b"second").is_err());
        assert_eq!(fs::read(&fresh).unwrap(), b"first");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn preview_is_immutable_single_use_and_window_scoped() {
        let dir = std::env::temp_dir().join(Ulid::new().to_string());
        let app = Connection::open_in_memory().unwrap();
        db::migrate_app(&app).unwrap();
        let source = db::create_project(&app, &db::project_dir(&dir), "原稿", "").unwrap();
        let bytes = transfer::export(&db::connect(Path::new(&source.path)).unwrap()).unwrap();
        let path = dir.join("export.json");
        save_new(&path, &bytes).unwrap();
        let queue = Mutex::new(Vec::new());
        let first = preview_file(&queue, "home", &path).unwrap();
        let preview = preview_file(&queue, "home", &path).unwrap();
        let token = preview["token"].as_str().unwrap();
        assert_eq!(preview["name"], "原稿");
        assert!(take_preview(&queue, "home", first["token"].as_str().unwrap()).is_err());
        assert!(take_preview(&queue, "other", token).is_err());
        fs::write(&path, b"changed").unwrap();
        assert_eq!(take_preview(&queue, "home", token).unwrap().as_ref(), bytes);
        assert!(take_preview(&queue, "home", token).is_err());
        assert!(preview_file(&queue, "home", &path).is_err());
        File::create(&path)
            .unwrap()
            .set_len(transfer::MAX_BYTES + 1)
            .unwrap();
        assert!(read_package(&path).is_err());
        assert!(queue.lock().unwrap().is_empty());
        fs::remove_dir_all(dir).unwrap();
    }
}
