# 参与贡献

墨织当前为桌面预览版。应用在 `Frontend/`：`src/` 是 Vue 工作台，`src-tauri/` 是 Tauri 窗口、Rust 命令和 SQLite 存储。`Prototype/` 仅保留早期交互设计，不是桌面版入口。

## 开始之前

- 先看[产品需求](Docs/PRD.md)、[写作指南](Docs/Editor.md)和[验收缺口](Docs/OKR.md)。
- 工程约定见[技术栈](Docs/TechStack.md)、[本机命令](Docs/API.md)、[数据模型](Docs/DataModel.md)和[错误码](Docs/Errors.md)。
- 较大的改动请先开 Issue，说明要解决的作者场景和数据影响。保持离线可用，不引入强制登录、网络依赖或未经确认的正文修改。

## 本地运行与检查

准备 Node.js 24、pnpm 10.18.0、Rust stable 和对应平台的 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)。以下命令从仓库根目录开始：

```bash
cd Frontend
pnpm install --frozen-lockfile
pnpm test
pnpm build:web
cargo test --locked --manifest-path src-tauri/Cargo.toml
pnpm dev
```

只调界面可用 `pnpm dev:web`，浏览器模拟仓库与桌面项目互不相通。修改窗口、关窗保存、SQLite、项目包或安装配置时，需在桌面端核对对应流程。打包和产物检查见 [README](README.md#开发) 与[构建工作流](.github/workflows/build.yml)。

## 按改动选择回归范围

- **编辑器**：用示例项目检查中文组字、撤销、全屏、跨章位置和侧栏目标；核对宣纸、夜墨及 960 px 窄窗口。性能对比写清文本规模和测量环境。
- **数据与窗口**：分别测试同名作品并行编辑、重复打开聚焦、待保存时关窗、失败重试和重启后的实际内容。
- **迁移与恢复**：核对旧库打开、快照还原、JSON 往返及坏包不改原书。数据库版本与项目包版本独立，不能只改新库建表语句。
- **文档**：检查相对链接、菜单名与命令，区分已实现、已实测和计划项。只改文档不要求重新打包。

## 提交时请写明

- 作者能完成哪件事，或者哪条验收因此改变。
- 验证命令和结果，涉及原生能力请标注系统、架构、包型及未测项。不能把本机编译通过写成异机安装通过。
- 如果改了数据库结构：迁移脚本，以及已有项目如何打开。

## 请不要提交

- 密钥、`.env`、真实项目库、快照、项目包、未发表的小说正文、别人的私人材料。
- 与当前改动无关的大段格式化。

行为约定见 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。安全问题不要开公开 Issue，按 [SECURITY.md](SECURITY.md) 报告。
