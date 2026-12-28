import { VIEWS, type ViewId } from "../../domain/types"

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true
  if (target.isContentEditable) return true
  return Boolean(target.closest(".cm-editor"))
}

/** Alt+1…8 切换工作台视图（输入框内不触发）。 */
export function handleViewShortcut(event: KeyboardEvent, onView: (id: ViewId) => void, enabled = (_: ViewId) => true): boolean {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
  if (isTypingTarget(event.target)) return false
  const view = VIEWS.find(v => viewShortcutLabel(v.index) === `Alt+${event.key}`)
  if (!view || !enabled(view.id)) return false
  onView(view.id)
  event.preventDefault()
  return true
}

export function viewShortcutLabel(index: string) {
  const digit = Number.parseInt(index, 10)
  return digit >= 1 && digit <= 8 ? `Alt+${digit}` : ""
}