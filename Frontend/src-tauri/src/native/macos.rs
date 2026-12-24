use std::sync::{Mutex, OnceLock};

use objc2::{
    ffi::class_addMethod,
    rc::Retained,
    runtime::{AnyObject, Imp, Sel},
    sel, MainThreadMarker,
};
use objc2_app_kit::{NSApplication, NSMenu, NSMenuItem};
use objc2_foundation::NSString;
use tauri::{AppHandle, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();
static RECENT: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

pub(crate) fn refresh(_: &AppHandle, recent: &[(String, String)]) {
    *RECENT.lock().unwrap_or_else(|e| e.into_inner()) = recent.to_vec();
}

pub(crate) fn install(app: &AppHandle) {
    let handle = app.clone();
    if let Err(err) = app.run_on_main_thread(move || {
        if APP.set(handle).is_err() {
            return;
        }
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let ns_app = NSApplication::sharedApplication(mtm);
        let Some(delegate) = ns_app.delegate() else {
            return;
        };
        let target: &AnyObject = (*delegate).as_ref();
        let class = target.class();
        let menu = sel!(applicationDockMenu:);
        let action = sel!(storyWeaveDockAction:);
        if class.instance_method(menu).is_some() || class.instance_method(action).is_some() {
            eprintln!("应用代理已提供 Dock 菜单，跳过安装");
            return;
        }

        // 仅给现有 Tao 代理类补上两个方法，不替换代理或覆盖任何生命周期回调。
        // SAFETY: 两个 IMP 的 ABI 分别是 void(id, SEL, id) 和 id(id, SEL, id)；
        // AppKit 在主线程调用，applicationDockMenu: 按 +0 约定返回菜单。
        let installed = unsafe {
            let class = std::ptr::from_ref(class).cast_mut();
            type Click = extern "C-unwind" fn(&AnyObject, Sel, &NSMenuItem);
            type Build = extern "C-unwind" fn(&AnyObject, Sel, &NSApplication) -> *mut NSMenu;
            class_addMethod(
                class,
                action,
                std::mem::transmute::<Click, Imp>(clicked),
                c"v@:@".as_ptr(),
            )
            .as_bool()
                && class_addMethod(
                    class,
                    menu,
                    std::mem::transmute::<Build, Imp>(dock_menu),
                    c"@@:@".as_ptr(),
                )
                .as_bool()
        };
        if installed {
            // 让 AppKit 重新查询代理支持的可选方法。
            ns_app.setDelegate(Some(&delegate));
        } else {
            eprintln!("无法注册 Dock 菜单");
        }
    }) {
        eprintln!("无法安装 Dock 菜单：{err}");
    }
}

extern "C-unwind" fn dock_menu(target: &AnyObject, _: Sel, _: &NSApplication) -> *mut NSMenu {
    let (Some(app), Some(mtm)) = (APP.get(), MainThreadMarker::new()) else {
        return std::ptr::null_mut();
    };
    let menu = NSMenu::new(mtm);
    menu.setAutoenablesItems(false);
    let add = |title: &str, command: &str| {
        // SAFETY: target 是上面注册了该选择子的应用代理，生命周期覆盖菜单。
        // 每项自带不可变的 NSString 标识，刷新或重排列表不会改变点击目标。
        unsafe {
            let item = menu.addItemWithTitle_action_keyEquivalent(
                &NSString::from_str(title),
                Some(sel!(storyWeaveDockAction:)),
                &NSString::from_str(""),
            );
            item.setTarget(Some(target));
            item.setRepresentedObject(Some(&NSString::from_str(command)));
        }
    };
    let section = |title: &str| {
        menu.addItem(&NSMenuItem::separatorItem(mtm));
        let header = NSMenuItem::new(mtm);
        header.setTitle(&NSString::from_str(title));
        header.setEnabled(false);
        menu.addItem(&header);
    };
    add("新建窗口", "new");
    let recent = RECENT.lock().unwrap_or_else(|e| e.into_inner()).clone();
    if !recent.is_empty() {
        section("最近项目");
        for (id, name) in recent {
            add(&name, &format!("project:{id}"));
        }
    }

    // 打开菜单时才读取窗口，确保改名、最小化和关闭都不依赖项目刷新。
    let mut windows: Vec<_> = app
        .webview_windows()
        .into_iter()
        .filter_map(|(label, window)| Some((window.title().ok()?, label)))
        .collect();
    windows.sort();
    if !windows.is_empty() {
        section("已有窗口");
        for (title, label) in windows {
            add(&title, &format!("window:{label}"));
        }
    }
    Retained::autorelease_return(menu)
}

extern "C-unwind" fn clicked(_: &AnyObject, _: Sel, sender: &NSMenuItem) {
    let (Some(app), Some(value)) = (APP.get(), sender.representedObject()) else {
        return;
    };
    let Some(command) = value.downcast_ref::<NSString>() else {
        return;
    };
    let command = command.to_string();
    if command == "new" {
        crate::windows::launch(app, None);
    } else if let Some(id) = command.strip_prefix("project:") {
        crate::windows::launch(app, Some(id.to_owned()));
    } else if let Some(label) = command.strip_prefix("window:") {
        if let Some(window) = app.get_webview_window(label) {
            let _ = app.show();
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
}
