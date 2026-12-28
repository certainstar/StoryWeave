import type { ViewId } from "../../domain/types"
import { KIND_VIEW } from "../../domain/studio"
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
    world: { label: "设定", hint: "世界", run: () => store.openStudio("world") },
    map: { label: "地图", hint: "绘制", run: () => store.openStudio("map") },
    thread: { label: "伏笔", hint: "埋设", run: () => store.openStudio("thread") },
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
    world: ["world", "map", "character"],
    maps: ["map", "world", "chapter"],
    foreshadowing: ["thread", "chapter", "event"],
    overview: ["character", "event", "chapter", "arc", "relation", "note", "world", "map", "thread"],
  }
  const first = order[view] ?? []
  return [...new Set([...first, ...order.overview])].filter(id => store.enabled(KIND_VIEW[id])).map(id => actions[id])
}
