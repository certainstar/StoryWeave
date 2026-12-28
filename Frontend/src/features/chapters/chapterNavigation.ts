import type { Chapter } from "../../domain/types"

export type ChapterLink = Pick<Chapter, "id" | "title" | "sortOrder">

export function neighboringChapters(ordered: ChapterLink[], id: string) {
  const index = ordered.findIndex(chapter => chapter.id === id)
  return {
    previous: ordered[index - 1]?.id,
    next: index < 0 ? undefined : ordered[index + 1]?.id,
  }
}

export function searchChapters(ordered: ChapterLink[], query: string) {
  const term = query.trim().toLowerCase()
  if (!term) return ordered
  const number = term.match(/^(?:第\s*)?(\d+)\s*章?$/)?.[1]
  return ordered.filter(chapter => (number && chapter.sortOrder === Number(number))
    || chapter.title.toLowerCase().includes(term))
}
