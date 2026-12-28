//! 书稿由前端统一排版。IPC 只收书稿字节和格式，保存路径只能来自系统对话框。

use crate::error::ApiError;
use crate::state::AppState;
#[cfg(test)]
use std::fs;
use std::path::Path;
use tauri::ipc::{InvokeBody, Request};
use tauri::{Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

fn export_error(message: &str) -> ApiError {
    ApiError {
        code: "EXPORT_ERROR",
        reason: None,
        message: message.into(),
    }
}

fn format_info(format: &str) -> Result<(&'static str, &'static str), ApiError> {
    match format {
        "txt" => Ok(("纯文本", "txt")),
        "md" => Ok(("Markdown", "md")),
        "docx" => Ok(("Word 文档", "docx")),
        _ => Err(export_error("请选择 TXT、Markdown 或 Word 格式。")),
    }
}

fn save_new(path: &Path, extension: &str, bytes: &[u8]) -> Result<(), ApiError> {
    crate::package_io::save_export(path, extension, "书稿", bytes)
}

#[tauri::command]
pub async fn manuscript_export(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<bool, ApiError> {
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
    };
    let project_id = header("x-project-id").to_owned();
    let (label, ext) = format_info(header("x-manuscript-format"))?;
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) if !bytes.is_empty() => bytes.clone(),
        _ => return Err(export_error("未收到书稿内容，请重新导出。")),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state = window.state::<AppState>();
        state.check_owner(window.label(), &project_id)?;
        let Some(file) = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("导出书稿")
            .add_filter(label, &[ext])
            .set_file_name(format!(
                "书稿-{}.{ext}",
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
            path.set_extension(ext);
        }
        // 选择保存位置时不持锁。落盘前重新确认项目仍属于当前窗口。
        state.with_owned_project(window.label(), &project_id, |_| {
            save_new(&path, ext, &bytes)
        })?;
        Ok(true)
    })
    .await
    .map_err(|_| ApiError::storage())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manuscript_only_creates_new_files_of_the_chosen_format() {
        let dir = std::env::temp_dir().join(ulid::Ulid::new().to_string());
        fs::create_dir(&dir).unwrap();
        let original = dir.join("project.sqlite");
        let link = dir.join("硬链接.md");
        fs::write(&original, b"original").unwrap();
        fs::hard_link(&original, &link).unwrap();
        assert!(format_info("sqlite").is_err());
        assert!(save_new(&link, "md", b"bad").is_err());
        assert_eq!(fs::read(&original).unwrap(), b"original");
        for format in ["txt", "md", "docx"] {
            let (_, ext) = format_info(format).unwrap();
            let path = dir.join(format!("书稿.{}", ext.to_uppercase()));
            assert!(save_new(&dir.join("bad.json"), ext, b"bad").is_err());
            save_new(&path, ext, "原稿".as_bytes()).unwrap();
            assert!(save_new(&path, ext, b"bad").is_err());
            assert_eq!(fs::read(&path).unwrap(), "原稿".as_bytes());
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
