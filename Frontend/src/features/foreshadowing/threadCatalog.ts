import type { StoryThread } from "../../domain/studio"
import type { CatalogGroup } from "../world/studioCatalog"

export type Step = StoryThread["steps"][number]
export const stages = { plant: "埋设", develop: "推进", resolve: "回收" }
export const stageOptions = Object.entries(stages).map(([value, label]) => ({ value, label }))
export const threadFilters = [
  { value: "", label: "全部伏笔" },
  { value: "open", label: "未回收" },
  { value: "closed", label: "已回收" },
]

export function chapterIndex(options: { value: string; label: string }[]) {
  return new Map(options.map(({ value, label }, index) => [value, { label, index }]))
}

type ChapterIndex = ReturnType<typeof chapterIndex>

export function orderedSteps(steps: Step[], chapters: ChapterIndex) {
  // 保留同章的录入顺序。失效引用排在最后，仍能改绑章节、找回备注。
  const rank = (step: Step) => chapters.get(step.chapterId)?.index ?? chapters.size
  return [...steps].sort((a, b) => rank(a) - rank(b))
}

export function resolved(thread: StoryThread, chapters: ChapterIndex) {
  return thread.steps.some(step => step.stage === "resolve" && chapters.has(step.chapterId))
}

export function threadCatalog(threads: StoryThread[], chapters: ChapterIndex, query: string, filter: string) {
  const term = query.trim().toLowerCase()
  const open: CatalogGroup = { label: "未回收", rows: [] }
  const closed: CatalogGroup = { label: "已回收", rows: [] }
  for (const thread of threads) {
    const done = resolved(thread, chapters)
    if (filter && filter !== (done ? "closed" : "open")) continue
    const matches = (text: string) => text.toLowerCase().includes(term)
    if (term && !matches(thread.title) && !matches(thread.notes) &&
      !thread.steps.some(step => matches(step.note) || matches(chapters.get(step.chapterId)?.label ?? ""))) continue
    const steps = orderedSteps(thread.steps, chapters)
    const last = steps.at(-1)
    const caption = last ? `${stages[last.stage]} · ${chapters.get(last.chapterId)?.label ?? "章节已删除"}` : "尚未埋设"
    const group = done ? closed : open
    group.rows.push({ id: thread.id, title: thread.title, caption })
  }
  return [open, closed].filter(group => group.rows.length)
}
