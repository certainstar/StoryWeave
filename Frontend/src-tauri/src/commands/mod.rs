//! Tauri 命令。每个函数只校验并转交数据库，不在这里写规则。
//!
//! 参数在 JSON 里使用驼峰。成功和失败都放进 [`CommandResult`](crate::error::CommandResult)。

use crate::db::{self, ArcInput, ChapterInput, CharacterInput, EventInput, NoteInput, RelationInput, SceneInput};
use crate::error::{ApiError, CommandResult};
use crate::models::*;
use crate::plugins::{self, runtime::RunResult, PluginInfo, RunRequest};
use crate::state::AppState;
use std::collections::BTreeMap;
use tauri::{ipc::{CommandArg, CommandItem, InvokeError}, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// 调用窗口由 Tauri 提供，不能由 JS 指定。普通项目命令只能访问本窗口认领的连接。
pub struct WindowState<'a> {
    app: State<'a, AppState>,
    label: &'a str,
}

impl<'a, R: tauri::Runtime> CommandArg<'a, R> for WindowState<'a> {
    fn from_command(command: CommandItem<'a, R>) -> Result<Self, InvokeError> {
        let webview = command.message.webview_ref();
        Ok(Self { app: webview.state(), label: webview.label() })
    }
}

impl WindowState<'_> {
    fn with_project<T>(&self, id: &str, f: impl FnOnce(&rusqlite::Connection) -> Result<T, ApiError>) -> Result<T, ApiError> {
        self.app.with_owned_project(self.label, id, f)
    }
}

/// 读取主题、最近项目，以及是否需要询问恢复。
///
/// 返回 [`AppStateDto`]。不写项目库。
#[tauri::command]
pub fn app_get_state(state: State<'_, AppState>) -> CommandResult<AppStateDto> {
    CommandResult::from_result((|| {
        let previous_clean = state.take_previous_clean()?;
        let app = state.app.lock().map_err(|_| crate::error::ApiError::storage())?;
        let theme = db::theme(&app)?;
        let recent = db::list_projects(&app)?;
        let leave_draft = db::leave_draft(&app)?;
        drop(app);
        let recovery = state.recovery(previous_clean)?;
        Ok(AppStateDto {
            theme,
            recent,
            recovery,
            leave_draft,
        })
    })())
}

/// 保存离开页面时的草稿策略。
#[tauri::command(rename_all = "camelCase")]
pub fn app_set_leave_draft(state: State<'_, AppState>, leave_draft: String) -> CommandResult<serde_json::Value> {
    CommandResult::from_result((|| {
        let app = state.app.lock().map_err(|_| crate::error::ApiError::storage())?;
        Ok(serde_json::json!({ "leaveDraft": db::set_leave_draft(&app, &leave_draft)? }))
    })())
}

/// 保存主题。
#[tauri::command]
pub fn app_set_theme(state: State<'_, AppState>, theme: String) -> CommandResult<ThemeSet> {
    CommandResult::from_result((|| {
        let app = state.app.lock().map_err(|_| crate::error::ApiError::storage())?;
        Ok(ThemeSet { theme: db::set_theme(&app, &theme)? })
    })())
}

/// 作者选择保持现状，不再对这一份快照重复询问。
///
/// * `project_id` - 恢复提示里的项目。
/// * `snapshot_at` - 恢复提示里的快照时间。
///
/// 返回 `{ dismissed: true }`。
#[tauri::command(rename_all = "camelCase")]
pub fn app_dismiss_recovery(
    state: State<'_, AppState>,
    project_id: String,
    snapshot_at: String,
) -> CommandResult<serde_json::Value> {
    CommandResult::from_result((|| {
        let app = state.app.lock().map_err(|_| crate::error::ApiError::storage())?;
        db::skip_recovery(&app, &format!("{project_id}:{snapshot_at}"))?;
        Ok(serde_json::json!({ "dismissed": true }))
    })())
}

/// 读取随应用发布和在本机安装的插件，以及最新的启用状态。
#[tauri::command]
pub fn plugin_list(state: State<'_, AppState>) -> CommandResult<Vec<PluginInfo>> {
    CommandResult::from_result((|| {
        let conn = state.app.lock().map_err(|_| ApiError::storage())?;
        state.plugins.list(&conn)
    })())
}

/// 安装随包示例，或通过本机对话框安装外部插件。取消返回 null。
#[tauri::command]
pub async fn plugin_import(
    window: WebviewWindow,
    example_id: Option<String>,
) -> CommandResult<Option<Vec<PluginInfo>>> {
    plugin_worker(move || {
        if let Some(id) = example_id {
            let state = window.state::<AppState>();
            return plugins::import_example(&state, &id).map(Some);
        }
        let Some(file) = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("选择插件清单 manifest.json")
            .add_filter("插件清单", &["json"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = file
            .into_path()
            .map_err(|_| ApiError::validation("PLUGIN_FILE", "请选择本机的 manifest.json。"))?;
        let state = window.state::<AppState>();
        plugins::import_file(&state, &path).map(Some)
    })
    .await
}

#[tauri::command]
pub fn plugin_set_enabled(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> CommandResult<Vec<PluginInfo>> {
    CommandResult::from_result((|| {
        let conn = state.app.lock().map_err(|_| ApiError::storage())?;
        state.plugins.set_enabled(&conn, &id, enabled)
    })())
}

#[tauri::command]
pub fn plugin_remove(state: State<'_, AppState>, id: String) -> CommandResult<Vec<PluginInfo>> {
    CommandResult::from_result((|| {
        let conn = state.app.lock().map_err(|_| ApiError::storage())?;
        state.plugins.remove(&conn, &id)
    })())
}

#[tauri::command(rename_all = "camelCase")]
#[allow(clippy::too_many_arguments)] // IPC 参数保持为顶层字段。
pub async fn plugin_run(
    window: WebviewWindow,
    project_id: String,
    chapter_id: String,
    id: String,
    revision: String,
    command_id: String,
    scope: String,
    text: String,
    value: String,
) -> CommandResult<RunResult> {
    plugin_worker(move || {
        let state = window.state::<AppState>();
        let request = RunRequest {
            project_id,
            chapter_id,
            id,
            revision,
            command_id,
            scope,
            text,
            value,
        };
        plugins::run(&state, window.label(), request)
    })
    .await
}

async fn plugin_worker<T: serde::Serialize + Send + 'static>(
    task: impl FnOnce() -> Result<T, ApiError> + Send + 'static,
) -> CommandResult<T> {
    CommandResult::from_result(
        tauri::async_runtime::spawn_blocking(task)
            .await
            .unwrap_or_else(|_| Err(ApiError::storage())),
    )
}

/// 读取下拉词表。与写入校验使用同一份列表。
#[tauri::command]
pub fn vocab_list() -> CommandResult<crate::models::VocabDto> {
    CommandResult::ok(crate::vocab::list())
}

/// 读取预设与本项目自定义合并后的词表。
#[tauri::command(rename_all = "camelCase")]
pub fn vocab_list_for_project(
    state: WindowState<'_>,
    project_id: String,
) -> CommandResult<crate::models::VocabDto> {
    CommandResult::from_result(state.with_project(&project_id, db::list_vocab))
}

/// 保存自定义词条到项目词表并返回最新列表。
#[tauri::command(rename_all = "camelCase")]
pub fn vocab_ensure(
    state: WindowState<'_>,
    project_id: String,
    category: String,
    label: String,
) -> CommandResult<crate::models::VocabDto> {
    CommandResult::from_result(state.with_project(&project_id, |conn| {
        db::ensure_label(conn, &category, &label)?;
        db::list_vocab(conn)
    }))
}

/// 最近项目，最近打开的在前。
#[tauri::command]
pub fn project_list(state: State<'_, AppState>) -> CommandResult<Vec<ProjectSummary>> {
    CommandResult::from_result((|| {
        let app = state.app.lock().map_err(|_| crate::error::ApiError::storage())?;
        db::list_projects(&app)
    })())
}

/// 新建项目。
///
/// * `name` - 名称，不能为空白。
/// * `description` - 简介，可省略。
/// * `views` - 启用的板块。省略时沿用旧项目默认值。
///
/// 返回项目摘要。空白名称返回 `EMPTY_NAME`。
#[tauri::command(rename_all = "camelCase")]
pub fn project_create(
    handle: tauri::AppHandle,
    state: State<'_, AppState>,
    name: String,
    description: Option<String>,
    views: Option<Vec<String>>,
) -> CommandResult<ProjectSummary> {
    CommandResult::from_result((|| {
        let app = state.app.lock().map_err(|_| crate::error::ApiError::storage())?;
        let summary = db::create_project_with_views(
            &app,
            &db::project_dir(&state.data_dir),
            &name,
            description.as_deref().unwrap_or(""),
            views.as_deref(),
        )?;
        drop(app);
        crate::windows::refresh(&handle);
        Ok(summary)
    })())
}

/// 打开项目，并把它排到最近列表的前面。
///
/// * `id` - 项目 id。
///
/// 返回项目摘要。不存在时返回 `NOT_FOUND`。
#[tauri::command]
pub fn project_open(window: WebviewWindow, state: State<'_, AppState>, id: String) -> CommandResult<ProjectSummary> {
    CommandResult::from_result((|| {
        if let Some(owner) = state.claim(window.label(), &id)? {
            crate::windows::focus(window.app_handle(), &owner);
            return Err(ApiError::validation("ALREADY_OPEN", "已切换到打开这本书的窗口。"));
        }
        let app = state.app.lock().map_err(|_| ApiError::storage())?;
        let summary = db::mark_opened(&app, &id)?;
        drop(app);
        crate::windows::opened(&window, &summary);
        Ok(summary)
    })())
}

/// 修改项目名称或简介。
///
/// * `id` - 项目 id。
/// * `name` - 新名称。省略则不改。
/// * `description` - 新简介。省略则不改。
#[tauri::command(rename_all = "camelCase")]
pub fn project_update(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
    name: Option<String>,
    description: Option<String>,
) -> CommandResult<ProjectSummary> {
    CommandResult::from_result((|| {
        let summary = state.with_owned_project(window.label(), &id, |conn| {
            let app = state.app.lock().map_err(|_| ApiError::storage())?;
            db::update_project(&app, conn, &id, name.as_deref(), description.as_deref())
        })?;
        crate::windows::opened(&window, &summary);
        Ok(summary)
    })())
}

/// 关闭当前打开的项目库。文件仍留在磁盘上。
///
/// * `id` - 项目 id。
///
/// 返回 `{ closed: true }`。
#[tauri::command]
pub fn project_close(window: WebviewWindow, state: State<'_, AppState>, id: String) -> CommandResult<Closed> {
    CommandResult::from_result((|| {
        state.check_owner(window.label(), &id)?;
        state.release(window.label())?;
        let _ = window.set_title("墨织");
        Ok(Closed { closed: true })
    })())
}

/// 删除项目及其快照。
#[tauri::command(rename_all = "camelCase")]
pub fn project_delete(window: WebviewWindow, state: State<'_, AppState>, id: String) -> CommandResult<Deleted> {
    CommandResult::from_result((|| {
        state.delete(window.label(), &id)?;
        crate::windows::refresh(window.app_handle());
        Ok(Deleted { deleted_id: id })
    })())
}

/// 列表不传底图；打开地图时才按 ID 读取。
#[tauri::command(rename_all = "camelCase")]
pub fn studio_list(state: WindowState<'_>, project_id: String) -> CommandResult<Vec<db::studio::Row>> {
    CommandResult::from_result(state.with_project(&project_id, db::studio::list))
}

#[tauri::command(rename_all = "camelCase")]
pub fn studio_get(
    state: WindowState<'_>,
    project_id: String,
    kind: String,
    id: String,
) -> CommandResult<Option<String>> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::studio::get(conn, &kind, &id)))
}

// 大图解码校验不能占用窗口事件循环。
#[tauri::command(async, rename_all = "camelCase")]
pub fn studio_put(
    state: WindowState<'_>,
    project_id: String,
    kind: String,
    id: String,
    data: String,
) -> CommandResult<()> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::studio::put(conn, &kind, &id, &data)))
}

#[tauri::command(rename_all = "camelCase")]
pub fn studio_delete(
    state: WindowState<'_>,
    project_id: String,
    kind: String,
    id: String,
) -> CommandResult<()> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::studio::delete(conn, &kind, &id)))
}

/// 人物列表。
///
/// * `project_id` - 项目 id。
#[tauri::command(rename_all = "camelCase")]
pub fn character_list(state: WindowState<'_>, project_id: String) -> CommandResult<Vec<Character>> {
    CommandResult::from_result(state.with_project(&project_id, db::list_characters))
}

/// 新增人物。
///
/// * `project_id` - 项目 id。
/// * `name` - 姓名。
/// * 其余字段可省略。
#[tauri::command(rename_all = "camelCase")]
pub fn character_create(
    state: WindowState<'_>,
    birth_date: Option<String>,
    project_id: String,
    name: String,
    aliases: Option<Vec<String>>,
    role: Option<String>,
    appearance: Option<String>,
    personality: Option<String>,
    goal: Option<String>,
    background: Option<String>,
    notes: Option<String>,
    status: Option<String>,
) -> CommandResult<Character> {
    let input = CharacterInput { name: Some(name), aliases, birth_date, role, appearance, personality, goal, background, notes, status };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::create_character(conn, input)))
}

/// 修改人物。省略的字段保持原值。
///
/// * `project_id` - 项目 id。
/// * `id` - 人物 id。
#[tauri::command(rename_all = "camelCase")]
pub fn character_update(
    state: WindowState<'_>,
    birth_date: Option<String>,
    project_id: String,
    id: String,
    name: Option<String>,
    aliases: Option<Vec<String>>,
    role: Option<String>,
    appearance: Option<String>,
    personality: Option<String>,
    goal: Option<String>,
    background: Option<String>,
    notes: Option<String>,
    status: Option<String>,
) -> CommandResult<Character> {
    let input = CharacterInput { name, aliases, birth_date, role, appearance, personality, goal, background, notes, status };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::update_character(conn, &id, input)))
}

/// 删除人物及其关系。章节和事件保留。
///
/// * `project_id` - 项目 id。
/// * `id` - 人物 id。
///
/// 返回被删除的 id。
#[tauri::command(rename_all = "camelCase")]
pub fn character_delete(state: WindowState<'_>, project_id: String, id: String) -> CommandResult<Deleted> {
    CommandResult::from_result(
        state.with_project(&project_id, |conn| db::delete_character(conn, &id).map(|deleted_id| Deleted { deleted_id })),
    )
}

/// 关系列表。
///
/// * `project_id` - 项目 id。
#[tauri::command(rename_all = "camelCase")]
pub fn relation_list(state: WindowState<'_>, project_id: String) -> CommandResult<Vec<Relation>> {
    CommandResult::from_result(state.with_project(&project_id, db::list_relations))
}

/// 建立关系。
///
/// * `source_id` - 起点人物。
/// * `target_id` - 终点人物。不能与起点相同。
/// * `type` - 关系类型。
#[tauri::command(rename_all = "camelCase")]
pub fn relation_create(
    state: WindowState<'_>,
    project_id: String,
    source_id: String,
    target_id: String,
    r#type: Option<String>,
    description: Option<String>,
    directional: Option<bool>,
    span: Option<String>,
) -> CommandResult<Relation> {
    let input = RelationInput {
        source_id: Some(source_id),
        target_id: Some(target_id),
        r#type,
        description,
        directional,
        span,
    };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::create_relation(conn, input)))
}

/// 修改关系。
///
/// * `project_id` - 项目 id。
/// * `id` - 关系 id。
#[tauri::command(rename_all = "camelCase")]
pub fn relation_update(
    state: WindowState<'_>,
    project_id: String,
    id: String,
    source_id: Option<String>,
    target_id: Option<String>,
    r#type: Option<String>,
    description: Option<String>,
    directional: Option<bool>,
    span: Option<String>,
) -> CommandResult<Relation> {
    let input = RelationInput { source_id, target_id, r#type, description, directional, span };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::update_relation(conn, &id, input)))
}

/// 删除关系。
///
/// * `project_id` - 项目 id。
/// * `id` - 关系 id。
#[tauri::command(rename_all = "camelCase")]
pub fn relation_delete(state: WindowState<'_>, project_id: String, id: String) -> CommandResult<Deleted> {
    CommandResult::from_result(
        state.with_project(&project_id, |conn| db::delete_relation(conn, &id).map(|deleted_id| Deleted { deleted_id })),
    )
}

/// 读取图谱布局。
///
/// * `project_id` - 项目 id。
#[tauri::command(rename_all = "camelCase")]
pub fn graph_layout_get(state: WindowState<'_>, project_id: String) -> CommandResult<GraphLayout> {
    CommandResult::from_result(state.with_project(&project_id, db::get_layout))
}

/// 保存视口，并合并本次移动的节点。
///
/// * `project_id` - 项目 id。
/// * `viewport` - 缩放和平移。
/// * `nodes` - 改动过的节点坐标。未出现的节点保持原坐标。
#[tauri::command(rename_all = "camelCase")]
pub fn graph_layout_save(
    state: WindowState<'_>,
    project_id: String,
    viewport: Viewport,
    nodes: BTreeMap<String, NodePos>,
) -> CommandResult<GraphLayout> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::save_layout(conn, viewport, nodes)))
}

/// 事件列表，按故事内顺序。
///
/// * `project_id` - 项目 id。
#[tauri::command(rename_all = "camelCase")]
pub fn event_list(state: WindowState<'_>, project_id: String) -> CommandResult<Vec<StoryEvent>> {
    CommandResult::from_result(state.with_project(&project_id, db::list_events))
}

/// 新增事件。
///
/// * `project_id` - 项目 id。
/// * `title` - 标题。
#[tauri::command(rename_all = "camelCase")]
pub fn event_create(
    state: WindowState<'_>,
    project_id: String,
    title: String,
    description: Option<String>,
    story_time: Option<String>,
    participants: Option<Vec<EventParticipant>>,
) -> CommandResult<StoryEvent> {
    let input = EventInput { title: Some(title), description, story_time, participants };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::create_event(conn, input)))
}

/// 修改事件。
///
/// * `project_id` - 项目 id。
/// * `id` - 事件 id。
#[tauri::command(rename_all = "camelCase")]
pub fn event_update(
    state: WindowState<'_>,
    project_id: String,
    id: String,
    title: Option<String>,
    description: Option<String>,
    story_time: Option<String>,
    participants: Option<Vec<EventParticipant>>,
) -> CommandResult<StoryEvent> {
    let input = EventInput { title, description, story_time, participants };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::update_event(conn, &id, input)))
}

/// 删除事件。故事线和章节只解除引用。
///
/// * `project_id` - 项目 id。
/// * `id` - 事件 id。
#[tauri::command(rename_all = "camelCase")]
pub fn event_delete(state: WindowState<'_>, project_id: String, id: String) -> CommandResult<Deleted> {
    CommandResult::from_result(
        state.with_project(&project_id, |conn| db::delete_event(conn, &id).map(|deleted_id| Deleted { deleted_id })),
    )
}

/// 重排事件。`ids` 必须包含全部事件且不能重复。
///
/// * `project_id` - 项目 id。
/// * `ids` - 新顺序。
#[tauri::command(rename_all = "camelCase")]
pub fn event_reorder(state: WindowState<'_>, project_id: String, ids: Vec<String>) -> CommandResult<Vec<StoryEvent>> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::reorder_events(conn, &ids)))
}

/// 故事线列表。
///
/// * `project_id` - 项目 id。
#[tauri::command(rename_all = "camelCase")]
pub fn story_arc_list(state: WindowState<'_>, project_id: String) -> CommandResult<Vec<StoryArc>> {
    CommandResult::from_result(state.with_project(&project_id, db::list_arcs))
}

/// 新建故事线。
///
/// * `project_id` - 项目 id。
/// * `title` - 标题。
/// * `kind` - 主线、支线、人物线或感情线。可省略。
#[tauri::command(rename_all = "camelCase")]
pub fn story_arc_create(
    state: WindowState<'_>,
    project_id: String,
    title: String,
    kind: Option<String>,
    summary: Option<String>,
) -> CommandResult<StoryArc> {
    let input = ArcInput { title: Some(title), kind, summary };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::create_arc(conn, input)))
}

/// 修改故事线的标题、类型或简介。
///
/// * `project_id` - 项目 id。
/// * `id` - 故事线 id。
#[tauri::command(rename_all = "camelCase")]
pub fn story_arc_update(
    state: WindowState<'_>,
    project_id: String,
    id: String,
    title: Option<String>,
    kind: Option<String>,
    summary: Option<String>,
) -> CommandResult<StoryArc> {
    let input = ArcInput { title, kind, summary };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::update_arc(conn, &id, input)))
}

/// 删除故事线。事件保留。
///
/// * `project_id` - 项目 id。
/// * `id` - 故事线 id。
#[tauri::command(rename_all = "camelCase")]
pub fn story_arc_delete(state: WindowState<'_>, project_id: String, id: String) -> CommandResult<Deleted> {
    CommandResult::from_result(
        state.with_project(&project_id, |conn| db::delete_arc(conn, &id).map(|deleted_id| Deleted { deleted_id })),
    )
}

/// 调整故事线列表顺序。
#[tauri::command(rename_all = "camelCase")]
pub fn story_arc_reorder(state: WindowState<'_>, project_id: String, ids: Vec<String>) -> CommandResult<Vec<StoryArc>> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::reorder_arcs(conn, &ids)))
}

/// 替换一条故事线里的事件顺序。
///
/// * `project_id` - 项目 id。
/// * `id` - 故事线 id。
/// * `event_ids` - 新顺序。
#[tauri::command(rename_all = "camelCase")]
pub fn story_arc_set_events(
    state: WindowState<'_>,
    project_id: String,
    id: String,
    event_ids: Vec<String>,
) -> CommandResult<StoryArc> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::set_arc_events(conn, &id, &event_ids)))
}

/// 章节列表，按叙述顺序。
///
/// * `project_id` - 项目 id。
#[tauri::command(rename_all = "camelCase")]
pub fn chapter_list(state: WindowState<'_>, project_id: String) -> CommandResult<Vec<Chapter>> {
    CommandResult::from_result(state.with_project(&project_id, db::list_chapters))
}

/// 新建章节。
///
/// * `project_id` - 项目 id。
/// * `title` - 标题。
#[tauri::command(rename_all = "camelCase")]
pub fn chapter_create(
    state: WindowState<'_>,
    story_date: Option<String>,
    project_id: String,
    title: String,
    status: Option<String>,
    summary: Option<String>,
    content: Option<String>,
) -> CommandResult<Chapter> {
    let input = ChapterInput { title: Some(title), status, summary, content, story_date, ..ChapterInput::default() };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::create_chapter(conn, input)))
}

/// 修改章节。`content` 保存 Markdown 原文。
///
/// * `project_id` - 项目 id。
/// * `id` - 章节 id。
#[tauri::command(rename_all = "camelCase")]
pub fn chapter_update(
    state: WindowState<'_>,
    story_date: Option<String>,
    project_id: String,
    id: String,
    title: Option<String>,
    status: Option<String>,
    summary: Option<String>,
    content: Option<String>,
    character_ids: Option<Vec<String>>,
    event_ids: Option<Vec<String>>,
) -> CommandResult<Chapter> {
    let input = ChapterInput { title, status, summary, content, story_date, character_ids, event_ids };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::update_chapter(conn, &id, input)))
}

/// 删除章节及其场景。
///
/// * `project_id` - 项目 id。
/// * `id` - 章节 id。
#[tauri::command(rename_all = "camelCase")]
pub fn chapter_delete(state: WindowState<'_>, project_id: String, id: String) -> CommandResult<Deleted> {
    CommandResult::from_result(
        state.with_project(&project_id, |conn| db::delete_chapter(conn, &id).map(|deleted_id| Deleted { deleted_id })),
    )
}

/// 重排章节。
///
/// * `project_id` - 项目 id。
/// * `ids` - 新的叙述顺序。
#[tauri::command(rename_all = "camelCase")]
pub fn chapter_reorder(state: WindowState<'_>, project_id: String, ids: Vec<String>) -> CommandResult<Vec<Chapter>> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::reorder_chapters(conn, &ids)))
}

/// 某一章的场景。
///
/// * `project_id` - 项目 id。
/// * `chapter_id` - 章节 id。
#[tauri::command(rename_all = "camelCase")]
pub fn scene_list(state: WindowState<'_>, project_id: String, chapter_id: String) -> CommandResult<Vec<Scene>> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::list_scenes(conn, &chapter_id)))
}

/// 新增场景。
///
/// * `project_id` - 项目 id。
/// * `chapter_id` - 所属章节。
/// * `title` - 标题。
#[tauri::command(rename_all = "camelCase")]
pub fn scene_create(
    state: WindowState<'_>,
    story_date: Option<String>,
    project_id: String,
    chapter_id: String,
    title: String,
    summary: Option<String>,
    story_time: Option<String>,
) -> CommandResult<Scene> {
    let input = SceneInput { chapter_id: Some(chapter_id), title: Some(title), summary, story_time, story_date };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::create_scene(conn, input)))
}

/// 修改场景。
///
/// * `project_id` - 项目 id。
/// * `id` - 场景 id。
#[tauri::command(rename_all = "camelCase")]
pub fn scene_update(
    state: WindowState<'_>,
    story_date: Option<String>,
    project_id: String,
    id: String,
    title: Option<String>,
    summary: Option<String>,
    story_time: Option<String>,
) -> CommandResult<Scene> {
    let input = SceneInput { title, summary, story_time, story_date, ..SceneInput::default() };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::update_scene(conn, &id, input)))
}

/// 删除场景。
///
/// * `project_id` - 项目 id。
/// * `id` - 场景 id。
#[tauri::command(rename_all = "camelCase")]
pub fn scene_delete(state: WindowState<'_>, project_id: String, id: String) -> CommandResult<Deleted> {
    CommandResult::from_result(
        state.with_project(&project_id, |conn| db::delete_scene(conn, &id).map(|deleted_id| Deleted { deleted_id })),
    )
}

/// 调整某一章下场景的顺序。
///
/// * `project_id` - 项目 id。
/// * `chapter_id` - 章节 id。
/// * `ids` - 新的顺序。
#[tauri::command(rename_all = "camelCase")]
pub fn scene_reorder(
    state: WindowState<'_>,
    project_id: String,
    chapter_id: String,
    ids: Vec<String>,
) -> CommandResult<Vec<Scene>> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::reorder_scenes(conn, &chapter_id, &ids)))
}

/// 笔记列表。
///
/// * `project_id` - 项目 id。
#[tauri::command(rename_all = "camelCase")]
pub fn note_list(state: WindowState<'_>, project_id: String) -> CommandResult<Vec<Note>> {
    CommandResult::from_result(state.with_project(&project_id, db::list_notes))
}

/// 新建笔记。
///
/// * `project_id` - 项目 id。
/// * `title` - 标题。
#[tauri::command(rename_all = "camelCase")]
pub fn note_create(
    state: WindowState<'_>,
    project_id: String,
    title: String,
    content: Option<String>,
    tags: Option<Vec<String>>,
) -> CommandResult<Note> {
    let input = NoteInput { title: Some(title), content, tags };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::create_note(conn, input)))
}

/// 修改笔记。
///
/// * `project_id` - 项目 id。
/// * `id` - 笔记 id。
#[tauri::command(rename_all = "camelCase")]
pub fn note_update(
    state: WindowState<'_>,
    project_id: String,
    id: String,
    title: Option<String>,
    content: Option<String>,
    tags: Option<Vec<String>>,
) -> CommandResult<Note> {
    let input = NoteInput { title, content, tags };
    CommandResult::from_result(state.with_project(&project_id, |conn| db::update_note(conn, &id, input)))
}

/// 删除笔记。
///
/// * `project_id` - 项目 id。
/// * `id` - 笔记 id。
#[tauri::command(rename_all = "camelCase")]
pub fn note_delete(state: WindowState<'_>, project_id: String, id: String) -> CommandResult<Deleted> {
    CommandResult::from_result(
        state.with_project(&project_id, |conn| db::delete_note(conn, &id).map(|deleted_id| Deleted { deleted_id })),
    )
}

/// 重排笔记。
#[tauri::command(rename_all = "camelCase")]
pub fn note_reorder(state: WindowState<'_>, project_id: String, ids: Vec<String>) -> CommandResult<Vec<Note>> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::reorder_notes(conn, &ids)))
}

/// 搜索人物、事件、故事线、章节和笔记。
///
/// * `project_id` - 项目 id。
/// * `query` - 关键字。空白时返回空数组。
#[tauri::command(rename_all = "camelCase")]
pub fn search_query(state: WindowState<'_>, project_id: String, query: String) -> CommandResult<Vec<SearchHit>> {
    CommandResult::from_result(state.with_project(&project_id, |conn| db::search(conn, &query)))
}

/// 为项目做一份快照。
///
/// * `project_id` - 项目 id。
///
/// 返回快照时间和路径。
#[tauri::command(async, rename_all = "camelCase")]
pub fn backup_create(state: WindowState<'_>, project_id: String) -> CommandResult<Snapshot> {
    CommandResult::from_result(state.app.check_owner(state.label, &project_id)
        .and_then(|_| state.app.create_backup(&project_id)))
}

/// 列出项目的快照，最多 10 条，新的在前。
///
/// * `project_id` - 项目 id。
#[tauri::command(rename_all = "camelCase")]
pub fn backup_list(state: WindowState<'_>, project_id: String) -> CommandResult<Vec<Snapshot>> {
    CommandResult::from_result(
        state
            .app
            .check_owner(state.label, &project_id)
            .and_then(|_| state.app.list_backups(&project_id)),
    )
}

#[tauri::command(async, rename_all = "camelCase")]
pub fn backup_preview(
    state: WindowState<'_>,
    project_id: String,
    snapshot_at: String,
) -> CommandResult<crate::state::preview::Comparison> {
    CommandResult::from_result(
        state
            .app
            .preview_backup(state.label, &project_id, &snapshot_at),
    )
}

#[tauri::command(async, rename_all = "camelCase")]
pub fn backup_chapter(
    state: WindowState<'_>,
    project_id: String,
    snapshot_at: String,
    token: String,
    chapter_id: String,
) -> CommandResult<crate::state::preview::ChapterPair> {
    CommandResult::from_result(state.app.preview_chapter(
        state.label,
        &project_id,
        &snapshot_at,
        &token,
        &chapter_id,
    ))
}

#[tauri::command(rename_all = "camelCase")]
pub fn backup_preview_close(
    state: WindowState<'_>,
    project_id: String,
    token: String,
) -> CommandResult<()> {
    CommandResult::from_result(state.app.close_preview(state.label, &project_id, &token))
}

/// 用快照替换项目库。失败时当前项目保持原样。
///
/// * `project_id` - 项目 id。
/// * `snapshot_at` - 快照时间。
#[tauri::command(async, rename_all = "camelCase")]
pub fn backup_restore(
    window: WebviewWindow,
    state: State<'_, AppState>,
    project_id: String,
    snapshot_at: String,
    token: Option<String>,
) -> CommandResult<crate::state::RestoreResult> {
    let result = state.restore_checked(window.label(), &project_id, &snapshot_at, token.as_deref());
    if let Ok(restored) = &result {
        if state.owner(&project_id).as_deref() == Some(window.label()) {
            crate::windows::opened(&window, &restored.summary);
        } else {
            crate::windows::refresh(window.app_handle());
        }
    }
    CommandResult::from_result(result)
}
