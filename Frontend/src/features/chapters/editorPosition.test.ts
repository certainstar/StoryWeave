import { EditorSelection, EditorState, Transaction, type TransactionSpec } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createEditorPosition } from "./editorPosition"

const frames = new Map<number, () => void>()
let storage: string

beforeEach(() => {
  storage = ""
  vi.stubGlobal("localStorage", {
    getItem: () => storage || null,
    setItem: (_: string, value: string) => { storage = value },
  })
  let id = 0
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    frames.set(++id, callback)
    return id
  })
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id))
})
afterEach(() => {
  frames.clear()
  vi.unstubAllGlobals()
})

function frame() {
  const callbacks = [...frames.values()]
  frames.clear()
  callbacks.forEach(callback => callback())
}

// 使用真实的 CodeMirror 状态、事务和扩展；仅模拟浏览器布局与测量阶段。
function editor(projectId = "p", chapterId = "c", doc = "不应落盘的正文".repeat(100)) {
  const position = createEditorPosition(projectId, chapterId)
  const workspace = { scrollTop: 100 }
  const dom = Object.assign(new EventTarget(), {
    isConnected: true,
    closest: (selector: string) => selector === ".workspace-scroll" ? workspace : null,
    scrollTop: 0, scrollLeft: 0, clientHeight: 200, clientWidth: 300, scrollHeight: 12000, scrollWidth: 350,
    getBoundingClientRect: () => ({ top: 100, left: 0 }),
    classList: { toggle: vi.fn() },
  })
  const layout = { step: 20, rendered: true }
  const measures: (() => void)[] = []
  const transactions: Transaction[] = []
  const mock = {
    state: EditorState.create({ doc, extensions: position.extension }),
    scrollDOM: dom, hasFocus: true, compositionStarted: false,
    get documentTop() { return 100 - dom.scrollTop },
    posAtCoords: ({ y }: { y: number }) => Math.floor((y - mock.documentTop) / layout.step),
    coordsAtPos: (pos: number) => {
      const top = mock.documentTop + layout.step * pos
      return layout.rendered ? { top, bottom: top + layout.step, left: 10, right: 10 } : null
    },
    lineBlockAt: (pos: number) => ({ from: pos, length: 1, top: layout.step * pos, height: layout.step }),
    requestMeasure(request?: { read(): unknown; write(value: unknown): void }) {
      if (request) measures.push(() => request.write(request.read()))
    },
    dispatch(spec: TransactionSpec) {
      const tr = mock.state.update(spec)
      transactions.push(tr)
      mock.state = tr.state
      for (const listener of tr.state.facet(EditorView.updateListener)) {
        listener({
          view, state: tr.state, startState: tr.startState, transactions: [tr], changes: tr.changes,
          docChanged: tr.docChanged, selectionSet: !!tr.selection, focusChanged: false,
          viewportChanged: false, viewportMoved: false, heightChanged: false, geometryChanged: false,
        })
      }
    },
  }
  const view = mock as unknown as EditorView
  position.restore(view)
  return {
    view, mock, dom, workspace, layout, transactions, position,
    measure: () => measures.splice(0).forEach(run => run()),
    type: (userEvent?: string) => view.dispatch({ changes: { from: 0, insert: "字" }, selection: { anchor: 40 }, userEvent }),
  }
}

describe("章节编辑位置", () => {
  it("按项目与章节分别记住逆向选区和独立于光标的视口，不写入正文或撤销历史", () => {
    const a = editor("a/b", "c")
    a.view.dispatch({ selection: { anchor: 8, head: 2 } })
    a.dom.scrollTop = 2037
    a.dom.scrollLeft = 27
    a.position.destroy(a.view)
    expect(storage).not.toContain("不应落盘的正文")
    for (const [project, chapter] of [["a", "b/c"], ["a/b", "d"], ["x", "c"]]) {
      const other = editor(project, chapter)
      expect(other.transactions).toHaveLength(0)
      other.position.destroy(other.view)
    }
    const b = editor("a/b", "c")
    frame()
    expect(b.view.state.selection.main).toMatchObject({ anchor: 8, head: 2 })
    expect(b.transactions[0].annotation(Transaction.addToHistory)).toBe(false)
    expect(b.transactions[0].docChanged).toBe(false)
    expect([b.dom.scrollTop, b.dom.scrollLeft]).toEqual([2037, 27])
  })

  it("文档变短、滚动范围改变时校正选区及滚动偏移", () => {
    const a = editor()
    a.view.dispatch({ selection: { anchor: 100, head: 2 } })
    a.dom.scrollTop = 600
    a.dom.scrollLeft = 48
    a.position.destroy(a.view)
    const b = editor("p", "c", "已缩短")
    b.dom.scrollHeight = b.dom.clientHeight
    b.dom.scrollWidth = b.dom.clientWidth
    frame()
    expect(b.view.state.selection.main).toMatchObject({ anchor: 3, head: 2 })
    expect([b.dom.scrollTop, b.dom.scrollLeft]).toEqual([0, 0])
  })

  it("仅保留最近 64 个位置，损坏或禁用的存储不影响卸载", () => {
    storage = "invalid"
    for (let i = 0; i < 66; i++) {
      const { position, view } = editor("p", String(i))
      position.destroy(view)
    }
    expect(JSON.parse(storage)).toHaveLength(64)
    expect(editor("p", "0").transactions).toHaveLength(0)
    expect(editor("p", "65").transactions).toHaveLength(1)
    vi.stubGlobal("localStorage", undefined)
    const { position, view } = editor()
    expect(() => position.destroy(view)).not.toThrow()
  })

  it("窗口失焦可保存位置，不取消排版恢复或后续编辑", () => {
    const { position, view, dom } = editor()
    view.dispatch({ selection: { anchor: 45 } })
    dom.scrollTop = 600
    position.preserve(view)
    position.save(view)
    expect(JSON.parse(storage)).toMatchObject([{ head: 45, top: 600 }])
    expect(frames.size).toBe(1)
    frame()
    view.dispatch({ selection: { anchor: 61 } })
    position.destroy(view)
    expect(JSON.parse(storage)).toMatchObject([{ head: 61 }])
  })

  it("合并同帧重排请求，长文先定位虚拟段落再对齐字符，保持原选区", () => {
    const { position, view, dom, layout } = editor()
    view.dispatch({ selection: { anchor: 2, head: 9 } })
    dom.scrollTop = 2000
    position.preserve(view)
    position.preserve(view)
    expect(frames.size).toBe(1)
    dom.clientHeight = 400
    layout.step = 40
    layout.rendered = false
    frame()
    expect(dom.scrollTop).toBe(4000)
    layout.rendered = true
    frame()
    expect(dom.scrollTop).toBe(4010)
    expect(view.state.selection.main).toMatchObject({ anchor: 2, head: 9 })
  })

  it("快速切章时取消旧帧，保存已校正的选区和未完成恢复的视口", () => {
    const a = editor()
    a.view.dispatch({ selection: { anchor: 180 } })
    a.dom.scrollTop = 1500
    a.position.destroy(a.view)
    const b = editor("p", "c", "短".repeat(100))
    b.position.destroy(b.view)
    expect(frames.size).toBe(0)
    const c = editor()
    frame()
    expect(c.view.state.selection.main.head).toBe(100)
    expect(c.dom.scrollTop).toBe(1500)
  })
})

describe("编辑器内部滚动", () => {
  it("正常和打字机模式均接管 CodeMirror 的滚动，搜索按指定策略定位", async () => {
    const { view, position, dom } = editor()
    const [scroll] = view.state.facet(EditorView.scrollHandler)
    for (const on of [false, true]) {
      position.setTypewriter(view, on)
      frame()
      dom.scrollTop = 0
      expect(scroll(view, EditorSelection.cursor(30), { x: "nearest", y: "start", xMargin: 5, yMargin: 15 })).toBe(true)
      await Promise.resolve()
      expect(dom.scrollTop).toBe(585)
    }
  })

  it("浏览器原生输入仅撤回本次带动的外层滚动，不拦截手动滚动", () => {
    const { dom, workspace } = editor()
    dom.dispatchEvent(new Event("beforeinput"))
    workspace.scrollTop = 255
    dom.scrollTop = 620
    dom.dispatchEvent(new Event("input"))
    expect([workspace.scrollTop, dom.scrollTop]).toEqual([100, 620])
    workspace.scrollTop = 155
    dom.dispatchEvent(new Event("wheel"))
    dom.dispatchEvent(new Event("input"))
    expect(workspace.scrollTop).toBe(155)
  })

  it("仅输入后居中；手动滚动、选区移动、程序同步、查找替换和撤销不触发居中", () => {
    const { view, position, dom, type, measure } = editor()
    type("input.type")
    measure()
    expect(dom.scrollTop).toBe(0)
    position.setTypewriter(view, true)
    frame()
    expect(dom.classList.toggle).toHaveBeenCalledWith("sw-typewriter", true)
    type("input.type")
    measure()
    expect(dom.scrollTop).toBe(710)
    type("input")
    dom.scrollTop = 500
    dom.dispatchEvent(new Event("wheel"))
    measure()
    expect(dom.scrollTop).toBe(500)
    view.dispatch({ selection: { anchor: 2 }, userEvent: "select.search" })
    for (const event of [undefined, "input.replace", "undo"]) type(event)
    measure()
    expect(dom.scrollTop).toBe(500)
    position.setTypewriter(view, false)
    expect(dom.classList.toggle).toHaveBeenLastCalledWith("sw-typewriter", false)
  })

  it("合成期间和失焦时不抢滚动，提交后才允许居中", () => {
    const { view, position, mock, dom, type, measure } = editor()
    position.setTypewriter(view, true)
    frame()
    mock.compositionStarted = true
    type("input.type.compose.start")
    measure()
    expect(dom.scrollTop).toBe(0)
    mock.compositionStarted = false
    type("input.type.compose")
    measure()
    expect(dom.scrollTop).toBe(710)
    mock.hasFocus = false
    dom.scrollTop = 100
    type("input.type")
    measure()
    expect(dom.scrollTop).toBe(100)
  })
})
