import { defineStore } from "pinia"
import { computed, ref, watch } from "vue"
import { useRouter } from "vue-router"
import { createSaveQueue } from "./saveQueue"
import { createStudio } from "./studio"
import type { RestoreResult, SnapshotComparison } from "../domain/snapshot"
import { KIND_VIEW, normalizeViews, readStudio, viewForKind, type StudioKind } from "../domain/studio"
import { useFeedback } from "./feedback"
import { migrateThemeId, THEME_IDS, THEME_LABEL } from "../domain/themes"
import { mergeVocab, prependVocabLabel } from "../domain/vocab"
import type {
  Chapter,
  Character,
  GraphLayout,
  Note,
  PluginInfo,
  ProjectSummary,
  Recovery,
  Relation,
  Scene,
  SearchHit,
  Snapshot,
  StoryArc,
  StoryEvent,
  LeaveDraft,
  ThemeId,
  ViewId,
  Vocab,
  VocabCategory,
} from "../domain/types"
import { VOCAB_CATEGORY_REMOTE } from "../domain/types"
import { DEFAULT_VOCAB } from "../domain/vocab"
import { ApiError, repository } from "../repositories"

export type Selection =
  | { kind: "character" | "relation" | "event" | "arc" | "chapter" | "note" | "scene"; id: string }
  | null

const SAVE_DELAY = 800
const NEW_CHARACTER = "new-character"
const SLOW_WRITE_DELAY = 400
const THEMES = THEME_IDS

function emptyLayout(): GraphLayout {
  return { viewport: { x: 0, y: 0, zoom: 1 }, nodes: {}, updatedAt: "" }
}

/**
 * 工作台状态。页面只通过这里读写，不直接调用命令。
 *
 * 写入会合并约 0.8 秒。顶栏的保存时间只在命令成功后更新。
 * 失败时 `statusLabel` 使用 `ApiError.message`。
*/
export const useWorkspace = defineStore("workspace", () => {
  const router = useRouter()
  const repo = repository()

  /** 应用主题。 */
  const theme = ref<ThemeId>("paper")
  /** 最近打开的项目。 */
  const recent = ref<ProjectSummary[]>([])
  /** 恢复状态。 */
  const recovery = ref<Recovery>({ needed: false })
  /** 当前项目。 */
  const project = ref<ProjectSummary | null>(null)
  /** 人物列表。 */
  const characters = ref<Character[]>([])
  // 未建档时只供详情栏编辑，不进入列表、搜索、人物补全或项目导出。
  const characterDraft = ref<Character | null>(null)
  const creatingCharacter = ref(false)
  /** 关系列表。 */
  const relations = ref<Relation[]>([])
  /** 事件列表。 */
  const events = ref<StoryEvent[]>([])
  /** 故事线列表。 */
  const arcs = ref<StoryArc[]>([])
  const arcEventsBusy = ref<string[]>([])
  /** 章节列表。 */
  const chapters = ref<Chapter[]>([])
  /** 场景列表。 */
  const scenes = ref<Scene[]>([])
  /** 笔记列表。 */
  const notes = ref<Note[]>([])
  /** 布局。 */
  const layout = ref<GraphLayout>(emptyLayout())
  /** 插件列表。 */
  const plugins = ref<PluginInfo[]>([])
  /** 快照列表。 */
  const snapshots = ref<Snapshot[]>([])
  const lastRestore = ref<{
    projectId: string; restoredAt: string; beforeSnapshotAt: string; snapshotAt: string
    beforeSavedAt: string | null; targetSavedAt: string | null
  }>()
  /** 当前选择的功能栏。 */
  const selection = ref<Selection>(null)
  /** 仅由用户成功创建时发出，目标工作区渲染后消费，不从项目数据推断。 */
  const createdTarget = ref<Selection>(null)
  /** 递增时请求工作台展开详情栏（由 Workbench 监听）。 */
  const inspectorRequest = ref(0)
  /** 关系草稿。 */
  const draft = ref<Pick<Relation, "sourceId" | "targetId" | "type" | "description" | "directional" | "span"> | null>(null)
  /** 确认删除。 */
  const confirm = ref<{ kind: string; id: string; message: string } | null>(null)
  /** 保存状态。 */
  const savePhase = ref<"idle" | "queued" | "writing" | "saved" | "error">("idle")
  const slowSave = ref(false)
  const canRetrySave = ref(false)
  /** 保存时间。 */
  const savedAt = ref("")
  /** 提示。 */
  const notice = ref("")
  /** 人物过滤条件。 */
  const characterFilter = ref("")
  const statusFilter = ref("")
  const roleFilter = ref("")

  function clearCharacterFilters() {
    characterFilter.value = ""
    statusFilter.value = ""
    roleFilter.value = ""
  }
  /** 隐藏类型列表。 */
  const hiddenTypes = ref<string[]>([])
  /** 搜索结果列表。 */
  const searchHits = ref<SearchHit[]>([])
  /** 搜索面板是否打开。 */
  const searchOpen = ref(false)
  /** 下拉词表。 */
  const vocab = ref<Vocab>({ ...DEFAULT_VOCAB })
  /** 离开页面时的草稿策略。 */
  const leaveDraft = ref<LeaveDraft>("autosave")
  const dirtyNodes = new Set<string>()
  const saves = createSaveQueue(SAVE_DELAY, cancelled => {
    const failure = saves.failure
    canRetrySave.value = !!failure
    if (failure) fail(failure.error)
    else if (saves.pending) {
      savePhase.value = saves.writing ? "writing" : "queued"
      notice.value = ""
    } else if (cancelled) {
      savePhase.value = savedAt.value ? "saved" : "idle"
      notice.value = ""
    } else markSaved()
  })
  const queue = saves.schedule
  const studio = createStudio({ repo, router, project, saves, serialize: serializeProjectChange, fail, markSaved })
  const { enabled, showModules, studioTarget } = studio.api
  let searchVersion = 0
  watch(studio.api.enabledViews, () => {
    searchVersion++
    searchHits.value = []
    searchOpen.value = false
    if (selection.value && !enabled(KIND_VIEW[selection.value.kind])) selection.value = null
    if (studioTarget.value && !enabled(KIND_VIEW[studioTarget.value.kind])) studioTarget.value = null
  })

  // 防抖等待不计入慢写；在途追加编辑也不重置计时。
  watch(savePhase, (phase, _, onCleanup) => {
    if (phase !== "writing") return
    const timer = setTimeout(() => { slowSave.value = true }, SLOW_WRITE_DELAY)
    onCleanup(() => {
      clearTimeout(timer)
      slowSave.value = false
    })
  }, { flush: "sync" })

  /** 保存状态标签。 */
  const statusLabel = computed(() => {
    if (savePhase.value === "queued") return "有改动待保存"
    if (savePhase.value === "writing") return "正在写入"
    if (savePhase.value === "error") return notice.value || "刚才这次没有保存。可以重试～"
    if (savePhase.value === "saved" && savedAt.value) return `已保存 ${savedAt.value}`
    if (project.value) return "已就绪～"
    return "尚未改动～"
  })

  /** 同名项目可以共存；同一 ID 只展示最近一次打开的记录。 */
  const recentDisplay = computed(() => {
    const byId = new Map<string, ProjectSummary>()
    for (const item of recent.value) {
      const previous = byId.get(item.id)
      if (!previous || item.lastOpenedAt > previous.lastOpenedAt) byId.set(item.id, item)
    }
    return [...byId.values()].sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))
  })

  async function refreshRecent() {
    recent.value = await repo.projectList()
  }

  /** 当前项目的 ID。 */
  const projectId = () => {
    if (!project.value) throw new ApiError("NOT_FOUND", "对象已不在。回到列表。")
    return project.value.id
  }

  /** 应用主题。 
   * 
   * @param next 新的主题。
   * 
   * @returns 无返回值。
  */
  function applyTheme(next: string) {
    const value = migrateThemeId(next)
    theme.value = value
    document.documentElement.dataset.theme = value
  }

  /** 设置主题。 
   * 
   * @param next 新的主题。
   * 
   * @returns 无返回值。
  */
  async function setTheme(next: ThemeId) {
    applyTheme(next)
    try {
      applyTheme(await repo.appSetTheme(next))
    } catch (error) {
      fail(error)
    }
  }

  /** 切换到下一个主题。 */
  async function cycleTheme() {
    const index = THEMES.indexOf(theme.value)
    const next = THEMES[(index + 1) % THEMES.length] ?? "paper"
    await setTheme(next)
  }

  /** 当前主题的中文名。 */
  const themeLabel = computed(() => THEME_LABEL[theme.value])

  /** 保存失败。 
   * 
   * @param error 错误。
   * 
   * @returns 无返回值。
  */
  function fail(error: unknown) {
    // 其他操作（例如切换主题）的报错不能替换可重试任务的错误。
    if (saves.failure) error = saves.failure.error
    savePhase.value = "error"
    notice.value = error instanceof Error ? error.message : "刚才这次没有保存。可以重试～"
  }

  function flushPending(): Promise<boolean> {
    return saves.flush()
  }

  function confirmDiscardRelation() {
    return !draft.value || window.confirm("新关系尚未提交。确定放弃这份关系草稿吗？")
  }

  /** 项目切换、恢复和关闭不能交错，否则较早的读取可能最后覆盖工作台。 */
  let transition = Promise.resolve()
  function serializeProjectChange(action: () => Promise<boolean>): Promise<boolean> {
    const result = transition.then(action)
    transition = result.then(() => undefined, () => undefined)
    return result
  }

  /** 页内的“忽略”只跳过等待，不撤销后台保存或丢掉失败任务。 */
  async function guardLeave(): Promise<boolean> {
    if (saves.pending && leaveDraft.value !== "ignore") {
      if (leaveDraft.value === "prompt" && !window.confirm("还有未保存的改动。保存并离开这一页吗？")) return false
      if (!(await flushPending())) return false
    }
    if (!confirmDiscardRelation()) return false
    draft.value = null
    return true
  }

  /** 关窗不受页内策略影响。项目连接由窗口销毁流程释放。 */
  function prepareClose(): Promise<boolean> {
    return serializeProjectChange(async () => {
      if (!(await flushPending()) || !confirmDiscardRelation()) return false
      draft.value = null
      return true
    })
  }

  /** 保存离开策略。 */
  async function setLeaveDraft(next: LeaveDraft) {
    leaveDraft.value = next
    await repo.appSetLeaveDraft(next)
  }

  /** 启动，给部分状态赋值。 */
  async function boot() {
    const state = await repo.appGetState()
    applyTheme(state.theme)
    recent.value = state.recent
    recovery.value = state.recovery
    plugins.value = await repo.pluginList()
    vocab.value = mergeVocab(await repo.vocabList())
    leaveDraft.value = state.leaveDraft ?? "autosave"
  }

  /** 忽略恢复。 */
  async function dismissRecovery() {
    const current = recovery.value
    if (current.projectId && current.snapshotAt) {
      await repo.appDismissRecovery(current.projectId, current.snapshotAt)
    }
    recovery.value = (await repo.appGetState()).recovery
  }

  /** 恢复上次未保存的。 */
  async function restoreRecovery() {
    const current = recovery.value
    const { projectId: id, snapshotAt } = current
    if (!id || !snapshotAt) return
    const restored = await replaceProject(async () => {
      await repo.backupRestore(id, snapshotAt)
      recovery.value = (await repo.appGetState()).recovery
      await refreshRecent()
      return requestOpen(id)
    })
    if (restored) {
      useFeedback().pushToast("已恢复快照，恢复前的版本已保留。", "success")
      await router.push({ name: "overview", params: { id } })
    }
  }

  /** 创建项目。 */
  async function createProject(name: string, description: string, views?: ViewId[]) {
    return createAndOpen(name, description, undefined, normalizeViews(views))
  }

  async function createAndOpen(name: string, description: string, initialize?: (id: string) => Promise<void>, views?: ViewId[]) {
    const opened = await replaceProject(async () => {
      const { id } = await repo.projectCreate(name, description, views)
      const summary = await requestOpen(id)
      if (summary && initialize) await initialize(id)
      await refreshRecent()
      return summary
    })
    if (!opened || !project.value) return
    const summary = project.value
    await router.push({ name: "overview", params: { id: summary.id } })
    return summary
  }

  /** 刷新当前项目的下拉词表。 */
  async function refreshVocab() {
    if (!project.value) {
      vocab.value = mergeVocab(await repo.vocabList())
      return
    }
    vocab.value = mergeVocab(await repo.vocabListForProject(project.value.id))
  }

  /** 将自定义标签写入项目词表。 */
  async function ensureVocabLabel(category: VocabCategory, label: string) {
    const trimmed = label.trim()
    if (!trimmed || !project.value) return
    if (vocab.value[category].includes(trimmed)) return
    try {
      vocab.value = mergeVocab(
        await repo.vocabEnsure(project.value.id, VOCAB_CATEGORY_REMOTE[category], trimmed),
      )
    } catch (error) {
      fail(error)
    }
  }

  function resetProjectUi() {
    lastRestore.value = undefined
    arcEventsBusy.value = []
    characterDraft.value = null
    createdTarget.value = null
    selection.value = null
    draft.value = null
    confirm.value = null
    clearCharacterFilters()
    hiddenTypes.value = []
    searchHits.value = []
    searchOpen.value = false
    savePhase.value = "idle"
    savedAt.value = ""
    notice.value = ""
    dirtyNodes.clear()
  }

  /** 读取完全部数据后再一次性替换，避免加载失败时混入另一个项目的数据。 */
  async function hydrate(summary: ProjectSummary, departure?: { draft: typeof draft.value }) {
    const { id } = summary
    const version = saves.version
    const [
      nextCharacters, nextRelations, nextEvents, nextArcs, nextChapters,
      nextNotes, nextLayout, nextSnapshots, nextVocab, studioRows,
    ] = await Promise.all([
      repo.characterList(id),
      repo.relationList(id),
      repo.eventList(id),
      repo.arcList(id),
      repo.chapterList(id),
      repo.noteList(id),
      repo.graphLayoutGet(id),
      repo.backupList(id),
      repo.vocabListForProject(id),
      repo.studioList(id),
    ])
    const nextStudio = readStudio(studioRows)
    const groups = await Promise.all(nextChapters.map((chapter) => repo.sceneList(id, chapter.id)))
    // 读库期间仍可编辑旧页面；不得用旧读数回填新编辑，也不能将任务带入下一项目。
    if (saves.pending && !(await flushPending())) return false
    if (id === project.value?.id && version !== saves.version) return false
    if (departure) {
      if (draft.value !== departure.draft && !confirmDiscardRelation()) return false
      resetProjectUi()
    }
    project.value = { ...summary }
    studio.replace(nextStudio)
    characters.value = nextCharacters
    relations.value = nextRelations
    events.value = nextEvents
    arcs.value = nextArcs
    chapters.value = nextChapters
    notes.value = nextNotes
    layout.value = nextLayout
    snapshots.value = nextSnapshots
    scenes.value = groups.flat()
    vocab.value = mergeVocab(nextVocab)
    return true
  }

  function reload() {
    return serializeProjectChange(async () => {
      if (!(await flushPending()) || !project.value) return false
      return hydrate(project.value)
    })
  }

  async function requestOpen(id: string) {
    try {
      return await repo.projectOpen(id)
    } catch (error) {
      if (error instanceof ApiError && error.reason === "ALREADY_OPEN") return
      throw error
    }
  }

  function replaceProject(load: () => Promise<ProjectSummary | undefined>, skipIfOpen?: string) {
    return serializeProjectChange(async () => {
      if (skipIfOpen && project.value?.id === skipIfOpen) return true
      if (!(await flushPending()) || !confirmDiscardRelation()) return false
      const departure = { draft: draft.value }
      const summary = await load()
      // 其他窗口已聚焦或加载失败时，当前项目及其关系草稿仍留在原位。
      if (!summary) return false
      return hydrate(summary, departure)
    })
  }

  async function loadProject(id: string): Promise<boolean> {
    return replaceProject(() => requestOpen(id), id)
  }

  async function openProject(id: string): Promise<boolean> {
    if (!(await loadProject(id))) return false
    await router.push({ name: "overview", params: { id } })
    return true
  }

  /** 返回首页前关闭项目；导航由调用方负责。 */
  function closeProject(): Promise<boolean> {
    return serializeProjectChange(async () => {
      if (!(await flushPending()) || !confirmDiscardRelation()) return false
      const approvedDraft = draft.value
      if (project.value) {
        try {
          do {
            const version = saves.version
            await repo.projectClose(project.value.id)
            if (version === saves.version) break
            // 关闭命令等待期间仍可能收到编辑，写入后需要再次释放项目连接。
            if (!(await flushPending())) return false
          } while (true)
        } catch (error) {
          fail(error)
          return false
        }
      }
      if (draft.value !== approvedDraft && !confirmDiscardRelation()) return false
      resetProjectUi()
      project.value = null
      studio.replace()
      characters.value = []
      relations.value = []
      events.value = []
      arcs.value = []
      chapters.value = []
      scenes.value = []
      notes.value = []
      snapshots.value = []
      layout.value = emptyLayout()
      vocab.value = { ...DEFAULT_VOCAB }
      return true
    })
  }

  /** 选择功能栏。 
   * 
   * @param next 新的选择。
   * @param view 新的视图，可以不指定。
   * 
   * @returns 无返回值。
  */
  async function select(next: Selection, view?: ViewId) {
    if (view && !enabled(view)) {
      await showModules()
      return
    }
    if (!(await guardLeave())) return
    studioTarget.value = null
    createdTarget.value = null
    selection.value = next
    confirm.value = null
    if (view && project.value) {
      await router.push({
        name: view,
        params: {
          id: project.value.id,
        },
      })
    }
  }

  async function openStudio(kind: StudioKind, id = "", featureId?: string) {
    const owner = project.value
    const view = KIND_VIEW[kind]
    if (!enabled(view)) {
      await showModules()
      return
    }
    if (!owner || !await guardLeave() || owner !== project.value) return
    if (router.currentRoute.value.name !== view &&
        await router.push({ name: view, params: { id: owner.id } })) return
    if (owner !== project.value) return
    createdTarget.value = null
    selection.value = null
    confirm.value = null
    studioTarget.value = { kind, id, featureId }
  }

  /** 删除当前或指定项目。 */
  async function deleteProject(id: string) {
    if (!window.confirm("删除后无法恢复。确定删除这个项目？")) return
    if (project.value?.id === id) {
      if (!(await closeProject())) return
      await router.push({ name: "home" })
    }
    await repo.projectDelete(id)
    await refreshRecent()
  }

  /** 自动保存当前项目。 */
  function scheduleProject() {
    const current = project.value
    if (!current) return
    queue(`project:${current.id}`, async (isCurrent) => {
      const saved = await repo.projectUpdate(current.id, current.name, current.description)
      if (!isCurrent() || project.value !== current) return
      Object.assign(current, saved)
      await refreshRecent()
    })
  }

  /** 自动保存人物。 
   * 
   * @param id 人物 ID。
   * 
   * @returns 无返回值。
  */
  function scheduleCharacter(id: string) {
    if (!id) {
      const person = characterDraft.value
      if (!person) return
      if (!person.name.trim() && !creatingCharacter.value) {
        saves.cancelPending(NEW_CHARACTER)
        return
      }
      queue(NEW_CHARACTER, async isCurrent => {
        if (person !== characterDraft.value || person.id || !person.name.trim()) return
        creatingCharacter.value = true
        try {
          const saved = await repo.characterCreate(projectId(), person.name.trim(), person.birthDate, {
            aliases: [...person.aliases], role: person.role, status: person.status,
            appearance: person.appearance, personality: person.personality, goal: person.goal,
            background: person.background, notes: person.notes,
          })
          // 保留同一编辑对象和输入焦点；在途修改归入真实 ID 的更新，不重复创建。
          person.id = saved.id
          person.createdAt = saved.createdAt
          person.updatedAt = saved.updatedAt
          if (isCurrent()) person.name = saved.name
          vocab.value = prependVocabLabel(vocab.value, "characterStatus", saved.status)
          characters.value.push(person)
          characterDraft.value = null
          if (selection.value?.kind === "character" && !selection.value.id) {
            selection.value.id = saved.id
            createdTarget.value = { kind: "character", id: saved.id }
          }
          if (!isCurrent()) scheduleCharacter(saved.id)
        } finally {
          creatingCharacter.value = false
        }
      })
      return
    }
    queue(`character:${id}`, async () => {
      const current = characters.value.find((item) => item.id === id)
      if (!current) return
      // 首次建档请求发出后，用户仍可能在草稿上输入新的自定义状态。
      if (!vocab.value.characterStatus.includes(current.status)) {
        await ensureVocabLabel("characterStatus", current.status)
      }
      const saved = await repo.characterUpdate(projectId(), current)
      current.updatedAt = saved.updatedAt
    })
  }

  /** 自动保存关系。 
   * 
   * @param id 关系 ID。
   * 
   * @returns 无返回值。
  */
  function scheduleRelation(id: string) {
    queue(`relation:${id}`, async (isCurrent) => {
      const current = relations.value.find((item) => item.id === id)
      if (!current) return
      const saved = await repo.relationUpdate(projectId(), current)
      if (isCurrent()) Object.assign(current, saved)
    })
  }

  /** 自动保存事件。 
   * 
   * @param id 事件 ID。
   * 
   * @returns 无返回值。
  */
  function scheduleEvent(id: string) {
    queue(`event:${id}`, async () => {
      const current = events.value.find((item) => item.id === id)
      if (!current) return
      const saved = await repo.eventUpdate(projectId(), current)
      current.updatedAt = saved.updatedAt
    })
  }

  /** 自动保存故事线。 
   * 
   * @param id 故事线 ID。
   * 
   * @returns 无返回值。
  */
  function scheduleArc(id: string) {
    queue(`arc:${id}`, async (isCurrent) => {
      const current = arcs.value.find((item) => item.id === id)
      if (!current) return
      const saved = await repo.arcUpdate(projectId(), current)
      current.updatedAt = saved.updatedAt
      if (isCurrent()) current.title = saved.title
    })
  }

  /** 自动保存章节。 
   * 
   * @param id 章节 ID。
   * 
   * @returns 无返回值。
  */
  function scheduleChapter(id: string) {
    queue(`chapter:${id}`, async () => {
      const current = chapters.value.find((item) => item.id === id)
      if (!current) return
      const saved = await repo.chapterUpdate(projectId(), current)
      current.updatedAt = saved.updatedAt
    })
  }

  /** 自动保存场景。 
   * 
   * @param id 场景 ID。
   * 
   * @returns 无返回值。
  */
  function scheduleScene(id: string) {
    queue(`scene:${id}`, async () => {
      const current = scenes.value.find((item) => item.id === id)
      if (!current) return
      const saved = await repo.sceneUpdate(projectId(), current)
      current.updatedAt = saved.updatedAt
    })
  }

  /** 自动保存笔记。 
   * 
   * @param id 笔记 ID。
   * 
   * @returns 无返回值。
  */
  function scheduleNote(id: string) {
    queue(`note:${id}`, async () => {
      const current = notes.value.find((item) => item.id === id)
      if (!current) return
      const saved = await repo.noteUpdate(projectId(), current)
      current.updatedAt = saved.updatedAt
    })
  }

  /** 自动保存布局。 
   * 
   * @param nodeId 节点 ID，可以不指定。
   * 
   * @returns 无返回值。
  */
  function scheduleLayout(nodeId?: string) {
    if (nodeId) dirtyNodes.add(nodeId)
    queue("layout", async (isCurrent) => {
      const nodes: GraphLayout["nodes"] = {}
      for (const id of dirtyNodes) {
        const position = layout.value.nodes[id]
        if (position) nodes[id] = { ...position }
      }
      const saved = await repo.graphLayoutSave(projectId(), { ...layout.value.viewport }, nodes)
      if (!isCurrent()) return
      dirtyNodes.clear()
      layout.value.updatedAt = saved.updatedAt
    })
  }

  function requestInspectorOpen() {
    inspectorRequest.value += 1
  }

  async function createRecord<T extends { id: string }>(
    kind: NonNullable<Selection>["kind"], view: ViewId, items: T[], create: (id: string) => Promise<T>,
  ) {
    if (!enabled(view)) {
      await showModules()
      return
    }
    const owner = project.value
    if (!owner || !await guardLeave() || owner !== project.value) return
    try {
      const created = await create(owner.id)
      if (owner !== project.value) return
      items.push(created)
      markSaved()
      if (router.currentRoute.value.name !== view && await router.push({ name: view, params: { id: owner.id } })) return
      if (owner !== project.value) return
      selection.value = { kind, id: created.id }
      confirm.value = null
      createdTarget.value = selection.value
      if (kind === "chapter" || kind === "arc") requestInspectorOpen()
    } catch (error) {
      if (owner === project.value) useFeedback().pushToast(error instanceof Error ? error.message : "新建失败，请重试。", "error")
    }
  }

  /** 所有新建入口共用一份临时表单；输入有效姓名后才走首次自动保存。 */
  async function createCharacter() {
    if (!enabled("characters")) {
      await showModules()
      return
    }
    const owner = project.value
    if (!owner || !await guardLeave() || owner !== project.value) return
    if (router.currentRoute.value.name !== "characters" &&
        await router.push({ name: "characters", params: { id: owner.id } })) return
    if (owner !== project.value) return
    characterDraft.value ??= {
      id: "", name: "", aliases: [], birthDate: null, role: "", appearance: "", personality: "",
      goal: "", background: "", notes: "", status: "在场", createdAt: "", updatedAt: "",
    }
    selection.value = { kind: "character", id: "" }
    confirm.value = null
    createdTarget.value = null
    requestInspectorOpen()
  }

  function discardCharacterDraft() {
    if (creatingCharacter.value || !characterDraft.value) return
    saves.cancelPending(NEW_CHARACTER)
    characterDraft.value = null
    if (selection.value?.kind === "character" && !selection.value.id) selection.value = null
  }

  /** 创建事件。 */
  async function createEvent() {
    await createRecord("event", "timeline", events.value, id => repo.eventCreate(id, "未命名事件"))
  }

  /** 创建章节。 */
  async function createChapter() {
    await createRecord("chapter", "chapters", chapters.value, id => repo.chapterCreate(id, "未命名章节"))
  }

  /** 创建故事线。 */
  async function createArc() {
    await createRecord("arc", "arcs", arcs.value, id => repo.arcCreate(id, "未命名故事线"))
  }

  /** 创建笔记。 */
  async function createNote() {
    await createRecord("note", "notes", notes.value, id => repo.noteCreate(id, "未命名笔记"))
  }

  /** 重排笔记。 */
  // 排序命令返回的正文可能比输入框旧。只合并顺序，保留正在编辑的对象与待保存内容。
  function mergeOrder<T extends { id: string; sortOrder: number }>(items: T[], ordered: T[]) {
    const positions = new Map(ordered.map(item => [item.id, item.sortOrder]))
    for (const item of items) item.sortOrder = positions.get(item.id) ?? item.sortOrder
    items.sort((a, b) => a.sortOrder - b.sortOrder)
  }

  async function applyNoteOrder(ids: string[]) {
    mergeOrder(notes.value, await repo.noteReorder(projectId(), ids))
    markSaved()
  }

  /** 创建场景。 */
  async function createScene(chapterId: string) {
    const owner = project.value
    const created = await repo.sceneCreate(projectId(), chapterId, "未命名场景")
    if (owner !== project.value) return
    scenes.value.push(created)
    createdTarget.value = { kind: "scene", id: created.id }
    markSaved()
  }

  /** 开始编辑关系。更新关系草稿。 */
  async function beginRelation(sourceId = "") {
    if (!enabled("graph")) {
      await showModules()
      return
    }
    // 先进入图谱，否则路由守卫会把刚创建的关系误认为待丢弃的草稿。
    if (project.value && router.currentRoute.value.name !== "graph") {
      if (await router.push({ name: "graph", params: { id: project.value.id } })) return
    }
    if (!confirmDiscardRelation()) return
    const source = sourceId || characters.value[0]?.id || ""
    const fallback = characters.value.find((item) => item.id !== source)
    draft.value = {
      sourceId: source,
      targetId: fallback?.id || "",
      type: "待定",
      description: "",
      directional: true,
      span: "待定",
    }
    selection.value = null
    confirm.value = null
  }

  /** 保存关系草稿。 */
  async function saveDraft() {
    if (!draft.value) return
    try {
      const owner = project.value
      const created = await repo.relationCreate(projectId(), draft.value)
      if (owner !== project.value) return
      relations.value.push(created)
      draft.value = null
      await select({ kind: "relation", id: created.id })
      if (selection.value?.id === created.id) createdTarget.value = selection.value
      markSaved()
    } catch (error) {
      fail(error)
    }
  }

  /** 询问删除。 */
  function askDelete(kind: string, id: string, message: string) {
    confirm.value = { kind, id, message }
  }

  /** 确认删除。 */
  async function confirmDelete() {
    const current = confirm.value
    if (!current) return
    const pid = projectId()
    if (!(await flushPending())) return
    const deleteHandlers: Record<string, (entityId: string) => Promise<unknown>> = {
      character: (entityId) => repo.characterDelete(pid, entityId),
      relation: (entityId) => repo.relationDelete(pid, entityId),
      event: (entityId) => repo.eventDelete(pid, entityId),
      arc: (entityId) => repo.arcDelete(pid, entityId),
      chapter: (entityId) => repo.chapterDelete(pid, entityId),
      note: (entityId) => repo.noteDelete(pid, entityId),
      scene: (entityId) => repo.sceneDelete(pid, entityId),
    }
    const run = deleteHandlers[current.kind]
    if (run) await run(current.id)
    confirm.value = null
    if (selection.value?.kind === current.kind && selection.value.id === current.id) selection.value = null
    await reload()
    markSaved()
  }

  /** 移动事件。 
   * 
   * @param id 事件 ID。
   * @param delta 移动方向。
   * 
   * @returns 无返回值。
  */
  async function moveEvent(id: string, delta: number) {
    const sorted = [...events.value].sort((a, b) => a.sortOrder - b.sortOrder)
    const index = sorted.findIndex((item) => item.id === id)
    const next = index + delta
    if (index < 0 || next < 0 || next >= sorted.length) return
    const ids = sorted.map((item) => item.id)
    const [moved] = ids.splice(index, 1)
    ids.splice(next, 0, moved)
    await applyEventOrder(ids)
  }

  async function applyEventOrder(ids: string[]) {
    mergeOrder(events.value, await repo.eventReorder(projectId(), ids))
    markSaved()
  }

  async function applyChapterOrder(ids: string[]) {
    mergeOrder(chapters.value, await repo.chapterReorder(projectId(), ids))
    markSaved()
  }

  async function moveScene(chapterId: string, ids: string[]) {
    mergeOrder(scenes.value, await repo.sceneReorder(projectId(), chapterId, ids))
    markSaved()
  }

  async function moveChapter(id: string, delta: number) {
    const sorted = [...chapters.value].sort((a, b) => a.sortOrder - b.sortOrder)
    const index = sorted.findIndex((item) => item.id === id)
    const next = index + delta
    if (index < 0 || next < 0 || next >= sorted.length) return
    const ids = sorted.map((item) => item.id)
    const [moved] = ids.splice(index, 1)
    ids.splice(next, 0, moved)
    await applyChapterOrder(ids)
  }

  /** 侧栏和主列表共享写入锁，仓库确认后才更新顺序。 */
  async function setArcEvents(id: string, eventIds: string[]) {
    const current = arcs.value.find(item => item.id === id)
    const busy = arcEventsBusy.value
    if (!current || busy.includes(id)) return false
    busy.push(id)
    try {
      const saved = await repo.arcSetEvents(projectId(), id, [...eventIds])
      if (!arcs.value.includes(current)) return false
      current.eventIds = saved.eventIds
      markSaved()
      return true
    } catch (error) {
      if (arcs.value.includes(current)) {
        useFeedback().pushToast(error instanceof Error ? error.message : "未能更新事件顺序，请重试。", "error")
      }
      return false
    } finally {
      busy.splice(busy.indexOf(id), 1)
    }
  }

  async function applyArcOrder(ids: string[]) {
    mergeOrder(arcs.value, await repo.arcReorder(projectId(), ids))
    markSaved()
  }

  /** 搜索。 
   * 
   * @param query 搜索词。
   * 
   * @returns 无返回值。
  */
  async function search(query: string) {
    const version = ++searchVersion
    if (!project.value || !query.trim()) {
      searchHits.value = []
      searchOpen.value = false
      return
    }
    const matches = await repo.search(project.value.id, query)
    if (version !== searchVersion) return
    searchHits.value = matches.filter(hit => {
      const view = viewForKind(hit.kind)
      return view && enabled(view)
    }).concat(studio.searchStudio(query))
    searchOpen.value = true
  }

  /** 创建备份。 */
  async function makeBackup() {
    const id = projectId()
    let snapshot: Snapshot | undefined
    await serializeProjectChange(async () => {
      if (id !== project.value?.id || !(await flushPending())) return false
      snapshot = await repo.backupCreate(id)
      snapshots.value = await repo.backupList(id)
      return true
    })
    return snapshot
  }

  async function previewBackup(snapshotAt: string) {
    const id = projectId()
    let preview: SnapshotComparison | undefined
    await serializeProjectChange(async () => {
      if (id !== project.value?.id || !await flushPending()) return false
      preview = await repo.backupPreview(id, snapshotAt)
      return true
    })
    if (!preview) throw new Error("当前改动尚未保存，请先保存后再预览。")
    return preview
  }

  function previewChapter(preview: SnapshotComparison, chapterId: string) {
    return repo.backupChapter(preview.projectId, preview.snapshotAt, preview.token, chapterId)
  }

  function closeBackupPreview(preview: SnapshotComparison) {
    return repo.closeBackupPreview?.(preview.projectId, preview.token)
  }

  /** 在项目变更队列内复核归属，避免预览打开后意外替换另一本书。 */
  async function restoreBackup(snapshotAt: string, preview?: SnapshotComparison) {
    const id = projectId()
    let result: RestoreResult | undefined
    const restored = await replaceProject(async () => {
      if (project.value?.id !== id || (preview && (preview.projectId !== id || preview.snapshotAt !== snapshotAt))) {
        throw new Error("项目已切换，请重新预览。")
      }
      result = await repo.backupRestore(id, snapshotAt, preview?.token)
      const { beforeSnapshotAt, restoredAt, ...summary } = result
      return summary
    }).catch(error => {
      if (result) return false
      throw error
    })
    if (!restored && result) throw new Error("快照已写入，但重新加载失败。请重新打开项目。")
    if (!restored || !result) return false
    if (preview) {
      lastRestore.value = {
        projectId: id, restoredAt: result.restoredAt, beforeSnapshotAt: result.beforeSnapshotAt,
        snapshotAt, beforeSavedAt: preview.current.savedAt, targetSavedAt: preview.target.savedAt,
      }
    }
    useFeedback().pushToast("已恢复快照，恢复前的版本已保留。", "success")
    return true
  }

  /** 生成示例数据。 */
  async function seedSample() {
    const existing = recent.value.find((item) => item.name === "北境剑录")
    if (existing) {
      await openProject(existing.id)
      return
    }
    await createAndOpen("北境剑录", "一部以北境剑庐为起点的长篇示例。沈照离庐三年，名册没有销名。", populateSample)
  }

  async function populateSample(id: string) {
    const people = [
      ["李玄", "剑庐主持", "在场", "保住剑庐名册上尚未销名的人。"],
      ["林默", "弟子", "在场", "找到离开剑庐的师姐沈照。"],
      ["沈照", "大师姐", "下落不明", "未知。离庐时没有销名。"],
      ["顾衡", "边镇都尉", "在场", "查清承安四年秋的城北火。"],
      ["陆遥", "驿卒", "在场", "把夜袭当晚的军报送到剑庐。"],
    ] as const
    const createdPeople: Character[] = []
    for (const [name, role, status, goal] of people) {
      const character = await repo.characterCreate(id, name, name === "林默" ? "0986-03-15" : undefined)
      character.role = role
      character.status = status
      character.goal = goal
      createdPeople.push(await repo.characterUpdate(id, character))
    }
    const [li, lin, shen, gu, lu] = createdPeople
    await repo.relationCreate(id, { sourceId: li.id, targetId: lin.id, type: "师徒", description: "承安元年，李玄收林默为弟子。", directional: true, span: "当前" })
    await repo.relationCreate(id, { sourceId: li.id, targetId: shen.id, type: "师徒", description: "沈照是李玄收下的第一个弟子。", directional: true, span: "过去" })
    await repo.relationCreate(id, { sourceId: lin.id, targetId: shen.id, type: "同门", description: "林默称沈照为师姐。", directional: true, span: "当前" })
    await repo.relationCreate(id, { sourceId: gu.id, targetId: li.id, type: "旧识", description: "边镇与剑庐有出人应援的旧约。", directional: false, span: "过去" })
    const leave = await repo.eventCreate(id, "沈照离庐")
    leave.storyTime = "承安三年冬"
    leave.description = "沈照离开，名册没有销名。"
    leave.participants = [{ characterId: shen.id, role: "" }, { characterId: li.id, role: "" }]
    const south = await repo.eventCreate(id, "林默南下")
    south.storyTime = "承安五年春"
    south.description = "林默沿官道离开北境，去找沈照。"
    south.participants = [{ characterId: lin.id, role: "" }, { characterId: li.id, role: "" }]
    const raid = await repo.eventCreate(id, "边镇夜袭")
    raid.storyTime = "承安四年秋"
    raid.description = "城北起火，顾衡负伤。李玄当天不在镇上。"
    raid.participants = [{ characterId: gu.id, role: "" }, { characterId: lu.id, role: "传信" }]
    await repo.eventUpdate(id, leave)
    await repo.eventUpdate(id, south)
    await repo.eventUpdate(id, raid)
    await repo.eventReorder(id, [leave.id, raid.id, south.id])
    const main = await repo.arcCreate(id, "寻人", "主线")
    main.summary = "林默查清沈照为什么没有销名。"
    await repo.arcUpdate(id, main)
    await repo.arcSetEvents(id, main.id, [leave.id, south.id])
    const side = await repo.arcCreate(id, "边镇旧约", "支线")
    side.summary = "剑庐欠边镇一次出人。"
    await repo.arcUpdate(id, side)
    await repo.arcSetEvents(id, side.id, [raid.id])
    const snow = await repo.chapterCreate(id, "雪线")
    snow.status = "草稿"
    snow.storyDate = "1005-04-01"
    snow.summary = "叙述从南下那天早晨开始。"
    snow.content = "林默在官道边站到天色发白。剑还是离庐前那一把，鞘口的漆已经掉了。\n\n他没有再回头看剑庐的方向。名册上，沈照的名字还在。"
    snow.characterIds = [lin.id]
    snow.eventIds = [south.id]
    await repo.chapterUpdate(id, snow)
    const pact = await repo.chapterCreate(id, "旧约")
    pact.storyDate = "1004-09-08"
    pact.summary = "回溯边镇夜袭，并写明名册规矩。"
    pact.content = "夜袭发生在承安四年秋。顾衡后来只说，城北的火不是军中升起的。\n\n李玄那天不在边上。他让林默记住：没销名的人，不算离开。"
    pact.characterIds = [gu.id, li.id, lin.id]
    pact.eventIds = [raid.id]
    await repo.chapterUpdate(id, pact)
    await repo.sceneCreate(id, snow.id, "官道")
    const road = await repo.noteCreate(id, "北境道路")
    road.tags = ["地理"]
    road.content = "入冬之后，北境只剩一条官道还能走车。"
    await repo.noteUpdate(id, road)
    const positions = {
      [li.id]: { x: 300, y: 28 },
      [lin.id]: { x: 36, y: 280 },
      [shen.id]: { x: 300, y: 280 },
      [gu.id]: { x: 580, y: 280 },
      [lu.id]: { x: 580, y: 510 },
    }
    await repo.graphLayoutSave(id, { x: 0, y: 0, zoom: 1 }, positions)
    await repo.backupCreate(id)
  }

  /** 标记已保存。 */
  function markSaved() {
    if (saves.pending) return
    savePhase.value = "saved"
    savedAt.value = new Date().toLocaleTimeString("zh-CN", { hour12: false })
    notice.value = ""
  }

  /** 检查叙述顺序。 */
  /** 
   * @returns 叙述顺序不一致的提示。
  */
  const narrativeMismatch = computed(() => {
    const told = [...events.value]
      .filter((event) => chapters.value.some((chapter) => chapter.eventIds.includes(event.id)))
      .sort((a, b) => a.sortOrder - b.sortOrder)
    if (told.length < 2) return ""
    const byNarrative = [...told].sort((a, b) => {
      const chapterA = chapters.value.filter((chapter) => chapter.eventIds.includes(a.id)).sort((x, y) => x.sortOrder - y.sortOrder)[0]
      const chapterB = chapters.value.filter((chapter) => chapter.eventIds.includes(b.id)).sort((x, y) => x.sortOrder - y.sortOrder)[0]
      return (chapterA?.sortOrder ?? 0) - (chapterB?.sortOrder ?? 0)
    })
    const differs = told.some((event, index) => event.id !== byNarrative[index]?.id)
    return differs ? "有些事件的叙述顺序和故事内顺序不一致。时间线会把两种顺序一起标出来。" : ""
  })

  return {
    theme,
    recent,
    recentDisplay,
    vocab,
    leaveDraft,
    recovery,
    project,
    ...studio.api,
    openStudio,
    characters,
    characterDraft,
    creatingCharacter,
    discardCharacterDraft,
    relations,
    events,
    arcs,
    chapters,
    scenes,
    notes,
    layout,
    plugins,
    snapshots,
    lastRestore,
    selection,
    createdTarget,
    inspectorRequest,
    draft,
    confirm,
    savePhase,
    savedAt,
    slowSave,
    canRetrySave,
    statusLabel,
    notice,
    characterFilter,
    statusFilter,
    roleFilter,
    clearCharacterFilters,
    hiddenTypes,
    searchHits,
    searchOpen,
    narrativeMismatch,
    boot,
    setTheme,
    cycleTheme,
    themeLabel,
    dismissRecovery,
    restoreRecovery,
    createProject,
    refreshRecent,
    loadProject,
    openProject,
    closeProject,
    prepareClose,
    reload,
    select,
    scheduleProject,
    scheduleCharacter,
    scheduleRelation,
    scheduleEvent,
    scheduleArc,
    scheduleChapter,
    scheduleScene,
    scheduleNote,
    scheduleLayout,
    createCharacter,
    createEvent,
    createChapter,
    createArc,
    createNote,
    createScene,
    beginRelation,
    saveDraft,
    askDelete,
    confirmDelete,
    moveEvent,
    applyEventOrder,
    applyChapterOrder,
    applyNoteOrder,
    moveScene,
    moveChapter,
    setArcEvents,
    arcEventsBusy,
    applyArcOrder,
    search,
    ensureVocabLabel,
    refreshVocab,
    makeBackup,
    previewBackup,
    previewChapter,
    closeBackupPreview,
    restoreBackup,
    seedSample,
    guardLeave,
    flushPending,
    setLeaveDraft,
    deleteProject,
  }
})
