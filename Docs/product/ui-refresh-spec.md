# 墨织桌面工作台交互规范

> 2026-12-24 · 配套[界面需求](ui-refresh-prd.md)。以下为复验步骤，实际验证范围见 [OKR](../OKR.md) 和[写作验收](../Editor.md)。

## 1. 组件清单

| 组件 | 路径 | 用途 |
|------|------|------|
| FeedbackHost | `Frontend/src/components/ui/FeedbackHost.vue` | Toast + Modal |
| UiTooltip | `Frontend/src/components/ui/UiTooltip.vue` | 悬停说明 |
| SaveStatus | `Frontend/src/features/shell/SaveStatus.vue` | 固定宽度保存反馈与失败重试 |
| WorkspaceMenu | `Frontend/src/features/shell/WorkspaceMenu.vue` | 分页面右键菜单 |
| ChapterEditor | `Frontend/src/features/chapters/ChapterEditor.vue` | 写作、改稿和人物卡 |
| NovelBookReader | `Frontend/src/features/chapters/NovelBookReader.vue` | 翻阅、目录和书签 |
| VocabField | `Frontend/src/components/ui/VocabField.vue` | 预设 + 自定义 |
| SettingsLayout | `Frontend/src/features/settings/SettingsLayout.vue` | 全屏设置壳 |
| RelationCreateModal | `Frontend/src/features/graph/RelationCreateModal.vue` | 新建关系 |
| AppIcon | `Frontend/src/components/ui/AppIcon.vue` | Lucide 包装 |

## 2. 主题 Token

| ID | data-theme | 预览资源 |
|----|------------|----------|
| paper | paper | `/themes/paper/preview.jpg` |
| ink | ink | `/themes/ink/preview.jpg` |
| fourgentlemen | fourgentlemen | `/themes/fourgentlemen/preview.jpg` |
| mountain | mountain | `/themes/mountain/preview.jpg` |
| dragon | dragon | `/themes/dragon/preview.jpg` |

迁移：`bamboo|plum|orchid|chrysanthemum` → `fourgentlemen`

## 3. 设置 IA

```
顶栏 [返回] 墨织 · {项目名}                    [状态]
├─ 主题（网格 5 卡）
├─ 离开页面（单选）
├─ 项目数据（路径与复制；桌面版另有 JSON 导出、系统最近项目书名开关）
├─ 快照（本机时间、手动创建和恢复确认）
├─ 快捷键（只读表）
├─ 插件
├─ 模型（说明，无调用入口）
└─ 危险操作（确认删除当前项目及本机快照）
```

## 4. 交互状态

| 元素 | 默认 | hover | 选中/聚焦 | 禁用 |
|------|------|-------|-----------|------|
| 主题卡 | 细边框 | 微上移 | 左侧色条 + 浅底 | — |
| 导航项 | 透明 | 浅底 | `aria-current` 色条 | — |
| 时间线卡 | 阴影 | 加深 | 左边框 seal 色 | — |
| 搜索项 | — | 浅底 | 键盘焦点内底 | — |
| 工作台表单 | 浅底，无常驻描边 | 底色加深 | 组合控件共用一个清晰焦点环 | 禁用降低对比，错误保留提示 |

## 5. 时间格式

- 输入：`snapshotAt` ISO / `YYYYMMDDTHHMMSSZ`
- 展示：`YYYY-MM-DD HH:mm:ss`（本地时区）
- 副文案：相对时间（如「3 天前」）

## 6. 验收用例

| # | 用例 | 步骤 | 期望 |
|---|------|------|------|
| 1 | 四君子主题 | 设置选「四君子」 | 背景四象限纹样；旧竹/梅/兰/菊偏好自动映射 |
| 2 | 搜索美观 | 顶栏输入无结果/有结果 | 分组+图标；空状态文案；无裸露边框 |
| 3 | 主题预览 | 打开设置主题区 | 5 张 preview 图，非纯色渐变条 |
| 4 | 快照时间 | 做快照 | 列表为本地时间，无 `T033154Z` 原串 |
| 5 | 事件排序 | 拖拽与上移下移 | 刷新后顺序不变 |
| 6 | 独立设置页 | 点顶栏齿轮 | 无左导航、无详情侧栏 |
| 7 | 快捷键说明 | 设置内快捷键区 | 输入控件外 Alt+1…8 切换视图，Alt+8 进入翻阅 |
| 8 | 脉络动效 | 切换时间线/故事线 | 视图轻淡入，长列表不按序号延迟显示；系统减少动效时关闭 |
| 9 | 快照确认 | 恢复快照 | 明确提示替换当前内容，取消不执行 |
| 10 | 无丑描线 | 鼠标点选时间线项 | 无外圈 outline；Tab 仍可聚焦 |
| 11 | 新建关系 | 关系图点建立 | 居中 Modal，纵向表单 |
| 12 | 图标 | 侧栏/时间线上移 | 图标+aria-label |
| 13 | 自定义类型 | 关系类型选自定义输入新词 | 保存成功，Inspector 显示 |
| 14 | 低打扰保存 | 在 960 和 1280 px 反复输入、停顿、重试 | 搜索框和顶栏按钮不位移；慢写开始前不转圈 |
| 15 | 详情独立 | 编辑甲章时右键乙章 | 详情显示乙章，编辑和保存仍指向甲章 |
| 16 | 退出全屏 | 选中文字，进入全屏，打开查找，连续按两次 Esc | 先关闭面板再退出，保留选区和滚动位置，无悬空退出提示 |
| 17 | 人物辅助 | 在正文边缘的两个人名之间移动，点「固定」，再点「查看档案」 | 浮卡在编辑器外层显示，不被正文区域裁切；卡片匹配当前人物，固定与查档不改变正文或当前章节 |
| 18 | 翻阅 | 进入「08 翻阅」，打开封面、跳转到含 Markdown 的旧章节、添加书签 | 封面不重复显示「翻阅」；旧稿仍按原有格式排版，可从书签跳转到相应页 |
| 19 | 新建菜单 | 在窄窗口和窗口边缘展开「新建」 | 菜单不被工作区边界裁切，各项可操作 |
| 20 | 单栏纯文本 | 在「06 章节」打开含 `**林默**` 的旧稿，在别处输入并保存后重开 | 星号按普通文字显示并原样保留；无格式快捷工具、右侧预览或眼睛开关 |
| 21 | 搜索插入 | 搜索姓名、别名和本章场景标题；分别点击结果、用上下方向键选择并回车 | 有选区时替换选中文字，否则插入到光标处；只写入所选文字，不修改关联 |
| 22 | 减少动态效果 | 分别在系统默认和减少动态效果模式下切换视图、打开面板 | 默认动效轻量，减少动态效果时非必要动画减弱或关闭，操作不受影响 |
| 23 | 常用表单 | 山海、夜墨下缩窄窗口，输入长值，打开靠近边缘的类型词表 | 无重复底线、竖线或系统搜索框；菜单未裁切；键盘焦点可见，组字确认不误选，Esc 先收菜单 |
| 24 | 人物组合筛选 | 组合别名、身份和状态，修改条件至无结果，清空并切换项目 | 匹配数和列表一致，无匹配与空项目提示不同；新项目不沿用原条件 |
| 25 | 故事线事件 | 搜索同名不同时间的事件，选择加入，用把手、上移、下移调整后重开 | 以 ID 区分，排除本线已加入项；落点与顺序一致，提交中防重，失败不覆盖原顺序，移出不删除事件 |
| 26 | 全屏切章 | 搜索标题和章号、方向键回车跳转、前后章连续输入、返回原章再重开 | 首尾不越界，分章恢复选区与滚动位置，正文不串章，取消保存不跳转，切章不退出全屏 |
| 27 | 新建反馈 | 从工具栏及跨页新建菜单创建记录，尝试筛选隐藏、取消和失败场景 | 成功后定位高亮一次；隐藏人物有清空筛选并查看入口；加载、取消、失败、筛选与自动保存不重复触发 |

## 7. API / 后端变更

- `app_set_theme`：支持五套主题，旧竹、梅、兰、菊偏好映射至四君子。
- `relation_*`、`character_*`、`chapter_*`、`story_arc_*`：词表字段允许自定义短文本。
- `vocab_list` 返回预设，`vocab_list_for_project` 合并项目词条，`vocab_ensure` 确保自定义值写入项目词表。完整说明见 [API](../API.md)。

## 8. 已知环境日志（非缺陷）

在 macOS 上运行 Tauri 时，控制台可能出现 `IMKCFRunLoopWakeUpReliable`（输入法框架）。若应用无崩溃、输入正常，可忽略。

## 9. 文件索引

- 主题域：`Frontend/src/domain/themes.ts`、`types.ts`
- 偏好：`Frontend/src-tauri/src/db/prefs.rs`
- 工作台：`Frontend/src/features/shell/Workbench.vue`
- 搜索：`Frontend/src/features/shell/TopSearch.vue`