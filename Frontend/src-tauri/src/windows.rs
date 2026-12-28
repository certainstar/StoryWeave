//! 一个桌面进程管理多本书。系统快捷方式只接收项目 ID，不能指定文件路径。
use crate::{db, models::ProjectSummary, native, state::AppState};
use std::{collections::HashMap, sync::Mutex};
use tauri::{
    menu::{Menu, MenuItem, Submenu},
    AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder,
};

#[derive(Default)]
struct Startup(Mutex<HashMap<String, String>>);

struct RecentMenu(Submenu<tauri::Wry>);

fn project_arg(args: &[String]) -> Option<String> {
    match args {
        [flag, id] if flag == "--open-project" && id.parse::<ulid::Ulid>().is_ok() => {
            Some(id.clone())
        }
        _ => None,
    }
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let mut startup = HashMap::new();
    if let Some(id) = project_arg(&std::env::args().skip(1).collect::<Vec<_>>()) {
        startup.insert("main".to_owned(), id);
    }
    app.manage(Startup(Mutex::new(startup)));
    let menu = if cfg!(target_os = "macos") {
        Menu::default(app)?
    } else {
        Menu::new(app)?
    };
    let projects = Submenu::new(app, "项目", true)?;
    let recent = Submenu::new(app, "最近项目", true)?;
    projects.append(&MenuItem::with_id(
        app,
        "new-window",
        "新建窗口",
        true,
        Some("CmdOrCtrl+Shift+N"),
    )?)?;
    projects.append(&recent)?;
    menu.insert(&projects, usize::from(cfg!(target_os = "macos")))?;
    app.set_menu(menu)?;
    app.manage(RecentMenu(recent));
    app.on_menu_event(|app, event| {
        let id = event.id().as_ref();
        if id == "new-window" {
            launch(app, None);
        } else if let Some(project) = id.strip_prefix("recent:") {
            launch(app, Some(project.to_owned()));
        }
    });
    native::install(app);
    refresh(app);
    Ok(())
}

pub fn focus(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        #[cfg(target_os = "macos")]
        let _ = app.show();
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn opened(window: &WebviewWindow, summary: &ProjectSummary) {
    let _ = window.set_title(&format!("{} — 墨织", summary.name));
    refresh(window.app_handle());
}

fn show_names(conn: &rusqlite::Connection) -> bool {
    conn.query_row(
        "SELECT COALESCE((SELECT value FROM preferences WHERE key='system_recents'), '1')",
        [],
        |row| row.get::<_, String>(0),
    )
    .is_ok_and(|value| value == "1")
}

fn rebuild(app: &AppHandle) -> tauri::Result<()> {
    let (items, visible) = {
        let state = app.state::<AppState>();
        let Ok(conn) = state.app.lock() else {
            return Ok(());
        };
        let Ok(list) = db::list_projects(&conn) else {
            return Ok(());
        };
        let mut items = vec![];
        for project in list.iter().take(10) {
            let name = if list
                .iter()
                .filter(|p| p.name == project.name)
                .take(2)
                .count()
                > 1
            {
                let suffix = project.id.chars().rev().take(6).collect::<Vec<_>>();
                format!(
                    "{} · {}",
                    project.name,
                    suffix.into_iter().rev().collect::<String>()
                )
            } else {
                project.name.clone()
            };
            items.push((project.id.clone(), name));
        }
        (items, show_names(&conn))
    };
    native::refresh(app, if visible { &items } else { &[] });
    let menu = &app.state::<RecentMenu>().0;
    for item in menu.items()? {
        menu.remove(&item)?;
    }
    menu.set_enabled(!items.is_empty())?;
    for (id, name) in items {
        menu.append(&MenuItem::with_id(
            app,
            format!("recent:{id}"),
            name.replace('&', "&&"),
            true,
            None::<&str>,
        )?)?;
    }
    Ok(())
}

pub fn refresh(app: &AppHandle) {
    // 导入和重复启动可能来自后台线程，菜单对象只在主线程变更。
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Err(error) = rebuild(&handle) {
            eprintln!("最近项目菜单刷新失败：{error}");
        }
        let _ = handle.emit("projects-changed", ());
    });
}

#[tauri::command]
pub fn system_recents(app: AppHandle, visible: Option<bool>) -> Result<bool, String> {
    let state = app.state::<AppState>();
    let conn = state.app.lock().map_err(|_| "无法读取最近项目偏好")?;
    if let Some(value) = visible {
        conn.execute(
            "INSERT OR REPLACE INTO preferences (key,value) VALUES ('system_recents',?1)",
            [if value { "1" } else { "0" }],
        )
        .map_err(|_| "无法保存最近项目偏好")?;
        drop(conn);
        refresh(&app);
        Ok(value)
    } else {
        Ok(show_names(&conn))
    }
}

pub fn second_instance(app: &AppHandle, args: Vec<String>) {
    let args = args.get(1..).unwrap_or_default();
    if args.is_empty() {
        if let Some(label) = app.webview_windows().keys().next() {
            return focus(app, label);
        }
    }
    // --recent 与 --new-window 都进入带最近项目的首页。
    launch(app, project_arg(args));
}

pub fn launch(app: &AppHandle, id: Option<String>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = new_window(app.clone(), id).await {
            let _ = app.emit("window-error", error);
        }
    });
}

#[tauri::command]
pub async fn new_window(app: AppHandle, id: Option<String>) -> Result<(), String> {
    if let Some(owner) = id
        .as_deref()
        .and_then(|id| app.state::<AppState>().owner(id))
    {
        focus(&app, &owner);
        return Ok(());
    }
    let label = format!("project-{}", ulid::Ulid::new());
    let startup = app.state::<Startup>();
    if let Some(id) = id {
        startup
            .0
            .lock()
            .map_err(|_| "窗口初始化失败")?
            .insert(label.clone(), id);
    }
    let mut config = app
        .config()
        .app
        .windows
        .first()
        .ok_or("未配置主窗口")?
        .clone();
    config.label = label.clone();
    let result =
        WebviewWindowBuilder::from_config(&app, &config).and_then(|builder| builder.build());
    match result {
        Ok(_) => {
            focus(&app, &label);
            Ok(())
        }
        Err(_) => {
            if let Ok(mut ids) = startup.0.lock() {
                ids.remove(&label);
            }
            Err("无法创建窗口，请重试。".into())
        }
    }
}

#[tauri::command]
pub fn window_start(window: WebviewWindow) -> Option<String> {
    window
        .state::<Startup>()
        .0
        .lock()
        .ok()?
        .remove(window.label())
}

#[tauri::command]
pub async fn finish_close(window: WebviewWindow) -> Result<(), String> {
    window
        .state::<AppState>()
        .release(window.label())
        .map_err(|e| e.message)?;
    window.destroy().map_err(|_| "窗口关闭失败。".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn launcher_only_accepts_project_ids() {
        let id = ulid::Ulid::new().to_string();
        assert_eq!(
            project_arg(&["--open-project".into(), id.clone()]),
            Some(id)
        );
        assert_eq!(
            project_arg(&["--open-project".into(), "../book.sqlite".into()]),
            None
        );
        assert_eq!(project_arg(&["--recent".into()]), None);
    }
}
