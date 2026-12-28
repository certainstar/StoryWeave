import { expect, it } from "vitest"
import type { StoryThread } from "../../domain/studio"
import { chapterOptions, commitTitle } from "../world/studioCatalog"
import { chapterIndex, orderedSteps, resolved, threadCatalog } from "./threadCatalog"

const chapters = [
  { id: "last", title: "回家", sortOrder: 10 },
  { id: "first", title: "归港", sortOrder: 1 },
]
const index = chapterIndex(chapterOptions(chapters))
const thread: StoryThread = {
  id: "t", title: "旧钥匙", notes: "开门", steps: [
    { id: "3", stage: "resolve", chapterId: "last", note: "转动门锁" },
    { id: "1", stage: "plant", chapterId: "first", note: "口袋里有铜锈" },
    { id: "2", stage: "develop", chapterId: "first", note: "找到钥匙" },
  ],
}

it("伏笔草稿先记步骤也不写入，命名后保留阶段和章节 ID", () => {
  const entries: StoryThread[] = []
  const draft = { ...thread, id: "", title: "" }
  expect(commitTitle(entries, draft, "  ")).toBe(false)
  expect(entries).toHaveLength(0)
  expect(commitTitle(entries, draft, "旧钥匙")).toBe(true)
  expect(entries[0].steps).toEqual(thread.steps)
})

it("章节改序按稳定 ID 重排，同章保留录入顺序，不回写步骤或章号", () => {
  expect(index.get("last")?.label).toContain("第 10 章")
  expect(orderedSteps(thread.steps, index).map(step => step.id)).toEqual(["1", "2", "3"])
  const reordered = chapterIndex(chapterOptions([chapters[0], { ...chapters[1], sortOrder: 12 }]))
  expect(orderedSteps(thread.steps, reordered).map(step => step.id)).toEqual(["3", "1", "2"])
  expect(thread.steps.map(step => step.chapterId)).toEqual(["last", "first", "first"])
  expect(resolved(thread, reordered)).toBe(true)
})

it("无效章节不算回收，保留备注供改绑，并在有效步骤之后展示", () => {
  const removed = chapterIndex(chapterOptions([chapters[1]]))
  expect(resolved(thread, removed)).toBe(false)
  expect(orderedSteps(thread.steps, removed).at(-1)?.note).toBe("转动门锁")
  expect(threadCatalog([thread], removed, "", "open")[0].rows[0].caption).toContain("章节已删除")
})

it("按回收状态筛选，检索覆盖标题、说明、步骤备注和章节", () => {
  const threads = [thread, { id: "empty", title: "待定", notes: "", steps: [] }]
  expect(threadCatalog(threads, index, "", "open")[0].rows.map(row => row.id)).toEqual(["empty"])
  expect(threadCatalog(threads, index, "  旧钥匙 ", "open")).toEqual([])
  for (const query of ["旧钥匙", "开门", "铜锈", "归港", "第 10 章"]) {
    expect(threadCatalog(threads, index, query, "closed")[0].rows.map(row => row.id)).toEqual(["t"])
  }
})
