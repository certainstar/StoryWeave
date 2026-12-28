import type { Chapter, ViewId } from "../../domain/types"

export interface OverviewStat {
  view: ViewId
  value: number
  label: string
}

/** 概览顶栏统计。 */
export function buildOverviewStats(input: {
  characters: number
  relations: number
  events: number
  chapters: Chapter[]
}): OverviewStat[] {
  const openChapters = input.chapters.filter((chapter) => chapter.status !== "完成").length
  return [
    { view: "characters", value: input.characters, label: "人物" },
    { view: "graph", value: input.relations, label: "关系" },
    { view: "timeline", value: input.events, label: "事件" },
    { view: "chapters", value: openChapters, label: "未完成章节" },
  ]
}

export interface OverviewShortcut {
  view: ViewId
  label: string
  hint: string
  count: number
  run: () => void
}