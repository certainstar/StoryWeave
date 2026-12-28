import { reorderIds } from "../../../domain/reorder"
import type { Character, Note, StoryEvent } from "../../../domain/types"
import type { useWorkspace } from "../../../stores/workspace"

type Store = ReturnType<typeof useWorkspace>

/** 把别名输入拆成列表并自动保存。 */
export function applyAliases(value: string, person: Character, store: Store) {
  person.aliases = value.split(/[、,，]/).map((item) => item.trim()).filter(Boolean)
  store.scheduleCharacter(person.id)
}

/** 把标签输入拆成列表并自动保存。 */
export function applyTags(value: string, item: Note, store: Store) {
  item.tags = value.split(/[、,，]/).map((part) => part.trim()).filter(Boolean)
  store.scheduleNote(item.id)
}

/** 切换多选 id 列表。 */
export function toggleId(list: string[], id: string, checked: boolean) {
  return checked ? [...list, id] : list.filter((item) => item !== id)
}

/** 切换事件参与者。 */
export function toggleParticipant(store: Store, item: StoryEvent, id: string, checked: boolean) {
  item.participants = checked
    ? [...item.participants, { characterId: id, role: "" }]
    : item.participants.filter((person) => person.characterId !== id)
  store.scheduleEvent(item.id)
}

export function nameOf(store: Store, id: string) {
  return store.characters.find((item) => item.id === id)?.name || "未命名人物"
}

export function relationsOf(store: Store, id: string) {
  return store.relations.filter((entry) => entry.sourceId === id || entry.targetId === id)
}

/** 同名事件保留各自的 ID 和时间，搜索只匹配标题。 */
export function arcEventCandidates<T extends Pick<StoryEvent, "id" | "title">>(
  events: T[], ids: string[], query: string,
) {
  const included = new Set(ids)
  const term = query.trim().toLowerCase()
  return events.filter(item => !included.has(item.id) && item.title.toLowerCase().includes(term))
}

export function addArcEvent(ids: string[], eventId: string) {
  return !eventId || ids.includes(eventId) ? ids : [...ids, eventId]
}

/** 将行前 / 行后的插入位置换成移走原项后的目标索引。 */
export function arcDropIndex(from: number, over: number, offsetFromCenter: number) {
  if (from < 0 || over < 0 || from === over) return -1
  // 行高可能是小数，落在中心像素等同于直接移到该行。
  if (Math.abs(offsetFromCenter) <= 1) return over
  const slot = offsetFromCenter > 0 ? over + 1 : over
  const to = from < slot ? slot - 1 : slot
  return to === from ? -1 : to
}

export function moveArcEvent(ids: string[], eventId: string, to: number) {
  return reorderIds(ids, ids.indexOf(eventId), to)
}