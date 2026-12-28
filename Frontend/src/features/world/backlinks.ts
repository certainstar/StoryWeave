import type { StoryThread, StudioTarget, WorldEntry } from "../../domain/studio"
import type { StoryMap } from "../maps/model"
import { stages } from "../foreshadowing/threadCatalog"

type Sources = { worlds: WorldEntry[]; threads: StoryThread[]; maps: StoryMap[] }
export type ReferenceKind = "character" | "chapter" | "world"
export type Backlink = StudioTarget & { label: string }

export function backlinks(source: Sources, kind: ReferenceKind, id: string) {
  const groups: { title: string; items: Backlink[] }[] = []
  if (!id) return groups
  if (kind !== "world") {
    const key = kind === "chapter" ? "chapterIds" : "characterIds"
    const items: Backlink[] = source.worlds.filter(entry => entry[key].includes(id))
      .map(entry => ({ kind: "world", id: entry.id, label: `${entry.category} · ${entry.title}` }))
    if (items.length) groups.push({ title: "世界设定", items })
  }
  if (kind === "chapter") {
    const items: Backlink[] = []
    for (const thread of source.threads) {
      const labels = thread.steps.filter(step => step.chapterId === id).map(step => stages[step.stage])
      if (labels.length) items.push({
        kind: "thread", id: thread.id, label: `${thread.title} · ${[...new Set(labels)].join("、")}`,
      })
    }
    if (items.length) groups.push({ title: "伏笔追踪", items })
  }
  if (kind !== "character") {
    const key = kind === "chapter" ? "chapterId" : "worldId"
    const items: Backlink[] = []
    for (const map of source.maps) {
      for (const layer of map.layers) {
        for (const feature of layer.features) {
          if (feature[key] !== id) continue
          items.push({
            kind: "map", id: map.id, featureId: feature.id,
            label: `${map.title} · ${feature.label || "未命名标记"}`,
          })
        }
      }
    }
    if (items.length) groups.push({ title: "地图标记", items })
  }
  return groups
}
