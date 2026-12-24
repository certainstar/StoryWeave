import type { ViewId } from "../../domain/types"
import type { useWorkspace } from "../../stores/workspace"
import type { MenuItem } from "./floatingMenu"

export function createActions(store: ReturnType<typeof useWorkspace>, view: ViewId): MenuItem[] {
  const actions = {
    character: { label: "人物", hint: "立档", run: () => store.createCharacter() },
    relation: { label: "关系", hint: "牵线", run: () => store.beginRelation(store.characters[0]?.id) },
    event: { label: "事件", hint: "落笔", run: () => store.createEvent() },
    arc: { label: "故事线", hint: "成章", run: () => store.createArc() },
    chapter: { label: "章节", hint: "开卷", run: () => store.createChapter() },
    note: { label: "笔记", hint: "备忘", run: () => store.createNote() },
  }
  type Kind = keyof typeof actions
  const order: Record<ViewId, Kind[]> = {
    characters: ["character", "relation", "note"],
    graph: ["relation", "character", "note"],
    timeline: ["event", "chapter", "character"],
    arcs: ["arc", "event", "chapter"],
    chapters: ["chapter", "event", "note"],
    notes: ["note", "chapter", "event"],
    reader: ["chapter", "note"],
    overview: ["character", "event", "chapter", "arc", "relation", "note"],
  }
  const first = order[view] ?? []
  return [...new Set([...first, ...order.overview])].map((id) => actions[id])
}
