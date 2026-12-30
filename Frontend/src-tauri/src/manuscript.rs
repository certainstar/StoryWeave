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

fn manuscript_bytes(body: &InvokeBody) -> Result<Vec<u8>, ApiError> {
    match body {
        InvokeBody::Raw(bytes) if !bytes.is_empty() => Ok(bytes.clone()),
        // Tauri 回退到 postMessage 时会把 ArrayBuffer 序列化为 JSON 字节数组。
        InvokeBody::Json(serde_json::Value::Array(values)) if !values.is_empty() => values
            .iter()
            .map(|value| {
                value
                    .as_u64()
                    .and_then(|n| u8::try_from(n).ok())
                    .ok_or_else(|| export_error("书稿内容格式无效，请重新导出。"))
            })
            .collect(),
        _ => Err(export_error("未收到书稿内容，请重新导出。")),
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
    let bytes = manuscript_bytes(request.body())?;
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
    use serde_json::json;

    #[test]
    fn raw_and_post_message_preserve_manuscript_bytes() {
        for bytes in [
            "书稿\n\n星辰 🌙".as_bytes(),
            "# 书稿\n\n## 第 1 章".as_bytes(),
            b"PK\x03\x04\x00\x80\xff",
        ] {
            let raw = InvokeBody::Raw(bytes.to_vec());
            let json = InvokeBody::Json(json!(bytes));
            assert_eq!(manuscript_bytes(&raw).unwrap(), bytes);
            assert_eq!(manuscript_bytes(&json).unwrap(), bytes);
        }
    }

    #[test]
    fn rejects_empty_and_invalid_manuscript_payloads() {
        assert!(manuscript_bytes(&InvokeBody::Raw(vec![])).is_err());
        for value in [
            json!([]),
            json!(null),
            json!("书稿"),
            json!({"bytes": [65]}),
            json!([65, "66"]),
            json!([65, null]),
            json!([65, true]),
            json!([65, [66]]),
            json!([65, 1.5]),
            json!([65, -1]),
            json!([65, 256]),
        ] {
            let err = manuscript_bytes(&InvokeBody::Json(value)).unwrap_err();
            assert_eq!(err.code, "EXPORT_ERROR");
        }
    }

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
