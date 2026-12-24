import { redo, undo, undoDepth } from "@codemirror/commands"
import { getSearchQuery } from "@codemirror/search"
import { EditorState, Transaction, type TransactionSpec } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { basicSetup } from "codemirror"
import { describe, expect, it } from "vitest"
import { hitIndex, markHits, observeRevision, repeatHits, replaceHits, revisionExtension, searchHits, selectHit } from "./revision"

// 在无 DOM 的测试环境中执行真实的 CodeMirror 事务、命令和历史扩展。
function editor(doc: string, readOnly = false) {
  let state = EditorState.create({ doc, extensions: [basicSetup, revisionExtension, EditorState.readOnly.of(readOnly)] })
  return {
    get state() { return state },
    dispatch(spec: TransactionSpec | Transaction) {
      state = (spec instanceof Transaction ? spec : state.update(spec)).state
    },
  } as EditorView
}

function markClasses(view: EditorView) {
  const classes: string[] = []
  for (const set of view.state.facet(EditorView.decorations)) {
    if (typeof set === "function") continue
    set.between(0, view.state.doc.length, (_, __, mark) => {
      if (mark.spec.class?.startsWith("cm-revision-")) classes.push(mark.spec.class)
    })
  }
  return classes
}

describe("改稿 · 查找替换", () => {
  it("按原文匹配，计数与全部替换使用相同的非重叠范围", () => {
    const view = editor("𠮷雨雨雨\n雨雨，,\\n")
    const hits = searchHits(view.state, "雨雨")
    expect(hits.map(hit => hit.from)).toEqual([2, 6])
    expect(searchHits(view.state, "")).toEqual([])
    expect(searchHits(view.state, ",")).toHaveLength(1)
    expect(searchHits(view.state, "\\n")).toHaveLength(1)
    expect(replaceHits(view, "雨雨", "\\n$1", true)).toBe(true)
    expect(view.state.doc.toString()).toBe("𠮷\\n$1雨\n\\n$1，,\\n")
  })
  it("从光标定位，向前向后循环；替换单项后选中下一项", () => {
    const view = editor("月光，月光。")
    const hits = searchHits(view.state, "月光")
    expect(hitIndex(hits, view.state.selection.main)).toBe(-1)
    expect(hitIndex(hits, view.state.selection.main, 1)).toBe(0)
    expect(hitIndex(hits, hits[0], -1)).toBe(1)
    expect(hitIndex(hits, hits[1], 1)).toBe(0)
    expect(replaceHits(view, "月光", "", false)).toBe(false)
    selectHit(view, hits[0])
    expect(replaceHits(view, "月光", "", false)).toBe(true)
    expect(view.state.doc.toString()).toBe("，月光。")
    expect(view.state.selection.main).toMatchObject({ from: 1, to: 3 })
  })
  it("批量替换只增加一次撤销，保留先前输入，清理标记不影响重做", () => {
    const view = editor("晨雾")
    view.dispatch({ changes: { from: 2, insert: "晨雾" }, userEvent: "input.type" })
    const close = observeRevision(view, () => {})
    const hits = searchHits(view.state, "晨雾")
    markHits(view, hits)
    selectHit(view, hits[1])
    expect(markClasses(view)).toContain("cm-revision-current")
    expect(undoDepth(view.state)).toBe(1)
    replaceHits(view, "晨雾", "暮色", true)
    expect(view.state.doc.toString()).toBe("暮色暮色")
    expect(undoDepth(view.state)).toBe(2)
    expect(markClasses(view)).toEqual([])
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe("晨雾晨雾")
    markHits(view, hits)
    close()
    expect(markClasses(view)).toEqual([])
    expect(getSearchQuery(view.state).valid).toBe(false)
    expect(redo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe("暮色暮色")
  })
  it("空查询、相同替换、只读和无匹配不产生编辑", () => {
    const view = editor("原文")
    expect(replaceHits(view, "", "新文", true)).toBe(false)
    expect(replaceHits(view, "原文", "原文", true)).toBe(false)
    expect(replaceHits(view, "缺失", "", true)).toBe(false)
    expect(replaceHits(editor("原文", true), "原文", "", true)).toBe(false)
    expect(undoDepth(view.state)).toBe(0)
  })
})

describe("改稿 · 查重词", () => {
  it("只标记近距重复，三连词不重复计数，过滤虚词及忽略词", () => {
    const text = `忽然，忽然！忽然。因为，因为。所以，所以。月光，月光。${" ".repeat(90)}忽然`
    const hits = repeatHits(text, 0, new Set(["月光"]))
    expect(hits.map(hit => hit.word)).toEqual(["忽然", "忽然", "忽然"])
    expect(hits.map(hit => hit.from)).toEqual([0, 3, 6])
    expect(repeatHits("的，的；了，了。abc abc 2026 2026")).toEqual([])
  })
  it("选区以外不参与统计，扩展汉字的标记偏移与编辑器一致", () => {
    const prefix = "月光🌙\n"
    const text = "月光。𠮷田，𠮷田。"
    const view = editor(prefix + text)
    const hits = repeatHits(text, prefix.length)
    expect(hits.map(hit => view.state.sliceDoc(hit.from, hit.to))).toEqual(["𠮷田", "𠮷田"])
    markHits(view, hits)
    selectHit(view, hits[1])
    expect(markClasses(view)).toContain("cm-revision-repeat")
    expect(view.state.doc.toString()).toBe(prefix + text)
    expect(undoDepth(view.state)).toBe(0)
    view.dispatch({ changes: { from: 0, insert: "序" } })
    expect(markClasses(view)).toEqual([])
  })
})
