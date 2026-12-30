use super::manifest::{invalid_manifest, Kind, Manifest};
use crate::error::ApiError;
use std::fs::{self, Metadata, OpenOptions};
use std::io::Read;
use std::path::Path;

pub(super) const MANIFEST_MAX: u64 = 64 * 1024;
pub(super) const SCRIPT_MAX: u64 = 128 * 1024;

pub(super) struct Bundle {
    pub(super) manifest: Manifest,
    pub(super) script: Option<String>,
}

impl Bundle {
    pub(super) fn example(id: &str) -> Result<Self, ApiError> {
        // 只接受随包示例 ID，不把调用参数当作文件路径。
        let (raw, script) = match id {
            "example.clean-spacing" => (
                include_bytes!("../../../../Docs/examples/plugins/clean-spacing/manifest.json")
                    .as_slice(),
                None,
            ),
            "example.paragraph-prefix" => (
                include_bytes!("../../../../Docs/examples/plugins/paragraph-prefix/manifest.json")
                    .as_slice(),
                Some(include_str!(
                    "../../../../Docs/examples/plugins/paragraph-prefix/main.js"
                )),
            ),
            _ => return Err(ApiError::not_found()),
        };
        if raw.len() as u64 > MANIFEST_MAX || script.is_some_and(|s| s.len() as u64 > SCRIPT_MAX) {
            return Err(file_error("内置示例超过大小限制。"));
        }
        let manifest = Manifest::parse_imported(raw)?;
        if manifest.id != id || (manifest.kind == Kind::Javascript) != script.is_some() {
            return Err(invalid_manifest("内置示例与清单不一致。"));
        }
        Ok(Self {
            manifest,
            script: script.map(str::to_owned),
        })
    }

    pub(super) fn read(path: &Path) -> Result<Self, ApiError> {
        if !path.file_name().is_some_and(|name| name == "manifest.json") {
            return Err(invalid_manifest("请选择名为 manifest.json 的插件清单。"));
        }
        let manifest =
            Manifest::parse_imported(&read_regular(path, "manifest.json", MANIFEST_MAX)?)?;
        let script = if manifest.kind == Kind::Javascript {
            let bytes = read_regular(&path.with_file_name("main.js"), "main.js", SCRIPT_MAX)?;
            Some(String::from_utf8(bytes).map_err(|_| file_error("main.js 必须是 UTF-8 文本。"))?)
        } else {
            None
        };
        Ok(Self { manifest, script })
    }
}

pub(super) fn file_error(message: impl Into<String>) -> ApiError {
    ApiError::validation("PLUGIN_FILE", message)
}

fn read_regular(path: &Path, name: &str, max: u64) -> Result<Vec<u8>, ApiError> {
    let unreadable = |_| file_error(format!("无法读取 {name}，请检查该文件是否存在。"));
    let not_regular = || file_error(format!("{name} 必须是普通文件，不能是链接。"));
    let too_large = || file_error(format!("{name} 不能超过 {} KiB。", max / 1024));
    let before = fs::symlink_metadata(path).map_err(unreadable)?;
    if !regular(&before) {
        return Err(not_regular());
    }
    if before.len() > max {
        return Err(too_large());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    no_follow(&mut options);
    let file = options.open(path).map_err(unreadable)?;
    let opened = file.metadata().map_err(unreadable)?;
    let current = fs::symlink_metadata(path).map_err(unreadable)?;
    if !regular(&opened) || !regular(&current) || !same_file(&opened, &current) {
        return Err(not_regular());
    }
    if opened.len() > max {
        return Err(too_large());
    }
    // 元数据显示合法大小后文件可能增长，读取也必须单独限流。
    let mut bytes = Vec::with_capacity(opened.len() as usize);
    file.take(max + 1)
        .read_to_end(&mut bytes)
        .map_err(unreadable)?;
    if bytes.len() as u64 > max {
        return Err(too_large());
    }
    Ok(bytes)
}

fn regular(metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // FILE_ATTRIBUTE_REPARSE_POINT 还覆盖非符号链接的重解析点。
        if metadata.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    metadata.is_file()
}

#[cfg(unix)]
fn same_file(opened: &Metadata, current: &Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    opened.dev() == current.dev() && opened.ino() == current.ino()
}

#[cfg(not(unix))]
fn same_file(_: &Metadata, _: &Metadata) -> bool {
    // Windows 的句柄用 OPEN_REPARSE_POINT 打开，随后校验句柄的重解析属性。
    true
}

#[cfg(target_os = "macos")]
fn no_follow(options: &mut OpenOptions) {
    use std::os::unix::fs::OpenOptionsExt;
    // O_NOFOLLOW | O_NONBLOCK：避免检查后被换成链接或阻塞打开的 FIFO。
    options.custom_flags(0x100 | 0x4);
}

#[cfg(target_os = "linux")]
fn no_follow(options: &mut OpenOptions) {
    use std::os::unix::fs::OpenOptionsExt;
    // 这些 Linux ABI 的 O_NOFOLLOW/O_NONBLOCK 取值不同。
    #[cfg(any(
        target_arch = "arm",
        target_arch = "aarch64",
        target_arch = "powerpc",
        target_arch = "powerpc64"
    ))]
    const O_NOFOLLOW: i32 = 0o100000;
    #[cfg(not(any(
        target_arch = "arm",
        target_arch = "aarch64",
        target_arch = "powerpc",
        target_arch = "powerpc64"
    )))]
    const O_NOFOLLOW: i32 = 0o400000;
    #[cfg(any(
        target_arch = "mips",
        target_arch = "mips64",
        target_arch = "mips32r6",
        target_arch = "mips64r6"
    ))]
    const O_NONBLOCK: i32 = 0o200;
    #[cfg(not(any(
        target_arch = "mips",
        target_arch = "mips64",
        target_arch = "mips32r6",
        target_arch = "mips64r6"
    )))]
    const O_NONBLOCK: i32 = 0o4000;
    options.custom_flags(O_NOFOLLOW | O_NONBLOCK);
}

#[cfg(windows)]
fn no_follow(options: &mut OpenOptions) {
    use std::os::windows::fs::OpenOptionsExt;
    options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
fn no_follow(_: &mut OpenOptions) {}
