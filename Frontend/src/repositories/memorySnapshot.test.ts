import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createMemoryRepository } from "./memory"

const key = "storyweave.memory"
let repo: ReturnType<typeof createMemoryRepository>
let id: string

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-30T01:00:00Z"))
  const storage = new Map<string, string>()
  vi.stubGlobal("window", { addEventListener: vi.fn() })
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => storage.set(key, value)),
  })
  repo = createMemoryRepository()
  id = (await repo.projectCreate("书", "")).id
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("只读对比按恢复方向列出变更，目录按叙述顺序统计字数，正文按章读取", async () => {
  const first = await repo.chapterCreate(id, "第一章")
  const second = await repo.chapterCreate(id, "第二章")
  const content = "𠀀 \n　甲🔖\t\ufeff"
  await repo.chapterUpdate(id, { ...first, content })
  await repo.chapterReorder(id, [second.id, first.id])
  const scene = await repo.sceneCreate(id, second.id, "场景")
  await repo.studioPut(id, { kind: "asset", id: "m", data: "底图原文" })
  const { snapshotAt } = await repo.backupCreate(id)
  await repo.chapterDelete(id, second.id)
  await repo.chapterUpdate(id, { ...first, content: "新稿" })
  const third = await repo.chapterCreate(id, "第三章")
  await repo.studioDelete(id, "map", "m")
  await repo.projectUpdate(id, "新书", "")
  const write = vi.mocked(localStorage.setItem)
  write.mockClear()
  const preview = await repo.backupPreview(id, snapshotAt)
  expect(preview).toMatchObject({ projectId: id, snapshotAt, latestAt: snapshotAt, matchesLatest: false })
  expect(preview.target.chapters).toEqual([
    { id: second.id, title: "第二章", sortOrder: 1, words: 0 },
    { id: first.id, title: "第一章", sortOrder: 2, words: 3 },
  ])
  expect(JSON.stringify(preview)).not.toMatch(/𠀀|新稿|底图原文/)
  expect(preview.changes.chapters).toEqual({ added: [second.id], removed: [third.id], modified: [first.id] })
  expect(preview.changes.scenes.added).toEqual([scene.id])
  expect(preview.changes.asset.added).toEqual(["m"])
  expect(preview.changes.project.modified).toEqual([id])
  const chapter = (chapterId: string) => repo.backupChapter(id, snapshotAt, preview.token, chapterId)
  expect(await chapter(first.id)).toEqual({ current: "新稿", target: content })
  expect(await chapter(second.id)).toEqual({ current: null, target: "" })
  expect(await chapter(third.id)).toEqual({ current: "", target: null })
  expect(write).not.toHaveBeenCalled()
})

it("按记录比较关联顺序、布局、词表和工作台，时间戳或对象属性顺序不算内容变化", async () => {
  const a = await repo.characterCreate(id, "甲")
  const b = await repo.characterCreate(id, "乙")
  const relation = await repo.relationCreate(id, {
    sourceId: a.id, targetId: b.id, type: "家人", directional: false, span: "当前", description: "",
  })
  const event = await repo.eventCreate(id, "开篇")
  const end = await repo.eventCreate(id, "结局")
  const arc = await repo.arcCreate(id, "线")
  await repo.arcSetEvents(id, arc.id, [event.id, end.id])
  const chapter = await repo.chapterCreate(id, "序")
  await repo.chapterUpdate(id, { ...chapter, characterIds: [a.id, b.id] })
  const note = await repo.noteCreate(id, "笔记")
  const { snapshotAt } = await repo.backupCreate(id)
  await repo.characterUpdate(id, { ...a, role: "主角" })
  await repo.relationUpdate(id, { ...relation, description: "父子" })
  await repo.eventUpdate(id, { ...event, participants: [{ characterId: a.id, role: "目击者" }] })
  await repo.arcSetEvents(id, arc.id, [end.id, event.id])
  await repo.chapterUpdate(id, { ...chapter, characterIds: [b.id, a.id] })
  await repo.noteUpdate(id, { ...note, tags: ["伏笔"] })
  await repo.graphLayoutSave(id, { x: 1, y: 0, zoom: 1 }, {})
  await repo.vocabEnsure(id, "arc_kinds", "番外")
  const kinds = ["settings", "world", "thread", "map"] as const
  for (const kind of kinds) await repo.studioPut(id, { kind, id: "x", data: '{"title":"甲","updatedAt":1}' })
  const latest = await repo.backupCreate(id)
  vi.advanceTimersByTime(2000)
  await repo.characterUpdate(id, { ...b, createdAt: "旧" })
  await repo.graphLayoutSave(id, { zoom: 1, y: 0, x: 1 }, {})
  await repo.studioPut(id, { kind: "world", id: "x", data: '{"updatedAt":2,"title":"甲"}' })
  const { changes, latestAt, matchesLatest } = await repo.backupPreview(id, snapshotAt)
  expect(latestAt).toBe(latest.snapshotAt)
  expect(matchesLatest).toBe(true)
  for (const [kind, row] of Object.entries({
    characters: a, relations: relation, events: event, arcs: arc, chapters: chapter, notes: note,
  })) expect(changes[kind].modified).toEqual([row.id])
  expect(changes.layout.modified).toEqual(["default"])
  expect(changes.vocab.removed).toEqual(['["arc_kinds","番外"]'])
  for (const kind of kinds) expect(changes[kind].removed).toEqual(["x"])
  expect((await repo.backupPreview(id, latestAt!)).changes).toEqual({})
})

it("令牌不能跨项目或跨快照使用，同秒先改后撤销仍须重新预览", async () => {
  const other = await repo.projectCreate("书", "")
  const first = await repo.backupCreate(id)
  const second = await repo.backupCreate(id)
  await repo.backupCreate(other.id)
  const { token } = await repo.backupPreview(id, first.snapshotAt)
  const stale = { code: "VALIDATION_ERROR", reason: "STALE_PREVIEW" }
  await expect(repo.backupRestore(other.id, first.snapshotAt, token)).rejects.toMatchObject(stale)
  await expect(repo.backupRestore(id, second.snapshotAt, token)).rejects.toMatchObject(stale)
  await repo.projectUpdate(id, "新书", "")
  await repo.projectUpdate(id, "书", "")
  await expect(repo.backupChapter(id, first.snapshotAt, token, "x")).rejects.toMatchObject(stale)
  await expect(repo.backupRestore(id, first.snapshotAt, token)).rejects.toMatchObject(stale)
  expect(await repo.backupList(id)).toHaveLength(2)
  const fresh = await repo.backupPreview(id, first.snapshotAt)
  await repo.closeBackupPreview!(id, fresh.token)
  await expect(repo.backupChapter(id, first.snapshotAt, fresh.token, "x")).rejects.toMatchObject(stale)
})

it("另一窗口替换目标快照后，旧预览不能覆盖存档", async () => {
  const { snapshotAt } = await repo.backupCreate(id)
  const { token } = await repo.backupPreview(id, snapshotAt)
  const file = JSON.parse(localStorage.getItem(key)!)
  const project = file.projects[0]
  project.snapshotBlocks[project.snapshots[0].refs.summary] = JSON.stringify({ name: "另一版", description: "" })
  const updated = JSON.stringify(file)
  localStorage.setItem(key, updated)
  await expect(repo.backupRestore(id, snapshotAt, token)).rejects.toMatchObject({ reason: "STALE_PREVIEW" })
  expect(localStorage.getItem(key)).toBe(updated)
})

it("恢复保留内容保存时间，恢复前快照计入十份且不触发崩溃提示，写入失败可原样重试", async () => {
  await repo.appGetState()
  const first = await repo.backupCreate(id)
  vi.advanceTimersByTime(2000)
  await repo.vocabEnsure(id, "arc_kinds", "番外")
  vi.advanceTimersByTime(2000)
  await repo.projectOpen(id)
  for (let n = 0; n < 9; n++) await repo.backupCreate(id)
  const { token, current, target } = await repo.backupPreview(id, first.snapshotAt)
  expect(current.savedAt).toBe("2026-12-30T01:00:02Z")
  expect(target.savedAt).toBe("2026-12-30T01:00:00Z")
  const previous = localStorage.getItem(key)
  vi.mocked(localStorage.setItem).mockImplementationOnce(() => { throw new Error("配额不足") })
  await expect(repo.backupRestore(id, first.snapshotAt, token)).rejects.toThrow("配额不足")
  expect(localStorage.getItem(key)).toBe(previous)
  expect((await repo.backupPreview(id, first.snapshotAt)).current).toEqual(current)
  const result = await repo.backupRestore(id, first.snapshotAt, token)
  expect(result.restoredAt).toBe("2026-12-30T01:00:04Z")
  expect(result.beforeSnapshotAt).toMatch(/^before-/)
  const reopened = createMemoryRepository()
  const list = await reopened.backupList(id)
  expect(list).toHaveLength(10)
  expect(list[0].snapshotAt).toBe(result.beforeSnapshotAt)
  expect(list).not.toContainEqual(first)
  expect((await reopened.appGetState()).recovery.needed).toBe(false)
  const undo = await reopened.backupPreview(id, list[1].snapshotAt)
  expect(undo.latestAt).toBe(result.beforeSnapshotAt)
  expect(undo.matchesLatest).toBe(false)
  expect(undo.current.savedAt).toBe(target.savedAt)
  expect(undo.target.savedAt).toBe(current.savedAt)
  await reopened.backupRestore(id, result.beforeSnapshotAt)
  expect((await reopened.vocabListForProject(id)).arcKinds).toContain("番外")
})

it("旧档没有内容时钟时预览和恢复都显示未知，不借用打开时间或快照时间", async () => {
  const { snapshotAt } = await repo.backupCreate(id)
  const file = JSON.parse(localStorage.getItem(key)!)
  delete file.projects[0].savedAt
  delete file.projects[0].snapshots[0].refs.savedAt
  localStorage.setItem(key, JSON.stringify(file))
  const reopened = createMemoryRepository()
  await reopened.projectOpen(id)
  const preview = await reopened.backupPreview(id, snapshotAt)
  expect(preview.current.savedAt).toBeNull()
  expect(preview.target.savedAt).toBeNull()
  await reopened.noteCreate(id, "新笔记")
  await reopened.backupRestore(id, snapshotAt)
  expect((await reopened.backupPreview(id, snapshotAt)).current.savedAt).toBeNull()
})
