import { expect, it } from "vitest"
import { neighboringChapters, searchChapters } from "./chapterNavigation"

const chapters = [
  { id: "b", title: "雪线", sortOrder: 1 },
  { id: "c", title: "旧约", sortOrder: 2 },
  { id: "a", title: "雪线", sortOrder: 10 },
]

it("按显示顺序找相邻章节，首尾与已移除章节不越界", () => {
  expect(neighboringChapters(chapters, "b")).toEqual({ previous: undefined, next: "c" })
  expect(neighboringChapters(chapters, "a")).toEqual({ previous: "c", next: undefined })
  expect(neighboringChapters(chapters, "c")).toEqual({ previous: "b", next: "a" })
  expect(neighboringChapters(chapters, "missing")).toEqual({ previous: undefined, next: undefined })
})

it("目录按章号精确查找，重名章保留不同 ID 和顺序", () => {
  expect(searchChapters(chapters, "1")).toEqual([chapters[0]])
  expect(searchChapters(chapters, "第 10 章")).toEqual([chapters[2]])
  expect(searchChapters(chapters, " 雪 ")).toEqual([chapters[0], chapters[2]])
  expect(searchChapters(chapters, "空")).toEqual([])
  expect(searchChapters(chapters, "")).toEqual(chapters)
})
