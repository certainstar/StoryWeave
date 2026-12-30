# 技术选型

> 桌面预览 0.1.0 · 2026-12-28
>
> [技术规划](Planning.md) · [前端依赖](../Frontend/package.json) · [桌面依赖](../Frontend/src-tauri/Cargo.toml)

桌面版是单机软件。界面、数据库和项目文件都在作者的电脑上。本机能力是 Tauri 进程里的 Rust 命令，不另起服务，也不保存用户账号。

## 已定选型

| 层次 | 选型 | 这一版怎么用 |
| --- | --- | --- |
| 桌面容器 | Tauri 2 | 窗口、菜单、文件对话框、安装包 |
| 本地能力 | Tauri 内的 Rust | SQLite、备份、命令参数校验和本地插件管理 |
| 插件 | JSON 内置模块、QuickJS | 用同一清单贡献写作命令。桌面脚本在独立 JS 上下文中运行，不提供宿主接口 |
| 界面 | Vue 3 + TypeScript + Vite | 页面与组件 |
| 路由与状态 | Vue Router + Pinia | 首页、固定概览与按书启用的板块、独立设置页；窗口内的项目与保存队列 |
| 关系图 | Vue Flow | 自定义人物节点和关系边 |
| 地图 | SVG、Canvas、Rust `image` | 矢量图层与标记；前端缩放压缩底图，桌面端校验图片格式、尺寸和解码结果 |
| 书稿 | `TextEncoder`、按需加载的 `docx` | 生成 UTF-8 TXT、Markdown 和 Word 文档；桌面经二进制 IPC 保存，浏览器下载 |
| 正文 | CodeMirror 6 | 单栏纯文本编辑、中文标点、人物提示与改稿；不解析 Markdown |
| 阅读 | page-flip、marked | 独立的「08 翻阅」兼容旧稿 Markdown，提供章节分页、翻页和目录跳转；阅读位置与书签留在本机 |
| 样式 | Sass、CSS 变量、Lucide | 宣纸、夜墨、四君子、山海、龙凤五套主题 |
| 校验 | Rust 领域规则 | 校验名称、自关系、日期、排序、词条和导入数据；前端按错误类型处理 |
| 数据库 | SQLite | 每个小说项目一个库文件。应用自己的最近项目和主题另放一份应用库 |
| 标识与时间 | ULID 字符串，UTC ISO 8601 | 便于导出后再导入 |
| 工具链 | pnpm 10.18.0、Node.js 24、Rust stable | pnpm 版本取自 `packageManager`；Node.js 版本与 CI 对齐 |
| 测试 | Vitest、Rust 测试、vue-tsc | 保存并发、编辑器事务、SQLite 迁移、跨窗口归属、快照与项目包 |
| CI | GitHub Actions、actionlint、Python 3.13 | 按平台测试、构建和逐包校验；上传带校验和的临时产物 |

桌面数据经 [StoryRepository](../Frontend/src/repositories/story.ts) 和 [Tauri 命令](API.md)访问。文件对话框由 Rust 打开；项目命令从调用窗口获取归属。`pnpm dev:web` 使用[浏览器模拟仓库](../Frontend/src/repositories/memory.ts)，不能代替桌面 SQLite、原生对话框或多窗口验收。

## 两个库，各管一件事

| 库 | 位置 | 内容 |
| --- | --- | --- |
| 应用库 | 应用数据目录里的 `app.sqlite` | 最近项目、主题、上次是否正常退出 |
| 项目库 | 作者能在设置里看到的那个文件 | 人物、关系、事件、故事线、章节、笔记、图谱布局，以及板块配置、设定、伏笔、地图与底图 |

SQLite 快照用于同一项目回退。JSON v2 项目包是自包含的逻辑导出，仍可导入 v1，确认后重建独立项目库。两者都不携带应用库。编辑器偏好、光标、阅读状态、列表展示方式和新手引导记录存在 WebView 的本地存储中，详见[数据模型](DataModel.md)。

## 编辑器与性能

- [编辑器入口](../Frontend/src/features/chapters/useChapterEditor.ts)管理 CodeMirror 生命周期。章节间不复用撤销历史；正文同步区分作者输入与外部回填，字数按变更增量统计。
- [人物辅助](../Frontend/src/features/chapters/writingAssist.ts)使用本机姓名索引，在可见区增量标注，人物浮卡在编辑器外层显示。查重按需使用 `Intl.Segmenter`，不支持时采用相邻汉字组合。两者都不依赖 AI 服务。
- [写作与验收](Editor.md)记录旧版浏览器测量条件与限制。单栏版需重新测量，区分悬浮卡首显、连续编辑主线程耗时和磁盘写入延迟。

## 明确不用

| 方案 | 原因 |
| --- | --- |
| 独立的 Go 或 FastAPI 服务 | 单机使用不需要本机端口和第二个进程 |
| 前端直接执行 SQL | 导入和删除规则会散落到页面里 |
| Tiptap 与 CodeMirror 同时做 | 章节仅需单栏纯文本编辑 |
| Tailwind 与 CSS 变量同时做 | 原型和主题已经用 CSS 变量写明 |
| 账号服务、托管同步 | 软件不保存用户信息 |

支持[本地写作插件](Plugins.md)，暂不提供远端仓库接入、模型服务或移动端。
