//! 系统快捷菜单只消费项目快照，不读数据库，也不把项目当作文件。

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub(crate) use macos::{install, refresh};

#[cfg(target_os = "windows")]
mod jump_list;
#[cfg(target_os = "windows")]
pub(crate) use jump_list::{install, refresh};

// Linux 由打包的 .desktop 入口传参。未集成的 AppImage 沿用应用内菜单，
// 不在运行时改写用户的桌面文件，也不把项目名称持久化到启动器。
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub(crate) fn install(_: &tauri::AppHandle) {}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub(crate) fn refresh(_: &tauri::AppHandle, _: &[(String, String)]) {}
