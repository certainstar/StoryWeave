import { DEFAULT_VOCAB, mergeVocab } from "../domain/vocab"
import { isStoryDate } from "../domain/storyDate"
import type { StudioRow } from "../domain/studio"
import {
  type Chapter,
  type Character,
  type Note,
  type ProjectSummary,
  type Relation,
  type Scene,
  type StoryArc,
  type StoryEvent,
} from "../domain/types"
import { ApiError, notFound, validation } from "./errors"
import { compareSnapshots, describeVersion, type SnapshotBody } from "./memorySnapshot"
import type { StoryRepository } from "./story"

/** session存储键。 */
const STORAGE_KEY = "storyweave.memory"
const SNAPSHOT_LIMIT = 10

function stalePreview() {
  return validation("STALE_PREVIEW", "项目或快照已变化，请刷新对比后再恢复。")
}

function checkedDate(value?: string | null, current?: string | null) {
  if (value === undefined) return current ?? null
  const date = value?.trim()
  if (!date) return null
  if (!isStoryDate(date)) throw validation("INVALID_DATE", "请输入有效的 YYYY 或 YYYY-MM-DD 日期。")
  return date
}

/** 存储项目。 */
interface StoredProject extends SnapshotBody {
  summary: ProjectSummary  // 项目摘要
  snapshots: StoredSnapshot[]
  snapshotBlocks?: string[]
}

/** 存储文件。 */
interface MemoryFile {
  theme: string  // 主题
  leaveDraft?: "autosave" | "prompt" | "ignore"
  clean: boolean  // 表示当前页面即将隐藏或离开当前页面
  recoverySkip: string  // 恢复跳过令牌
  sessionRead: boolean  // 标记session是否已读取
  projects: StoredProject[]  // 项目列表
}

/**
 * 浏览器里预览用的仓库。规则和桌面版命令一致，数据留在 localStorage。
 * 
 * @returns 返回与 `StoryRepository` 相同的方法。失败时抛出同样的错误码。
 */
export function createMemoryRepository(): StoryRepository {
  const { file, raw } = load()
  let persisted = raw
  /** 持久化存储文件。 */
  const persist = () => {
    const data = JSON.stringify(file)
    localStorage.setItem(STORAGE_KEY, data)
    persisted = data
  }
  window.addEventListener("pagehide", () => {  // 监听页面隐藏事件，设置为已隐藏
    if (localStorage.getItem(STORAGE_KEY) !== persisted) return
    file.clean = true
    persist()
  })

  /** 根据项目ID获取项目。 */
  const project = (id: string) => {
    const found = file.projects.find((item) => item.summary.id === id)
    if (!found) throw notFound()  // 如果找不到则抛出错误
    return found
  }
  // 令牌只在本仓库有效。用确切内容区分同秒编辑，正文和底图都不放进令牌。
  const previews = new WeakMap<StoredProject, {
    current: string
    hasStorage: boolean
    targets: Map<string, { token: string; version: string }>
  }>()
  function versions(item: StoredProject, snapshotAt: string, token?: string) {
    const snapshot = item.snapshots.find(entry => entry.snapshotAt === snapshotAt)
    if (!snapshot) throw new ApiError("BACKUP_ERROR", "找不到这份快照。")
    const current = bodyOf(item)
    const target = readSnapshot(item, snapshot)
    if (token !== undefined) {
      const preview = previews.get(item)
      const selected = preview?.targets.get(snapshotAt)
      const stored = localStorage.getItem(STORAGE_KEY)
      if (!preview || !selected || selected.token !== token ||
          preview.current !== JSON.stringify(current) || selected.version !== JSON.stringify(target) ||
          ((stored != null || preview.hasStorage) && stored !== persisted)) {
        throw stalePreview()
      }
    }
    return { current, target }
  }
  /** 打开项目和创建快照不算保存内容；恢复沿用目标版本的保存时间。 */
  const touch = (item: StoredProject, savedAt?: string | null) => {
    const stamp = now()
    const previous = { updatedAt: item.summary.updatedAt, lastOpenedAt: item.summary.lastOpenedAt }
    const previousSave = item.savedAt
    const order = file.projects
    item.savedAt = savedAt === undefined ? stamp : savedAt
    item.summary.updatedAt = stamp
    item.summary.lastOpenedAt = stamp
    file.projects = [...order].sort((a, b) => b.summary.lastOpenedAt.localeCompare(a.summary.lastOpenedAt))
    try {
      persist()
    } catch (error) {
      file.projects = order
      Object.assign(item.summary, previous)
      item.savedAt = previousSave
      throw error
    }
    previews.delete(item)
    return stamp
  }
  /** 确保文本不为空。 */
  const requireText = (value: string) => {
    const trimmed = value.trim()
    if (!trimmed) throw validation("EMPTY_NAME", "名称不能为空~")
    return trimmed
  }
  /** 确保值在允许的列表中。 */
  const oneOf = (value: string, allowed: readonly string[], reason: string, message: string) => {
    if (!allowed.includes(value)) throw validation(reason, message)
  }

  function replaceStudio(item: StoredProject, rows: StudioRow[]) {
    const before = item.studio
    item.studio = rows
    try {
      touch(item)
    } catch (error) {
      // 浏览器的存储配额比桌面版小。拒绝写入时仍能读取上一版底图。
      item.studio = before
      throw error
    }
  }

  return {
    async appGetState() {
      const previous = file.sessionRead ? true : file.clean  // 如果session未读取，则上次状态取决于clean状态
      if (!file.sessionRead) {  // 如果session未读取，且进入本方法则认为又回到页面
        file.clean = false
        file.sessionRead = true
        persist()  // 持久化存储文件
      }
      const recent = [...file.projects].sort((a, b) => b.summary.lastOpenedAt.localeCompare(a.summary.lastOpenedAt)).map((item) => item.summary)  // 按最后打开时间排序
      const first = recent[0]
      const latest = first ? project(first.id).snapshots[0] : undefined
      const snapshot = latest?.snapshotAt.startsWith("before-") ? undefined : latest
      const token = first && snapshot ? `${first.id}:${snapshot.snapshotAt}` : ""  // 如果第一个项目存在且有快照，则生成一个令牌
      const recovery = !previous && snapshot && token !== file.recoverySkip  // 如果上次退出不完整且有快照且令牌不等于恢复跳过令牌，则需要恢复
        ? { needed: true, projectId: first.id, snapshotAt: snapshot.snapshotAt }
        : { needed: false, projectId: null, snapshotAt: null }
      return {
        theme: file.theme,
        recent,
        recovery,
        leaveDraft: file.leaveDraft ?? "autosave",
      }
    },
    async appSetLeaveDraft(leaveDraft) {
      oneOf(leaveDraft, ["autosave", "prompt", "ignore"], "UNKNOWN_STATUS", "请选择一种离开策略～")
      file.leaveDraft = leaveDraft
      persist()
    },
    async appSetTheme(theme) {
      oneOf(theme, ["paper", "ink", "fourgentlemen", "mountain", "dragon"], "UNKNOWN_STATUS", "当前主题不支持～")
      file.theme = theme
      persist()
      return theme
    },
    async appDismissRecovery(projectId, snapshotAt) {
      file.recoverySkip = `${projectId}:${snapshotAt}`  // 设置恢复跳过令牌
      persist()
    },
    async pluginList() {
      // TODO 实现读取已注册的进程内插件，当前只返回示例插槽。
      return [{ id: "sample", name: "示例插槽" }]  // 返回示例插槽，用于演示插件功能
    },
    async vocabList() {
      return { ...DEFAULT_VOCAB }
    },
    async vocabListForProject(projectId) {
      const item = project(projectId)
      return mergeVocab(item.vocabExtras)
    },
    async vocabEnsure(projectId, category, label) {
      const item = project(projectId)
      const trimmed = label.trim()
      if (!trimmed) throw validation("EMPTY_NAME", "标签不能为空")
      const key =
        category === "character_status"
          ? "characterStatus"
          : category === "relation_types"
            ? "relationTypes"
            : category === "relation_spans"
              ? "relationSpans"
              : category === "arc_kinds"
                ? "arcKinds"
                : "chapterStatus"
      const previous = item.vocabExtras
      const prev = previous?.[key] ?? []
      item.vocabExtras = { ...previous, [key]: [trimmed, ...prev.filter(entry => entry !== trimmed)] }
      try {
        touch(item)
      } catch (error) {
        item.vocabExtras = previous
        throw error
      }
      return mergeVocab(item.vocabExtras)
    },
    async projectList() {
      return [...file.projects].map((item) => item.summary).sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))
    },
    async projectCreate(name, description, views) {
      const title = requireText(name)
      const stamp = now()
      const id = uid()
      const summary: ProjectSummary = {
        id,
        name: title,
        description: description.trim(),
        path: `memory://${id}.sqlite`,
        updatedAt: stamp,
        lastOpenedAt: stamp,
      }
      const item = emptyProject(summary)
      if (views) item.studio = [{ kind: "settings", id: "workspace", data: JSON.stringify({ views }) }]
      file.projects.unshift(item)
      try {
        persist()
      } catch (error) {
        file.projects.shift()
        throw error
      }
      return summary
    },
    async studioList(projectId) {
      return (project(projectId).studio ?? []).filter(row => row.kind !== "asset").map(row => ({ ...row }))
    },
    async studioGet(projectId, kind, id) {
      return project(projectId).studio?.find(row => row.kind === kind && row.id === id)?.data ?? null
    },
    async studioPut(projectId, row) {
      const item = project(projectId)
      const rows = [...(item.studio ?? [])]
      const index = rows.findIndex(r => r.kind === row.kind && r.id === row.id)
      rows[index < 0 ? rows.length : index] = { ...row }
      replaceStudio(item, rows)
    },
    async studioDelete(projectId, kind, id) {
      const item = project(projectId)
      replaceStudio(item, (item.studio ?? []).filter(row =>
        row.id !== id || (row.kind !== kind && !(kind === "map" && row.kind === "asset")),
      ))
    },
    async projectOpen(id) {
      const item = project(id)
      item.summary.lastOpenedAt = now()
      persist()
      return item.summary
    },
    async projectUpdate(id, name, description) {
      const item = project(id)
      item.summary.name = requireText(name)
      item.summary.description = description.trim()
      touch(item)
      return item.summary
    },
    async projectClose(id) {
      // 网页版没有关闭项目库的功能，所以返回 undefined
      return undefined
    },
    async projectDelete(id) {
      const before = file.projects.length
      file.projects = file.projects.filter((item) => item.summary.id !== id)
      if (file.projects.length === before) throw notFound()
      persist()
    },
    async characterList(projectId) {
      // 工作台会把新建结果追加到自己的列表，不能共享仓库的数组。
      return [...project(projectId).characters]
    },
    async characterCreate(projectId, name, birthDate, profile) {
      const item = project(projectId)
      const stamp = now()
      const character: Character = {
        id: uid(),
        name: requireText(name),
        aliases: [...(profile?.aliases ?? [])],
        birthDate: checkedDate(birthDate),
        role: profile?.role ?? "",
        appearance: profile?.appearance ?? "",
        personality: profile?.personality ?? "",
        goal: profile?.goal ?? "",
        background: profile?.background ?? "",
        notes: profile?.notes ?? "",
        status: profile?.status ?? "在场",
        createdAt: stamp,
        updatedAt: stamp,
      }
      const previousExtras = item.vocabExtras
      if (!mergeVocab(previousExtras).characterStatus.includes(character.status)) {
        item.vocabExtras = {
          ...previousExtras,
          characterStatus: [character.status, ...(previousExtras?.characterStatus ?? [])],
        }
      }
      item.characters.push(character)
      try {
        touch(item)
      } catch (error) {
        item.characters.pop()
        item.vocabExtras = previousExtras
        throw error
      }
      return character
    },
    async characterUpdate(projectId, character) {
      const item = project(projectId)
      const index = item.characters.findIndex((entry) => entry.id === character.id)
      if (index < 0) throw notFound()
      oneOf(character.status, mergeVocab(item.vocabExtras).characterStatus, "UNKNOWN_STATUS", "请选择一种人物状态～")
      const birthDate = checkedDate(character.birthDate, item.characters[index].birthDate)
      const next = { ...character, name: requireText(character.name), birthDate, updatedAt: now() }
      item.characters[index] = next
      touch(item)
      return next
    },
    async characterDelete(projectId, id) {
      const item = project(projectId)
      const before = item.characters.length
      item.characters = item.characters.filter((entry) => entry.id !== id)
      // 如果人物删除后，人物列表长度不变，则抛出错误
      if (item.characters.length === before) throw notFound()
      item.relations = item.relations.filter((relation) => relation.sourceId !== id && relation.targetId !== id)
      for (const event of item.events) {
        event.participants = event.participants.filter((person) => person.characterId !== id)
      }
      for (const chapter of item.chapters) {
        chapter.characterIds = chapter.characterIds.filter((characterId) => characterId !== id)
      }
      touch(item)
    },
    async relationList(projectId) {
      return [...project(projectId).relations]
    },
    async relationCreate(projectId, relation) {
      const item = project(projectId)
      assertRelation(item, relation.sourceId, relation.targetId, relation.type, relation.span)
      const stamp = now()
      const created: Relation = { ...relation, id: uid(), createdAt: stamp, updatedAt: stamp }
      item.relations.push(created)
      touch(item)
      return created
    },
    async relationUpdate(projectId, relation) {
      const item = project(projectId)
      const index = item.relations.findIndex((entry) => entry.id === relation.id)
      if (index < 0) throw notFound()
      assertRelation(item, relation.sourceId, relation.targetId, relation.type, relation.span)
      const next = { ...relation, updatedAt: now() }
      item.relations[index] = next
      touch(item)
      return next
    },
    async relationDelete(projectId, id) {
      const item = project(projectId)
      const before = item.relations.length
      item.relations = item.relations.filter((entry) => entry.id !== id)
      if (item.relations.length === before) throw notFound()
      touch(item)
    },
    async graphLayoutGet(projectId) {
      return project(projectId).layout
    },
    async graphLayoutSave(projectId, viewport, nodes) {
      const item = project(projectId)
      item.layout = {
        viewport,
        nodes: { ...item.layout.nodes, ...nodes },
        updatedAt: now(),
      }
      touch(item)
      return item.layout
    },
    async eventList(projectId) {
      return [...project(projectId).events].sort((a, b) => a.sortOrder - b.sortOrder)
    },
    async eventCreate(projectId, title) {
      const item = project(projectId)
      const stamp = now()
      const event: StoryEvent = {
        id: uid(),
        title: requireText(title),
        description: "",
        storyTime: null,
        sortOrder: nextSort(item.events),
        participants: [],
        createdAt: stamp,
        updatedAt: stamp,
      }
      item.events.push(event)
      touch(item)
      return event
    },
    async eventUpdate(projectId, event) {
      const item = project(projectId)
      const index = item.events.findIndex((entry) => entry.id === event.id)
      if (index < 0) throw notFound()
      for (const person of event.participants) {
        // 如果人物不存在，则抛出错误
        if (!item.characters.some((character) => character.id === person.characterId)) throw notFound()
      }
      // 更新事件
      const next = { ...event, title: requireText(event.title), storyTime: event.storyTime?.trim() ? event.storyTime : null, updatedAt: now() }
      item.events[index] = next
      touch(item)
      return next
    },
    async eventDelete(projectId, id) {
      const item = project(projectId)
      const before = item.events.length
      item.events = item.events.filter((entry) => entry.id !== id)
      if (item.events.length === before) throw notFound()
      // 更新故事线和章节的事件列表
      for (const arc of item.arcs) arc.eventIds = arc.eventIds.filter((eventId) => eventId !== id)
      for (const chapter of item.chapters) chapter.eventIds = chapter.eventIds.filter((eventId) => eventId !== id)
      touch(item)
    },
    async eventReorder(projectId, ids) {
      const item = project(projectId)
      permute(item.events.map((event) => event.id), ids)
      ids.forEach((id, index) => {
        const event = item.events.find((entry) => entry.id === id)
        if (event) event.sortOrder = index + 1
      })
      touch(item)
      return [...item.events].sort((a, b) => a.sortOrder - b.sortOrder)
    },
    async arcList(projectId) {
      return project(projectId).arcs.map(arc => ({ ...arc, eventIds: [...arc.eventIds] }))
    },
    async arcCreate(projectId, title, kind = "支线") {
      const item = project(projectId)
      oneOf(kind, mergeVocab(item.vocabExtras).arcKinds, "UNKNOWN_KIND", "请选择一种故事线～")
      const stamp = now()
      const arc: StoryArc = {
        id: uid(),
        title: requireText(title),
        kind,
        summary: "",
        sortOrder: nextSort(item.arcs),
        eventIds: [],
        createdAt: stamp,
        updatedAt: stamp,
      }
      item.arcs.push(arc)
      touch(item)
      return { ...arc, eventIds: [...arc.eventIds] }
    },
    async arcUpdate(projectId, arc) {
      const item = project(projectId)
      const index = item.arcs.findIndex((entry) => entry.id === arc.id)
      if (index < 0) throw notFound()
      oneOf(arc.kind, mergeVocab(item.vocabExtras).arcKinds, "UNKNOWN_KIND", "请选择一种故事线～")
      const next = { ...item.arcs[index], title: requireText(arc.title), kind: arc.kind, summary: arc.summary, updatedAt: now() }
      item.arcs[index] = next
      touch(item)
      return next
    },
    async arcDelete(projectId, id) {
      const item = project(projectId)
      const before = item.arcs.length
      item.arcs = item.arcs.filter((entry) => entry.id !== id)
      if (item.arcs.length === before) throw notFound()
      touch(item)
    },
    async arcSetEvents(projectId, id, eventIds) {
      const item = project(projectId)
      const arc = item.arcs.find((entry) => entry.id === id)
      if (!arc) throw notFound()
      if (new Set(eventIds).size !== eventIds.length) throw validation("DUPLICATE_LINK", "事件已经在里面了~")
      for (const eventId of eventIds) {
        if (!item.events.some((event) => event.id === eventId)) throw notFound()
      }
      arc.eventIds = [...eventIds]
      arc.updatedAt = now()
      touch(item)
      return { ...arc, eventIds: [...arc.eventIds] }
    },
    async arcReorder(projectId, ids) {
      const item = project(projectId)
      permute(item.arcs.map((arc) => arc.id), ids)
      ids.forEach((id, index) => {
        const arc = item.arcs.find((entry) => entry.id === id)
        if (arc) arc.sortOrder = index + 1
      })
      touch(item)
      return [...item.arcs].sort((a, b) => a.sortOrder - b.sortOrder)
    },
    async chapterList(projectId) {
      return [...project(projectId).chapters].sort((a, b) => a.sortOrder - b.sortOrder)
    },
    async chapterCreate(projectId, title, storyDate) {
      const item = project(projectId)
      const stamp = now()
      const chapter: Chapter = {
        id: uid(),
        title: requireText(title),
        status: "构思中",
        summary: "",
        content: "",
        storyDate: checkedDate(storyDate),
        sortOrder: nextSort(item.chapters),
        characterIds: [],
        eventIds: [],
        createdAt: stamp,
        updatedAt: stamp,
      }
      item.chapters.push(chapter)
      touch(item)
      return chapter
    },
    async chapterUpdate(projectId, chapter) {
      const item = project(projectId)
      const index = item.chapters.findIndex((entry) => entry.id === chapter.id)
      if (index < 0) throw notFound()
      oneOf(chapter.status, mergeVocab(item.vocabExtras).chapterStatus, "UNKNOWN_STATUS", "请选择一种状态～")
      if (new Set(chapter.characterIds).size !== chapter.characterIds.length) throw validation("DUPLICATE_LINK", "人物已经在里面了~")
      if (new Set(chapter.eventIds).size !== chapter.eventIds.length) throw validation("DUPLICATE_LINK", "事件已经在里面了~")
      const storyDate = checkedDate(chapter.storyDate, item.chapters[index].storyDate)
      const next = { ...chapter, title: requireText(chapter.title), storyDate, updatedAt: now() }
      item.chapters[index] = next
      touch(item)
      return next
    },
    async chapterDelete(projectId, id) {
      const item = project(projectId)
      const before = item.chapters.length
      item.chapters = item.chapters.filter((entry) => entry.id !== id)
      if (item.chapters.length === before) throw notFound()
      item.scenes = item.scenes.filter((scene) => scene.chapterId !== id)
      touch(item)
    },
    async chapterReorder(projectId, ids) {
      const item = project(projectId)
      permute(item.chapters.map((chapter) => chapter.id), ids)
      ids.forEach((id, index) => {
        const chapter = item.chapters.find((entry) => entry.id === id)
        if (chapter) chapter.sortOrder = index + 1
      })
      touch(item)
      return [...item.chapters].sort((a, b) => a.sortOrder - b.sortOrder)
    },
    async sceneList(projectId, chapterId) {
      const item = project(projectId)
      if (!item.chapters.some((chapter) => chapter.id === chapterId)) throw notFound()
      return item.scenes.filter((scene) => scene.chapterId === chapterId).sort((a, b) => a.sortOrder - b.sortOrder)
    },
    async sceneCreate(projectId, chapterId, title, storyDate) {
      const item = project(projectId)
      if (!item.chapters.some((chapter) => chapter.id === chapterId)) throw notFound()
      const stamp = now()
      const scene: Scene = {
        id: uid(),
        chapterId,
        title: requireText(title),
        summary: "",
        storyTime: null,
        storyDate: checkedDate(storyDate),
        sortOrder: nextSort(item.scenes.filter((entry) => entry.chapterId === chapterId)),
        createdAt: stamp,
        updatedAt: stamp,
      }
      item.scenes.push(scene)
      touch(item)
      return scene
    },
    async sceneUpdate(projectId, scene) {
      const item = project(projectId)
      const index = item.scenes.findIndex((entry) => entry.id === scene.id)
      if (index < 0) throw notFound()
      const storyDate = checkedDate(scene.storyDate, item.scenes[index].storyDate)
      const next = { ...scene, title: requireText(scene.title), storyDate, storyTime: scene.storyTime?.trim() ? scene.storyTime : null, updatedAt: now() }
      item.scenes[index] = next
      touch(item)
      return next
    },
    async sceneDelete(projectId, id) {
      const item = project(projectId)
      const before = item.scenes.length
      item.scenes = item.scenes.filter((entry) => entry.id !== id)
      if (item.scenes.length === before) throw notFound()
      touch(item)
    },
    async sceneReorder(projectId, chapterId, ids) {
      const item = project(projectId)
      const existing = item.scenes.filter((entry) => entry.chapterId === chapterId)
      if (existing.length !== ids.length || !ids.every((id) => existing.some((entry) => entry.id === id))) {
        throw validation("INVALID_ORDER", "场景顺序不完整～")
      }
      const map = new Map(existing.map((entry) => [entry.id, entry]))
      ids.forEach((id, index) => {
        const scene = map.get(id)
        if (scene) scene.sortOrder = index + 1
      })
      touch(item)
      return item.scenes.filter((entry) => entry.chapterId === chapterId).sort((a, b) => a.sortOrder - b.sortOrder)
    },
    async noteList(projectId) {
      return [...project(projectId).notes].sort((a, b) => a.sortOrder - b.sortOrder)
    },
    async noteCreate(projectId, title) {
      const item = project(projectId)
      const stamp = now()
      const note: Note = {
        id: uid(),
        title: requireText(title),
        content: "",
        tags: [],
        sortOrder: nextSort(item.notes),
        createdAt: stamp,
        updatedAt: stamp,
      }
      item.notes.push(note)
      touch(item)
      return note
    },
    async noteUpdate(projectId, note) {
      const item = project(projectId)
      const index = item.notes.findIndex((entry) => entry.id === note.id)
      if (index < 0) throw notFound()
      const next = { ...note, title: requireText(note.title), updatedAt: now() }
      item.notes[index] = next
      touch(item)
      return next
    },
    async noteDelete(projectId, id) {
      const item = project(projectId)
      const before = item.notes.length
      item.notes = item.notes.filter((entry) => entry.id !== id)
      if (item.notes.length === before) throw notFound()
      touch(item)
    },
    async noteReorder(projectId, ids) {
      const item = project(projectId)
      permute(item.notes.map((note) => note.id), ids)
      ids.forEach((id, index) => {
        const note = item.notes.find((entry) => entry.id === id)
        if (note) note.sortOrder = index + 1
      })
      touch(item)
      return [...item.notes].sort((a, b) => a.sortOrder - b.sortOrder)
    },
    async search(projectId, query) {
      const needle = query.trim().toLowerCase()
      if (!needle) return []
      const item = project(projectId)
      const hits = [
        ...item.characters.filter((entry) => `${entry.name} ${entry.aliases.join(" ")}`.toLowerCase().includes(needle)).map((entry) => ({ kind: "character", id: entry.id, title: entry.name })),
        ...item.events.filter((entry) => `${entry.title} ${entry.description} ${entry.storyTime ?? ""}`.toLowerCase().includes(needle)).map((entry) => ({ kind: "event", id: entry.id, title: entry.title })),
        ...item.arcs.filter((entry) => `${entry.title} ${entry.summary}`.toLowerCase().includes(needle)).map((entry) => ({ kind: "arc", id: entry.id, title: entry.title })),
        ...item.chapters.filter((entry) => `${entry.title} ${entry.summary} ${entry.content}`.toLowerCase().includes(needle)).map((entry) => ({ kind: "chapter", id: entry.id, title: entry.title })),
        ...item.notes.filter((entry) => `${entry.title} ${entry.content} ${entry.tags.join(" ")}`.toLowerCase().includes(needle)).map((entry) => ({ kind: "note", id: entry.id, title: entry.title })),
      ]
      return hits
    },
    async backupCreate(projectId) {
      const item = project(projectId)
      const snapshotAt = nextSnapshotId(item)
      const previous = appendSnapshot(item, snapshotAt, bodyOf(item))
      try {
        persist()
      } catch (error) {
        Object.assign(item, previous)
        throw error
      }
      const dropped = previous.snapshots[SNAPSHOT_LIMIT - 1]
      if (dropped) previews.get(item)?.targets.delete(dropped.snapshotAt)
      return { snapshotAt, path: `memory://backups/${projectId}` }
    },
    async backupList(projectId) {
      return project(projectId).snapshots.map((snapshot) => ({
        snapshotAt: snapshot.snapshotAt,
        path: `memory://backups/${projectId}`,
      }))
    },
    async backupPreview(projectId, snapshotAt) {
      const item = project(projectId)
      const { current, target } = versions(item, snapshotAt)
      const latestAt = item.snapshots[0].snapshotAt
      let latest: SnapshotBody | null = target
      if (latestAt !== snapshotAt) {
        try {
          latest = readSnapshot(item, item.snapshots[0])
        } catch {
          latest = null // 最新快照损坏时仍可预览和恢复更早的版本。
        }
      }
      const comparison = compareSnapshots(projectId, current, target, latest)
      const version = JSON.stringify(current)
      let preview = previews.get(item)
      if (preview?.current !== version) {
        preview = { current: version, hasStorage: localStorage.getItem(STORAGE_KEY) != null, targets: new Map() }
        previews.set(item, preview)
      }
      const targetVersion = JSON.stringify(target)
      const previous = preview.targets.get(snapshotAt)
      const token = previous?.version === targetVersion ? previous.token : uid()
      preview.targets.set(snapshotAt, { version: targetVersion, token })
      return {
        projectId, snapshotAt, token, latestAt, ...comparison,
        current: describeVersion(current), target: describeVersion(target),
      }
    },
    async backupChapter(projectId, snapshotAt, token, chapterId) {
      if (!token) throw stalePreview()
      const { current, target } = versions(project(projectId), snapshotAt, token)
      const content = (body: SnapshotBody) => body.chapters.find(chapter => chapter.id === chapterId)?.content ?? null
      return { current: content(current), target: content(target) }
    },
    async closeBackupPreview(projectId, token) {
      const item = project(projectId)
      const preview = previews.get(item)
      if (!preview) return
      for (const [stamp, entry] of preview.targets) {
        if (entry.token === token) preview.targets.delete(stamp)
      }
      if (!preview.targets.size) previews.delete(item)
    },
    async backupRestore(projectId, snapshotAt, token) {
      const item = project(projectId)
      // 先解出目标，避免第十份快照在写入恢复前备份时被轮转掉。
      const { current, target } = versions(item, snapshotAt, token)
      const beforeSnapshotAt = nextSnapshotId(item, "before-")
      const restored = { ...item, summary: { ...item.summary } }
      appendSnapshot(restored, beforeSnapshotAt, current)
      applyBody(restored, target)
      const previous = file.projects
      file.projects = previous.map(entry => entry === item ? restored : entry)
      try {
        const restoredAt = touch(restored, target.savedAt ?? null)
        return { ...restored.summary, beforeSnapshotAt, restoredAt }
      } catch (error) {
        file.projects = previous
        throw error
      }
    },
  }

  /** 确保关系两端存在且类型和区间正确。无返回值。
   * @param item - 项目。
   * @param sourceId - 关系源人物 id。
   * @param targetId - 关系目标人物 id。
   * @param type - 关系类型。
   * @param span - 关系区间。
  */
  function assertRelation(item: StoredProject, sourceId: string, targetId: string, type: string, span: string) {
    if (sourceId === targetId) throw validation("SELF_RELATION", "不能把人物连向自己～")
    if (!item.characters.some((character) => character.id === sourceId)) throw notFound()  // 如果源人物不存在，则抛出错误
    if (!item.characters.some((character) => character.id === targetId)) throw notFound()  // 如果目标人物不存在，则抛出错误
    const vocab = mergeVocab(item.vocabExtras)
    oneOf(type, vocab.relationTypes, "UNKNOWN_TYPE", "请选择一种关系类型～")
    oneOf(span, vocab.relationSpans, "UNKNOWN_STATUS", "选择一种关系持续时间～")
  }
}

/** 创建一个空项目。
 * 
 * @param summary - 项目摘要。
 * 
 * @returns 返回一个空项目，包含项目摘要、人物列表、关系列表、事件列表、故事线列表、章节列表、场景列表、笔记列表和图谱布局。
 */
function emptyProject(summary: ProjectSummary): StoredProject {
  return {
    summary,
    savedAt: summary.updatedAt,
    characters: [],
    relations: [],
    events: [],
    arcs: [],
    chapters: [],
    scenes: [],
    notes: [],
    layout: { 
      viewport: { 
        x: 0, 
        y: 0, 
        zoom: 1 
      }, 
      nodes: {}, 
      updatedAt: summary.updatedAt 
    },
    snapshots: [],
  }
}

type BlockRefs = Record<string, number | number[]>
type StoredSnapshot = { snapshotAt: string } & ({ body: SnapshotBody } | { refs: BlockRefs })

function nextSnapshotId(item: StoredProject, prefix = "") {
  const base = now().replace(/[-:]/g, "")
  const stamps = item.snapshots.map(entry => entry.snapshotAt.replace(/^before-/, ""))
  const sameSecond = stamps.filter(stamp => stamp.startsWith(base))
  if (!sameSecond.length) return prefix + base
  const n = Math.max(...sameSecond.map(stamp => Number(/-s(\d+)$/.exec(stamp)?.[1] ?? 0)))
  return `${prefix}${base}-s${String(n + 1).padStart(6, "0")}`
}

function blockAt(item: StoredProject, index: number) {
  const value = item.snapshotBlocks?.[index]
  if (typeof value !== "string") throw new ApiError("BACKUP_ERROR", "快照内容不完整。")
  return value
}

function readSnapshot(item: StoredProject, snapshot: StoredSnapshot): SnapshotBody {
  try {
    const read = (i: number) => JSON.parse(blockAt(item, i))
    const body = "body" in snapshot ? structuredClone(snapshot.body) :
      Object.fromEntries(Object.entries(snapshot.refs).map(([key, ref]) =>
        [key, Array.isArray(ref) ? ref.map(read) : read(ref)],
      )) as SnapshotBody
    if (body.summary && body.layout && [body.characters, body.relations, body.events, body.arcs,
      body.chapters, body.scenes, body.notes].every(Array.isArray)) return body
  } catch {
    // 旧版内嵌快照和新版分块快照都可能损坏，不能用残缺内容替换当前项目。
  }
  throw new ApiError("BACKUP_ERROR", "快照内容不完整。")
}

// 预览版以章节、人物、底图等单条记录为块。重排引用时只保留仍在使用的块，
// 不修改旧数组，保证 localStorage 写入失败后能连同索引一起回滚。
function appendSnapshot(item: StoredProject, snapshotAt: string, body: SnapshotBody) {
  const previous = { snapshots: item.snapshots, snapshotBlocks: item.snapshotBlocks }
  const blocks = new Map<string, number>()
  function intern(value: string) {
    if (!blocks.has(value)) blocks.set(value, blocks.size)
    return blocks.get(value)!
  }
  const encode = (value: unknown) => intern(JSON.stringify(value))
  const remap = (i: number) => intern(blockAt(item, i))
  const retained: StoredSnapshot[] = [{ snapshotAt, body }, ...item.snapshots.slice(0, SNAPSHOT_LIMIT - 1)]
  item.snapshots = retained.map(snapshot => {
    const refs: BlockRefs = {}
    if ("body" in snapshot) {
      for (const [key, value] of Object.entries(snapshot.body)) {
        if (value !== undefined) refs[key] = Array.isArray(value) ? value.map(encode) : encode(value)
      }
    } else {
      for (const [key, value] of Object.entries(snapshot.refs)) {
        refs[key] = Array.isArray(value) ? value.map(remap) : remap(value)
      }
    }
    return { snapshotAt: snapshot.snapshotAt, refs }
  })
  item.snapshotBlocks = [...blocks.keys()]
  return previous
}

/** 生成快照内容。
 * 
 * @param item - 项目。
 * 
 * @returns 返回快照内容，包含人物列表、关系列表、事件列表、故事线列表、章节列表、场景列表、笔记列表和图谱布局。
*/
function bodyOf(item: StoredProject): SnapshotBody {
  // 关联列表可能来自 Vue Proxy，structuredClone 不能直接复制。与浏览器持久化共用 JSON 边界。
  const { snapshots: _, snapshotBlocks: _blocks, summary, ...content } = item
  const body: SnapshotBody = {
    ...content, vocabExtras: item.vocabExtras ?? {},
    summary: { name: summary.name, description: summary.description },
  }
  return JSON.parse(JSON.stringify(body))
}

/** 应用快照内容到项目。无返回值。
 * @param item - 项目。
 * @param body - 快照内容。
*/
function applyBody(item: StoredProject, body: SnapshotBody) {
  item.studio = body.studio ?? []
  item.vocabExtras = body.vocabExtras ?? {}
  item.characters = body.characters
  item.relations = body.relations
  item.events = body.events
  item.arcs = body.arcs
  item.chapters = body.chapters
  item.scenes = body.scenes
  item.notes = body.notes
  item.layout = body.layout
  item.summary.name = body.summary.name
  item.summary.description = body.summary.description
}

/** 确保检查的数组包含原始数组全部元素，且不能重复。
 * @param existing - 原始数组。
 * @param ids - 检查的数组。
 *  
 * @returns 如果检查的数组不包含原始数组全部元素，或检查的数组元素重复，则抛出 `DUPLICATE_LINK`。
*/
function permute(existing: string[], ids: string[]) {
  const same = existing.length === ids.length && existing.every((id) => ids.includes(id)) && new Set(ids).size === ids.length
  if (!same) throw validation("DUPLICATE_LINK", "顺序需要包含全部条目，且不能重复。")
}

/** 生成下一个排序号。
 * @param list - 排序号的列表。
 * 
 * @returns 返回下一个排序号，比列表中最大的排序号大1。
*/
function nextSort(list: Array<{ sortOrder: number }>) {
  return list.reduce((max, item) => Math.max(max, item.sortOrder), 0) + 1
}

/** 生成一个ISO时间字符串。
 * 
 * @returns 返回一个ISO时间字符串，格式为YYYY-MM-DDTHH:MM:SS.000Z。
*/
function now() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z")
}

/** 生成一个唯一的ID。
 * 
 * @returns 返回一个唯一的ID，长度为26个字符，由大小写字母和数字组成。
*/
function uid() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 26).toUpperCase()
}

/** 加载存储文件。
 * 
 * @returns 返回加载后的存储文件，包含主题、是否已清理、恢复忽略、会话已读取和项目列表。
 * 如果存储文件不存在，或解析失败，则创建一个新的存储文件。
*/
function load(): { file: MemoryFile; raw: string | null } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { file: fresh(), raw: null }
    const parsed = JSON.parse(raw) as MemoryFile
    parsed.sessionRead = false  // 设置会话已读取为 false
    return { file: parsed, raw }
  } catch {
    return { file: fresh(), raw: null }
  }
}

/** 创建一个新的存储文件。
 * 
 * @returns 返回一个新存储文件，包含主题、是否已清理、恢复忽略、会话已读取和项目列表。
*/
function fresh(): MemoryFile {
  return {
    theme: "paper",  // 设置主题为纸张
    clean: true,  // 设置为已清理
    recoverySkip: "",  // 设置恢复忽略为空
    sessionRead: false,  // 设置会话已读取为 false
    projects: [],  // 设置项目列表为空
  }
}
