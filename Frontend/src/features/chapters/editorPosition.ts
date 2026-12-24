import { Transaction, type Extension } from "@codemirror/state"
import { EditorView } from "@codemirror/view"

const storageKey = "storyweave.editorPositions.v1"
const limit = 64

type Viewport = { top: number; left: number; pos: number; offset: number }
type Position = Viewport & { projectId: string; chapterId: string; anchor: number; head: number }

function positions(): Position[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]")
    if (!Array.isArray(items)) return []
    return items.slice(-limit).filter(item =>
      item && typeof item.projectId === "string" && typeof item.chapterId === "string" &&
      [item.anchor, item.head, item.pos].every(Number.isSafeInteger) &&
      [item.top, item.left, item.offset].every(Number.isFinite))
  } catch {
    return []
  }
}

function clamp(value: number, max: number) {
  return Math.max(0, Math.min(value, max))
}

// 记录视口中间的字符，而非光标或段首：用户可能已滚远，长段落也可能重新折行。
function viewport(view: EditorView): Viewport {
  const dom = view.scrollDOM
  const box = dom.getBoundingClientRect()
  const middle = box.top + dom.clientHeight / 2
  const pos = view.posAtCoords({ x: box.left + dom.clientWidth / 2, y: middle })
  const rect = pos == null ? null : view.coordsAtPos(pos)
  return {
    top: dom.scrollTop, left: dom.scrollLeft,
    pos: rect && pos != null ? pos : -1,
    offset: rect ? (rect.top + rect.bottom) / 2 - middle : 0,
  }
}

function scrollTop(dom: HTMLElement, value: number) {
  const top = clamp(value, dom.scrollHeight - dom.clientHeight)
  if (dom.scrollTop !== top) dom.scrollTop = top
}

function delta(start: number, end: number, size: number, strategy: string, margin: number) {
  if (strategy === "center") return (start + end - size) / 2
  if (strategy === "start") return start - margin
  if (strategy === "end") return end - size + margin
  margin = clamp(margin, (size - (end - start)) / 2)
  return Math.min(0, start - margin) || Math.max(0, end - size + margin)
}

// CodeMirror 默认还会滚动祖先容器。接管其滚动请求，但保留搜索等命令指定的对齐策略。
const innerScroll = EditorView.scrollHandler.of((view, range, options) => {
  // 不在 CodeMirror 的测量循环里再排一轮测量，长距离跳转时虚拟视口可能反复切换。
  const { state, scrollDOM: dom } = view
  queueMicrotask(() => {
    if (state !== view.state || !dom.isConnected) return
    const side = range.assoc || (range.head > range.anchor ? -1 : 1)
    const rect = view.coordsAtPos(range.head, side < 0 ? -1 : 1)
    if (!rect) return
    const box = dom.getBoundingClientRect()
    const other = !range.empty && view.coordsAtPos(range.anchor, range.anchor > range.head ? -1 : 1)
    const top = other ? Math.min(rect.top, other.top) : rect.top
    const bottom = other ? Math.max(rect.bottom, other.bottom) : rect.bottom
    const dy = delta(top - box.top, bottom - box.top, dom.clientHeight, options.y, options.yMargin)
    const dx = delta(rect.left - box.left, rect.right - box.left, dom.clientWidth, options.x, options.xMargin)
    if (dy) scrollTop(dom, dom.scrollTop + dy)
    if (dx) dom.scrollLeft += dx
  })
  return true
})

const theme = EditorView.theme({
  ".cm-scroller": { overflowY: "auto", minHeight: "0", overscrollBehaviorY: "contain" },
  ".cm-scroller.sw-typewriter": { containerType: "size" },
  // 章首沿用正常页边距，只在末尾留出让最后一行居中的滚动空间。
  ".cm-scroller.sw-typewriter .cm-content": { paddingBlockEnd: "50cqh" },
})

export function createEditorPosition(projectId: string, chapterId: string) {
  const matches = (item: Position) => item.projectId === projectId && item.chapterId === chapterId
  let typewriter = false
  let typing = false
  let pending: Viewport | undefined
  let frame = 0
  const centerKey = {}

  // 浏览器在 beforeinput 与 input 之间也会自行滚动光标的祖先，早于 CodeMirror 的滚动请求。
  let workspace: HTMLElement | null = null
  let outerTop: number | undefined
  function beforeInput() {
    outerTop = workspace?.scrollTop
  }
  function afterInput() {
    if (workspace && outerTop != null && workspace.scrollTop !== outerTop) workspace.scrollTop = outerTop
    outerTop = undefined
  }

  function cancel() {
    typing = false
    pending = undefined
    if (frame) cancelAnimationFrame(frame)
    frame = 0
  }

  function place(view: EditorView, saved: Viewport) {
    pending = saved
    // 等 Vue 更新布局，再让 CodeMirror 按新宽度测量。虚拟化文档可能需要先定位到段落。
    function align(retry: boolean) {
      frame = 0
      const dom = view.scrollDOM
      view.requestMeasure()
      const pos = clamp(saved.pos, view.state.doc.length)
      const rect = saved.pos < 0 ? null : view.coordsAtPos(pos)
      const middle = dom.getBoundingClientRect().top + dom.clientHeight / 2
      if (rect) {
        scrollTop(dom, dom.scrollTop + (rect.top + rect.bottom) / 2 - middle - saved.offset)
      } else if (saved.pos >= 0 && retry) {
        const block = view.lineBlockAt(pos)
        const fraction = (pos - block.from) / Math.max(1, block.length)
        scrollTop(dom, dom.scrollTop + view.documentTop + block.top + block.height * fraction - middle)
        frame = requestAnimationFrame(() => align(false))
        return
      } else {
        scrollTop(dom, saved.top)
      }
      dom.scrollLeft = clamp(saved.left, dom.scrollWidth - dom.clientWidth)
      pending = undefined
    }
    frame = requestAnimationFrame(() => align(true))
  }

  function preserve(view: EditorView) {
    if (!pending) place(view, viewport(view))
  }

  function center(view: EditorView) {
    view.requestMeasure({
      key: centerKey,
      read() {
        if (!typing || !view.hasFocus || view.compositionStarted) return null
        const { head, assoc } = view.state.selection.main
        const rect = view.coordsAtPos(head, assoc < 0 ? -1 : 1)
        if (!rect) return null
        const dom = view.scrollDOM
        return dom.scrollTop + (rect.top + rect.bottom - dom.clientHeight) / 2 - dom.getBoundingClientRect().top
      },
      write(top) {
        if (top == null || !typing) return
        typing = false
        scrollTop(view.scrollDOM, top)
      },
    })
  }

  const extension: Extension = [
    theme, innerScroll,
    EditorView.domEventObservers({
      compositionend(event, view) {
        if (!event.data) typing = false
        if (typing) center(view)
      },
      blur() { typing = false },
    }),
    EditorView.updateListener.of(update => {
      if (!update.docChanged && !update.selectionSet) return
      cancel()
      if (!typewriter || !update.docChanged || !update.view.hasFocus) return
      typing = update.transactions.some(tr => tr.docChanged &&
        (tr.isUserEvent("input.type") || tr.annotation(Transaction.userEvent) === "input"))
      if (typing && !update.view.compositionStarted) center(update.view)
    }),
  ]

  function restore(view: EditorView) {
    const dom = view.scrollDOM
    workspace = dom.closest(".workspace-scroll")
    dom.addEventListener("beforeinput", beforeInput, true)
    dom.addEventListener("input", afterInput, true)
    dom.addEventListener("wheel", cancel, { passive: true })
    dom.addEventListener("touchstart", cancel, { passive: true })
    dom.addEventListener("pointerdown", cancel)
    const saved = positions().find(matches)
    if (!saved) return
    const length = view.state.doc.length
    view.dispatch({
      selection: { anchor: clamp(saved.anchor, length), head: clamp(saved.head, length) },
      annotations: Transaction.addToHistory.of(false),
    })
    place(view, saved)
  }

  function setTypewriter(view: EditorView, on: boolean) {
    if (typewriter === on) return
    preserve(view)
    typing = false
    typewriter = on
    view.scrollDOM.classList.toggle("sw-typewriter", on)
  }

  function destroy(view: EditorView) {
    const dom = view.scrollDOM
    dom.removeEventListener("beforeinput", beforeInput, true)
    dom.removeEventListener("input", afterInput, true)
    workspace = null
    dom.removeEventListener("wheel", cancel)
    dom.removeEventListener("touchstart", cancel)
    dom.removeEventListener("pointerdown", cancel)
    save(view)
    cancel()
  }

  function save(view: EditorView) {
    const { anchor, head } = view.state.selection.main
    const { top, left, pos, offset } = pending ?? viewport(view)
    const saved = { projectId, chapterId, anchor, head, top, left, pos, offset }
    try {
      const items = positions().filter(item => !matches(item))
      items.push(saved)
      localStorage.setItem(storageKey, JSON.stringify(items.slice(-limit), Object.keys(saved)))
    } catch { /* 本机存储不可用时不影响编辑器卸载 */ }
  }

  return { extension, restore, setTypewriter, preserve, save, destroy }
}
