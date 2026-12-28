use std::{collections::HashSet, sync::mpsc};

use tauri::{AppHandle, Manager};
use windows::{
    core::{w, Interface, Result, HSTRING},
    Win32::{
        Storage::EnhancedStorage::{PKEY_AppUserModel_ID, PKEY_Title},
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, StructuredStorage::PROPVARIANT,
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
        },
        UI::Shell::{
            Common::{IObjectArray, IObjectCollection},
            DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW,
            PropertiesSystem::{IPropertyStore, PSCoerceToCanonicalValue},
            SetCurrentProcessExplicitAppUserModelID, ShellLink,
        },
    },
};

type Recent = Vec<(String, String)>;
struct JumpList(mpsc::Sender<Recent>);

pub(crate) fn install(app: &AppHandle) {
    let id = app.config().identifier.clone();
    // 与 Tauri 安装器的快捷方式、目标列表和各 ShellLink 使用同一 AppUserModelID。
    if let Err(err) =
        unsafe { SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(id.as_str())) }
    {
        eprintln!("无法设置任务栏应用标识：{err}");
        return;
    }
    let Ok(path) = std::env::current_exe() else {
        return;
    };
    // 串行提交，避免较早的项目快照在用户隐藏列表之后覆盖空列表。
    let (tx, rx) = mpsc::channel::<Recent>();
    let worker = std::thread::Builder::new()
        .name("jump-list".into())
        .spawn(move || {
            let exe = HSTRING::from(path.as_os_str());
            while let Ok(mut recent) = rx.recv() {
                for newer in rx.try_iter() {
                    recent = newer;
                }
                // SAFETY: 在独立线程上配对初始化/释放 COM，所有接口在返回前释放。
                unsafe {
                    if let Err(err) = CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok() {
                        eprintln!("无法初始化跳转列表：{err}");
                        continue;
                    }
                    let result = publish(&id, &exe, &recent);
                    CoUninitialize();
                    if let Err(err) = result {
                        eprintln!("无法更新跳转列表：{err}");
                    }
                }
            }
        });
    match worker {
        Ok(_) => {
            app.manage(JumpList(tx));
        }
        Err(err) => eprintln!("无法启动跳转列表：{err}"),
    }
}

pub(crate) fn refresh(app: &AppHandle, recent: &[(String, String)]) {
    if let Some(list) = app.try_state::<JumpList>() {
        let _ = list.0.send(recent.to_vec());
    }
}

// 以下函数仅在已初始化 COM 的工作线程中调用。
unsafe fn publish(id: &str, exe: &HSTRING, recent: &Recent) -> Result<()> {
    let list: ICustomDestinationList =
        CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
    list.SetAppID(&HSTRING::from(id))?;
    let mut slots = 0;
    let removed: IObjectArray = list.BeginList(&mut slots)?;
    let result = (|| {
        let tasks: IObjectCollection =
            CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
        tasks.AddObject(&link(id, exe, "新建窗口", "--new-window")?)?;
        list.AddUserTasks(&tasks)?;

        // 系统隐私策略可能禁止自定义分类；仍提交新建窗口任务并清除旧分类。
        if !recent.is_empty() && slots > 0 {
            if let Err(err) = append_recent(&list, &removed, slots, id, exe, recent) {
                eprintln!("无法显示最近项目：{err}");
            }
        }
        list.CommitList()
    })();
    if result.is_err() {
        let _ = list.AbortList();
    }
    result
}

unsafe fn append_recent(
    list: &ICustomDestinationList,
    removed: &IObjectArray,
    slots: u32,
    id: &str,
    exe: &HSTRING,
    recent: &Recent,
) -> Result<()> {
    // Shell 禁止把用户刚移除的目标加回本次事务。项目共用 exe，以参数区分。
    let mut excluded = HashSet::new();
    for index in 0..removed.GetCount()? {
        if let Ok(item) = removed.GetAt::<IShellLinkW>(index) {
            let mut buf = [0; 512];
            item.GetArguments(&mut buf)?;
            let end = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
            excluded.insert(String::from_utf16_lossy(&buf[..end]));
        }
    }
    let items: IObjectCollection =
        CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
    for (project_id, name) in recent {
        // 内部主键是 ULID；不允许项目名称或任意命令行片段进入参数。
        if ulid::Ulid::from_string(project_id).is_err() {
            continue;
        }
        let args = format!("--open-project {project_id}");
        if excluded.insert(args.clone()) {
            items.AddObject(&link(id, exe, name, &args)?)?;
            if items.GetCount()? >= slots {
                break;
            }
        }
    }
    if items.GetCount()? > 0 {
        list.AppendCategory(w!("最近项目"), &items)?;
    }
    Ok(())
}

unsafe fn link(id: &str, exe: &HSTRING, title: &str, args: &str) -> Result<IShellLinkW> {
    let item: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
    item.SetPath(exe)?;
    item.SetArguments(&HSTRING::from(args))?;
    item.SetIconLocation(exe, 0)?;
    let properties: IPropertyStore = item.cast()?;
    for (key, value) in [(PKEY_Title, title), (PKEY_AppUserModel_ID, id)] {
        let mut value = PROPVARIANT::from(value);
        PSCoerceToCanonicalValue(&key, &mut value)?;
        properties.SetValue(&key, &value)?;
    }
    properties.Commit()?;
    Ok(item)
}
