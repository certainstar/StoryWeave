<p align="center">
  <img src="Frontend/public/icon.png" width="120" alt="墨织图标：两缕墨线交织，交点是一颗朱砂">
</p>

<h1 align="center">StoryWeave</h1>

<p align="center">
  <strong>墨织</strong><br>
  给长篇小说作者的开源桌面工作台。<br>
  离线写正文，随手查人物，按故事时间与章节顺序梳理剧情。
</p>

<p align="center">
  <a href="https://github.com/certainstar/StoryWeave"><img alt="GitHub" src="https://img.shields.io/badge/GitHub-certainstar%2FStoryWeave-1c1915?style=flat-square&logo=github"></a>
  <a href="https://github.com/certainstar/StoryWeave/stargazers"><img alt="Stars" src="https://img.shields.io/badge/stars-GitHub-1c1915?style=flat-square&logo=github"></a>
  <a href="https://github.com/certainstar/StoryWeave/releases"><img alt="Downloads" src="https://img.shields.io/badge/downloads-releases-1c1915?style=flat-square&logo=github"></a>
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/license-MIT-C23B32?style=flat-square"></a>
  <img alt="平台：macOS、Windows、Linux" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-1c1915?style=flat-square">
  <img alt="阶段：桌面预览" src="https://img.shields.io/badge/status-desktop%20preview-C23B32?style=flat-square">
</p>

<p align="center">
  <a href="#下载">下载安装</a> ·
  <a href="#第一次使用">第一次使用</a> ·
  <a href="Docs/Editor.md">写作指南</a> ·
  <a href="#保存备份与换机">保存与换机</a> ·
  <a href="#开发">本地开发</a> ·
  <a href="Docs/OKR.md">验收进度</a> ·
  <a href="Docs/Privacy.md">隐私</a> ·
  <a href="Changelog/CHANGELOG.md">变更记录</a>
</p>

**0.1.0 桌面预览** · 无需账号，作品保存在本机。你可以同时打开几本书，在正文里查看人物此时的年龄，也可以从时间线查到一件往事第一次在哪一章被讲出来。

当前提供 macOS、Windows 和 Linux 的构建配置。安装包是否可下载、哪些系统已经实测，请看[下载](#下载)和[验收记录](Docs/OKR.md)。重要手稿请另存一份异机备份。

## 第一次使用

1. **打开示例。** 首页选「写入示例《北境剑录》」，也可以直接新建自己的项目。桌面版示例会保存到本机；若已有同名项目，会打开已有项目。
2. **试写一章。** 进入「06 章节」，左键点「雪线」。把鼠标移到「林默」的下划线上，查看他在这一章的年龄。点「固定」留在正文旁，点「查看档案」在侧栏编辑人物。
3. **查一段倒叙。** 右键点「旧约」查看关联事件，不会切走正在写的「雪线」。进入「05 时间线」，对照「边镇夜袭」与「林默南下」的故事顺序和首次叙述章节。
4. **通读全书。** 进入「08 翻阅」按章节顺序翻页，使用目录跳章或给当前页加书签。

新建项目时点「项目板块」，可选「专注写作」「长篇创作」「世界构建」或逐项勾选。旧项目保留原八个视图。到「设置 → 项目板块」可随时调整这本书的侧栏，也可重新播放首次进入时的新手引导。关闭板块只隐藏入口，内容和关联仍在；概览和设置始终可达。

概览固定为 `01`，其余板块按勾选顺序连续编号，重新勾选会排到末尾。不在输入框或编辑器内时，`Alt+1` 至 `Alt+8` 仍对应原八个视图，不随侧栏排序改变，隐藏项不响应。顶栏齿轮打开设置，可查看快捷键及更换主题。桌面窗口最小尺寸为 960 × 640。

## 功能

### 写作与改稿

「06 章节」使用单栏纯文本编辑器，可切换全屏。旧稿不做转换，`#`、`**` 等格式标记在正文里就是普通文字。独立的「08 翻阅」仍兼容旧稿的 Markdown 排版。写作工具栏提供三个入口：

- **插入**：搜索姓名、别名或本章场景标题，点击结果即可插入，也可用 `↑` / `↓` 选择、回车确认。只写入文字，不自动修改关联。
- **改稿**：查找本章、逐个或全部替换、检查相邻段落中的重复词。可限定选区查重、忽略词语，整批替换只需一次撤销。
- **写作设置**：调整字号、行距、栏宽，开关段首两字视觉缩进、中文标点配对、打字机滚动和人物辅助。视觉缩进不会给原文添加空格。

正文中按 `⌘F` / `Ctrl+F` 查找，`⌘⇧F` / `Ctrl+Shift+F` 替换。`Esc` 先关闭当前浮层，再退出全屏。光标、选区和滚动位置按项目和章节在本机记忆。详见[写作指南](Docs/Editor.md)。

### 人物、剧情与资料

- **人物与关系图**：记录别名、身份、性格、目标和生辰。创建有向或无向关系，按关系类型筛选，拖动节点并保存布局。人物状态、关系类型等支持项目自定义词条。
- **人物提示**：只匹配本书姓名和别名。生辰、章节和场景日期支持 `YYYY` 或 `YYYY-MM-DD`。年龄默认按章节日期计算，也可指定本章场景；只填年份时可能显示范围，缺少日期不猜测。
- **故事线与时间线**：同一事件可以属于多条故事线，各自排序。时间线按作者指定的故事顺序排列，支持「承安三年冬」等自由纪年；首次叙述章节来自显式事件关联。
- **世界设定与地图设计**：按分类整理设定，关联人物和章节。在空白地图或导入的底图上分层绘制山川、路线，标出地点并关联设定和章节。详见[底图限制](Docs/Editor.md#绘制地图)。
- **伏笔追踪**：按章节记录埋设、推进和回收，筛出未回收的线索，跳回原章。
- **列表与搜索**：章节可切到紧凑目录，人物可切到名册。用笔记标签整理灵感；顶栏只显示本书已启用板块的搜索结果。

### 导出书稿

启用「章节」后，在章节页或「设置 → 项目数据」点「导出书稿」。可选整书、当前章或多选章节，按原章序和章号生成 UTF-8 TXT、Markdown 或 Word（DOCX）。只含书名、章节标题和正文；要保留设定和关联，请导出完整项目包。

### 多窗口与工作区

用「项目 → 新建窗口」或 `⌘⇧N` / `Ctrl+Shift+N` 同时打开不同作品。重复打开同一本书会聚焦已有窗口，同名项目以 ID 区分。首页和「项目 → 最近项目」可快速返回作品。

macOS Dock 和 Windows 任务栏可显示近期书名，可在「设置 → 项目数据」关闭。支持桌面快捷操作的 Linux 启动器提供「新建窗口」和「最近项目」。工作区卡片可用右键或 `Shift+F10` 打开对应操作。主题可选宣纸、夜墨、四君子、山海和龙凤。

## 保存、备份与换机

**自动保存写回当前项目，快照用于回退，JSON 用于迁移。** 三者用途不同：

1. 编辑停顿约 800 毫秒后写入本机 SQLite。顶栏保留上次成功时间，空心点表示待保存，实心点表示写入中。失败时请先重试，必要时另存未保存的文字。
2. 大改前到「设置 → 快照 → 做一份快照」。点「预览与恢复」可核对两版的保存时间、字数、资料变化，并按章对照正文。确认后会先自动保存一份「恢复前备份」，再替换当前内容；想回退时点「预览恢复前版本」。每个项目只保留最近 10 份（含恢复前备份），共享未变化的数据块。删除项目会一并删除本机项目库和快照。
3. 换机时在「设置 → 项目数据 → 完整项目包」点「导出 JSON 项目包」，选择新文件名。将文件复制到目标电脑，在首页选「导入 JSON 项目包」，核对预览后选「导入为新项目」。不会覆盖或合并原书，两份作品之后互不联动。

桌面版导出自包含的 **JSON v2**，仍可导入 v1。包内含正文、档案、关联、布局、项目词表、板块配置、隐藏的资料和压缩底图，不依赖原图路径，不含快照或本机偏好。整包上限 **64 MiB**；超限请先缩小底图再试，隐藏板块不能减小包体。项目包是明文，请妥善保管。

## 本地插件

在「设置 → 插件」管理官方插件或导入本地 `manifest.json`。应用自带稿件整洁、中文标点校订和词频检查。打开章节后，从「插件工具」选择命令并授权当前选区或当前章；先预览建议，再决定是否修改正文。插件不联网。

可用 JSON 组合内置模块，或在桌面端使用 JSON + 自写 JavaScript。[插件开发文档和示例](Docs/Plugins.md)说明两种方式的区别与安装步骤。

当前没有云同步、远端仓库接入、独立 Markdown 文件导入、模型调用或移动端。后续方向见[技术规划](Docs/Planning.md)。

## 下载

正式发布请查看 [GitHub Releases](https://github.com/certainstar/StoryWeave/releases)。如需试用开发构建，登录 GitHub，进入 [Actions 构建记录](https://github.com/certainstar/StoryWeave/actions/workflows/build.yml)，选择对应提交的成功运行，在 **Artifacts** 中下载匹配系统和架构的 `storyweave-目标平台-包型`。产物保留 7 天，不自动发布到 Releases。没有可用产物时可[从源码运行](#开发)。

解压下载的归档后，在安装包所在目录检查 `SHA256SUMS`。macOS 运行 `shasum -a 256 -c SHA256SUMS`，Linux 用 `sha256sum -c SHA256SUMS`，Windows PowerShell 用 `Get-FileHash .\安装包文件名 -Algorithm SHA256` 比对。校验和用于检查下载完整性，不证明发布者身份。

- **macOS**：Apple Silicon 选 `aarch64-apple-darwin`，Intel 选 `x86_64-apple-darwin`。首次打开如被系统拦截，需在「隐私与安全」中[手动授权墨织](#macos-首次打开)。
- **Windows x64**：NSIS `.exe`、WiX `.msi` 二选一，内置 WebView2 离线安装器。未使用付费代码签名，可能看到 SmartScreen 提示；Smart App Control 或组织策略可能拒绝运行。详见 [Windows 签名限制](https://v2.tauri.app/distribute/sign/windows/)。
- **Linux x64**：以 Ubuntu 22.04 构建。兼容 Debian 系发行版可在下载目录使用 `sudo apt install ./文件名.deb` 安装，系统依赖未装齐时可能需要网络。AppImage 需要先赋予执行权限，可能需要 FUSE 2；未集成到启动器时使用应用内菜单。旧版 glibc 或缺少 WebKitGTK 4.1 的环境不保证可用，见 [AppImage 限制](https://v2.tauri.app/distribute/appimage/)。

如系统策略禁止安装，请停止操作，不要关闭安全保护。构建产物检查不等于异机安装通过，实际结果见 [验收记录](Docs/OKR.md)。

### macOS 首次打开

当前预览版仅使用 [ad-hoc 临时签名](https://v2.tauri.app/distribute/sign/macos/)，**没有 Apple Developer ID 开发者签名，也未经 Apple 公证**。如果首次打开时提示「Apple 无法验证“墨织”是否包含可能危害 Mac 安全或泄漏隐私的恶意软件」，请先确认安装包来源可信且校验和一致，再按以下步骤授权：

1. 打开 `.dmg`，将「墨织」拖入「应用程序」文件夹，再从「应用程序」中双击「墨织」。
2. 如果出现上述提示，点「完成」，不要点「移到废纸篓」。
3. 打开 **苹果菜单 → 系统设置 → 隐私与安全**，向下滚动到「安全性」，找到与「墨织」相关的拦截提示。
4. 点「打开」或「仍要打开」，按提示确认并使用 Mac 登录密码或触控 ID 授权。之后通常可以直接双击打开。

**找不到「仍要打开」？** 该按钮仅在尝试打开应用后的一小时内可用。请重新双击「墨织」，再回到「隐私与安全」查看。无需更改「允许以下来源的应用程序」或关闭系统安全保护。详见 [Apple 官方说明](https://support.apple.com/zh-cn/guide/mac-help/mh40616/mac)。

## 开发

桌面端使用 Tauri 2、Rust 和 SQLite；界面使用 Vue 3、TypeScript、Pinia、Vue Flow 和 CodeMirror 6。按 [Tauri 环境准备](https://v2.tauri.app/start/prerequisites/) 安装系统依赖和 stable Rust。与 CI 对齐可用 Node.js 24、pnpm 10.18.0。

```bash
git clone https://github.com/certainstar/StoryWeave.git
cd StoryWeave
cd Frontend
pnpm install --frozen-lockfile
pnpm test
pnpm build:web
cargo test --locked --manifest-path src-tauri/Cargo.toml
pnpm dev          # 启动 Tauri 桌面窗口
```

只看界面时，安装前端依赖后在 `Frontend/` 运行：

```bash
pnpm dev:web
```

浏览器开发版使用内存仓库和浏览器本地存储，可下载书稿，不与桌面 SQLite 共享数据，不能验证原生窗口、项目包或安装体验。

在 `Frontend/` 打当前系统的安装包：

```bash
pnpm build
```

macOS、Windows 和 Linux 由 [`.github/workflows/build.yml`](.github/workflows/build.yml) 统一构建。`master`、`M0-branch` 推送、目标为 `master` 的 PR 及手动触发均在配置范围内。先运行 actionlint，再按平台测试、编译和检查每种安装包。使用与 CI 相同的显式 `--target` 构建后，可在 `Frontend/` 运行 `python3.13 ../.github/scripts/verify-bundles.py aarch64-apple-darwin dmg` 验证 Apple Silicon 包；输出位于 `artifacts/dmg/`。

## 文档与源码

- 作者：[写作与改稿](Docs/Editor.md) · [本地数据与隐私](Docs/Privacy.md) · [变更记录](Changelog/CHANGELOG.md)
- 产品：[产品需求](Docs/PRD.md) · [验收进度](Docs/OKR.md) · [技术规划](Docs/Planning.md)
- 开发：[技术栈](Docs/TechStack.md) · [本机命令](Docs/API.md) · [数据模型](Docs/DataModel.md) · [错误处理](Docs/Errors.md)
- 实现：[Vue 工作台](Frontend/src/) · [Tauri 与 Rust](Frontend/src-tauri/) · [构建工作流](.github/workflows/build.yml)

## 原型

[早期可交互原型](Prototype/index.html)仅供回顾设计，可在本地浏览器打开。原型示例修改会随刷新重置，`storyweave.prototype` 导出文件不能导入桌面版。历史截图：[概览](Docs/assets/overview.png) · [关系图](Docs/assets/graph.png) · [夜墨关系图](Docs/assets/graph-ink.png)。

## 参与贡献

欢迎用 [Issues](https://github.com/certainstar/StoryWeave/issues) 讨论需求和缺陷，也欢迎提交 Pull Request。较大的改动请先对照 [PRD](Docs/PRD.md)；涉及数据库结构的改动需要附上迁移方式和已有项目如何打开。

请不要在 Issue 或提交记录里粘贴密钥、未发表的小说正文，或别人的私人材料。安全问题请通过仓库的 [Security Advisories](https://github.com/certainstar/StoryWeave/security/advisories) 私下报告，说明见 [SECURITY.md](SECURITY.md)。参与讨论请遵守 [行为准则](CODE_OF_CONDUCT.md)。

## 许可证

[MIT](LICENSE)。Copyright (c) 2026 竹墨清水若尘。
