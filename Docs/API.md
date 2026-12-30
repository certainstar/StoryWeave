# API

> 桌面预览 0.1.0 · 2026-12-28
>
> [Rust 命令](../Frontend/src-tauri/src/commands/mod.rs) · [前端适配](../Frontend/src/repositories/invoke.ts) · [数据模型](DataModel.md) · [错误码](Errors.md)

这些命令不是 HTTP 接口。工作台通过 `StoryRepository` 访问作品，桌面实现调用 Tauri 命令；原生窗口和项目包操作另有专用入口。浏览器开发版使用独立的模拟仓库。

命令名使用下面的蛇形名称。参数和返回值使用驼峰 JSON，书稿导出使用二进制请求。

## 返回

业务命令和项目包命令返回以下信封。下面各表的「成功时」指 `data`。前端 `call()` 将失败转成 `ApiError`。窗口命令和 `manuscript_export` 直接使用 `invoke()`，不经过此信封。

```ts
type CommandResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiError };
```

列表用数组。没有记录时返回空数组，不返回 `NOT_FOUND`。按 ID 读取或修改不存在的对象通常返回 `NOT_FOUND`；`studio_get` 未找到时返回 `null`。

连续编辑按对象合并，停顿约 800 ms 后提交。同一对象的在途写入串行处理，旧响应不能结算较新的改动。顶栏区分 `idle`、`queued`、`writing`、`saved` 与 `error`，实际写入持续 400 ms 才显示慢写进度。以上为前端状态，不是命令返回字段。

## 共享类型

```ts
type Id = string;
type ThemeId = "paper" | "ink" | "fourgentlemen" | "mountain" | "dragon";
type LeaveDraft = "autosave" | "prompt" | "ignore";

interface Vocab {
  characterStatus: string[];
  relationTypes: string[];
  relationSpans: string[];
  arcKinds: string[];
  chapterStatus: string[];
}

interface Character {
  id: Id;
  name: string;
  aliases: string[];
  birthDate: string | null;
  role: string;
  appearance: string;
  personality: string;
  goal: string;
  background: string;
  notes: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

interface Relation {
  id: Id;
  sourceId: Id;
  targetId: Id;
  type: string;
  description: string;
  directional: boolean;
  span: string;
  createdAt: string;
  updatedAt: string;
}

interface EventParticipant {
  characterId: Id;
  role: string;
}

interface StoryEvent {
  id: Id;
  title: string;
  description: string;
  storyTime: string | null;
  sortOrder: number;
  participants: EventParticipant[];
  createdAt: string;
  updatedAt: string;
}

interface StoryArc {
  id: Id;
  title: string;
  kind: string;
  summary: string;
  sortOrder: number;
  eventIds: Id[];
  createdAt: string;
  updatedAt: string;
}

interface Chapter {
  id: Id;
  storyDate: string | null;
  title: string;
  status: string;
  summary: string;
  content: string;
  sortOrder: number;
  characterIds: Id[];
  eventIds: Id[];
  createdAt: string;
  updatedAt: string;
}

interface Scene {
  id: Id;
  storyDate: string | null;
  chapterId: Id;
  title: string;
  summary: string;
  storyTime: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

interface Note {
  id: Id;
  title: string;
  content: string;
  tags: string[];
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

interface GraphLayout {
  viewport: { x: number; y: number; zoom: number };
  nodes: Record<Id, { x: number; y: number }>;
  updatedAt: string;
}

interface ProjectSummary {
  id: Id;
  name: string;
  description: string;
  path: string;
  updatedAt: string;
  lastOpenedAt: string;
}
```

项目摘要的 `path` 指向项目库，快照的 `path` 指向本项目共享的 `snapshots.swpack` 或旧版独立 `.sqlite` 文件。多份快照可以共用路径，以 `projectId` 和 `snapshotAt` 定位版本。这些本机路径不属于 JSON 项目包。

创建所需字段由各命令定义。桌面端由 Rust 生成常规实体 ID 和时间，工作台资料 ID 由调用方提供。项目读写还需通过调用窗口归属检查；窗口身份来自 Tauri，不是前端参数。

## 应用

主题和最近项目存在应用库，不进小说文件。

| 命令 | 参数 | 成功时 |
| --- | --- | --- |
| `app_get_state` | 无 | `{ theme: ThemeId, leaveDraft: LeaveDraft, recent: ProjectSummary[], recovery: { needed: boolean, projectId: string \| null, snapshotAt: string \| null } }` |
| `app_set_theme` | `{ theme }` | `{ theme }` |
| `app_set_leave_draft` | `{ leaveDraft }` | `{ leaveDraft }` |
| `app_dismiss_recovery` | `{ projectId, snapshotAt }` | `{ dismissed: true }` |
| `vocab_list` | 无 | `Vocab`，全局预设 |
| `vocab_list_for_project` | `{ projectId }` | `Vocab`，预设与项目自定义合并 |
| `vocab_ensure` | `{ projectId, category, label }` | `Vocab`，确保词条存在后返回最新列表 |

`category` 使用 `character_status`、`relation_types`、`relation_spans`、`arc_kinds` 或 `chapter_status`，与返回对象的驼峰键不同。标签去除两端空白后应为 1–16 个字符。

`recovery.needed` 为真时，界面询问是否恢复 `projectId` 的这份 `snapshotAt`。作者拒绝则调用 `app_dismiss_recovery`，同一份快照不再重复询问。

## 本地插件

| 命令 | 参数 | 成功时 |
| --- | --- | --- |
| `plugin_list` | 无 | `PluginInfo[]` |
| `plugin_import` | 不传参数时通过原生对话框选 `manifest.json`；传 `{ exampleId }` 时只安装随包示例，不覆盖已有插件 | 最新 `PluginInfo[]`，取消为 `null` |
| `plugin_set_enabled` | `{ id, enabled }` | 最新 `PluginInfo[]` |
| `plugin_remove` | `{ id }`，仅本地插件 | 最新 `PluginInfo[]` |
| `plugin_run` | `{ projectId, chapterId, id, revision, commandId, scope, text, value }` | `{ kind: "replace" \| "report", text }`，不写入项目 |

`PluginInfo` 包含 `{ manifest, official, enabled, revision }`，不含脚本内容。清单见[插件开发文档](Plugins.md)。桌面命令 `plugin_run` 仅执行 JavaScript；官方和纯 JSON 模块由前端直接运行。运行前核对窗口、章节、启用状态、命令及授权范围。`revision` 是安装与启用状态的版本标识，变更后旧预览不可应用。确认替换由编辑器提交可撤销事务。

## 项目

| 命令 | 参数 | 成功时 |
| --- | --- | --- |
| `project_list` | 无 | `ProjectSummary[]`，最近打开的在前 |
| `project_create` | `{ name, description?, views?: ViewId[] }` | `ProjectSummary` |
| `project_open` | `{ id }` | `ProjectSummary` |
| `project_update` | `{ id, name?, description? }` | `ProjectSummary` |
| `project_close` | `{ id }` | `{ closed: true }` |
| `project_delete` | `{ id }` | `{ deletedId }`，删除登记、项目库及快照目录 |

`project_create` 的名称为空白时返回 `VALIDATION_ERROR` / `EMPTY_NAME`。`views` 省略时沿用原八个视图，传 `[]` 时只显示概览。`ViewId` 取自 [VIEWS](../Frontend/src/domain/types.ts)：`overview`、`characters`、`graph`、`arcs`、`timeline`、`chapters`、`notes`、`reader`、`world`、`maps`、`foreshadowing`。不接受未知或重复值。概览固定，设置不在列表中。建项后通过 `studio_put` 修改板块，不传给 `project_update`。

桌面版 `project_open` 从调用窗口获取归属。项目已在其他窗口打开时聚焦原窗口并返回 `VALIDATION_ERROR / ALREADY_OPEN`，调用方不切换路由。`project_close` 仅释放自己的项目，`project_delete` 拒绝删除其他窗口持有的项目。普通项目命令按窗口和项目 ID 一起校验。

[窗口命令](../Frontend/src-tauri/src/windows.rs)直接调用 Tauri：`new_window({ id? })` 打开窗口或聚焦已有项目；`window_start()` 一次性读取启动项目 ID 或 `null`；`finish_close()` 仅在保存完成后调用；`system_recents({ visible? })` 读取或设置是否在系统菜单显示书名，返回布尔值。收到 `projects-changed` 后重新读取项目列表。

人物写入支持 `birthDate`，章节和场景写入支持 `storyDate`。均可传 `YYYY` 或 `YYYY-MM-DD`，省略保留，空串清除。`storyTime` 仍是独立的自由文本。

## 人物

| 命令 | 参数 | 成功时 |
| --- | --- | --- |
| `character_list` | `{ projectId }` | `Character[]` |
| `character_create` | `{ projectId, name, ...部分字段 }` | `Character` |
| `character_update` | `{ projectId, id, ...要改的字段 }` | `Character` |
| `character_delete` | `{ projectId, id }` | `{ deletedId }` |

删除会去掉这个人的关系，并把他从事件参与者和章节出场名单里移除。事件、章节、笔记保留。

## 关系与布局

| 命令 | 参数 | 成功时 |
| --- | --- | --- |
| `relation_list` | `{ projectId }` | `Relation[]` |
| `relation_create` | `{ projectId, sourceId, targetId, type?, description?, directional?, span? }` | `Relation` |
| `relation_update` | `{ projectId, id, ...要改的字段 }` | `Relation` |
| `relation_delete` | `{ projectId, id }` | `{ deletedId }` |
| `graph_layout_get` | `{ projectId }` | `GraphLayout` |
| `graph_layout_save` | `{ projectId, viewport, nodes }` | `GraphLayout` |

`sourceId` 与 `targetId` 相同返回 `SELF_RELATION`。任一端不是当前项目的人物，返回 `NOT_FOUND`。隐藏某类关系只发生在界面，不调用删除。

`graph_layout_save` 可以只带移动过的节点。未出现在 `nodes` 里的已有坐标保留。

## 事件、故事线、时间线

| 命令 | 参数 | 成功时 |
| --- | --- | --- |
| `event_list` | `{ projectId }` | `StoryEvent[]`，按 `sortOrder` |
| `event_create` | `{ projectId, title, description?, storyTime?, participants? }` | `StoryEvent` |
| `event_update` | `{ projectId, id, ...要改的字段 }` | `StoryEvent` |
| `event_delete` | `{ projectId, id }` | `{ deletedId }` |
| `event_reorder` | `{ projectId, ids: Id[] }` | `StoryEvent[]` |
| `story_arc_list` | `{ projectId }` | `StoryArc[]` |
| `story_arc_create` | `{ projectId, title, kind?, summary? }` | `StoryArc` |
| `story_arc_update` | `{ projectId, id, title?, kind?, summary? }` | `StoryArc` |
| `story_arc_delete` | `{ projectId, id }` | `{ deletedId }` |
| `story_arc_set_events` | `{ projectId, id, eventIds: Id[] }` | `StoryArc` |
| `story_arc_reorder` | `{ projectId, ids: Id[] }` | `StoryArc[]` |

`event_reorder` 的 `ids` 必须是当前项目事件 id 的一个排列，否则返回 `VALIDATION_ERROR`。调整一条故事线的 `eventIds` 不改变事件自己的 `sortOrder`，也不改变其他故事线。

`event_delete` 会从故事线和章节引用中去掉该事件。`story_arc_delete` 不删除事件。

时间线不单独设命令。界面用 `event_list` 的顺序，再根据章节引用算出「首次叙述于哪一章」。

## 章节、场景、笔记

| 命令 | 参数 | 成功时 |
| --- | --- | --- |
| `chapter_list` | `{ projectId }` | `Chapter[]`，按 `sortOrder` |
| `chapter_create` | `{ projectId, title, status?, summary?, content?, storyDate? }` | `Chapter` |
| `chapter_update` | `{ projectId, id, ...要改的字段 }` | `Chapter` |
| `chapter_delete` | `{ projectId, id }` | `{ deletedId }` |
| `chapter_reorder` | `{ projectId, ids: Id[] }` | `Chapter[]` |
| `scene_list` | `{ projectId, chapterId }` | `Scene[]` |
| `scene_create` | `{ projectId, chapterId, title, summary?, storyTime?, storyDate? }` | `Scene` |
| `scene_update` | `{ projectId, id, ...要改的字段 }` | `Scene` |
| `scene_delete` | `{ projectId, id }` | `{ deletedId }` |
| `scene_reorder` | `{ projectId, chapterId, ids: Id[] }` | `Scene[]`，仅本章 |
| `note_list` | `{ projectId }` | `Note[]` |
| `note_create` | `{ projectId, title, content?, tags? }` | `Note` |
| `note_update` | `{ projectId, id, ...要改的字段 }` | `Note` |
| `note_delete` | `{ projectId, id }` | `{ deletedId }` |
| `note_reorder` | `{ projectId, ids: Id[] }` | `Note[]` |

`chapter_update` 的 `content` 保存纯文本，不转换或清除旧稿中的 Markdown 标记。`characterIds` 与 `eventIds` 整体替换该章节的关联。各 `*_reorder` 要求提交对应范围内全部 ID，不能重复或遗漏。人名标注、年龄计算和改稿检查在前端完成，不产生独立数据库命令。

## 板块配置、世界设定、伏笔与地图

`StudioRow` 为 `{ kind, id, data }`。`kind` 取 `settings`、`world`、`thread`、`map` 或 `asset`。`id` 为 1–128 个 ASCII 字母、数字、下划线或连字符；`settings` 只允许 `workspace`。`data` 是 **JSON 字符串**，不是直接传入的对象。各类字段见[数据模型](DataModel.md#工作台资料)。

| 命令 | 参数 | 成功时 |
| --- | --- | --- |
| `studio_list` | `{ projectId }` | `StudioRow[]`，含隐藏板块资料，不含 `asset` |
| `studio_get` | `{ projectId, kind, id }` | `string` 或 `null`，只返回 `data` |
| `studio_put` | `{ projectId, kind, id, data }` | `null`，按 `(kind, id)` 新增或整行替换 |
| `studio_delete` | `{ projectId, kind, id }` | `null`，删除地图时一并删除同 ID 底图 |

例如调整板块时，传 `kind: "settings"`、`id: "workspace"`、`data: JSON.stringify({ views: ["overview", "chapters"] })`。底图应先保存地图，再以相同 ID 写 `asset`，`data` 为 `JSON.stringify(dataUrl)`；无对应地图返回 `NOT_FOUND`。PNG、JPEG、WebP 图片经 Base64 解码后不超过 2 MiB，单边不超过 4,096 像素。桌面端校验实际格式和解码结果。

## 搜索与快照

| 命令 | 参数 | 成功时 |
| --- | --- | --- |
| `search_query` | `{ projectId, query }` | `SearchHit[]` |
| `backup_create` | `{ projectId }` | `{ snapshotAt, path }` |
| `backup_list` | `{ projectId }` | `{ snapshotAt, path }[]`，新的在前，最多 10 条 |
| `backup_preview` | `{ projectId, snapshotAt }` | `SnapshotComparison`，两版目录、保存时间、最近快照及变化 |
| `backup_chapter` | `{ projectId, snapshotAt, token, chapterId }` | `{ current, target }`，正文为字符串，缺章为 `null`，空章为 `""` |
| `backup_preview_close` | `{ projectId, token }` | `null`，释放对应预览 |
| `backup_restore` | `{ projectId, snapshotAt, token? }` | `ProjectSummary` 外加 `beforeSnapshotAt` 和 `restoredAt` |

```ts
interface SearchHit {
  kind: "character" | "event" | "arc" | "chapter" | "note";
  id: Id;
  title: string;
}
```

搜索范围：人物姓名与别名，事件标题、说明和故事内时间，故事线标题和摘要，章节标题、摘要和正文，笔记标题、正文和标签。空白查询返回空数组。场景与关系不独立返回。

以上为 `search_query` 的返回范围。顶栏还会在前端过滤隐藏板块，合并设定标题、分类和正文（`world`）、地图标题和要素标签（`map`）、伏笔标题、说明和步骤备注（`thread`）的匹配结果。

`snapshotAt` 是快照标识，可能含 `before-` 前缀、同秒序号或迁移后缀。原样传回，不要用显示时间重建。快照包含整个项目库，不受 JSON 包大小限制。

设置页先等待保存队列完成。只读[对比结果](../Frontend/src/domain/snapshot.ts)的 `current`、`target` 各含书名、`savedAt`（未知为 `null`）及章节目录和字数，不含正文或底图。`latestAt` 指向最近快照，`matchesLatest` 为 `null` 表示无法核对。`changes` 按板块列出从当前到目标的新增、移除、修改记录 ID。正文按章读取，退出时关闭预览。

确认恢复时传回预览的 `token`（启动恢复可省略）。后端重新暂存并校验目标、项目归属和当前内容，变化时拒绝恢复。替换前先写入可回退的 `beforeSnapshotAt`，另用临时副本保护失败回滚。`restoredAt` 是操作时间，不覆盖恢复后的内容保存时间。快照校验失败返回 `BACKUP_ERROR`，不属于 JSON 导入错误。

## 书稿导出

[前端](../Frontend/src/features/export/manuscript.ts)先等待 `flushPending()`，核对项目和所选章节，按 `sortOrder` 排序并保留原章号。仅编码书名、章节标题和正文。浏览器直接下载，桌面调用 [manuscript_export](../Frontend/src-tauri/src/manuscript.rs)：

- 请求体是非空 `ArrayBuffer`，兼容 Tauri 回退通道生成的非空 JSON 字节数组（逐项校验 0–255 的整数）。请求头 `x-project-id` 为项目 ID，`x-manuscript-format` 为 `txt`、`md` 或 `docx`。不传保存路径或章节 ID 数组。
- 原生对话框选址，写入前再次核对窗口归属，只创建与格式匹配的新文件。成功返回 `true`，取消返回 `false`，失败以 `ApiError` 拒绝请求。

## 桌面 JSON 项目包

文件位置由 Rust 原生对话框选择。导出 `format: "storyweave"`、`version: 2`，仍接受 v1 导入。v2 在项目、正文、关联表、布局和词表之外，必须有 `studio: StudioRow[]`（可为空），包含板块配置、隐藏资料和内嵌底图。v1 无 `studio`。两版都不含应用偏好、快照及本机路径。原型导出文件不是此格式。

导入和导出均以编码后的整包 **64 MiB** 为上限，含 Base64 和 JSON 转义开销。超限则失败，不截断、不剔除底图。v2 校验 `(kind, id)` 唯一、每条资料的内容以及底图所属地图。

- `project_export({ projectId })`：前端先等待保存，再写入新的 `.json` 文件；取消返回 `false`，不覆盖已有文件。
- `project_import_preview()`：校验并返回名称、人物/关系/事件/故事线/章节/场景/笔记数量和一次性 `token`；v2 另返回 `worlds`、`threads`、`maps`、`assets` 数量。取消返回 `null`。预览不修改项目库。
- `project_import_confirm({ token })`：同一窗口在 10 分钟内确认。重新校验预览时缓存的内容，创建独立项目库并返回 `ProjectSummary`。同名加后缀，原项目不变。
- `project_import_cancel({ token })`：销毁预览。导入失败返回 `IMPORT_ERROR`，导出失败返回 `EXPORT_ERROR`。

本阶段没有模型命令。不预留会把正文发出去的调用。
