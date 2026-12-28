import type { WorldEntry } from "../../domain/studio"
import type { Chapter } from "../../domain/types"

export type CatalogGroup = {
  label: string
  rows: { id: string; title: string; caption: string }[]
}

export const categories = ["世界背景", "地理", "势力", "历史", "规则", "物品"]

// 空标题既不能创建新项，也不能覆盖已保存的标题。
export function commitTitle<T extends { id: string; title: string }>(entries: T[], item: T, value: string) {
  if (!value.trim()) return false
  item.title = value.trim()
  if (!item.id) {
    item.id = crypto.randomUUID()
    entries.push(item)
  }
  return true
}

export function worldCategories(entries: WorldEntry[]) {
  return [...new Set([...categories, ...entries.map(entry => entry.category).filter(Boolean)])]
}

export function worldCatalog(entries: WorldEntry[], query: string, filter: string) {
  const term = query.trim().toLowerCase()
  const groups = new Map<string, CatalogGroup["rows"]>()
  for (const entry of entries) {
    const category = entry.category || categories[0]
    if (filter && filter !== category) continue
    if (term && ![entry.title, entry.body, category].some(text => text.toLowerCase().includes(term))) continue
    const rows = groups.get(category) ?? []
    const caption = entry.body.trim().slice(0, 90) ||
      `${entry.characterIds.length} 位人物 · ${entry.chapterIds.length} 章`
    rows.push({ id: entry.id, title: entry.title, caption })
    groups.set(category, rows)
  }
  return worldCategories(entries).filter(label => groups.has(label))
    .map(label => ({ label, rows: groups.get(label)! }))
}

// 关联只存 ID；两块视图的目录、跳转和阶段记录都使用当前章序。
export function chapterOptions(chapters: Pick<Chapter, "id" | "title" | "sortOrder">[]) {
  return [...chapters].sort((a, b) => a.sortOrder - b.sortOrder)
    .map(chapter => ({ value: chapter.id, label: `第 ${chapter.sortOrder} 章　${chapter.title}` }))
}
