# 数据模型

> 桌面预览 0.1.0 · 项目库 v4 · 2026-12-24
>
> [本机命令](API.md) · [实际建表 SQL](../Frontend/src-tauri/src/db/schema.sql) · [项目包格式](../Frontend/src-tauri/src/transfer/format.rs)

一个小说项目是一份 SQLite 文件。结构化数据和章节正文都在这份文件里。图谱上的坐标不写入人物表。

## 存储边界

以下路径相对于桌面应用数据目录。具体项目文件位置见「设置 → 项目数据」。

- `app.sqlite`：项目登记和最近顺序、主题、离开页面策略、系统最近项目偏好、退出与恢复标记。
- `projects/<项目 ID>.sqlite`：作品元数据、设定、关联、正文、图谱布局和自定义词表。按 ID 区分同名作品。
- `backups/<项目 ID>/`：本项目的 SQLite 快照。列表按新到旧排列，保留最近 10 份。删除项目时一并删除该目录。
- WebView 本地存储：编辑器偏好、按项目和章节区分的最近 64 条位置记录，以及按项目区分的翻阅进度和书签。它们不属于项目库。

**项目库 v4 和 JSON 项目包 v1 是不同的版本号。** JSON 是可迁移的逻辑数据，不是数据库副本。导入新建项目 ID，不带入原机路径、应用偏好、快照或阅读状态。详见 [API 的项目包约定](API.md#桌面-json-项目包)。

## 迁移与日期

桌面项目库 v4 增加 `characters.birth_date`、`chapters.story_date`、`scenes.story_date`。打开已有低版本项目时先生成 `-pre-v4-` 快照，再在事务中迁移；失败时停止打开，不删除旧数据。三个日期默认为空，按公历月日规则校验 `YYYY` 或 `YYYY-MM-DD`（0001–9999），与 `story_time` 自由纪年分开。年龄由编辑器临时计算，不存储到正文或数据库。实际建表与迁移见 [schema.sql](../Frontend/src-tauri/src/db/schema.sql) 和 [bootstrap.rs](../Frontend/src-tauri/src/db/bootstrap.rs)。

## 约定

- 主键是 ULID 字符串。
- 时间用 UTC ISO 8601 文本。
- 外键默认开启。
- 故事内时间是作者写的文本，例如「承安三年冬」。未知则存 `NULL`。排序用整数 `sort_order`，不解析这段文本。
- 删除人物时删除他的关系，并从事件、章节上解除关联。事件和章节保留。
- 删除故事线或章节时，不删除被引用的人物和事件。删除章节时一并删除它的场景。
- 删除事件时，从故事线和章节引用里去掉它。

## 预设与自定义词条

以下字段保存中文文本，不是封闭枚举。应用提供[全局预设](../Frontend/src-tauri/src/vocab.rs)，项目自定义词条存入 `project_vocab`。去掉两端空白后长度为 1–16 个字符。旧记录与自定义值都不能用一份固定的 SQL 枚举限制。

| 字段 | 预设值 |
| --- | --- |
| 人物状态 | 在场、场外、下落不明、已故、暗处、虚拟、待定 |
| 关系类型 | 家人、师徒、暗恋、明恋、合作、仇敌、利用、同门、旧识、心结、恩怨、伴侣、待定 |
| 关系区间 | 当前、过去、未来、待定 |
| 故事线类型 | 主线、支线、人物线、感情线、待定 |
| 章节状态 | 构思中、草稿、修订中、完成、待定 |

## 项目库表

以下为新库的结构说明，省略了 `IF NOT EXISTS`。升级已有数据库时使用应用的迁移流程，不要手工重跑此段建表语句。

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
);

CREATE TABLE project_vocab (
    category TEXT NOT NULL,
    label TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (category, label)
);

CREATE TABLE project_meta (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE characters (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    aliases_json TEXT NOT NULL DEFAULT '[]',
    birth_date TEXT,
    role TEXT NOT NULL DEFAULT '',
    appearance TEXT NOT NULL DEFAULT '',
    personality TEXT NOT NULL DEFAULT '',
    goal TEXT NOT NULL DEFAULT '',
    background TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '在场',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX idx_characters_name ON characters(name);

CREATE TABLE relations (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    type TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    is_directional INTEGER NOT NULL DEFAULT 1,
    span TEXT NOT NULL DEFAULT '待定',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (source_id <> target_id),
    FOREIGN KEY (source_id) REFERENCES characters(id) ON DELETE CASCADE,
    FOREIGN KEY (target_id) REFERENCES characters(id) ON DELETE CASCADE
);

CREATE INDEX idx_relations_source ON relations(source_id);
CREATE INDEX idx_relations_target ON relations(target_id);

CREATE TABLE events (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    story_time TEXT,
    sort_order INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX idx_events_sort ON events(sort_order);

CREATE TABLE event_participants (
    event_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (event_id, character_id),
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
    FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE
);

CREATE TABLE story_arcs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT '支线',
    summary TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE arc_events (
    arc_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    PRIMARY KEY (arc_id, event_id),
    FOREIGN KEY (arc_id) REFERENCES story_arcs(id) ON DELETE CASCADE,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
);

CREATE TABLE chapters (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '构思中',
    summary TEXT NOT NULL DEFAULT '',
    story_date TEXT,
    content TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX idx_chapters_sort ON chapters(sort_order);

CREATE TABLE chapter_characters (
    chapter_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    PRIMARY KEY (chapter_id, character_id),
    FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
    FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE
);

CREATE TABLE chapter_events (
    chapter_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    PRIMARY KEY (chapter_id, event_id),
    FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
);

CREATE TABLE scenes (
    id TEXT PRIMARY KEY,
    chapter_id TEXT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    story_time TEXT,
    story_date TEXT,
    sort_order INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
);

CREATE INDEX idx_scenes_chapter ON scenes(chapter_id, sort_order);

CREATE TABLE notes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE graph_layouts (
    id TEXT PRIMARY KEY,
    viewport_json TEXT NOT NULL DEFAULT '{"x":0,"y":0,"zoom":1}',
    nodes_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
);
```

`project_meta` 只有一行，就是这份文件所代表的项目。人物表不再带 `project_id`，因为一个文件就是一个项目。

`aliases_json` 和 `tags_json` 是字符串数组。`nodes_json` 是人物 id 到 `{ "x": number, "y": number }` 的对象。`is_directional` 为 1 表示有方向。

事件第一次被哪一章叙述，不另存字段。读的时候在章节里找 `sort_order` 最小、且引用了该事件的那一章。没有则视为尚未写入章节。

地点、组织、物品和自定义字段不建表。它们先写在笔记里。
