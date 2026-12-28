import { inject, provide, shallowRef, type InjectionKey } from "vue"
import type { ViewId } from "../../domain/types"
import { KIND_VIEW } from "../../domain/studio"
import { useWorkspace, type Selection } from "../../stores/workspace"
import { createActions } from "./createActions"
import type { MenuItem, Point } from "./floatingMenu"

type Target = NonNullable<Selection>
type ContextMenu = {
  show: (event: MouseEvent, items: MenuItem[]) => void
  entity: (event: MouseEvent, kind: Target["kind"], id: string) => void
}
const key: InjectionKey<ContextMenu> = Symbol("workspace-menu")

export function useWorkspaceMenu() {
  const menu = inject(key)
  if (!menu) throw new Error("需要工作台菜单上下文")
  return menu
}

// 保留 WebView 在编辑控件、CodeMirror 和已选文本上的原生编辑菜单。
function nativeMenu(target: EventTarget | null) {
  if (!(target instanceof Element)) return true
  if (target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false]), .cm-editor, a[href]")) return true
  const selection = window.getSelection()
  return selection && !selection.isCollapsed && selection.containsNode(target, true)
}

export function provideWorkspaceMenu(inspect: (target: Target) => void) {
  const store = useWorkspace()
  const menu = shallowRef<{ anchor: Point; items: MenuItem[] }>()
  const close = () => { menu.value = undefined }

  function show(event: MouseEvent, items: MenuItem[]) {
    if (!items.length || nativeMenu(event.target)) return
    event.preventDefault()
    event.stopPropagation()
    menu.value = { anchor: { x: event.clientX, y: event.clientY }, items }
  }

  function entity(event: MouseEvent, kind: Target["kind"], id: string) {
    const items: MenuItem[] = [{ label: "查看详情", run: () => inspect({ kind, id }) }]
    function link(label: string, kind: Target["kind"], id: string) {
      if (!store.enabled(KIND_VIEW[kind])) return
      items.push({ label, run: () => inspect({ kind, id }) })
    }
    if (kind === "character") {
      if (store.enabled("graph")) items.push({ label: "建立关系", run: () => store.beginRelation(id) })
      for (const item of store.events) {
        if (item.participants.some((p) => p.characterId === id)) link(`参与事件 · ${item.title}`, "event", item.id)
      }
    } else if (kind === "event") {
      const item = store.events.find((e) => e.id === id)
      for (const person of store.characters) {
        if (item?.participants.some((p) => p.characterId === person.id)) link(`参与人物 · ${person.name}`, "character", person.id)
      }
      for (const arc of store.arcs) {
        if (arc.eventIds.includes(id)) link(`故事线 · ${arc.title}`, "arc", arc.id)
      }
    } else if (kind === "arc") {
      const arc = store.arcs.find((item) => item.id === id)
      for (const eventId of arc?.eventIds ?? []) {
        const item = store.events.find((e) => e.id === eventId)
        if (item) link(`关联事件 · ${item.title}`, "event", eventId)
      }
    } else if (kind === "note") {
      const tags = store.notes.find((note) => note.id === id)?.tags ?? []
      for (const note of store.notes) {
        if (note.id !== id && note.tags.some((tag) => tags.includes(tag))) link(`同标签 · ${note.title}`, "note", note.id)
      }
      items.push({ label: "新建笔记", run: () => store.createNote() })
    } else if (kind === "relation") {
      const relation = store.relations.find((item) => item.id === id)
      if (relation) items.push({ label: "建立关系", run: () => store.beginRelation(relation.sourceId) })
    }
    if (kind === "event" || kind === "character") {
      for (const chapter of store.chapters) {
        const ids = kind === "event" ? chapter.eventIds : chapter.characterIds
        if (ids.includes(id)) link(`关联章节 · ${chapter.title}`, "chapter", chapter.id)
      }
    }
    show(event, items)
  }

  function background(event: MouseEvent, view: ViewId) {
    if (!store.project || nativeMenu(event.target)) return
    const actions = createActions(store, view).slice(0, view === "overview" ? undefined : view === "graph" ? 2 : 1)
    show(event, actions.map(({ label, run }) => ({ label: label === "关系" ? "建立关系" : `新建${label}`, run })))
  }

  function suppressNavigation(event: MouseEvent) {
    if (!nativeMenu(event.target)) event.preventDefault()
  }

  function handleMenuKey(event: KeyboardEvent) {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return false
    const target = event.target
    if (!(target instanceof HTMLElement) || !target.closest(".workspace") || nativeMenu(target)) return false
    event.preventDefault()
    const rect = target.getBoundingClientRect()
    target.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, clientX: rect.left + 12, clientY: rect.top + 12,
    }))
    return true
  }

  provide(key, { show, entity })
  return { menu, close, background, suppressNavigation, handleMenuKey }
}
