//! 墨织桌面进程。窗口里的页面通过命令读写本机 SQLite，不另开服务。

mod commands;
mod db;
mod domain;
mod error;
mod manuscript;
mod models;
mod native;
mod package_io;
mod plugins;
mod state;
mod strict_json;
mod transfer;
mod vocab;
mod windows;

use state::{app_db_path, AppState};
use tauri::Manager;

fn desktop_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

/// 启动应用，打开应用库，并注册全部命令。
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            windows::second_instance(app, args);
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db_path = app_db_path(&data_dir);
            let conn = db::connect(&db_path).map_err(|err| err.message)?;
            db::migrate_app(&conn).map_err(|err| err.message)?;
            app.manage(AppState::new(conn, data_dir));
            windows::install(app.handle())?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(state) = window.try_state::<AppState>() {
                    let _ = state.release(window.label());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            windows::new_window,
            windows::window_start,
            windows::finish_close,
            windows::system_recents,
            manuscript::manuscript_export,
            package_io::project_export,
            package_io::project_import_preview,
            package_io::project_import_confirm,
            package_io::project_import_cancel,
            commands::app_get_state,
            commands::app_set_theme,
            commands::app_set_leave_draft,
            commands::app_dismiss_recovery,
            commands::plugin_list,
            commands::plugin_import,
            commands::plugin_set_enabled,
            commands::plugin_remove,
            commands::plugin_run,
            commands::vocab_list,
            commands::vocab_list_for_project,
            commands::vocab_ensure,
            commands::project_list,
            commands::project_create,
            commands::project_open,
            commands::project_update,
            commands::project_close,
            commands::project_delete,
            commands::studio_list,
            commands::studio_get,
            commands::studio_put,
            commands::studio_delete,
            commands::character_list,
            commands::character_create,
            commands::character_update,
            commands::character_delete,
            commands::relation_list,
            commands::relation_create,
            commands::relation_update,
            commands::relation_delete,
            commands::graph_layout_get,
            commands::graph_layout_save,
            commands::event_list,
            commands::event_create,
            commands::event_update,
            commands::event_delete,
            commands::event_reorder,
            commands::story_arc_list,
            commands::story_arc_create,
            commands::story_arc_update,
            commands::story_arc_delete,
            commands::story_arc_set_events,
            commands::story_arc_reorder,
            commands::chapter_list,
            commands::chapter_create,
            commands::chapter_update,
            commands::chapter_delete,
            commands::chapter_reorder,
            commands::scene_list,
            commands::scene_create,
            commands::scene_update,
            commands::scene_delete,
            commands::scene_reorder,
            commands::note_list,
            commands::note_create,
            commands::note_update,
            commands::note_delete,
            commands::note_reorder,
            commands::search_query,
            commands::backup_create,
            commands::backup_list,
            commands::backup_preview,
            commands::backup_chapter,
            commands::backup_preview_close,
            commands::backup_restore,
        ])
        .build(desktop_context())
        .expect("墨织没有启动")
        .run(|app, event| match event {
            // Cmd+Q 等应用级退出同样要经过各窗口的前端保存确认。
            tauri::RunEvent::ExitRequested { api, .. } => {
                let live = app.webview_windows();
                if !live.is_empty() {
                    api.prevent_exit();
                    for window in live.values() {
                        let _ = window.close();
                    }
                }
            }
            tauri::RunEvent::Exit => {
                if let Some(state) = app.try_state::<AppState>() {
                    if let Ok(conn) = state.app.lock() {
                        let _ = db::mark_clean(&conn);
                    }
                }
            }
            _ => {}
        });
}

#[test]
fn project_windows_can_invoke_desktop_commands() {
    // generate_handler! 只注册命令。用桌面构建实际解析出的权限检查两个窗口入口。
    let mut context = desktop_context();
    let acl = context.runtime_authority_mut();
    for command in [
        "project_open",
        "studio_list",
        "studio_get",
        "studio_put",
        "studio_delete",
        "manuscript_export",
        "backup_preview",
        "backup_chapter",
        "backup_preview_close",
        "backup_restore",
        "plugin_list",
        "plugin_import",
        "plugin_set_enabled",
        "plugin_remove",
        "plugin_run",
    ] {
        for label in ["main", "project-test"] {
            assert!(
                acl.resolve_access(command, label, label, &tauri::ipc::Origin::Local)
                    .is_some(),
                "{label} 缺少 {command} 权限，请检查 permissions/storyweave.toml"
            );
        }
    }
}
