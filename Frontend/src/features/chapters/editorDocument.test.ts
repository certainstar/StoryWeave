import { history, undoDepth } from "@codemirror/commands"
import { EditorState } from "@codemirror/state"
import { afterEach, describe, expect, it, vi } from "vitest"
import { documentBridge, selectionCount, wordCount } from "./editorDocument"
import { defaults, readPreferences } from "./editorPreferences"
import { insertOptions } from "./editorToolbar"

function chapter(doc: string) {
  return EditorState.create({ doc, extensions: [wordCount, history()] })
}

describe("章节正文同步", () => {
  it("作者输入立即提交一次，回显不生成事务，移动光标不保存", () => {
    const input = vi.fn()
    const bridge = documentBridge("雪", input)
    const tr = chapter("雪").update({ changes: { from: 1, insert: "线" } })
    bridge.publish({ state: tr.state, transactions: [tr] })
    expect(input).toHaveBeenCalledWith("雪线")
    expect(bridge.receive(tr.state, "雪线")).toBeUndefined()
    const move = tr.state.update({ selection: { anchor: 2 } })
    bridge.publish({ state: move.state, transactions: [move] })
    expect(input).toHaveBeenCalledTimes(1)
  })

  it("外部回填不反向保存、不占撤销历史，裁剪越界光标", () => {
    const input = vi.fn()
    const bridge = documentBridge("旧章节", input)
    const state = chapter("旧章节").update({ selection: { anchor: 3 } }).state
    const tr = state.update(bridge.receive(state, "雪")!)
    bridge.publish({ state: tr.state, transactions: [tr] })
    expect(input).not.toHaveBeenCalled()
    expect(undoDepth(tr.state)).toBe(0)
    expect(tr.state.selection.main.head).toBe(1)
    expect(tr.state.field(wordCount)).toBe(1)
  })

  it("Windows 换行回填按编辑器内的真实长度定位，等价文本不重置光标", () => {
    const bridge = documentBridge("山河故人", vi.fn())
    const state = chapter("山河故人").update({ selection: { anchor: 4 } }).state
    const next = state.update(bridge.receive(state, "风\r\n雨")!).state
    expect(next.selection.main.head).toBe(3)
    expect(bridge.receive(next, "风\n雨")).toBeUndefined()
  })

  it("增量字数处理多处替换、中文空白及扩展汉字，独立统计选区", () => {
    const state = chapter("𠮷　甲\n乙丙")
    expect(state.field(wordCount)).toBe(4)
    const changed = state.update({
      changes: [{ from: 0, to: 2, insert: "春 风" }, { from: 5, to: 7, insert: "雪" }],
      selection: { anchor: 5, head: 0 },
    }).state
    expect(changed.field(wordCount)).toBe(4)
    expect(selectionCount(changed)).toBe(3)
    expect(selectionCount(state)).toBe(0)
  })

  it("人物别名和场景只作为插入文本，不修改关联", () => {
    expect(insertOptions([{ name: "林默", aliases: ["阿默", "林默"], role: "弟子" }], [{ title: "官道" }]))
      .toEqual([
        { kind: "person", text: "林默", detail: "弟子" },
        { kind: "person", text: "阿默", detail: "别名 · 林默" },
        { kind: "scene", text: "官道", detail: "本章场景 1" },
      ])
  })
})

describe("本机写作偏好", () => {
  afterEach(() => vi.unstubAllGlobals())
  it("保留原人物辅助选择，忽略非法值和正文，限制排版范围", () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "storyweave.writingAssist"
      ? "false" : JSON.stringify({ columns: 1, fontSize: 1000, pairs: "false", content: "不读取" }) })
    expect(readPreferences()).toEqual({ ...defaults, columns: 24, fontSize: 28, assist: false })
  })
  it("本机存储不可用时返回默认设置", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw Error("不可用") } })
    expect(readPreferences()).toEqual(defaults)
  })
})
