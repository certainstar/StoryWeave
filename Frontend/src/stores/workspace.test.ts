import { createPinia, setActivePinia } from "pinia"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { GraphLayout, ProjectSummary } from "../domain/types"
import { firstChapterForEvent, formatNarrativeAnchor } from "../features/timeline/timelineHelpers"
import { ApiError, repository } from "../repositories"
import { createMemoryRepository } from "../repositories/memory"
import { useWorkspace } from "./workspace"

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
  vi.stubGlobal("window", { confirm, addEventListener: vi.fn() })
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
