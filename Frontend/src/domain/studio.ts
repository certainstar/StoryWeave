import { VIEWS, type ViewId } from "./types"
import type { StoryMap } from "../features/maps/model"

export const DEFAULT_VIEWS: ViewId[] = [
  "overview", "characters", "graph", "arcs", "timeline", "chapters", "notes", "reader",
]

const viewById = new Map<string, (typeof VIEWS)[number]>(VIEWS.map(view => [view.id, view]))

/** 概览固定在首位，其余按首次勾选的顺序保留。只有未配置的旧项目使用默认八项。 */
export function normalizeViews(views?: readonly string[]): ViewId[] {
  const visible = new Set<ViewId>(["overview"])
  for (const id of views ?? DEFAULT_VIEWS) {
    const view = viewById.get(id)
    if (view) visible.add(view.id)
  }
  return [...visible]
}

/** 页码随项目侧栏连续排列；原始 index 只用于稳定的 Alt 快捷键。 */
export function projectNavigation(views: readonly ViewId[]) {
  return normalizeViews(views).map((id, i) => ({
    ...viewById.get(id)!,
    folio: String(i + 1).padStart(2, "0"),
  }))
}

export const KIND_VIEW = {
  character: "characters", relation: "graph", event: "timeline", arc: "arcs",
  chapter: "chapters", scene: "chapters", note: "notes",
  world: "world", map: "maps", thread: "foreshadowing",
} as const satisfies Record<string, ViewId>

export function viewForKind(kind: string): ViewId | undefined {
  return Object.hasOwn(KIND_VIEW, kind) ? KIND_VIEW[kind as keyof typeof KIND_VIEW] : undefined
}

export interface WorldEntry {
  id: string
  title: string
  category: string
  body: string
  characterIds: string[]
  chapterIds: string[]
}

export interface StoryThread {
  id: string
  title: string
  notes: string
  steps: { id: string; chapterId: string; stage: "plant" | "develop" | "resolve"; note: string }[]
}

export type StudioKind = "world" | "thread" | "map"
export type StudioTarget = { kind: StudioKind; id: string; featureId?: string }
export type StudioRow = { kind: StudioKind | "settings" | "asset"; id: string; data: string }

export function readStudio(rows: StudioRow[]) {
  let views = normalizeViews()
  const worlds: WorldEntry[] = []
  const threads: StoryThread[] = []
  const maps: StoryMap[] = []
  for (const { kind, id, data } of rows) {
    const item = JSON.parse(data)
    if (kind === "settings" && id === "workspace") views = normalizeViews(item.views)
    if (kind === "world") worlds.push({ ...item, id })
    if (kind === "thread") threads.push({ ...item, id })
    if (kind === "map") maps.push({ ...item, id })
  }
  return { views, worlds, threads, maps }
}
