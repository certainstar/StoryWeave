import { createPinia, setActivePinia } from "pinia"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { GraphLayout, ProjectSummary } from "../domain/types"
import { firstChapterForEvent, formatNarrativeAnchor } from "../features/timeline/timelineHelpers"
import { filterCharacters, filterChoices } from "../features/characters/characterHelpers"
import { ApiError, repository } from "../repositories"
import { createMemoryRepository } from "../repositories/memory"
import { useFeedback } from "./feedback"
import { useWorkspace } from "./workspace"
import { DEFAULT_VIEWS } from "../domain/studio"
import { createActions } from "../features/shell/createActions"

const router = vi.hoisted(() => ({
  push: vi.fn(),
  currentRoute: { value: { name: "graph" } },
}))
vi.mock("vue-router", () => ({ useRouter: () => router }))
vi.mock("../repositories", async () => ({
  ApiError: (await import("../repositories/errors")).ApiError,
  repository: vi.fn(),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const confirm = vi.fn<() => boolean>()
const failure = new ApiError("STORAGE_ERROR", "保存失败")
let repo: ReturnType<typeof repository>
let store: ReturnType<typeof useWorkspace>
let first: ProjectSummary
let second: ProjectSummary

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal("window", { confirm, addEventListener: vi.fn(), setTimeout })
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() })
  setActivePinia(createPinia())
  repo = createMemoryRepository()
  vi.mocked(repository).mockReturnValue(repo)
  store = useWorkspace()
  first = await repo.projectCreate("同名", "")
  second = await repo.projectCreate("同名", "")
  await store.loadProject(first.id)
})

afterEach(() => {
  store.$dispose()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

it("旧书保留八个板块；新书显隐独立，概览固定，隐藏时不生成入口也不删档", async () => {
  expect(store.enabledViews).toEqual(DEFAULT_VIEWS)
  const created = await store.createProject("游记", "", ["world", "world", "notes"])
  expect(store.enabledViews).toEqual(["overview", "world", "notes"])
  expect(createActions(store, "overview").map(a => a.label)).toEqual(["笔记", "设定"])
  await store.createCharacter()
  expect(store.characterDraft).toBeNull()
  expect(router.push).toHaveBeenLastCalledWith({ name: "settings", params: { id: created!.id }, query: { section: "modules" } })
  store.worlds.push({ id: "w", title: "行会", body: "入会誓言", category: "势力", chapterIds: [], characterIds: [] })
  store.scheduleStudio("world", "w")
  expect(await store.setViews([])).toBe(true)
  expect(store.enabledViews).toEqual(["overview"])
  await store.search("誓言")
  expect(store.searchHits).toEqual([])
  await store.loadProject(first.id)
  expect(store.enabledViews).toEqual(DEFAULT_VIEWS)
  expect(store.worlds).toEqual([])
  await store.loadProject(created!.id)
  expect(store.enabledViews).toEqual(["overview"])
  await store.setViews(["world"])
  await store.search("誓言")
  expect(store.searchHits).toEqual([{ kind: "world", id: "w", title: "行会" }])
})

it("侧栏按勾选顺序编号，重新启用排到末尾，重开项目保留顺序", async () => {
  const entries = () => store.navigation.map(view => `${view.folio} ${view.label}`)
  await store.createProject("行路", "", ["foreshadowing", "overview", "maps", "notes"])
  expect(entries()).toEqual(["01 概览", "02 伏笔追踪", "03 地图设计", "04 笔记"])
  await store.setViews(["foreshadowing", "notes"])
  expect(entries()).toEqual(["01 概览", "02 伏笔追踪", "03 笔记"])
  await store.setViews([...store.enabledViews, "maps"])
  await store.reload()
  expect(entries()).toEqual(["01 概览", "02 伏笔追踪", "03 笔记", "04 地图设计"])
})

it("设定与伏笔共用自动保存：重试后保留最后修改，切书时不带走旧的搜索请求", async () => {
  await store.setViews(["world", "foreshadowing"])
  store.threads.push({ id: "t", title: "往事", notes: "", steps: [] })
  const put = vi.spyOn(repo, "studioPut").mockRejectedValueOnce(failure)
  store.scheduleStudio("thread", "t")
  expect(await store.flushPending()).toBe(false)
  store.threads[0].notes = "新线索"
  store.scheduleStudio("thread", "t")
  expect(await store.flushPending()).toBe(true)
  expect(put).toHaveBeenCalledTimes(2)
  await store.reload()
  expect(store.threads[0].notes).toBe("新线索")
  const late = deferred<{ id: string; kind: string; title: string }[]>()
  vi.spyOn(repo, "search").mockReturnValueOnce(late.promise)
  const search = store.search("旧项目")
  await store.loadProject(second.id)
  late.resolve([{ id: "1", kind: "character", title: "旧项目" }])
  await search
  expect(store.searchHits).toEqual([])
  expect(store.threads).toEqual([])
})

it("底图不进开书列表，快照恢复图层、底图和配置，删除地图一并清除底图", async () => {
  await store.setViews(["maps"])
  store.maps.push({ id: "m", title: "江岸", width: 900, height: 600, layers: [] } as typeof store.maps[number])
  const original = "data:image/png;base64,AAAA"
  store.saveMapAsset("m", original)
  const snapshot = await store.makeBackup()
  expect((await repo.studioList(first.id)).map(item => item.kind)).toEqual(["settings", "map"])
  await store.setViews(["notes"])
  store.maps[0].title = "改名"
  store.saveMapAsset("m", null)
  await store.flushPending()
  expect(await store.mapAsset("m")).toBeNull()
  expect(await store.restoreBackup(snapshot!.snapshotAt)).toBe(true)
  expect(store.enabled("maps")).toBe(true)
  expect(store.maps[0].title).toBe("江岸")
  expect(await store.mapAsset("m")).toBe(original)
  expect(await store.deleteStudio("map", "m")).toBe(true)
  expect(store.maps).toHaveLength(0)
  expect(await store.mapAsset("m")).toBeNull()
})

it("保存板块失败保留原选择，删除失败保留资料供重试", async () => {
  vi.spyOn(repo, "studioPut").mockRejectedValueOnce(failure)
  expect(await store.setViews(["world"])).toBe(false)
  expect(store.enabledViews).toEqual(DEFAULT_VIEWS)
  store.worlds.push({ id: "w", title: "湖", category: "地理", body: "", chapterIds: [], characterIds: [] })
  store.scheduleStudio("world", "w")
  vi.spyOn(repo, "studioDelete").mockRejectedValueOnce(failure)
  expect(await store.deleteStudio("world", "w")).toBe(false)
  expect(store.worlds).toHaveLength(1)
  expect(await store.deleteStudio("world", "w")).toBe(true)
  expect(store.worlds).toHaveLength(0)
})

it("编辑章节关联后可做快照，恢复后再次编辑不会改动快照中的原文", async () => {
  await store.createChapter()
  const chapter = store.chapters[0]
  chapter.content = "原文"
  store.scheduleChapter(chapter.id)
  const snapshot = await store.makeBackup()
  expect(await store.restoreBackup(snapshot!.snapshotAt)).toBe(true)
  store.chapters[0].content = "新版本"
  store.scheduleChapter(chapter.id)
  expect(await store.restoreBackup(snapshot!.snapshotAt)).toBe(true)
  expect(store.chapters[0].content).toBe("原文")
})

it("预览先保存正文，确认时拒绝过期内容，只在恢复并重载后展示两版回执", async () => {
  await store.createChapter()
  const chapter = store.chapters[0]
  chapter.content = "第一稿"
  store.scheduleChapter(chapter.id)
  const { snapshotAt } = (await store.makeBackup())!
  vi.advanceTimersByTime(1000)
  chapter.content = "第二稿"
  store.scheduleChapter(chapter.id)
  const preview = await store.previewBackup(snapshotAt)
  expect(await store.previewChapter(preview, chapter.id)).toEqual({ current: "第二稿", target: "第一稿" })
  expect(store.snapshots).toHaveLength(1)
  chapter.content = "第三稿"
  store.scheduleChapter(chapter.id)
  await expect(store.restoreBackup(snapshotAt, preview)).rejects.toThrow()
  expect(store.lastRestore).toBeUndefined()
  expect(store.chapters[0].content).toBe("第三稿")
  const updated = await store.previewBackup(snapshotAt)
  expect(updated.current.savedAt).not.toBe(updated.target.savedAt)
  expect(await store.restoreBackup(snapshotAt, updated)).toBe(true)
  expect(store.lastRestore).toMatchObject({
    beforeSnapshotAt: store.snapshots[0].snapshotAt, snapshotAt,
    beforeSavedAt: updated.current.savedAt, targetSavedAt: updated.target.savedAt,
  })
  expect(useFeedback().toasts.at(-1)?.tone).toBe("success")
  expect(store.chapters[0].content).toBe("第一稿")
  await store.loadProject(second.id)
  expect(store.lastRestore).toBeUndefined()
  await expect(store.restoreBackup(snapshotAt, updated)).rejects.toThrow("项目已切换")
})

it("快照已替换但重载失败时不提示成功", async () => {
  const { snapshotAt } = (await store.makeBackup())!
  const preview = await store.previewBackup(snapshotAt)
  vi.spyOn(repo, "chapterList").mockRejectedValueOnce(failure)
  await expect(store.restoreBackup(snapshotAt, preview)).rejects.toThrow("重新加载失败")
  expect(store.lastRestore).toBeUndefined()
  expect(useFeedback().toasts.some(item => item.tone === "success")).toBe(false)
})

it("浏览器同秒快照去重、轮转后仍可重新载入最早保留的版本", async () => {
  const chapter = await repo.chapterCreate(first.id, "不改的章节")
  const marker = "山海之间".repeat(1024)
  await repo.chapterUpdate(first.id, { ...chapter, content: marker })
  for (let i = 0; i < 12; i++) {
    await repo.noteCreate(first.id, String(i))
    await repo.backupCreate(first.id)
  }
  const data = vi.mocked(localStorage.setItem).mock.calls.at(-1)![1]
  expect(data.split(marker)).toHaveLength(3) // 当前正文一份，所有快照共享一份。
  vi.spyOn(localStorage, "getItem").mockReturnValue(data)
  const reopened = createMemoryRepository()
  const snapshots = await reopened.backupList(first.id)
  expect(new Set(snapshots.map(row => row.snapshotAt)).size).toBe(10)
  await reopened.backupRestore(first.id, snapshots[9].snapshotAt)
  expect(await reopened.noteList(first.id)).toHaveLength(3)
  await reopened.backupRestore(first.id, snapshots[0].snapshotAt)
  expect(await reopened.noteList(first.id)).toHaveLength(12)
})

it("浏览器配额不足时，不展示未写入的快照，恢复失败不替换现有资料或板块", async () => {
  const snapshot = await store.makeBackup()
  await store.setViews(["world"])
  const write = vi.mocked(localStorage.setItem)
  write.mockImplementationOnce(() => { throw failure })
  await expect(store.makeBackup()).rejects.toThrow("保存失败")
  expect(await repo.backupList(first.id)).toHaveLength(1)
  write.mockImplementationOnce(() => { throw failure })
  await expect(store.restoreBackup(snapshot!.snapshotAt)).rejects.toThrow("保存失败")
  await store.reload()
  expect(store.enabledViews).toEqual(["overview", "world"])
  expect(store.snapshots).toHaveLength(1)
})

it("身份、状态和别名取交集，清空或切换项目不残留筛选", async () => {
  const original = await repo.characterCreate(first.id, "林默")
  const person = { ...original, role: " 弟子 ", status: "在场", aliases: ["阿默"] }
  const people = [person, { ...person, role: "掌门" }, { ...person, status: "离场" }, { ...person, aliases: [] }]
  store.roleFilter = "弟子"
  store.statusFilter = "在场"
  store.characterFilter = " 阿默 "
  const results = () => filterCharacters(people, store.statusFilter, store.characterFilter, store.roleFilter)
  expect(results()).toEqual([person])
  expect(filterChoices("全部身份", people.map(p => p.role), "旧身份").map(o => o.value))
    .toEqual(["", "弟子", "掌门", "旧身份"])
  store.clearCharacterFilters()
  expect(results()).toHaveLength(4)
  store.roleFilter = "掌门"
  store.statusFilter = "离场"
  store.characterFilter = "林"
  expect(results()).toHaveLength(0)
  await store.loadProject(second.id)
  expect(results()).toHaveLength(4)
})

function enterName(name: string) {
  const person = store.characterDraft!
  person.name = name
  store.scheduleCharacter(person.id)
}

it("反复打开新建、空白姓名、写入前清空、取消或切换项目都不会生成占位人物", async () => {
  const create = vi.spyOn(repo, "characterCreate")
  await store.createCharacter()
  await store.createCharacter()
  expect(store.characterDraft?.name).toBe("")
  expect(store.characters).toEqual([])
  enterName("　 ")
  await vi.advanceTimersByTimeAsync(900)
  enterName("甲")
  enterName("")
  await vi.advanceTimersByTimeAsync(900)
  expect(store.savePhase).toBe("idle")
  enterName("乙")
  store.discardCharacterDraft()
  expect(store.selection).toBeNull()
  await store.createCharacter()
  store.characterDraft!.role = "掌柜"
  store.scheduleCharacter("")
  await store.loadProject(second.id)
  expect(store.characterDraft).toBeNull()
  expect(create).not.toHaveBeenCalled()
  expect(await repo.characterList(first.id)).toEqual([])
})

it("先填资料再填姓名，防抖后一次建档，保留先前编辑的资料和自定义状态", async () => {
  const create = vi.spyOn(repo, "characterCreate")
  const update = vi.spyOn(repo, "characterUpdate")
  await store.createCharacter()
  const profile = { role: "掌柜", aliases: ["小白"], birthDate: "0980", status: "隐居", notes: "守着客栈" }
  Object.assign(store.characterDraft!, profile)
  store.scheduleCharacter("")
  await store.flushPending()
  expect(create).not.toHaveBeenCalled()
  expect(await repo.vocabListForProject(first.id)).not.toMatchObject({ characterStatus: expect.arrayContaining(["隐居"]) })
  await store.select(null)
  await store.createCharacter()
  enterName(" 白 ")
  enterName(" 白芷 ")
  await vi.advanceTimersByTimeAsync(799)
  expect(create).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(create).toHaveBeenCalledOnce()
  expect(update).not.toHaveBeenCalled()
  expect(store.characterDraft).toBeNull()
  expect(store.selection?.id).toBe(store.characters[0].id)
  expect(store.vocab.characterStatus).toContain("隐居")
  await store.reload()
  expect(store.characters).toMatchObject([{ name: "白芷", ...profile }])
  expect(store.vocab.characterStatus).toContain("隐居")
})

it("建档期间继续编辑并切走，只创建一次、补存最新内容且不抢回选择", async () => {
  const pending = deferred<void>()
  const original = repo.characterCreate
  const create = vi.spyOn(repo, "characterCreate").mockImplementationOnce(async (...args) => {
    await pending.promise
    return original(...args)
  })
  await store.createCharacter()
  enterName("白")
  const done = store.flushPending()
  expect(store.creatingCharacter).toBe(true)
  enterName("白芷")
  store.leaveDraft = "ignore"
  await store.select(null)
  pending.resolve()
  expect(await done).toBe(true)
  expect(create).toHaveBeenCalledOnce()
  expect(await repo.characterList(first.id)).toMatchObject([{ name: "白芷" }])
  expect(store.selection).toBeNull()
  expect(store.createdTarget).toBeNull()
})

it("新建被取消或写入失败时不定位；重试保留草稿，成功后仅发出一次目标", async () => {
  const create = vi.spyOn(repo, "characterCreate")
  store.leaveDraft = "prompt"
  store.scheduleProject()
  confirm.mockReturnValueOnce(false)
  await store.createCharacter()
  expect(create).not.toHaveBeenCalled()
  expect(store.createdTarget).toBeNull()
  expect(store.inspectorRequest).toBe(0)
  store.leaveDraft = "autosave"
  create.mockRejectedValueOnce(failure)
  await store.createCharacter()
  enterName("林默")
  expect(await store.flushPending()).toBe(false)
  expect(store.characterDraft?.name).toBe("林默")
  expect(store.characters).toHaveLength(0)
  expect(store.createdTarget).toBeNull()
  expect(await store.flushPending()).toBe(true)
  expect(store.characters).toHaveLength(1)
  const id = store.characters[0].id
  expect(store.createdTarget).toEqual({ kind: "character", id })
  expect(store.inspectorRequest).toBe(1)
  store.createdTarget = null
  store.scheduleCharacter(id)
  await store.flushPending()
  expect(store.createdTarget).toBeNull()
  await store.createEvent()
  expect(store.createdTarget).toEqual({ kind: "event", id: store.events[0].id })
  await store.loadProject(second.id)
  expect(store.createdTarget).toBeNull()
})

it("项目词表的自定义类型能保存，新建故事线与关系不会重复追加", async () => {
  await store.createArc()
  expect(store.arcs).toHaveLength(1)
  await store.ensureVocabLabel("arcKinds", "伏笔")
  store.arcs[0].kind = "伏笔"
  store.scheduleArc(store.arcs[0].id)
  expect(await store.flushPending()).toBe(true)
  await store.createCharacter()
  enterName("甲")
  await store.createCharacter()
  enterName("乙")
  await store.flushPending()
  await store.beginRelation()
  await store.saveDraft()
  expect(store.relations).toHaveLength(1)
  await store.reload()
  expect(store.arcs.map(arc => arc.kind)).toEqual(["伏笔"])
  expect(store.relations).toHaveLength(1)
  expect(store.characters).toHaveLength(2)
})

it("同一故事线提交期间拒绝重复操作，失败不覆盖已保存顺序，移出不删事件", async () => {
  const arc = await repo.arcCreate(first.id, "寻人")
  const a = await repo.eventCreate(first.id, "离开")
  const b = await repo.eventCreate(first.id, "离开")
  store.arcs.push(arc)
  const write = vi.spyOn(repo, "arcSetEvents")
  const adding = store.setArcEvents(arc.id, [a.id, b.id])
  expect(store.arcEventsBusy).toContain(arc.id)
  expect(await store.setArcEvents(arc.id, [b.id])).toBe(false)
  expect(await adding).toBe(true)
  expect(write).toHaveBeenCalledOnce()
  expect(await store.setArcEvents(arc.id, [a.id, a.id])).toBe(false)
  expect(store.arcs[0].eventIds).toEqual([a.id, b.id])
  expect(store.arcEventsBusy).toEqual([])
  expect(useFeedback().toasts.at(-1)?.tone).toBe("error")
  expect(await store.setArcEvents(arc.id, [b.id, a.id])).toBe(true)
  expect((await repo.arcList(first.id))[0].eventIds).toEqual([b.id, a.id])
  expect(await store.setArcEvents(arc.id, [b.id])).toBe(true)
  expect(await repo.eventList(first.id)).toHaveLength(2)
})

it("切章遵循保存策略，连续跨章写作后按章节 ID 落盘", async () => {
  const a = await repo.chapterCreate(first.id, "雪线")
  const b = await repo.chapterCreate(first.id, "旧约")
  store.chapters.push(a, b)
  await store.select({ kind: "chapter", id: a.id })
  store.chapters[0].content = "留在雪线"
  store.scheduleChapter(a.id)
  store.leaveDraft = "prompt"
  confirm.mockReturnValueOnce(false)
  await store.select({ kind: "chapter", id: b.id })
  expect(store.selection?.id).toBe(a.id)
  store.leaveDraft = "ignore"
  await store.select({ kind: "chapter", id: b.id })
  store.chapters[1].content = "留在旧约"
  store.scheduleChapter(b.id)
  await store.select({ kind: "chapter", id: a.id })
  expect(await store.flushPending()).toBe(true)
  expect((await repo.chapterList(first.id)).map(c => c.content)).toEqual(["留在雪线", "留在旧约"])
})

it("连续输入只排队，每次停顿满 800ms 写入一次，空闲 30 秒不再保存", async () => {
  const chapter = await repo.chapterCreate(first.id, "第一章")
  store.chapters.push(chapter)
  const update = vi.spyOn(repo, "chapterUpdate")
  expect(store.savePhase).toBe("idle")
  expect(store.savedAt).toBe("")

  for (const [index, text] of ["连续输入章节正文", "再次输入"].entries()) {
    const lastSaved = store.savedAt
    for (const char of text) {
      await vi.advanceTimersByTimeAsync(200)
      store.chapters[0].content += char
      store.scheduleChapter(chapter.id)
    }
    await vi.advanceTimersByTimeAsync(799)
    expect(update).toHaveBeenCalledTimes(index)
    expect(store.savePhase).toBe("queued")
    expect(store.slowSave).toBe(false)
    expect(store.savedAt).toBe(lastSaved)
    await vi.advanceTimersByTimeAsync(1)
    expect(update).toHaveBeenCalledTimes(index + 1)
    expect((await repo.chapterList(first.id))[0].content).toBe(store.chapters[0].content)
    expect(store.savePhase).toBe("saved")
    expect(store.savedAt).not.toBe(lastSaved)
  }

  const savedAt = store.savedAt
  await vi.advanceTimersByTimeAsync(30_000)
  expect(update).toHaveBeenCalledTimes(2)
  expect(store.savePhase).toBe("saved")
  expect(store.savedAt).toBe(savedAt)
  expect(store.slowSave).toBe(false)
})

it("慢写从真正写入开始计时，失败立即可重试，直到重试成功才更新时间", async () => {
  store.scheduleProject()
  expect(await store.flushPending()).toBe(true)
  const lastSaved = store.savedAt
  const slow = deferred<ProjectSummary>()
  const retry = deferred<ProjectSummary>()
  const update = vi.spyOn(repo, "projectUpdate").mockReturnValueOnce(slow.promise).mockReturnValueOnce(retry.promise)
  store.scheduleProject()
  await vi.advanceTimersByTimeAsync(800)
  expect(store.savePhase).toBe("writing")
  await vi.advanceTimersByTimeAsync(399)
  expect(store.slowSave).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(store.slowSave).toBe(true)
  expect(store.savedAt).toBe(lastSaved)
  slow.reject(failure)
  await vi.advanceTimersByTimeAsync(0)
  expect(store.slowSave).toBe(false)
  expect(store.savePhase).toBe("error")
  expect(store.notice).toBe(failure.message)
  expect(store.canRetrySave).toBe(true)
  store.scheduleLayout()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(update).toHaveBeenCalledOnce()
  expect(store.savePhase).toBe("error")
  expect(store.savedAt).toBe(lastSaved)

  const saving = store.flushPending()
  expect(store.savePhase).toBe("writing")
  expect(store.slowSave).toBe(false)
  expect(store.canRetrySave).toBe(false)
  expect(store.savedAt).toBe(lastSaved)
  retry.resolve(first)
  expect(await saving).toBe(true)
  expect(update).toHaveBeenCalledTimes(2)
  expect(store.savePhase).toBe("saved")
  expect(store.savedAt).not.toBe(lastSaved)
  expect(store.notice).toBe("")
  await vi.advanceTimersByTimeAsync(400)
  expect(store.slowSave).toBe(false)
})

it("非队列操作失败没有空重试入口，空队列 flush 不伪造保存成功", async () => {
  vi.spyOn(repo, "projectClose").mockRejectedValueOnce(failure)
  expect(await store.closeProject()).toBe(false)
  expect(store.canRetrySave).toBe(false)
  expect(await store.flushPending()).toBe(true)
  expect(store.savePhase).toBe("error")
  expect(store.savedAt).toBe("")
})

it("定时器与并发 flush 共用在途请求；后续修改串行合并，旧值不回填", async () => {
  const old = deferred<ProjectSummary>()
  const update = vi.spyOn(repo, "projectUpdate").mockReturnValueOnce(old.promise)
  store.project!.name = "旧"
  store.scheduleProject()
  await vi.advanceTimersByTimeAsync(800)
  const a = store.flushPending()
  const b = store.flushPending()
  store.project!.name = "中间值"
  store.scheduleProject()
  store.project!.name = "最终值"
  store.scheduleProject()
  await vi.advanceTimersByTimeAsync(1000)
  expect(update).toHaveBeenCalledTimes(1)
  old.resolve({ ...first, name: "旧" })
  expect(await Promise.all([a, b])).toEqual([true, true])
  expect(update).toHaveBeenCalledTimes(2)
  expect(update).toHaveBeenLastCalledWith(first.id, "最终值", "")
  expect(store.project?.name).toBe("最终值")
  expect(store.statusLabel).toContain("已保存")
})

it("失败不会误报已保存或自动死循环，重试只提交失败的对象", async () => {
  const update = vi.spyOn(repo, "projectUpdate").mockRejectedValueOnce(failure)
  const layout = vi.spyOn(repo, "graphLayoutSave")
  store.scheduleProject()
  store.scheduleLayout()
  expect(await store.flushPending()).toBe(false)
  await vi.runAllTimersAsync()
  expect(update).toHaveBeenCalledTimes(1)
  expect(store.statusLabel).toBe(failure.message)
  expect(await store.flushPending()).toBe(true)
  expect(update).toHaveBeenCalledTimes(2)
  expect(layout).toHaveBeenCalledTimes(1)
  expect(store.statusLabel).toContain("已保存")
})

it("布局保留多个节点，等待时加入的 key 也会保存，失败重试仍用最新坐标", async () => {
  const old = deferred<GraphLayout>()
  const save = vi.spyOn(repo, "graphLayoutSave").mockReturnValueOnce(old.promise).mockRejectedValueOnce(failure)
  const update = vi.spyOn(repo, "projectUpdate")
  store.layout.nodes.a = { x: 1, y: 2 }
  store.scheduleLayout("a")
  store.layout.nodes.b = { x: 3, y: 4 }
  store.scheduleLayout("b")
  const saving = store.flushPending()
  expect(save).toHaveBeenCalledWith(first.id, store.layout.viewport, { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } })
  store.layout.nodes.a.x = 9
  store.scheduleLayout("a")
  store.layout.viewport.zoom = 2
  store.scheduleLayout()
  store.scheduleProject()
  old.resolve({ viewport: { x: 0, y: 0, zoom: 1 }, nodes: {}, updatedAt: "旧" })
  expect(await saving).toBe(false)
  expect(update).toHaveBeenCalledTimes(1)
  expect(store.layout.viewport.zoom).toBe(2)
  expect(store.layout.nodes.a.x).toBe(9)
  expect(await store.flushPending()).toBe(true)
  expect(save).toHaveBeenLastCalledWith(first.id, { x: 0, y: 0, zoom: 2 }, { a: { x: 9, y: 2 }, b: { x: 3, y: 4 } })
})

it("页内按策略等待；拒绝离开和忽略都不会删除排队任务", async () => {
  const update = vi.spyOn(repo, "projectUpdate").mockRejectedValueOnce(failure)
  store.scheduleProject()
  store.leaveDraft = "prompt"
  confirm.mockReturnValueOnce(false)
  expect(await store.guardLeave()).toBe(false)
  store.leaveDraft = "ignore"
  expect(await store.guardLeave()).toBe(true)
  expect(update).not.toHaveBeenCalled()
  store.leaveDraft = "autosave"
  expect(await store.guardLeave()).toBe(false)
  expect(await store.guardLeave()).toBe(true)
  expect(update).toHaveBeenCalledTimes(2)
})

it.each(["autosave", "prompt", "ignore"] as const)("关系草稿在 %s 下也必须确认放弃；关窗仅保存不关闭项目", async (policy) => {
  const close = vi.spyOn(repo, "projectClose")
  const update = vi.spyOn(repo, "projectUpdate")
  store.leaveDraft = policy
  await store.beginRelation()
  confirm.mockReturnValue(false)
  expect(await store.guardLeave()).toBe(false)
  store.scheduleProject()
  expect(await store.prepareClose()).toBe(false)
  expect(update).toHaveBeenCalledTimes(1)
  expect(await store.loadProject(second.id)).toBe(false)
  expect(store.draft).not.toBeNull()
  expect(store.project?.id).toBe(first.id)
  confirm.mockReturnValue(true)
  expect(await store.prepareClose()).toBe(true)
  expect(store.draft).toBeNull()
  expect(close).not.toHaveBeenCalled()
  expect(store.project?.id).toBe(first.id)
})

it("忽略策略也不能跳过切换、关窗和回首页前的保存；关闭失败保留原项目", async () => {
  const open = vi.spyOn(repo, "projectOpen")
  const close = vi.spyOn(repo, "projectClose").mockRejectedValueOnce(failure)
  const update = vi.spyOn(repo, "projectUpdate").mockRejectedValue(failure)
  store.leaveDraft = "ignore"
  store.scheduleProject()
  expect(await store.openProject(second.id)).toBe(false)
  expect(await store.prepareClose()).toBe(false)
  expect(await store.closeProject()).toBe(false)
  expect(open).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  update.mockRestore()
  expect(await store.closeProject()).toBe(false)
  expect(store.project?.id).toBe(first.id)
  store.layout.nodes.a = { x: 1, y: 2 }
  store.selection = { kind: "character", id: "a" }
  expect(await store.closeProject()).toBe(true)
  expect(close).toHaveBeenLastCalledWith(first.id)
  expect(store.project).toBeNull()
  expect(store.selection).toBeNull()
  expect(store.layout.nodes).toEqual({})
  expect(router.push).not.toHaveBeenCalled()
})

it("切换先等待原项目写入，只打开一次；空项目 reload 不再重复打开", async () => {
  const old = deferred<ProjectSummary>()
  vi.spyOn(repo, "projectUpdate").mockReturnValueOnce(old.promise)
  const open = vi.spyOn(repo, "projectOpen")
  store.scheduleProject()
  const switching = store.openProject(second.id)
  await vi.advanceTimersByTimeAsync(1000)
  expect(open).not.toHaveBeenCalled()
  expect(store.project?.id).toBe(first.id)
  old.resolve(first)
  expect(await switching).toBe(true)
  expect(await store.loadProject(second.id)).toBe(true)
  expect(await store.reload()).toBe(true)
  expect(open).toHaveBeenCalledTimes(1)
  expect(store.project?.id).toBe(second.id)
  expect(router.push).toHaveBeenCalledWith({ name: "overview", params: { id: second.id } })
})

it("加载中追加的编辑仍写入原项目，新建的关系草稿不能被无声丢弃", async () => {
  const layout = deferred<GraphLayout>()
  vi.spyOn(repo, "graphLayoutGet").mockReturnValueOnce(layout.promise)
  const update = vi.spyOn(repo, "projectUpdate")
  const switching = store.openProject(second.id)
  await vi.advanceTimersByTimeAsync(0)
  store.project!.name = "加载期间修改"
  store.scheduleProject()
  await store.beginRelation()
  confirm.mockReturnValue(false)
  layout.resolve(store.layout)
  expect(await switching).toBe(false)
  expect(update).toHaveBeenCalledWith(first.id, "加载期间修改", "")
  expect(store.project?.id).toBe(first.id)
  expect(store.draft).not.toBeNull()
  expect(router.push).not.toHaveBeenCalled()
})

it("关闭在途时追加的写入也会完成，再次释放连接后才清空工作台", async () => {
  const closing = deferred<void>()
  const close = vi.spyOn(repo, "projectClose").mockReturnValueOnce(closing.promise)
  const update = vi.spyOn(repo, "projectUpdate")
  const leaving = store.closeProject()
  await vi.advanceTimersByTimeAsync(0)
  expect(close).toHaveBeenCalledOnce()
  store.scheduleProject()
  closing.resolve()
  expect(await leaving).toBe(true)
  expect(update).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledTimes(2)
  expect(store.project).toBeNull()
})

it("ALREADY_OPEN 保留原项目、草稿和路由，其他异常继续抛出", async () => {
  await store.beginRelation()
  confirm.mockReturnValue(true)
  const open = vi.spyOn(repo, "projectOpen").mockRejectedValue(new ApiError("CONFLICT", "已经聚焦", "ALREADY_OPEN"))
  expect(await store.loadProject(second.id)).toBe(false)
  expect(await store.openProject(second.id)).toBe(false)
  open.mockRejectedValueOnce(failure)
  await expect(store.openProject(second.id)).rejects.toBe(failure)
  expect(store.project?.id).toBe(first.id)
  expect(store.draft).not.toBeNull()
  expect(router.push).not.toHaveBeenCalled()
})

it("保存失败时不恢复快照、不重新加载，也不生成示例；重试后才恢复", async () => {
  const { snapshotAt } = await repo.backupCreate(first.id)
  const restore = vi.spyOn(repo, "backupRestore")
  const create = vi.spyOn(repo, "projectCreate")
  const update = vi.spyOn(repo, "projectUpdate").mockRejectedValue(failure)
  store.project!.name = "未落盘"
  store.scheduleProject()
  expect(await store.restoreBackup(snapshotAt)).toBe(false)
  expect(await store.reload()).toBe(false)
  await store.seedSample()
  expect(create).not.toHaveBeenCalled()
  expect(restore).not.toHaveBeenCalled()
  expect(store.project?.name).toBe("未落盘")
  update.mockRestore()
  expect(await store.restoreBackup(snapshotAt)).toBe(true)
  expect(restore).toHaveBeenCalledTimes(1)
  expect(store.project?.name).toBe("同名")
})

it("同名不同 ID 都展示；示例完成写入后才加载并导航", async () => {
  await store.refreshRecent()
  expect(store.recentDisplay.map((item) => item.id).sort()).toEqual([first.id, second.id].sort())
  const open = vi.spyOn(repo, "projectOpen")
  const backup = vi.spyOn(repo, "backupCreate")
  const list = vi.spyOn(repo, "characterList")
  await store.seedSample()
  expect(open).toHaveBeenCalledTimes(1)
  expect(backup).toHaveBeenCalledBefore(list)
  expect(list).toHaveBeenCalledBefore(router.push)
  expect(store.characters).toHaveLength(5)
  expect(store.relations.length).toBeGreaterThan(1)
  expect(store.arcs).toHaveLength(2)
  expect(store.scenes).toHaveLength(1)
  expect(store.snapshots).toHaveLength(1)
})

it("KR3：夜袭比南下早，但在第二章才首次叙述；无落点事件不虚构章节", async () => {
  await store.seedSample()
  const events = [...store.events].sort((a, b) => a.sortOrder - b.sortOrder)
  expect(events.map(event => event.title)).toEqual(["沈照离庐", "边镇夜袭", "林默南下"])
  expect(events.map(event => formatNarrativeAnchor(firstChapterForEvent(event.id, store.chapters))))
    .toEqual(["尚未写入章节", "首次叙述于第 2 章 旧约", "首次叙述于第 1 章 雪线"])
  expect(store.narrativeMismatch).toContain("不一致")
  await store.applyChapterOrder([...store.chapters].reverse().map(chapter => chapter.id))
  expect(store.narrativeMismatch).toBe("")
})

it("编辑甲章时从乙章侧栏移章，排序响应不能覆盖尚未自动保存的正文", async () => {
  await store.seedSample()
  const [a, b] = store.chapters
  a.content = "还未写入数据库的正文"
  store.scheduleChapter(a.id)
  await store.moveChapter(b.id, -1)
  expect(store.chapters[1]).toBe(a)
  expect(await store.flushPending()).toBe(true)
  const chapters = await repo.chapterList(store.project!.id)
  expect(chapters.find(c => c.id === a.id)?.content).toBe("还未写入数据库的正文")
})
